import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { refuse } from "../../business/actions/registry";
import { Events } from "../../business/events";
import { addDays, DAY, today } from "../../business/support";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { appUrl } from "../../mail/mail.service";
import type { Who } from "../../marketing/content/writer.service";
import { countriesOf } from "../../shared/countries";
import { type MetaAdsProvider, MetaRefusal } from "../meta-ads.provider";
import { MetaAdsService } from "../meta-ads.service";
import { angleOf, blocked, ctaOf, GOALS, homeOf, LENGTH, majorOf, metaCta, minorOf, type Narrowing, narrowingOf, PLATFORMS, type Result, resultOf, scheduleOf, scoreOf, SLOTS, targetingOf, usual, webUrl } from "./rules";
import { AdWriter, type Slot } from "./writer.service";

export const PARTS = {
  ad_sets: { where: { deleted_at: null }, orderBy: { created_at: "asc" }, include: { ads: { where: { deleted_at: null }, orderBy: [{ position: "asc" }, { created_at: "asc" }] } } },
} satisfies Prisma.ad_campaignsInclude;
export type AdCampaign = Prisma.ad_campaignsGetPayload<{ include: typeof PARTS }>;
type Ad = AdCampaign["ad_sets"][number]["ads"][number];

export interface BuildInput {
  name?: string | null; product?: string | null; topic?: string | null; objective?: string | null; platform?: string | null; budget_daily?: number | null; duration_days?: number | null; auto_optimize?: boolean | null;
  optimization_check_days?: number | null; budget_shift_threshold?: number | null; boost_leading_posts?: boolean | null; priority?: string | null; description?: string | null; tags?: unknown; audience?: string | null;
  start_date?: Date | null; end_date?: Date | null; ad_account_id?: string | null; target_age_min?: number | null; target_age_max?: number | null; target_genders?: string | null; target_countries?: unknown;
  landing_url?: string | null; conversion_type?: string | null; idempotency_key?: string | null; ads?: Record<string, unknown>[] | null;
}

export const adsOf = (c: AdCampaign): Ad[] => c.ad_sets.flatMap((s) => s.ads);
const WORK_SECONDS = 180;
const MAX_TAGS = 10;
const reasonOf = (e: unknown): string => cut(e instanceof MetaRefusal ? e.reason : (e as Error).message, 500);
const gone = (e: unknown): boolean => e instanceof MetaRefusal && e.missing;
/** The account as Meta writes it, whatever way it was given. */
const accountOf = (raw: string | null | undefined): string | null => { const id = (raw ?? "").trim().replace(/^act_/, ""); return /^\d+$/.test(id) ? `act_${id}` : null; };
const busy = (code: string) => refuse(code, "This is being done right now. Wait a moment and look again.");

/** What a person sees a campaign as; made from what happened to it, so that it can never say something else. */
export function stateOf(c: Pick<AdCampaign, "archived_at" | "completed_at" | "status" | "launched_at" | "source">): "archived" | "completed" | "active" | "draft" | "paused" {
  if (c.archived_at) return "archived";
  if (c.status === "ACTIVE") return "active";
  if (c.completed_at) return "completed";
  return c.launched_at || !["wizard", "boost"].includes(c.source ?? "") ? "paused" : "draft";
}

/** Campaigns from the first idea to running on Meta. Nothing here spends before somebody launches it. */
@Injectable()
export class AdCampaigns {
  constructor(private readonly db: Db, private readonly cache: Cache, private readonly meta: MetaAdsService, private readonly writer: AdWriter, private readonly events: Events) {}

  private get network(): MetaAdsProvider {
    return this.meta.network;
  }

  /* ── Making ─────────────────────────────────────────────────────────── */

  /** Ads to look at. They are only kept when the campaign is made. */
  async ideas(who: Who, input: BuildInput & { count?: number | null }) {
    const { product, objective, platform } = this.subject(input);
    const made = await this.writer.write(who, { product, objective, platform, description: input.description, countries: countriesOf(input.target_countries) }, Math.max(1, Math.min(SLOTS, input.count ?? SLOTS)));
    return { status: "ok", ads: made.ads, ai_failure: made.ai_failure, ai_error: made.ai_error };
  }

  /** The same key always gives the same campaign: pressing twice, or again after a lost answer, never makes two. */
  async build(who: Who, input: BuildInput) {
    const key = input.idempotency_key?.trim().slice(0, 64) || null;
    if (!key) return this.make(who, input, null);
    const made = await this.cache.withLock(`ads-build:${who.org}:${key}`, WORK_SECONDS, async () => {
      const old = await this.db.ad_campaigns.findFirst({ where: { organization_id: who.org, idempotency_key: key, deleted_at: undefined }, include: PARTS });
      return old ? { status: "ok", duplicate: true, campaigns: [this.built(old, [])], prompt_id: old.prompt_id, prompt_version: old.prompt_version, prompt_source: null, ai_failure: false, ai_error: null } : this.make(who, input, key);
    });
    if (!made) throw busy("CREATE_IN_PROGRESS");
    return made;
  }

  private subject(input: BuildInput) {
    const product = (input.product ?? input.topic ?? input.name ?? "").trim();
    if (!product) throw refuse("MISSING_PRODUCT", "Write what the campaign is about.");
    return { product, objective: Object.hasOwn(GOALS, input.objective ?? "") ? input.objective! : "AWARENESS", platform: PLATFORMS.find((p) => p === input.platform) ?? "facebook" };
  }

