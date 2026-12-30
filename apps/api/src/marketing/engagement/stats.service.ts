import { Injectable, Logger } from "@nestjs/common";
import type { post_metrics, Prisma } from "@prisma/client";
import { ActionRegistry, refuse } from "../../business/actions/registry";
import { DAY } from "../../business/support";
import { Db } from "../../common/db";
import { eachOf } from "../../common/each";
import { ApiError } from "../../common/http";
import { UpkeepService } from "../../insights/upkeep.service";
import { IntegrationsService } from "../../integrations/integrations.service";
import type { PostMetrics } from "../../integrations/provider";
import { Engagement } from "../../messaging/engagement.service";
import { Channels } from "../content/channels.service";
import { platformOf } from "../content/platforms";
import { PageDesk } from "./page.service";
import { CLASSES, scoreOf } from "./rules";
import { PostScores } from "./scores.service";

const META = ["facebook", "instagram"];
const LIVE = 25;
const STORED = 50;
const EVERY_HOUR = 100;
const FRESH = 3 * 3_600_000;

export interface Supplied { post_id?: string | null; platform?: string | null; reach?: number | null; reactions?: number | null; comments?: number | null; shares?: number | null; saves?: number | null; impressions?: number | null; clicks?: number | null; video_views?: number | null }
interface Base { page_id: string; avg_reach: number; avg_tep: number; has_baseline: boolean }
interface Synced { status: string; platform: string; page_id: string; synced: number; counts: Record<string, number>; note?: string }
export interface StatsAsk {
  scope: "account" | "posts" | "both"; platform?: string | null; integration_id?: string | null; days?: number | null; since?: Date | null; until?: Date | null; posts?: Supplied[] | null; write_scores?: boolean | null; live?: boolean | null; post_ids?: string[] | null;
}

/** How the posts and the pages are doing, read from the networks or from what is kept here. */
@Injectable()
export class PostStats {
  private readonly log = new Logger("post-stats");

  constructor(
    private readonly db: Db, private readonly registry: ActionRegistry, private readonly channels: Channels, private readonly store: IntegrationsService, private readonly upkeep: UpkeepService, private readonly scores: PostScores, private readonly desk: PageDesk,
    private readonly news: Engagement,
  ) {}

  async stats(org: string, ask: StatsAsk) {
    const account = ask.scope === "posts" ? null : await this.account(org, ask).catch((e: Error) => {
      // Asked for both, the posts are still worth showing when the page cannot be read.
      if (ask.scope === "account") throw e;
      const { reason_code } = (e instanceof ApiError ? e.getResponse() : {}) as { reason_code?: string };
      return { status: "error", reason_code: reason_code ?? "INSIGHTS_UNAVAILABLE", message: e.message };
    });
    if (ask.scope === "account") return { ...account, scope: "account" };
    const posts = await this.posts(org, ask);
    return { ...posts, scope: ask.scope, ...(account ? { account } : {}) };
  }

  private account(org: string, { platform, integration_id, days, since, until }: StatsAsk) {
    const span = since ? Math.ceil(((until ?? new Date()).getTime() - since.getTime()) / DAY) : (days ?? 28);
    return this.desk.insights(org, platform?.toLowerCase() || "facebook", Math.min(90, Math.max(1, span)), integration_id);
  }

  private async posts(org: string, ask: StatsAsk) {
    if (ask.posts?.length) return this.judge(org, ask.posts, ask);
    let synced: Synced | null = null;
    let sync_error: string | null = null;
    let refs: string[] | null = null;
    const live = ask.live === true || Boolean(ask.post_ids?.length);
    const platform = ask.platform?.toLowerCase() || (live ? "facebook" : null);
    if (live) {
      refs = ask.post_ids?.length ? ask.post_ids : await this.newest(org, platform!, LIVE);
      // What is kept here is shown even when the network does not answer.
      try { synced = refs.length ? await this.sync(org, platform!, refs, ask.integration_id) : null; } catch (e) { sync_error = (e as Error).message; }
    }
    const rows = await this.db.posts.findMany({
      where: {
        organization_id: org, state: "PUBLISHED", ...(refs ? { OR: [{ id: { in: refs } }, { release_id: { in: refs } }] } : { AND: [platform ? this.on(platform) : {}, ask.integration_id ? { integration_id: ask.integration_id } : {}] }),
        metric: { scored_at: { not: null, ...(!refs && ask.since ? { gte: ask.since } : {}), ...(!refs && ask.until ? { lte: ask.until } : {}) } },
      },
      orderBy: { metric: { scored_at: { sort: "desc", nulls: "last" } } }, take: refs ? LIVE * 4 : STORED, include: { metric: true, integration: { select: { identifier: true } } },
    });
    const posts = rows.map((p) => shown(p.metric!, { post_id: p.id, external_post_id: p.release_id, platform: p.platform ?? (p.integration ? platformOf(p.integration.identifier) : null), topic: p.topic ?? p.content?.slice(0, 80) ?? null }));
    return { status: "ok", ...(await this.base(org, platform, ask.integration_id)), posts, counts: countOf(posts), scores_written: synced?.synced ?? 0, ...(live ? { synced: synced?.synced ?? 0, sync_error } : {}) };
  }

