import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import type { marketing_campaigns, marketing_reports, Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { MinRole, Public } from "../auth/context";
import { Actor, addDays, DAY, FACTS, LANGUAGE, Me, parseDay, settingsOf, today } from "../business/support";
import { cuid, randomString, sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { cut, found, invalid, literal, pageOf, paginated, parse } from "../common/http";
import { Cache } from "../common/redis";
import { UpkeepService } from "../insights/upkeep.service";
import { publicIntegration } from "../integrations/integrations.service";
import { platformOf } from "./content/platforms";
import { MarketingNumbers } from "./numbers.service";
import { ReportsService } from "./reports.service";

const STATES = ["DRAFT", "QUEUE", "PUBLISHED", "ERROR"];
const ORDER: Record<string, Prisma.postsOrderByWithRelationInput> = {
  newest: { created_at: "desc" }, oldest: { created_at: "asc" }, published: { published_at: { sort: "desc", nulls: "last" } },
  reach: { metric: { reach: "desc" } }, likes: { metric: { likes: "desc" } }, comments: { metric: { comments: "desc" } },
};
const MEASURED = ["reach", "likes", "comments"];
const language = z.enum(["ar", "en"]).default("ar");
const day = z.string("Choose a date.").refine((v) => parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
/** Programs that open every link they are sent. */
const ROBOT = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|telegram|curl|wget|python|headless/i;

@Controller("api/marketing")
export class MarketingController {
  constructor(private readonly db: Db, private readonly numbers: MarketingNumbers, private readonly reports: ReportsService, private readonly ai: AiService, private readonly cache: Cache, private readonly upkeep: UpkeepService) {}

  @Get("overview")
  async overview(@Me() me: Actor, @Query("days") asked?: string) {
    const days = [7, 14, 30, 90].includes(Number(asked)) ? Number(asked) : 30;
    const [period, attention, board] = await Promise.all([this.numbers.period(me.org.id, addDays(today(), 1 - days), today()), this.numbers.attention(me.org.id), this.numbers.board(me.org.id)]);
    return { ...period, ...attention, ...board };
  }

  /** Every post of the workspace, whatever became of it. */
  @Get("content")
  async content(@Me() me: Actor, @Query() query: Record<string, unknown>) {
    const [q, state, channel, campaign, sort] = ["q", "state", "channel", "campaign", "sort"].map((k) => text(query[k]));
    // Drafts and scheduled posts have no numbers to be ordered by.
    const byNumbers = MEASURED.includes(sort) && (!state || state === "PUBLISHED");
    const [from, to] = [parseDay(text(query.from)), parseDay(text(query.to))];
    const where: Prisma.postsWhereInput = {
      organization_id: me.org.id,
      ...(STATES.includes(state) ? { state } : {}),
      ...(channel === "none" ? { integration_id: null } : channel ? { integration_id: channel } : {}),
      ...(campaign === "none" ? { campaign_id: null } : campaign ? { campaign_id: campaign } : {}),
      ...(q ? { OR: ["content", "topic"].map((k) => ({ [k]: { contains: literal(cut(q.trim(), 100)), mode: "insensitive" as const } })) } : {}),
      ...(from || to ? { published_at: { ...(from ? { gte: from } : {}), ...(to ? { lt: addDays(to, 1) } : {}) } } : {}),
      // A post without numbers cannot be placed among those that have them.
      ...(byNumbers ? { metric: { isNot: null } } : {}),
    };
    const page = pageOf(query.page);
    const [rows, total, states] = await Promise.all([
      this.db.posts.findMany({ where, orderBy: [(MEASURED.includes(sort) && !byNumbers ? null : ORDER[sort]) ?? ORDER.newest, { id: "asc" }], skip: (page - 1) * 24, take: 24, include: { integration: true, metric: true } }),
      this.db.posts.count({ where }),
      this.db.posts.groupBy({ by: ["state"], where: { organization_id: me.org.id }, _count: { _all: true } }),
    ]);
    const data = rows.map(({ integration, settings: _s, ...post }) => ({ ...post, integration: integration && !integration.deleted_at ? publicIntegration(integration) : null }));
    return { ...paginated(data, page, 24, total), states: Object.fromEntries(states.map((s) => [s.state, s._count._all])) };
  }

  @Post("content/bulk")
  @HttpCode(200)
  async bulk(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ ids: z.array(z.string().max(64)).min(1, "Choose at least one post.").max(200), action: z.enum(["delete", "draft", "campaign"]), campaign_id: z.string().max(64).nullish() }), body);
    const where: Prisma.postsWhereInput = { id: { in: data.ids }, organization_id: me.org.id, deleted_at: null };
    if (data.action === "campaign") {
      if (data.campaign_id) await this.campaign(data.campaign_id, me);
      return this.db.posts.updateMany({ where, data: { campaign_id: data.campaign_id ?? null } });
    }
    if (data.action === "draft") return this.db.posts.updateMany({ where: { ...where, state: { in: ["QUEUE", "ERROR"] } }, data: { state: "DRAFT", error: null } });
    return this.db.posts.updateMany({ where, data: { deleted_at: new Date() } });
  }

  /** The same post again as a draft, for its own channel or for others. */
  @Post("content/:id/copy")
  async copy(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { integration_ids } = parse(z.object({ integration_ids: z.array(z.string().max(64)).max(30).nullish() }), body);
    const post = found(await this.db.posts.findFirst({ where: { id, organization_id: me.org.id } }));
    const wanted = integration_ids?.length ? [...new Set(integration_ids)] : [post.integration_id];
    const own = await this.db.integrations.findMany({ where: { id: { in: wanted.filter((w): w is string => Boolean(w)) }, organization_id: me.org.id }, select: { id: true, identifier: true } });
    if (integration_ids?.length && own.length !== wanted.length) throw invalid({ integration_ids: "The selected item does not exist." });
    const targets = own.length ? own.map((o) => ({ id: o.id, platform: platformOf(o.identifier) })) : [{ id: null, platform: post.platform }];
    const json = (value: Prisma.JsonValue) => (value as Prisma.InputJsonValue | null) ?? undefined;
    await this.db.posts.createMany({
      data: targets.map((t) => ({
        id: cuid(), organization_id: me.org.id, integration_id: t.id, platform: t.platform, content: post.content, image: json(post.image), campaign_id: post.campaign_id, source: "copy",
        post_type: post.post_type, topic: post.topic, hashtags: json(post.hashtags), cta: post.cta, slides: json(post.slides), prompt_id: post.prompt_id, prompt_version: post.prompt_version, pillar_id: post.pillar_id, lineage: json(post.lineage),
      })),
    });
    return { created: targets.length };
  }

  /** Asks the network for the numbers of one post now, instead of tonight. */
  @Post("content/:id/numbers")
  @HttpCode(200)
  async refresh(@Param("id") id: string, @Me() me: Actor) {
    found(await this.db.posts.findFirst({ where: { id, organization_id: me.org.id, state: "PUBLISHED" } }));
    // Networks count these requests against the workspace.
    if (await this.cache.add(`post-numbers:${id}`, 1, 300)) await this.upkeep.postMetric(id);
    return { metric: await this.db.post_metrics.findUnique({ where: { post_id: id } }) };
  }

  /* ── Campaigns ──────────────────────────────────────────────────────── */

  @Get("campaigns")
  async campaigns(@Me() me: Actor) {
    const rows = await this.db.marketing_campaigns.findMany({ where: { organization_id: me.org.id }, orderBy: [{ status: "asc" }, { created_at: "desc" }], take: 200 });
    const { currency } = await settingsOf(this.db, me.org.id);
    return { currency, campaigns: await Promise.all(rows.map(async (c) => ({ ...c, ...(await this.results(c)) }))) };
  }

  @Get("campaigns/:id")
  async one(@Param("id") id: string, @Me() me: Actor) {
    const campaign = await this.campaign(id, me);
    const own = { organization_id: me.org.id };
    const [{ currency }, results, posts, ads, emails, contacts] = await Promise.all([
      settingsOf(this.db, me.org.id), this.results(campaign),
      this.db.posts.findMany({ where: { ...own, campaign_id: id }, orderBy: { created_at: "desc" }, take: 100, select: { id: true, content: true, state: true, published_at: true, release_url: true, metric: true, integration: { select: { name: true, identifier: true } } } }),
      this.db.ad_campaigns.findMany({ where: { ...own, OR: [{ campaign_id: id }, { campaign_id: null }] }, orderBy: { created_at: "desc" }, take: 100, select: { id: true, name: true, provider: true, status: true, effective_status: true, campaign_id: true } }),
      this.db.email_campaigns.findMany({ where: { ...own, campaign_id: id }, orderBy: { created_at: "desc" }, take: 50, select: { id: true, name: true, status: true, finished_at: true } }),
      this.db.crm_contacts.findMany({ where: { ...own, campaign_id: id }, orderBy: { created_at: "desc" }, take: 50, select: { id: true, name: true, status: true, created_at: true } }),
    ]);
    return { ...campaign, ...results, currency, posts, ads, emails, contacts };
  }

  /** The ads of a campaign are exactly these. */
  @Put("campaigns/:id/ads")
  async ads(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { ids } = parse(z.object({ ids: z.array(z.string().max(64)).max(200) }), body);
    await this.campaign(id, me);
    const own = { organization_id: me.org.id, deleted_at: null };
    await this.db.$transaction([
      this.db.ad_campaigns.updateMany({ where: { ...own, campaign_id: id, id: { notIn: ids } }, data: { campaign_id: null } }),
      this.db.ad_campaigns.updateMany({ where: { ...own, id: { in: ids } }, data: { campaign_id: id } }),
    ]);
    return { ok: true };
  }

  private async results(c: marketing_campaigns) {
    const own = { organization_id: c.organization_id, campaign_id: c.id };
    const [numbers, planned, ads, sent, clicked, contacts] = await Promise.all([
      this.numbers.posts(own),
      this.db.posts.count({ where: { ...own, state: { in: ["DRAFT", "QUEUE"] } } }),
      this.db.ad_campaigns.count({ where: own }),
      this.db.email_sends.count({ where: { organization_id: c.organization_id, status: "sent", email_id: { in: await this.emailIds(c) } } }),
      this.db.email_sends.count({ where: { organization_id: c.organization_id, clicked_at: { not: null }, email_id: { in: await this.emailIds(c) } } }),
      this.db.crm_contacts.findMany({ where: own, take: 5000, select: { id: true } }),
    ]);
    const { _sum, _count } = await this.db.crm_deals.aggregate({ where: { organization_id: c.organization_id, origin: "manual", stage: "won", contact_id: { in: contacts.map((x) => x.id) } }, _sum: { value: true }, _count: { _all: true } });
    const won = Number(_sum.value ?? 0);
    const reached: Record<string, number> = { awareness: numbers.reach, engagement: numbers.engagement, traffic: c.visits, leads: contacts.length, sales: won };
    return { numbers, planned, ads_count: ads, emails_sent: sent, emails_clicked: clicked, leads: contacts.length, won, won_deals: _count._all, reached: reached[c.goal] ?? 0 };
  }

  private async emailIds(c: marketing_campaigns): Promise<string[]> {
    return (await this.db.email_campaigns.findMany({ where: { organization_id: c.organization_id, campaign_id: c.id }, select: { id: true } })).map((e) => e.id);
  }

  private async campaign(id: string, me: Actor): Promise<marketing_campaigns> {
    return found(await this.db.marketing_campaigns.findFirst({ where: { id, organization_id: me.org.id } }));
  }

  /* ── Reports ────────────────────────────────────────────────────────── */

  @Post("reports")
  async report(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ from: day, to: day, title: z.string().max(255).nullish() }), body);
    if (data.to < data.from) throw invalid({ to: "The end date is before the start date." });
    if (data.to > addDays(today(), 1)) throw invalid({ to: "The report cannot end in the future." });
    if (data.to.getTime() - data.from.getTime() > 366 * DAY) throw invalid({ to: "A report covers one year at most." });
    return this.reports.create(me.org.id, data.from, data.to, { title: data.title, userId: me.user.id });
  }

  @Get("reports/schedule")
  async schedule(@Me() me: Actor) {
    return { every: (await settingsOf(this.db, me.org.id)).report_every };
  }

  @MinRole("ADMIN")
  @Put("reports/schedule")
  async setSchedule(@Body() body: unknown, @Me() me: Actor) {
    const { every } = parse(z.object({ every: z.enum(["week", "month"]).nullable() }), body);
    await settingsOf(this.db, me.org.id);
    await this.db.business_settings.update({ where: { organization_id: me.org.id }, data: { report_every: every } });
    return { every };
  }

  @Post("reports/:id/share")
  @HttpCode(200)
  async share(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { on } = parse(z.object({ on: z.boolean() }), body);
    const report = await this.own(id, me);
    // Sharing again after stopping makes a new address, so the old one stays closed.
    return this.db.marketing_reports.update({ where: { id: report.id }, data: { slug: on ? (report.slug ?? randomString(24, "abcdefghijkmnpqrstuvwxyz23456789")) : null } });
  }

  /** Reads the numbers of the report and says what they mean. */
  @Post("reports/:id/summary")
  @HttpCode(200)
  async summary(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ language }), body);
    const report = await this.own(id, me);
    await limitAi(this.cache, me.user.id);
    const { days: _d, ...numbers } = report.data as Prisma.JsonObject;
    const summary = await this.ai.text(
      `You write the summary of a marketing report for the owner of the business. In 4 to 6 short sentences say what changed against the period before, what worked, and one or two things to do next. Say so when there are too few numbers to judge. "measured" is how many of the "posts" have numbers from their network: the rest are unknown, not zero, so when it is lower than "posts" say that some numbers are missing and do not call the results weak. ${FACTS} Write in ${LANGUAGE[data.language]}.`,
      JSON.stringify(numbers),
    );
    return this.db.marketing_reports.update({ where: { id }, data: { summary: cut(summary, 5000) } });
  }

  private async own(id: string, me: Actor): Promise<marketing_reports> {
    return found(await this.db.marketing_reports.findFirst({ where: { id, organization_id: me.org.id } }));
  }

  /* ── Public addresses ───────────────────────────────────────────────── */

  @Public()
  @Get("shared/:slug")
  async shared(@Param("slug") slug: string) {
    const report = found(await this.db.marketing_reports.findFirst({ where: { slug } }));
    const org = found(await this.db.organizations.findFirst({ where: { id: report.organization_id } }));
    // What was spent on ads stays inside the business.
    const { ads: _ads, ...data } = report.data as Prisma.JsonObject;
    return { title: report.title, from_day: report.from_day, to_day: report.to_day, data, summary: report.summary, business: org.name };
  }
}

/** The short address of a campaign: counts the visit and goes on to its page. */
@Controller("go")
export class CampaignLinkController {
  constructor(private readonly db: Db, private readonly cache: Cache) {}

  @Public()
  @Get(":code")
  async go(@Param("code") code: string, @Req() req: Request, @Res() res: Response) {
    const campaign = await this.db.marketing_campaigns.findFirst({ where: { code } });
    if (!campaign?.landing_url) return res.redirect("/");
    const visitor = sha256(`${req.ip}|${req.headers["user-agent"] ?? ""}`).slice(0, 24);
    if (!ROBOT.test(String(req.headers["user-agent"] ?? "")) && (await this.cache.add(`visit:${campaign.id}:${visitor}`, 1, 3600))) {
      await this.db.marketing_campaigns.update({ where: { id: campaign.id }, data: { visits: { increment: 1 } } });
    }
    const target = new URL(campaign.landing_url);
    if (!target.searchParams.has("utm_source")) target.searchParams.set("utm_source", "mayaos");
    target.searchParams.set("utm_campaign", campaign.code);
    res.setHeader("Cache-Control", "no-store");
    return res.redirect(target.toString());
  }
}