  private async make(who: Who, input: BuildInput, key: string | null) {
    const { product, objective, platform } = this.subject(input);
    const link = webUrl(input.landing_url);
    // Everything that costs money or may fail comes before the first line is written.
    const own = input.ads ? this.slots(input.ads, link) : null;
    if (own && own.length !== SLOTS) throw refuse("ADS_MUST_BE_THREE", "A campaign has exactly three ads, each with a headline, a text and a picture.", { expected: SLOTS, given: own.length });
    const countries = countriesOf(input.target_countries);
    const [origin, written] = await Promise.all([
      this.writer.origin(who, { objective, platform }),
      own ? { ads: own, name: null, ai_failure: false, ai_error: null } : this.writer.write(who, { product, objective, platform, description: input.description, countries }, SLOTS),
    ]);
    const name = cut(written.name || input.name?.trim() || `${objective} — ${product}`, 180);
    const account = accountOf(input.ad_account_id);
    const { accounts, selected } = await this.meta.reachable(who.org);
    const chosen = accounts.find((a) => a.id === (account ?? selected)) ?? null;
    const budget = Math.max(0, input.budget_daily ?? 0);
    const row = await this.db.ad_campaigns.create({
      data: {
        organization_id: who.org, integration_id: chosen?.integration_id ?? null, ad_account_id: account ?? chosen?.id ?? null, currency: chosen?.currency ?? null, source: "wizard", idempotency_key: key, name, goal: objective, platform,
        objective: GOALS[objective][0], priority: ["low", "medium", "high"].find((p) => p === input.priority) ?? "medium", description: input.description?.trim() ? cut(input.description.trim(), 1000) : null, tags: this.tags(input.tags),
        audience: input.audience?.trim() ? cut(input.audience.trim(), 255) : null, narrowing: narrowingOf({ age_min: input.target_age_min, age_max: input.target_age_max, genders: input.target_genders, countries }) ?? Prisma.DbNull,
        landing_url: link, conversion_type: ["website", "page"].find((t) => t === input.conversion_type) ?? null, starts_on: input.start_date ?? null,
        ends_on: input.end_date ?? (input.duration_days ? addDays(input.start_date ?? today(), Math.min(3650, Math.max(1, input.duration_days)) - 1) : null), auto_optimize: input.auto_optimize === true,
        check_days: Math.min(30, Math.max(1, input.optimization_check_days ?? 3)), shift_threshold: Math.min(1, Math.max(0, input.budget_shift_threshold ?? 0.4)), boost_leading_posts: input.boost_leading_posts === true,
        prompt_id: origin.prompt_id, prompt_version: origin.prompt_version,
        ad_sets: {
          create: {
            organization_id: who.org, name: cut(`${name} — Ad set`, 200), daily_budget: minorOf(budget, chosen?.currency), optimization_goal: GOALS[objective][1],
            ads: { create: written.ads.map((a: Slot, position) => ({ organization_id: who.org, name: a.headline, position, headline: a.headline, primary_text: a.primary_text, description: a.description, cta: a.cta, angle: a.angle, link_url: a.link_url ?? null, image_url: a.image_url, image_prompt: a.image_prompt || null })) },
          },
        },
      },
      include: PARTS,
    });
    const best = row.boost_leading_posts
      ? await this.db.posts.findMany({ where: { organization_id: who.org, state: "PUBLISHED", metric: { classification: "leading" } }, orderBy: { metric: { score: { sort: "desc", nulls: "last" } } }, take: 5, select: { id: true, topic: true, platform: true, metric: { select: { score: true } } } })
      : [];
    return { status: "ok", campaigns: [this.built(row, best.map((p) => ({ post_id: p.id, topic: p.topic, platform: p.platform, post_score: Number(p.metric?.score ?? 0) })))], ...origin, ai_failure: written.ai_failure, ai_error: written.ai_error };
  }

  /** What a person wrote, within the limits. An ad without words or without a picture is no ad. */
  private slots(raw: Record<string, unknown>[], link: string | null): Slot[] {
    const said = (v: unknown, max: number): string => cut(typeof v === "string" ? v.trim() : "", max);
    return raw.flatMap((a) => {
      const ad: Slot = {
        headline: said(a?.headline, LENGTH.headline), primary_text: said(a?.primary_text ?? a?.caption, LENGTH.primary_text), description: said(a?.description, LENGTH.description), cta: ctaOf(a?.cta), angle: angleOf(a?.angle),
        link_url: webUrl(a?.link_url) ?? link, image_prompt: said(a?.image_prompt, LENGTH.image_prompt), image_url: webUrl(a?.image_url, 2000),
      };
      return ad.headline && ad.primary_text && ad.image_url ? [ad] : [];
    });
  }

  private tags(raw: unknown): string[] | typeof Prisma.DbNull {
    const tags = [...new Set((Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : []).map((t) => cut(String(t).trim(), 40)).filter(Boolean))].slice(0, MAX_TAGS);
    return tags.length ? tags : Prisma.DbNull;
  }

  private built(c: AdCampaign, boosted_posts: object[]) {
    return {
      campaign_id: c.id, name: c.name, objective: c.goal, platform: c.platform, auto_optimize: c.auto_optimize, optimization_check_days: c.check_days, budget_shift_threshold: c.shift_threshold, boosted_posts,
      ads: adsOf(c).map((a) => ({ ad_id: a.id, headline: a.headline, primary_text: a.primary_text, description: a.description, cta: a.cta, angle: a.angle, image_url: a.image_url, status: "draft" })),
    };
  }

  /* ── Launching ──────────────────────────────────────────────────────── */