  /** Numbers somebody brings along are judged the same way, and kept only when they ask for it. */
  private async judge(org: string, supplied: Supplied[], ask: StatsAsk) {
    const usual = new Map<string, Base>();
    let written = 0;
    const posts = [];
    for (const s of supplied) {
      const platform = s.platform?.toLowerCase() || "instagram";
      if (!usual.has(platform)) usual.set(platform, await this.base(org, platform, ask.integration_id));
      const base = usual.get(platform)!;
      const metrics: PostMetrics = { reach: whole(s.reach), likes: whole(s.reactions), comments: whole(s.comments), shares: whole(s.shares), saves: whole(s.saves), impressions: whole(s.impressions), clicks: whole(s.clicks), video_views: whole(s.video_views) };
      const judged = scoreOf(platform, metrics, base.avg_reach, base.avg_tep);
      const row = ask.write_scores && s.post_id ? await this.db.posts.findFirst({ where: { organization_id: org, OR: [{ id: s.post_id }, { release_id: s.post_id }] }, select: { id: true } }) : null;
      if (row) {
        const data = { ...metrics, ...judged, scored_at: new Date() };
        await this.db.post_metrics.upsert({ where: { post_id: row.id }, create: { ...data, post_id: row.id }, update: data });
        written++;
      }
      posts.push(shown({ ...metrics, ...judged }, { post_id: s.post_id ?? null, external_post_id: null, platform, topic: null }));
    }
    const [first] = usual.values();
    return { status: "ok", ...first, posts, counts: countOf(posts), scores_written: written };
  }

  private async base(org: string, platform: string | null, cardId?: string | null): Promise<Base> {
    const card = platform ? (await this.channels.cards(org)).filter((c) => platformOf(c.identifier) === platform).sort((a, b) => Number(b.id === cardId) - Number(a.id === cardId))[0] : null;
    const usual = card ? await this.scores.usual(org, card) : { reach: 0, points: 0 };
    return { page_id: card?.id ?? "default", avg_reach: usual.reach, avg_tep: usual.points, has_baseline: usual.reach > 0 && usual.points > 0 };
  }

  /** Reads the numbers of these posts from their network now. */
  async sync(org: string, platform: string, refs: string[], cardId?: string | null): Promise<Synced> {
    const card = await this.channels.cardFor(org, platform, cardId);
    if (!card) throw refuse("MISSING_EXTERNAL_CREDS", `Connect ${platform.charAt(0).toUpperCase()}${platform.slice(1)} in Integrations first.`, { platform });
    if (!refs.length) return { status: "ok", platform, page_id: card, synced: 0, counts: countOf([]), note: "no_post_ids" };
    const rows = await this.db.posts.findMany({ where: { organization_id: org, state: "PUBLISHED", release_id: { not: null }, AND: [{ OR: [{ id: { in: refs } }, { release_id: { in: refs } }] }, this.on(platform)] }, take: EVERY_HOUR, select: { id: true } });
    const read: { classification: string | null }[] = [];
    for (const { id } of rows) { const judged = await this.upkeep.postMetric(id); if (judged) read.push(judged); }
    return { status: "ok", platform, page_id: card, synced: read.length, counts: countOf(read) };
  }

