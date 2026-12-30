import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { settingsOf, addDays, DAY, isoDay, round2, today } from "../business/support";
import { Db } from "../common/db";
import { cut } from "../common/http";
import { NON_ORGANIC } from "../integrations/integrations.service";

const METRICS = ["reach", "impressions", "likes", "comments", "shares", "clicks"] as const;
type Metrics = Record<(typeof METRICS)[number], number>;
export type Numbers = Metrics & { posts: number; measured: number; engagement: number };

const none = (): Numbers => ({ posts: 0, measured: 0, engagement: 0, reach: 0, impressions: 0, likes: 0, comments: 0, shares: 0, clicks: 0 });
export const engagementOf = (m: Metrics): number => m.likes + m.comments + m.shares + m.clicks;

/** Adds one post, with or without numbers from its network. */
function add(sum: Numbers, metric: Metrics | null): Numbers {
  sum.posts++;
  if (!metric) return sum;
  sum.measured++;
  for (const key of METRICS) sum[key] += metric[key];
  sum.engagement += engagementOf(metric);
  return sum;
}

const MOST = 5000;
/** Fewer posts than this say nothing about the best time. */
const ENOUGH = 5;

/** What the stored posts and their numbers say about a period. Days are whole and both ends count. */
@Injectable()
export class MarketingNumbers {
  constructor(private readonly db: Db) {}

  async posts(where: Prisma.postsWhereInput): Promise<Numbers> {
    const rows = await this.db.posts.findMany({ where: { ...where, state: "PUBLISHED" }, take: MOST, select: { metric: true } });
    return rows.reduce((sum, r) => add(sum, r.metric), none());
  }