  /** Builds on Meta what is not there yet, all of it paused, and then starts it unless `activate` is false. */
  async publish(org: string, id: string, input: { activate?: boolean | null; countries?: unknown }) {
    await this.own(org, id);
    const done = await this.cache.withLock(`ads-publish:${id}`, WORK_SECONDS, async () => this.launch(await this.own(org, id), input.activate !== false, countriesOf(input.countries)));
    if (!done) throw busy("PUBLISH_IN_PROGRESS");
    return done;
  }

  private async launch(c: AdCampaign, activate: boolean, wanted: string[]) {
    if (c.archived_at) throw refuse("CAMPAIGN_ARCHIVED", "This campaign is archived. Make a new one.");
    // Ads for another network are only written here. Meta would show them in the wrong place, for real money.
    if (c.platform === "linkedin") throw refuse("UNSUPPORTED_PLATFORM", "LinkedIn ads are launched from the LinkedIn Ads Manager. Copy the texts from here.");
    const { accountId, token } = await this.access(c);
    const page = await this.meta.pageId(c.organization_id, token);
    if (!page) throw refuse("MISSING_FB_PAGE", "Connect your Facebook Page first: ads appear in its name.");
    const [set] = c.ad_sets;
    const reserved = c.buying_type === "RESERVED";
    if (!reserved && Number(c.daily_budget ?? set?.daily_budget ?? c.lifetime_budget ?? set?.lifetime_budget ?? 0) <= 0) {
      const error = "Set a daily budget greater than zero before launching this campaign.";
      await this.fail(c.id, error);
      throw refuse("INVALID_BUDGET", error);
    }
    const facts = await this.network.accountFacts(token, accountId).catch(() => ({ country: null, currency: null, timezone: null, status: null }));
    const narrowing = c.narrowing as Narrowing | null;
    const countries = [wanted, narrowing?.countries ?? [], countriesOf(process.env.META_ADS_DEFAULT_COUNTRY)].find((l) => l.length) ?? [countriesOf([facts.country])[0] ?? homeOf(facts.currency) ?? "US"];
    const [objective, goal] = (Object.hasOwn(GOALS, c.goal ?? "") ? GOALS[c.goal!] : null) ?? [c.objective, set?.optimization_goal ?? "LINK_CLICKS"];

    // Written before an account was known: now the money can be counted the way this account counts it.
    const budget = !c.currency && facts.currency ? minorOf(majorOf(set?.daily_budget ?? null), facts.currency) : Number(set?.daily_budget ?? 0);

    // Every id is kept the moment it exists. Another try finds it and goes on from there, so it can never make a second campaign.
    let remote = c.remote_id;
    if (!remote) {
      try {
        remote = await this.network.build(token, accountId, "campaigns", { name: c.name, objective, buying_type: "AUCTION", status: "PAUSED", special_ad_categories: [], is_adset_budget_sharing_enabled: false });
      } catch (e) {
        throw await this.refused(c.id, "CAMPAIGN_CREATE_FAILED", e);
      }
      await this.db.ad_campaigns.update({ where: { id: c.id }, data: { remote_id: remote, ad_account_id: accountId, currency: c.currency ?? facts.currency } });
    }

    let remoteSet = set?.remote_id ?? null;
    if (set && !remoteSet) {
      const targeting = targetingOf(countries, narrowing);
      const when = set.end_time ? { end_time: set.end_time } : scheduleOf(c.starts_on, c.ends_on, facts.timezone);
      try {
        remoteSet = await this.network.build(token, accountId, "adsets", {
          name: set.name, campaign_id: remote, status: "PAUSED", daily_budget: budget, billing_event: "IMPRESSIONS", optimization_goal: goal, bid_strategy: "LOWEST_COST_WITHOUT_CAP", targeting, ...stamps(when),
        });
      } catch (e) {
        // Somebody deleted the campaign on Meta. It is forgotten, and the next try makes a new one.
        if (gone(e)) await this.db.ad_campaigns.update({ where: { id: c.id }, data: { remote_id: null } });
        throw await this.refused(c.id, "ADSET_CREATE_FAILED", e, { partial: true, failed_at: "adset" });
      }
      await this.db.ad_sets.update({ where: { id: set.id }, data: { remote_id: remoteSet, daily_budget: budget, targeting, ...when } });
    }

    let first: unknown = null;
    for (const ad of set?.ads ?? []) {
      if (ad.remote_id) continue;
      try {
        const creative = await this.network.build(token, accountId, "adcreatives", this.creative(c, ad, page));
        const remote_id = await this.network.build(token, accountId, "ads", { name: ad.headline || "Ad", adset_id: remoteSet, creative: { creative_id: creative }, status: "PAUSED" });
        await this.db.ads.update({ where: { id: ad.id }, data: { remote_id, remote_creative_id: creative, status: "PAUSED", error: null } });
      } catch (e) {
        first ??= e;
        await this.db.ads.update({ where: { id: ad.id }, data: { error: reasonOf(e) } });
      }
    }
    const now = await this.own(c.organization_id, c.id);
    const live = adsOf(now).flatMap((a) => a.remote_id ?? []);
    if (!live.length) {
      if (gone(first) && set) await this.db.ad_sets.update({ where: { id: set.id }, data: { remote_id: null } });
      const why = blocked(facts.status) ?? (first ? reasonOf(first) : "This campaign has no ads to publish.");
      await this.fail(c.id, why);
      throw refuse("NO_ADS_CREATED", why, { campaign_id: c.id, partial: true, failed_at: "ads" });
    }
    const said = { status: "ok", campaign_id: c.id, external_campaign_id: remote, ads: live, objective, countries };
    if (!activate) {
      if (now.status !== "ACTIVE") await this.db.ad_campaigns.update({ where: { id: c.id }, data: { error: first ? reasonOf(first) : null } });
      return { ...said, launched: false, drafted: true };
    }

    // The campaign itself comes last: when anything before it is refused, nothing is shown and nothing is spent.
    const running = adsOf(now).filter((a) => a.remote_id && a.status === "ACTIVE");
    const start = c.launched_at && running.length ? running : adsOf(now).filter((a) => a.remote_id);
    try {
      for (const a of start) await this.network.setStatus(token, a.remote_id!, "ACTIVE");
      if (!reserved) for (const part of [...now.ad_sets.flatMap((s) => s.remote_id ?? []), remote]) await this.network.setStatus(token, part, "ACTIVE");
    } catch (e) {
      const message = blocked(facts.status) ?? reasonOf(e);
      await this.fail(c.id, message);
      return { ...said, launched: false, message };
    }
    await this.db.$transaction([
      this.db.ads.updateMany({ where: { id: { in: start.map((a) => a.id) } }, data: { status: "ACTIVE" } }),
      this.db.ad_sets.updateMany({ where: { ad_campaign_id: c.id, remote_id: { not: null } }, data: { status: "ACTIVE" } }),
      this.db.ad_campaigns.update({ where: { id: c.id }, data: { status: "ACTIVE", error: null, launched_at: c.launched_at ?? new Date(), starts_on: c.starts_on ?? today(), completed_at: null, ...(c.source === "boost" ? { idempotency_key: null } : {}) } }),
    ]);
    if (!c.launched_at) await this.events.tellManagers(c.organization_id, "campaign_published", `The campaign "${c.name}" is live with ${live.length} ads in ${countries.join(", ")}.`, "/marketing#ads");
    await this.soon(c.id);
    return { ...said, launched: true };
  }