  /** Every hour: the newest posts of Facebook and Instagram. The rest are read at night. */
  async hourly(): Promise<void> {
    await eachOf(await this.watched(), this.log, (c) => c.id, async (card) => {
      const rows = await this.db.posts.findMany({ where: { integration_id: card.id, state: "PUBLISHED", release_id: { not: null }, published_at: { gte: new Date(Date.now() - 30 * DAY) } }, orderBy: { published_at: "desc" }, take: EVERY_HOUR, select: { id: true } });
      for (const { id } of rows) await this.upkeep.postMetric(id);
    });
  }

  /** Every five minutes: comments that Meta did not tell about by itself. The same comment is never told twice. */
  async poll(now = Date.now()): Promise<void> {
    const seen = new Set<string>();
    await eachOf(await this.watched(), this.log, (c) => c.id, async (card) => {
      const platform = platformOf(card.identifier) as "facebook" | "instagram";
      const open = this.store.open(card);
      const account = platform === "facebook" ? this.desk.identity(open)?.id : card.provider_identifier;
      if (!account) return;
      const rows = await this.db.posts.findMany({ where: { integration_id: card.id, state: "PUBLISHED", release_id: { not: null } }, orderBy: { published_at: "desc" }, take: STORED, select: { release_id: true } });
      for (const { release_id } of rows) {
        if (seen.has(`${platform}:${release_id}`)) continue;
        seen.add(`${platform}:${release_id}`);
        const comments = await this.desk.latest(open, release_id!).catch((e: Error) => { this.log.warn(`${release_id}: ${e.message}`); return []; });
        const changes = comments.filter((c) => { const at = Date.parse(String(c.created_time ?? c.timestamp ?? "")); return !Number.isNaN(at) && now - at <= FRESH; }).map((c) => platform === "facebook"
          ? { field: "feed", value: { item: "comment", verb: "add", comment_id: c.id, post_id: release_id, from: c.from, message: c.message } }
          : { field: "comments", value: { id: c.id, text: c.text, from: { id: c.from?.id, username: c.username ?? c.from?.username } } });
        if (changes.length) await this.news.capture(platform, account, changes);
      }
    });
  }

  /** The pages of the workspaces that use this section. */
  private async watched() {
    const cards = await this.db.integrations.findMany({ where: { identifier: { in: META }, disabled: false }, orderBy: { created_at: "asc" } });
    const open = new Map<string, boolean>();
    for (const { organization_id: org } of cards) if (!open.has(org)) open.set(org, await this.registry.enabled(org, "marketing"));
    return cards.filter((c) => open.get(c.organization_id));
  }

  private async newest(org: string, platform: string, take: number): Promise<string[]> {
    return (await this.db.posts.findMany({ where: { organization_id: org, state: "PUBLISHED", release_id: { not: null }, AND: [this.on(platform)] }, orderBy: { published_at: "desc" }, take, select: { id: true } })).map((p) => p.id);
  }

  /** Posts of the older composer only know their account. */
  private on(platform: string): Prisma.postsWhereInput {
    return { OR: [{ platform }, { platform: null, integration: { identifier: platform === "x" ? "twitter" : platform } }] };
  }
}

const whole = (n: number | null | undefined): number => Math.max(0, Math.min(2_000_000_000, Math.trunc(n ?? 0)));

function countOf(posts: { classification?: string | null }[]): Record<string, number> {
  const count = Object.fromEntries([...CLASSES, "unclassified"].map((c) => [c, 0])) as Record<string, number>;
  for (const { classification } of posts) count[classification && Object.hasOwn(count, classification) ? classification : "unclassified"]++;
  return count;
}

const digits = (n: unknown): number | null => (n === null || n === undefined ? null : Number(n));

function shown<T extends object>(m: Partial<Omit<post_metrics, "reach_index" | "engagement_index" | "score">> & { reach_index?: unknown; engagement_index?: unknown; score?: unknown }, post: T) {
  return {
    ...post, reach: m.reach ?? 0, reactions: m.likes ?? 0, comments: m.comments ?? 0, shares: m.shares ?? 0, saves: m.saves ?? 0, impressions: m.impressions ?? 0, clicks: m.clicks ?? 0, video_views: m.video_views ?? 0,
    tep: m.points ?? 0, ri: digits(m.reach_index), ei: digits(m.engagement_index), post_score: digits(m.score), classification: m.classification ?? null,
  };
}