  async period(organizationId: string, from: Date, to: Date) {
    const { timezone } = await settingsOf(this.db, organizationId);
    const length = Math.round((to.getTime() - from.getTime()) / DAY) + 1;
    const rows = await this.db.posts.findMany({
      where: { organization_id: organizationId, state: "PUBLISHED", published_at: { gte: from, lt: addDays(to, 1) } }, orderBy: { published_at: "desc" }, take: MOST,
      select: { id: true, content: true, published_at: true, release_url: true, image: true, metric: true, integration: { select: { id: true, name: true, identifier: true } } },
    });
    const totals = none();
    const channels = new Map<string, Numbers & { id: string; name: string; identifier: string }>();
    const slots = new Map<string, { weekday: number; hour: number; posts: number; engagement: number }>();
    const days = new Map<string, Record<"posts" | "engagement" | "reach" | "clicks", number>>(Array.from({ length: Math.min(length, 400) }, (_, i) => [isoDay(addDays(from, i)), { posts: 0, engagement: 0, reach: 0, clicks: 0 }]));
    const classes: Record<string, number> = { leading: 0, promising: 0, bubble: 0, low: 0 };
    const clock = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, weekday: "short", hour: "2-digit", hourCycle: "h23" });
    for (const post of rows) {
      add(totals, post.metric);
      const day = days.get(isoDay(post.published_at!));
      if (day) {
        day.posts++;
        day.engagement += post.metric ? engagementOf(post.metric) : 0;
        day.reach += post.metric?.reach ?? 0;
        day.clicks += post.metric?.clicks ?? 0;
      }
      const verdict = post.metric?.classification;
      if (verdict && Object.hasOwn(classes, verdict)) classes[verdict]++;
      if (post.integration) {
        const { id } = post.integration;
        if (!channels.has(id)) channels.set(id, { ...post.integration, ...none() });
        add(channels.get(id)!, post.metric);
      }
      if (post.metric) {
        const parts = Object.fromEntries(clock.formatToParts(post.published_at!).map((p) => [p.type, p.value]));
        const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
        const hour = Math.floor(Number(parts.hour) / 3) * 3;
        const slot = slots.get(`${weekday}-${hour}`) ?? { weekday, hour, posts: 0, engagement: 0 };
        slots.set(`${weekday}-${hour}`, { ...slot, posts: slot.posts + 1, engagement: slot.engagement + engagementOf(post.metric) });
      }
    }
    return {
      from: isoDay(from), to: isoDay(to), totals, classes,
      before: await this.posts({ organization_id: organizationId, published_at: { gte: addDays(from, -length), lt: from } }),
      channels: [...channels.values()].sort((a, b) => b.engagement - a.engagement || b.posts - a.posts),
      days: [...days].map(([day, v]) => ({ day, ...v })),
      top: rows.filter((r) => r.metric && engagementOf(r.metric) > 0).sort((a, b) => engagementOf(b.metric!) - engagementOf(a.metric!)).slice(0, 10).map((r) => ({
        id: r.id, content: cut(r.content ?? "", 280), published_at: r.published_at, url: r.release_url, channel: r.integration?.name ?? null, identifier: r.integration?.identifier ?? null,
        reach: r.metric!.reach, engagement: engagementOf(r.metric!), classification: r.metric!.classification, score: r.metric!.score === null ? null : Number(r.metric!.score),
      })),
      best_times: totals.measured < ENOUGH ? [] : [...slots.values()].filter((s) => s.engagement > 0).map((s) => ({ ...s, average: round2(s.engagement / s.posts) })).sort((a, b) => b.average - a.average).slice(0, 3),
      followers: await this.followers(organizationId, from, to),
      timezone,
    };
  }

  /** The first and last count seen in the period, one row for each account. */
  private async followers(organizationId: string, from: Date, to: Date) {
    const rows = await this.db.page_metrics.findMany({ where: { organization_id: organizationId, date: { gte: from, lte: to }, followers: { gt: 0 } }, orderBy: { date: "asc" }, take: MOST, select: { account_key: true, integration_id: true, followers: true } });
    const accounts = new Map<string, { integration_id: string; first: number; last: number }>();
    for (const r of rows) {
      const key = r.account_key ?? r.integration_id;
      const count = Number(r.followers);
      const seen = accounts.get(key);
      accounts.set(key, { integration_id: r.integration_id, first: seen?.first ?? count, last: count });
    }
    const cards = await this.db.integrations.findMany({ where: { id: { in: [...accounts.values()].map((a) => a.integration_id) } }, select: { id: true, name: true, identifier: true } });
    return [...accounts.values()].flatMap((a) => {
      const card = cards.find((c) => c.id === a.integration_id);
      return card ? [{ name: card.name, identifier: card.identifier.replace("_page_insights", ""), now: a.last, change: a.last - a.first }] : [];
    }).sort((a, b) => b.now - a.now);
  }

  /** What is on its way, which ads reach the most people, and what happened last. */
  async board(organizationId: string) {
    const own = { organization_id: organizationId };
    const [states, campaigns, posts, emails] = await Promise.all([
      this.db.posts.groupBy({ by: ["state"], where: { ...own, deleted_at: null }, _count: { _all: true } }),
      this.db.ad_campaigns.findMany({ where: { ...own, archived_at: null }, orderBy: { created_at: "desc" }, take: 200, include: { ad_sets: { where: { deleted_at: null }, select: { ads: { where: { deleted_at: null }, select: { metrics: true } } } } } }),
      this.db.posts.findMany({ where: own, orderBy: { updated_at: "desc" }, take: 30, select: { id: true, state: true, topic: true, content: true, updated_at: true, published_at: true } }),
      this.db.email_campaigns.findMany({ where: { ...own, status: "sent" }, orderBy: { finished_at: "desc" }, take: 10, select: { id: true, name: true, finished_at: true } }),
    ]);
    const running = campaigns.filter((c) => c.status === "ACTIVE");
    const ads = campaigns.map((c) => {
      const sum = { reach: 0, impressions: 0, clicks: 0, spend: 0 };
      for (const ad of c.ad_sets.flatMap((s) => s.ads)) for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += Number((ad.metrics as Record<string, unknown> | null)?.[key] ?? 0) || 0;
      return { id: c.id, name: c.name, status: c.status, currency: c.currency, ...sum, ctr: sum.impressions ? round2((sum.clicks / sum.impressions) * 100) : 0 };
    });
    const name = (p: { topic: string | null; content: string | null }) => cut(p.topic ?? p.content ?? "", 120);
    const activity = [
      ...posts.map((p) => ({ id: p.id, kind: `post_${p.state.toLowerCase()}`, name: name(p), at: (p.state === "PUBLISHED" ? p.published_at : null) ?? p.updated_at, url: `/posts/${p.id}` })),
      ...campaigns.slice(0, 10).map((c) => ({ id: c.id, kind: "ads", name: c.name, at: c.launched_at ?? c.created_at, url: "/marketing#ads" })),
      ...emails.map((e) => ({ id: e.id, kind: "email", name: e.name, at: e.finished_at, url: "/marketing#email" })),
    ];
    return {
      pipeline: Object.fromEntries(["DRAFT", "QUEUE", "PUBLISHED", "ERROR"].map((s) => [s, states.find((x) => x.state === s)?._count._all ?? 0])), ads_running: running.length,
      ads: ads.filter((a) => a.reach > 0).sort((a, b) => b.reach - a.reach).slice(0, 5), activity: activity.filter((a) => a.at).sort((a, b) => b.at!.getTime() - a.at!.getTime()).slice(0, 30),
    };
  }

  /** What someone should look at now. Each has a count above zero. */
  async attention(organizationId: string) {
    const own = { organization_id: organizationId };
    const now = new Date();
    const week = addDays(now, 7);
    const [failed, drafts, disabled, channels, queued, ending, handovers] = await Promise.all([
      this.db.posts.count({ where: { ...own, state: "ERROR", updated_at: { gte: addDays(now, -30) } } }),
      this.db.posts.count({ where: { ...own, state: "DRAFT", updated_at: { lt: addDays(now, -7) } } }),
      this.db.integrations.count({ where: { ...own, disabled: true } }),
      this.db.integrations.count({ where: { ...own, disabled: false, identifier: { notIn: NON_ORGANIC } } }),
      this.db.posts.findMany({ where: { ...own, state: "QUEUE", published_at: { gte: now, lt: week } }, orderBy: { published_at: "asc" }, take: 100, select: { id: true, content: true, published_at: true, integration: { select: { name: true, identifier: true } } } }),
      this.db.marketing_campaigns.count({ where: { ...own, status: "active", ends_on: { gte: today(), lte: addDays(today(), 3) } } }),
      this.db.conversations.count({ where: { ...own, ai_handover: { not: null } } }),
    ]);
    const rows = [
      { key: "failed", count: failed, url: "/marketing#content?state=ERROR" },
      { key: "disabled", count: disabled, url: "/integrations" },
      { key: "handovers", count: handovers, url: "/inbox" },
      { key: "ending", count: ending, url: "/marketing#campaigns" },
      { key: "drafts", count: drafts, url: "/marketing#content?state=DRAFT" },
      { key: "quiet", count: channels > 0 && queued.length === 0 ? 1 : 0, url: "/marketing#compose" },
      { key: "no_channels", count: channels === 0 ? 1 : 0, url: "/integrations" },
    ];
    return { attention: rows.filter((r) => r.count > 0), next: queued.slice(0, 5).map((p) => ({ ...p, content: cut(p.content ?? "", 200) })), queued: queued.length };
  }
}