  /** Meta cannot change what an ad shows. So this is made again for every change, and the ad is pointed at the new one. */
  private creative(c: AdCampaign, ad: Ad, page: string): Record<string, unknown> {
    const story = (ad.creative as { object_story_id?: string } | null)?.object_story_id;
    const name = cut(`${ad.headline || c.name} — Creative`, 255);
    if (story) return { name, object_story_id: story };
    const link = (c.conversion_type !== "page" && (ad.link_url || c.landing_url)) || `https://www.facebook.com/${page}`;
    return {
      name, object_story_spec: { page_id: page, link_data: { link, message: ad.primary_text || ad.headline || c.name, name: ad.headline || undefined, description: ad.description || undefined, picture: ad.image_url || appUrl("/images/ad-placeholder.jpg"), call_to_action: { type: metaCta(ad.cta), value: { link } } } },
    };
  }

  /** A post that is already on the Page, shown to more people. It becomes a campaign like any other. */
  async boost(org: string, input: { post_id: string; budget_daily?: number | null; duration_days?: number | null; ad_account_id?: string | null; countries?: unknown; age_min?: number | null; age_max?: number | null }) {
    const post = await this.db.posts.findFirst({ where: { id: input.post_id, organization_id: org }, include: { integration: { select: { identifier: true } } } });
    if (!post) throw refuse("POST_NOT_FOUND", "This post could not be found.");
    if (!post.release_id) throw refuse("POST_NOT_PUBLISHED", "Publish this post before boosting it.");
    // Only a post of a Page has a number Meta can make an ad of: "page_post".
    if ((post.integration?.identifier ?? post.platform) !== "facebook" || !post.release_id.includes("_")) throw refuse("BOOST_UNSUPPORTED_PLATFORM", "Only Facebook posts can be boosted for now.");
    const budget = input.budget_daily ?? 0;
    if (budget <= 0) throw refuse("INVALID_BUDGET", "Set a daily budget greater than zero to boost this post.");
    const { accountId, card } = await this.meta.openForCreate(org, accountOf(input.ad_account_id)).catch((e: Error) => { throw refuse("MISSING_EXTERNAL_CREDS", e.message); });
    const currency = (await this.meta.reachable(org)).accounts.find((a) => a.id === accountId)?.currency ?? null;
    const days = Math.max(1, Math.min(365, input.duration_days ?? 7));
    const countries = countriesOf(input.countries);
    const title = cut(`Boost: ${post.topic?.trim() || post.content?.trim().slice(0, 60) || "Post"}`, 180);
    const key = `boost:${post.id}`;
    const row = await this.cache.withLock(`ads-build:${org}:${key}`, WORK_SECONDS, async () => {
      // One that never started is taken out of the way first, also on Meta, so that no half of it stays behind.
      const old = await this.db.ad_campaigns.findFirst({ where: { organization_id: org, idempotency_key: key, deleted_at: undefined } });
      if (old) {
        if (!old.deleted_at) await this.remove(org, old.id, true);
        await this.db.ad_campaigns.update({ where: { id: old.id }, data: { idempotency_key: null } });
      }
      return this.db.ad_campaigns.create({
        data: {
          organization_id: org, integration_id: card.id, ad_account_id: accountId, currency, source: "boost", idempotency_key: key, name: title, goal: "ENGAGEMENT", objective: GOALS.ENGAGEMENT[0], platform: "facebook", starts_on: today(),
          ends_on: addDays(today(), days), narrowing: narrowingOf({ age_min: input.age_min, age_max: input.age_max, countries }) ?? Prisma.DbNull,
          ad_sets: {
            create: {
              organization_id: org, name: cut(`${title} — Ad set`, 200), daily_budget: minorOf(budget, currency), optimization_goal: GOALS.ENGAGEMENT[1], end_time: new Date(Date.now() + days * DAY),
              ads: { create: { organization_id: org, name: title, headline: title, primary_text: post.content ? cut(post.content, 500) : null, creative: { object_story_id: post.release_id }, image_url: (Array.isArray(post.image) ? (post.image[0] as { url?: string } | undefined)?.url : null) ?? null } },
            },
          },
        },
      });
    });
    if (!row) throw busy("PUBLISH_IN_PROGRESS");
    return this.publish(org, row.id, {});
  }

