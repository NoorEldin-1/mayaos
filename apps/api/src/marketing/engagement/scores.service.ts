import { Injectable, Logger } from "@nestjs/common";
import { type integrations, type posts, Prisma } from "@prisma/client";
import { ActionRegistry } from "../../business/actions/registry";
import { Events } from "../../business/events";
import { WorkspacePrompts } from "../../business/onboarding/prompts.service";
import { DAY, round2 } from "../../business/support";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { PageInsightsService } from "../../insights/page-insights.service";
import type { PostMetrics } from "../../integrations/provider";
import { platformOf } from "../content/platforms";
import { type Judged, lessons, type Score, scoreOf } from "./rules";

const WINDOW = 30;
const MONTH = 30 * 86_400;
const NAMES: Record<string, string> = { facebook: "Facebook", instagram: "Instagram" };
type Post = Pick<posts, "id" | "organization_id" | "platform" | "topic" | "content">;

/** Judges every post against what its own account usually gets, and lets the library learn from the ones that did well. */
@Injectable()
export class PostScores {
  private readonly log = new Logger("post-scores");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly events: Events, private readonly registry: ActionRegistry, private readonly insights: PageInsightsService, private readonly prompts: WorkspacePrompts) {}

  async usual(organizationId: string, card: integrations) {
    const row = await this.db.account_averages.findUnique({ where: { organization_id_account_key: { organization_id: organizationId, account_key: this.insights.accountKey(card) } } });
    return { reach: Number(row?.avg_reach ?? 0), points: Number(row?.avg_points ?? 0), calculated_at: row?.calculated_at ?? null, posts: row?.posts_count ?? 0 };
  }

  /** Keeps the numbers a network gave, judged, and tells when a post got more reactions. */
  async write(post: Post, card: integrations, metrics: PostMetrics): Promise<Score> {
    const platform = platformOf(card.identifier) ?? card.identifier;
    const usual = await this.usual(card.organization_id, card);
    const before = await this.db.post_metrics.findUnique({ where: { post_id: post.id }, select: { likes: true, reach: true, comments: true, shares: true, saves: true } });
    const judged = scoreOf(platform, { ...before, ...metrics }, usual.reach, usual.points);
    const data = { ...metrics, ...judged, integration_id: card.id, scored_at: new Date(), fetched_at: new Date() };
    await this.db.post_metrics.upsert({ where: { post_id: post.id }, create: { ...data, post_id: post.id }, update: data });
    if (before && NAMES[platform]) await this.rise(post, platform, before.likes, metrics.likes ?? before.likes);
    return judged;
  }

  /** The first reading is no news, and each new total is told once. */
  private async rise(post: Post, platform: string, before: number, now: number): Promise<void> {
    if (now <= before || !post.organization_id) return;
    if (!(await this.cache.add(`told:${post.organization_id}:reaction-total:${post.id}:${now}`, 1, MONTH))) return;
    const name = cut((post.topic || post.content || "").replace(/\s+/g, " ").trim(), 60);
    const more = now - before;
    await this.events.tellAdmins(post.organization_id, "engagement_reaction", `${more} new ${more === 1 ? "reaction" : "reactions"} on ${name ? `“${name}”` : `your ${NAMES[platform]} post`}`, "/marketing#timeline");
  }

  /** Every week: what a post of each account usually got in the last thirty days. */
  async averages(): Promise<void> {
    const rows = await this.recent({});
    const accounts = new Map<string, { organization_id: string; account_key: string; platform: string; reach: number; points: number; count: number }>();
    for (const { metric, integration } of rows) {
      if (!metric || !integration) continue;
      const account_key = this.insights.accountKey(integration);
      const id = `${integration.organization_id}|${account_key}`;
      const sum = accounts.get(id) ?? { organization_id: integration.organization_id, account_key, platform: platformOf(integration.identifier) ?? integration.identifier, reach: 0, points: 0, count: 0 };
      accounts.set(id, { ...sum, reach: sum.reach + metric.reach, points: sum.points + metric.points, count: sum.count + 1 });
    }
    for (const { organization_id, account_key, platform, reach, points, count } of accounts.values()) {
      const data = { platform, avg_reach: round2(reach / count), avg_points: round2(points / count), posts_count: count, calculated_at: new Date() };
      await this.db.account_averages.upsert({ where: { organization_id_account_key: { organization_id, account_key } }, create: { organization_id, account_key, ...data }, update: data });
    }
  }

  /** Every week, without asking the AI anything: what the best posts share becomes the usual way of making the next ones. */
  async evolve(): Promise<void> {
    const orgs = new Map<string, Judged[]>();
    for (const { metric, integration, ...post } of await this.recent({ classification: { not: null } })) {
      const org = post.organization_id;
      if (!org || !metric?.classification) continue;
      const platform = post.platform ?? (integration ? platformOf(integration.identifier) : null) ?? "";
      orgs.set(org, [...(orgs.get(org) ?? []), { platform, classification: metric.classification, made: (post.lineage ?? {}) as Record<string, unknown> }]);
    }
    for (const [org, judged] of orgs) await this.learn(org, judged).catch((e: Error) => this.log.error(`${org}: ${e.message}`));
  }

  private async learn(org: string, judged: Judged[]): Promise<void> {
    if (!(await this.registry.enabled(org, "marketing"))) return;
    const active = await this.prompts.active(org);
    if (!active || !lessons(judged, active)) return;
    await this.prompts.write(org, (current) => ({ ...(current ?? active), ...(lessons(judged, current ?? active) ?? {}) }), "weekly_evolution");
  }

  private recent(metric: Prisma.post_metricsWhereInput) {
    return this.db.posts.findMany({
      where: { state: "PUBLISHED", integration_id: { not: null }, metric: { ...metric, scored_at: { gte: new Date(Date.now() - WINDOW * DAY) } } }, include: { metric: true, integration: true }, take: 50_000,
    });
  }
}