  /* ── Changing ───────────────────────────────────────────────────────── */

  /** Only the campaign stops. Its ads keep their own state, so that one paused by hand does not come back with the others. */
  async pause(org: string, id: string) {
    const c = await this.own(org, id);
    await this.lock(`ads-publish:${id}`, () => this.set(c, c.buying_type === "RESERVED" ? adsOf(c).flatMap((a) => a.remote_id ?? []) : [c.remote_id], "PAUSED", "Meta refused to pause this campaign."));
    await this.db.ad_campaigns.update({ where: { id }, data: { status: "PAUSED" } });
    return { status: "ok", campaign_id: id, campaign_status: "paused" };
  }

  async switchAd(org: string, id: string, status: "ACTIVE" | "PAUSED") {
    const { ad, campaign } = await this.ownAd(org, id);
    await this.lock(`ads-ad:${id}`, async () => {
      if (!ad.remote_id) {
        if (status === "ACTIVE") throw refuse("NOT_PUBLISHED", "This ad is not on Meta yet. Launch its campaign first.", { ad_id: id });
        return;
      }
      await this.set(campaign, [ad.remote_id], status, "Meta refused to change this ad.");
    });
    await this.db.ads.update({ where: { id }, data: { status } });
    return { status: "ok", ad_id: id, ad_status: status.toLowerCase() };
  }

  async updateAd(org: string, id: string, input: { headline?: string | null; primary_text?: string | null; caption?: string | null; description?: string | null; cta?: string | null; link_url?: string | null }) {
    const { ad, campaign: c } = await this.ownAd(org, id);
    const said = (v: string | null | undefined, max: number): string => cut((v ?? "").trim(), max);
    const change: Partial<Pick<Ad, "headline" | "primary_text" | "description" | "cta" | "link_url">> = {
      ...(input.headline !== undefined ? { headline: said(input.headline, LENGTH.headline) } : {}), ...(input.primary_text !== undefined || input.caption !== undefined ? { primary_text: said(input.primary_text ?? input.caption, LENGTH.primary_text) } : {}),
      ...(input.description !== undefined ? { description: said(input.description, LENGTH.description) } : {}), ...(input.cta !== undefined ? { cta: ctaOf(input.cta) } : {}), ...(input.link_url !== undefined ? { link_url: webUrl(input.link_url) } : {}),
    };
    if (!Object.keys(change).length) throw refuse("NOTHING_TO_UPDATE", "Nothing was changed.");
    if (change.headline === "") throw refuse("MISSING_HEADLINE", "An ad needs a headline.");
    if ((ad.creative as { object_story_id?: string } | null)?.object_story_id) throw refuse("BOOSTED_POST", "This ad shows a post of your Page. Change the post itself.");
    const next = { ...ad, ...change };
    const creative_id = await this.lock(`ads-ad:${id}`, async () => {
      if (!ad.remote_id) return null;
      const { accountId, token } = await this.access(c);
      const page = await this.meta.pageId(org, token);
      if (!page) throw refuse("MISSING_FB_PAGE", "Connect your Facebook Page first: ads appear in its name.");
      const creative = await this.network.build(token, accountId, "adcreatives", this.creative(c, next, page)).catch((e) => { throw refuse("CREATIVE_CREATE_FAILED", reasonOf(e), { ad_id: id }); });
      await this.network.change(token, ad.remote_id, { creative: { creative_id: creative } }).catch((e) => { throw refuse("AD_UPDATE_FAILED", reasonOf(e), { ad_id: id }); });
      return creative;
    });
    // Kept only after Meta agreed, so that the screen always shows what people see.
    await this.db.ads.update({ where: { id }, data: { ...change, ...(change.headline ? { name: change.headline } : {}), ...(creative_id ? { remote_creative_id: creative_id } : {}) } });
    if (creative_id) await this.soon(c.id);
    return { status: "ok", ad_id: id, synced_to_meta: Boolean(creative_id), ...(creative_id ? { creative_id } : {}) };
  }

  /** The budget of a day, and the first and last day. An empty day takes it away. */
  async updateSet(org: string, id: string, input: { budget_daily?: number | null; start_date?: Date | null; end_date?: Date | null }) {
    const c = await this.own(org, id);
    const [set] = c.ad_sets;
    const { budget_daily, start_date, end_date } = input;
    if (budget_daily === undefined && start_date === undefined && end_date === undefined) throw refuse("NOTHING_TO_UPDATE", "Nothing was changed.");
    if (budget_daily !== undefined && !(Number(budget_daily) > 0)) throw refuse("INVALID_BUDGET", "Set a daily budget greater than zero.");
    const starts = start_date === undefined ? c.starts_on : start_date;
    const ends = end_date === undefined ? c.ends_on : end_date;
    if (starts && ends && ends < starts) throw refuse("INVALID_DATES", "The end date is before the start date.");
    if (!set) throw refuse("NOTHING_TO_UPDATE", "This campaign has no ad set.");
    // The budget lives on the campaign for some campaigns made on Meta, and on the ad set for ours.
    const onCampaign = Number(c.daily_budget ?? 0) > 0;
    const budget = budget_daily ? minorOf(budget_daily, c.currency) : null;
    if (budget !== null && budget <= 0) throw refuse("INVALID_BUDGET", "Set a daily budget greater than zero.");
    let when: { start_time?: Date; end_time?: Date } = {};
    const synced = await this.lock(`ads-publish:${id}`, async () => {
      if (!c.remote_id || !set.remote_id) return false;
      const { accountId, token } = await this.access(c);
      const { timezone } = await this.network.accountFacts(token, accountId).catch(() => ({ timezone: null }));
      if (start_date !== undefined || end_date !== undefined) when = scheduleOf(starts, ends, timezone);
      // Zero is how Meta is told that there is no last day any more.
      const fields = { ...(when.start_time && start_date !== undefined ? stamps({ start_time: when.start_time }) : {}), ...(end_date === null ? { end_time: 0 } : end_date && when.end_time ? stamps({ end_time: when.end_time }) : {}) };
      try {
        if (budget !== null) await this.network.change(token, onCampaign ? c.remote_id : set.remote_id, { daily_budget: budget });
        if (Object.keys(fields).length) await this.network.change(token, set.remote_id, fields);
      } catch (e) {
        throw await this.refused(id, "ADSET_UPDATE_FAILED", e);
      }
      return true;
    });
    await this.db.$transaction([
      this.db.ad_campaigns.update({ where: { id }, data: { starts_on: starts, ends_on: ends, ...(budget !== null && onCampaign ? { daily_budget: budget } : {}), ...(synced ? { error: null } : {}) } }),
      this.db.ad_sets.update({ where: { id: set.id }, data: { ...(budget !== null && !onCampaign ? { daily_budget: budget } : {}), ...(synced && end_date !== undefined ? { end_time: when.end_time ?? null } : {}) } }),
    ]);
    if (synced) await this.soon(id);
    return { status: "ok", campaign_id: id, synced_to_meta: synced };
  }

  /** First it goes to the archive; with `force` it leaves the lists for good. It must have stopped on Meta before that. */
  async remove(org: string, id: string, force: boolean) {
    const c = await this.own(org, id);
    if (c.remote_id && !c.archived_at) {
      const token = await this.meta.tokenOf(c);
      if (!token && c.status === "ACTIVE") throw refuse("MISSING_EXTERNAL_CREDS", "This campaign is still running on Meta and the account is no longer connected. Connect it again, or stop the campaign in Meta Ads Manager.");
      if (token) await this.network.setStatus(token, c.remote_id, "DELETED").catch((e) => { if (!gone(e)) throw refuse("META_STATUS_FAILED", reasonOf(e), { campaign_id: id }); });
    }
    if (force) await this.meta.forget(id);
    else await this.db.ad_campaigns.update({ where: { id }, data: { archived_at: c.archived_at ?? new Date(), status: "PAUSED" } });
    return { status: "ok", campaign_id: id, campaign_status: force ? "deleted" : "archived" };
  }

  async removeAd(org: string, id: string) {
    const { ad, campaign: c } = await this.ownAd(org, id);
    if (ad.remote_id) {
      const { token } = await this.access(c);
      await this.network.setStatus(token, ad.remote_id, "DELETED").catch((e) => { if (!gone(e)) throw refuse("META_STATUS_FAILED", reasonOf(e), { ad_id: id }); });
    }
    await this.db.ads.update({ where: { id }, data: { deleted_at: new Date() } });
    return { status: "ok", ad_id: id };
  }

  /* ── Reading from Meta ──────────────────────────────────────────────── */

  async accounts(org: string) {
    const { connected, accounts, selected } = await this.meta.reachable(org);
    return { status: "ok", connected, selected, accounts: accounts.map((a) => ({ id: a.id, name: a.name || a.id, currency: a.currency, status: a.account_status, active: a.account_status === 1 })) };
  }

  async choose(org: string, raw: string | null | undefined) {
    if (!raw?.trim()) throw refuse("missing_ad_account_id", "Choose an ad account.");
    const id = accountOf(raw);
    if (!id || !(await this.meta.reachable(org)).accounts.some((a) => a.id === id)) throw refuse("unknown_ad_account", "This ad account is not one of yours.");
    await this.meta.select(org, id);
    return { status: "ok", ad_account_id: id };
  }

  /** Brings the campaigns made on Meta itself. Doing it again changes them in place. */
  async sync(org: string) {
    const { accountId, token, card } = await this.meta.openForCreate(org).catch((e: Error) => { throw refuse("not_connected", e.message); });
    const currency = (await this.meta.reachable(org)).accounts.find((a) => a.id === accountId)?.currency ?? null;
    const [campaigns, ads] = await Promise.all([this.network.campaigns(token, accountId), this.network.adsOf(token, accountId)]).catch((e) => { throw refuse("META_READ_FAILED", reasonOf(e)); });
    const own = new Map<string, string>();
    for (const c of campaigns) {
      const old = await this.db.ad_campaigns.findFirst({ where: { organization_id: org, provider: "meta", remote_id: c.id, deleted_at: undefined }, select: { id: true, deleted_at: true, archived_at: true } });
      // Somebody took it off the list for good.
      if (old?.deleted_at) continue;
      const ended = ["ARCHIVED", "DELETED"].includes(c.status);
      const data = {
        name: cut(c.name || "Meta campaign", 190), status: c.status === "ACTIVE" ? "ACTIVE" : "PAUSED", effective_status: c.effective_status, archived_at: ended ? (old?.archived_at ?? new Date()) : null,
        ...(c.daily_budget !== null ? { daily_budget: c.daily_budget } : {}), ...(c.lifetime_budget !== null ? { lifetime_budget: c.lifetime_budget } : {}),
      };
      const row = old
        ? await this.db.ad_campaigns.update({ where: { id: old.id }, data, select: { id: true } })
        : await this.db.ad_campaigns.create({
          data: { ...data, organization_id: org, integration_id: card.id, ad_account_id: accountId, currency, source: "meta", remote_id: c.id, platform: "facebook", objective: c.objective ?? "OUTCOME_AWARENESS", goal: (c.objective ?? "").replace(/^OUTCOME_/, "") || "AWARENESS", buying_type: c.buying_type ?? "AUCTION" },
          select: { id: true },
        });
      own.set(c.id, row.id);
    }
    let count = 0;
    for (const a of ads) {
      const campaign = own.get(String(a.campaign_id ?? ""));
      const setId = a.adset?.id ? String(a.adset.id) : null;
      if (!a.id || !campaign || !setId) continue;
      const budget = a.adset.daily_budget ? Number(a.adset.daily_budget) : null;
      const set = (await this.db.ad_sets.findFirst({ where: { ad_campaign_id: campaign, remote_id: setId }, select: { id: true } }))
        ?? (await this.db.ad_sets.create({ data: { organization_id: org, ad_campaign_id: campaign, remote_id: setId, name: cut(String(a.adset.name ?? "Ad set"), 200) }, select: { id: true } }));
      await this.db.ad_sets.update({ where: { id: set.id }, data: { status: a.adset.status === "ACTIVE" ? "ACTIVE" : "PAUSED", ...(budget ? { daily_budget: budget } : {}) } });
      const c = a.creative ?? {};
      const picture = [c.thumbnail_url, c.image_url, c.object_story_spec?.link_data?.picture, c.object_story_spec?.video_data?.image_url, c.asset_feed_spec?.images?.[0]?.url].map((u) => webUrl(u, 4000)).find(Boolean);
      const old = await this.db.ads.findFirst({ where: { organization_id: org, remote_id: String(a.id), deleted_at: undefined }, select: { id: true, deleted_at: true, headline: true, image_url: true } });
      if (old?.deleted_at) continue;
      // What we wrote ourselves is better than the small copy Meta gives back.
      const data = { status: a.status === "ACTIVE" ? "ACTIVE" : "PAUSED", ...(c.id ? { remote_creative_id: String(c.id) } : {}), ...(picture && !old?.image_url ? { image_url: picture } : {}) };
      const words = { name: cut(String(a.name ?? "Meta ad"), 190), headline: cut(String(c.title || a.name || "Meta ad"), 190), primary_text: c.body ? String(c.body) : null };
      if (old) await this.db.ads.update({ where: { id: old.id }, data: { ...data, ...(old.headline ? {} : words) } });
      else await this.db.ads.create({ data: { ...data, ...words, organization_id: org, ad_set_id: set.id, remote_id: String(a.id) } });
      count++;
    }
    return { status: "ok", campaigns: own.size, ads: count };
  }

  /** The numbers of every campaign that is on Meta, or of one. */
  async results(org: string, id?: string) {
    if (!(await this.meta.reachable(org)).connected) throw refuse("MISSING_EXTERNAL_CREDS", "Connect a Meta account first.");
    const rows = await this.db.ad_campaigns.findMany({ where: { organization_id: org, provider: "meta", remote_id: { not: null }, archived_at: null, ...(id ? { id } : {}) }, include: PARTS, orderBy: { created_at: "desc" }, take: 200 });
    const all = { campaigns: 0, ads: 0 };
    for (const c of rows) {
      const got = await this.refresh(c);
      all.campaigns += got.campaign ? 1 : 0;
      all.ads += got.ads.size;
    }
    return { status: "ok", ...all };
  }

  /** Reads one campaign and its ads, and compares the ads with each other. Nothing new is no reason to forget what was known. */
  async refresh(c: AdCampaign): Promise<{ campaign: boolean; ads: Map<string, Result> }> {
    const token = await this.meta.tokenOf(c);
    const ads = new Map<string, Result>();
    if (!token || !c.remote_id) return { campaign: false, ads };
    const read = async (id: string): Promise<Result | null> => {
      const raw = await this.network.results(token, id).catch(() => ({}));
      return Object.keys(raw).length ? resultOf(raw) : null;
    };
    const whole = await read(c.remote_id);
    for (const a of adsOf(c)) {
      const r = a.remote_id ? await read(a.remote_id) : null;
      if (r) ads.set(a.id, r);
    }
    const avg = usual([...ads.values()]);
    for (const [id, metrics] of ads) await this.db.ads.update({ where: { id }, data: { metrics, ...(metrics.spend > 0 ? scoreOf(metrics, avg) : {}) } }).then(() => undefined);
    if (whole) await this.db.ad_campaigns.update({ where: { id: c.id }, data: { metrics: whole, metrics_at: new Date() } });
    return { campaign: whole !== null, ads };
  }

  /* ── For the screen ─────────────────────────────────────────────────── */

  async list(org: string) {
    const rows = await this.db.ad_campaigns.findMany({ where: { organization_id: org, provider: "meta" }, include: PARTS, orderBy: { created_at: "desc" }, take: 300 });
    const logs = await this.db.ad_optimizations.findMany({ where: { organization_id: org, ad_campaign_id: { in: rows.map((r) => r.id) } }, orderBy: { created_at: "desc" }, take: 300 });
    return rows.map((c) => {
      const each = (minor: bigint | null) => (minor === null ? null : majorOf(minor, c.currency));
      const log = logs.find((l) => l.ad_campaign_id === c.id);
      return {
        id: c.id, name: c.name, objective: c.goal ?? c.objective.replace(/^OUTCOME_/, ""), platform: c.platform ?? "facebook", status: stateOf(c), ad_account_id: c.ad_account_id, currency: c.currency, on_meta: c.remote_id !== null, source: c.source,
        budget_daily: each(c.daily_budget) ?? each(c.ad_sets.reduce<bigint | null>((sum, s) => (s.daily_budget === null ? sum : (sum ?? 0n) + s.daily_budget), null)), budget_total: each(c.lifetime_budget), starts_on: c.starts_on, ends_on: c.ends_on,
        priority: c.priority, description: c.description, tags: c.tags, audience: c.audience, targeting: c.narrowing, landing_url: c.landing_url, conversion_type: c.conversion_type, auto_optimize: c.auto_optimize, error: c.error,
        metrics: c.metrics, metrics_at: c.metrics_at, winning_patterns: c.winning_patterns, last_care: log ? { at: log.created_at, ads_paused: log.ads_paused, moved: Number(log.moved), reason: log.reason } : null,
        ad_sets: c.ad_sets.map((s) => ({
          id: s.id, name: s.name, budget_daily: each(s.daily_budget),
          ads: s.ads.map((a) => {
            const old = (a.creative ?? {}) as { headline?: string | null; message?: string | null; image_url?: string | null; object_story_id?: string | null };
            return {
              id: a.id, headline: a.headline ?? old.headline ?? a.name, primary_text: a.primary_text ?? old.message ?? null, description: a.description, cta: a.cta, angle: a.angle, link_url: a.link_url, image_url: a.image_url ?? old.image_url ?? null,
              status: a.remote_id ? a.status.toLowerCase() : "draft", boosted: Boolean(old.object_story_id), metrics: a.metrics, score: a.score, classification: a.classification, error: a.error,
            };
          }),
        })),
      };
    });
  }

  /* ── Small things ───────────────────────────────────────────────────── */

  private async own(org: string, id: string): Promise<AdCampaign> {
    const c = await this.db.ad_campaigns.findFirst({ where: { id, organization_id: org, provider: "meta" }, include: PARTS });
    if (!c) throw refuse("CAMPAIGN_NOT_FOUND", "This campaign no longer exists.");
    return c;
  }

  private async ownAd(org: string, id: string): Promise<{ ad: Ad; campaign: AdCampaign }> {
    const row = await this.db.ads.findFirst({ where: { id, organization_id: org }, select: { ad_set: { select: { ad_campaign_id: true } } } });
    const campaign = row && (await this.db.ad_campaigns.findFirst({ where: { id: row.ad_set.ad_campaign_id, organization_id: org, provider: "meta" }, include: PARTS }));
    const ad = campaign && adsOf(campaign).find((a) => a.id === id);
    if (!campaign || !ad) throw refuse("AD_NOT_FOUND", "This ad no longer exists.");
    return { ad, campaign };
  }

  /** The account and the login of a campaign. One that was written before anything was connected takes the chosen account now. */
  private async access(c: AdCampaign): Promise<{ accountId: string; token: string }> {
    const token = c.remote_id ? await this.meta.tokenOf(c) : null;
    if (token && c.ad_account_id) return { accountId: c.ad_account_id, token };
    const open = await this.meta.openForCreate(c.organization_id, c.ad_account_id).catch((e: Error) => { throw refuse("MISSING_EXTERNAL_CREDS", e.message); });
    if (c.integration_id !== open.card.id) await this.db.ad_campaigns.update({ where: { id: c.id }, data: { integration_id: open.card.id } });
    return open;
  }

  private async lock<T>(key: string, work: () => Promise<T>): Promise<T> {
    const done = await this.cache.withLock(key, WORK_SECONDS, async () => ({ value: await work() }));
    if (!done) throw busy("UPDATE_IN_PROGRESS");
    return done.value;
  }

  /** Meta's answer decides. When it refuses, nothing here says otherwise. */
  private async set(c: AdCampaign, ids: (string | null)[], status: "ACTIVE" | "PAUSED", otherwise: string): Promise<void> {
    const live = ids.filter((id): id is string => id !== null);
    if (!live.length) return;
    const token = await this.meta.tokenOf(c);
    if (!token) throw refuse("MISSING_EXTERNAL_CREDS", "Connect a Meta account first.");
    for (const id of live) await this.network.setStatus(token, id, status).catch((e) => { throw refuse("META_STATUS_FAILED", reasonOf(e) || otherwise); });
  }

  private async fail(id: string, error: string): Promise<void> {
    await this.db.ad_campaigns.update({ where: { id }, data: { error } });
  }

  private async refused(id: string, code: string, e: unknown, extra: Record<string, unknown> = {}) {
    await this.fail(id, reasonOf(e));
    return refuse(code, reasonOf(e), { campaign_id: id, ...extra });
  }

  /** The first numbers come at once, not at the next full hour. */
  private soon = (id: string): Promise<void> => this.events.later("ads-results", { id });
}

const stamps = (when: { start_time?: Date; end_time?: Date }): Record<string, string> => Object.fromEntries(Object.entries(when).filter(([, d]) => d).map(([k, d]) => [k, (d as Date).toISOString()]));
