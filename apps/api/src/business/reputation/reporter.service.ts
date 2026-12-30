import { Injectable } from "@nestjs/common";
import { Db } from "../../common/db";
import { TeamReporter } from "../people/reporter.service";
import { addDays, isoDay, round2 } from "../support";

const OPEN = ["open", "in_progress", "pending", "escalated"];
const DONE = ["solved", "ai_solved", "closed"];
export const SCORES = ["overall", "trust", "satisfaction", "communication"] as const;

/** The numbers of the reputation section. No AI here. */
@Injectable()
export class ReputationReporter {
  constructor(private readonly db: Db, private readonly team: TeamReporter) {}

  /** `money` is for those who may see the finances; `days` looks at the latest opinions alone. */
  async overview(org: string, { money = false, days }: { money?: boolean; days?: number } = {}) {
    const [mentions, latest_score, support, finance, active_alerts] = await Promise.all([
      this.mentions(org, days), this.latest(org), this.support(org), money ? this.finance(org) : null, this.db.reputation_alerts.count({ where: { organization_id: org, status: "active" } }),
    ]);
    return { mentions, reputation_score: mentions.weighted_score, latest_score, support, ...(finance ? { finance } : {}), active_alerts };
  }

  /** What was not read yet has no mood, so it does not pull the score down. */
  async mentions(org: string, days?: number) {
    const where = { organization_id: org, ...(days ? { posted_at: { gte: addDays(new Date(), -days) } } : {}) };
    const [moods, tones, stars, pending] = await Promise.all([
      this.db.reputation_items.groupBy({ by: ["sentiment"], where, _count: { _all: true } }),
      this.db.reputation_items.groupBy({ by: ["tone"], where: { ...where, tone: { not: null } }, _count: { _all: true } }),
      this.db.reputation_items.aggregate({ where: { ...where, rating: { not: null } }, _avg: { rating: true } }),
      // The inbox is answered in the inbox.
      this.db.reputation_items.count({ where: { ...where, source: { not: "inbox" }, replied: false } }),
    ]);
    const of = (mood: string) => moods.find((m) => m.sentiment === mood)?._count._all ?? 0;
    const [positive, neutral, negative] = ["positive", "neutral", "negative"].map(of);
    const read = positive + neutral + negative;
    return {
      total: moods.reduce((s, m) => s + m._count._all, 0), read, by_sentiment: { positive, neutral, negative }, tones: Object.fromEntries(tones.map((t) => [t.tone!, t._count._all])),
      weighted_score: weighted(positive, neutral, negative), avg_rating: stars._avg.rating === null ? null : round2(stars._avg.rating), pending_responses: pending,
    };
  }

  /** Day by day, and the days on which nobody wrote are there too. */
  async trend(org: string, days: number) {
    const from = new Date(`${isoDay(addDays(new Date(), 1 - days))}T00:00:00Z`);
    const rows = await this.db.reputation_items.findMany({ where: { organization_id: org, posted_at: { gte: from } }, select: { sentiment: true, posted_at: true } });
    const all = new Map(Array.from({ length: days }, (_, i) => [isoDay(addDays(from, i)), { positive: 0, neutral: 0, negative: 0, total: 0 }]));
    for (const r of rows) {
      const day = all.get(isoDay(r.posted_at));
      if (!day) continue;
      day.total++;
      if (r.sentiment === "positive" || r.sentiment === "neutral" || r.sentiment === "negative") day[r.sentiment]++;
    }
    return [...all].map(([date, n]) => ({ date, ...n }));
  }

  async timeline(org: string, limit: number) {
    const [scores, alerts] = await Promise.all([
      this.db.reputation_scores.findMany({ where: { organization_id: org }, orderBy: { scored_at: "desc" }, take: limit }),
      this.db.reputation_alerts.findMany({ where: { organization_id: org }, orderBy: { created_at: "desc" }, take: limit }),
    ]);
    return [
      ...scores.map((s) => ({ kind: "score", type: s.score_type, value: s.score, delta: s.delta, at: s.scored_at.toISOString() })),
      ...alerts.map((a) => ({ kind: "alert", type: a.alert_type, severity: a.severity, title: a.title, status: a.status, at: a.created_at.toISOString() })),
    ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }

  /** The last calculation, all four parts of it. */
  async parts(org: string) {
    const rows = await this.db.reputation_scores.findMany({ where: { organization_id: org }, orderBy: { scored_at: "desc" }, take: SCORES.length });
    return SCORES.flatMap((type) => rows.filter((r) => r.score_type === type).slice(0, 1).map((r) => ({ type, score: r.score, delta: r.delta, at: r.scored_at })));
  }

  async employees(org: string) {
    const [people, work] = await Promise.all([this.team.overview(org), this.team.workload(org)]);
    return work.employees.map((e) => ({ employee_id: e.employee_id, employee: e.name, department: e.department, status: e.status, attendance_rate: people.people.find((p) => p.id === e.employee_id)?.attendance_rate ?? null, open_tasks: e.active_load, overdue: e.overdue }));
  }

  /** How many of the messages of the last 90 days arrived. */
  async channels(org: string) {
    const rows = await this.db.$queryRaw<{ channel: string; total: number; delivered: number; failed: number }[]>`
      SELECT c."channel", COUNT(*)::int AS total, COUNT(*) FILTER (WHERE m."status" IN ('delivered', 'read'))::int AS delivered, COUNT(*) FILTER (WHERE m."status" = 'failed')::int AS failed
      FROM "messages" m JOIN "conversations" c ON c."id" = m."conversation_id"
      WHERE m."organization_id" = ${org} AND m."direction" = 'out' AND m."deleted_at" IS NULL AND m."created_at" >= ${addDays(new Date(), -90)}
      GROUP BY c."channel" ORDER BY total DESC`;
    return rows.map((r) => ({ ...r, delivery_rate: percent(r.delivered, r.total) }));
  }

  private async latest(org: string) {
    const row = await this.db.reputation_scores.findFirst({ where: { organization_id: org, score_type: "overall" }, orderBy: { scored_at: "desc" } });
    return { score: row?.score ?? null, delta: row?.delta ?? 0, at: row?.scored_at ?? null };
  }

  private async support(org: string) {
    const [open_tickets, resolved_tickets, csat] = await Promise.all([
      this.db.support_tickets.count({ where: { organization_id: org, status: { in: OPEN } } }), this.db.support_tickets.count({ where: { organization_id: org, status: { in: DONE } } }),
      this.db.support_sessions.aggregate({ where: { organization_id: org, score: { not: null } }, _avg: { score: true } }),
    ]);
    return { open_tickets, resolved_tickets, csat_avg: csat._avg.score === null ? null : round2(csat._avg.score) };
  }

  private async finance(org: string) {
    const [paid_invoices, total_invoices] = await Promise.all([
      this.db.finance_invoices.count({ where: { organization_id: org, status: "paid" } }), this.db.finance_invoices.count({ where: { organization_id: org, status: { notIn: ["draft", "void"] } } }),
    ]);
    return { paid_invoices, total_invoices, payment_rate: percent(paid_invoices, total_invoices) };
  }
}

const percent = (part: number, all: number): number => (all ? Math.round((part / all) * 1000) / 10 : 0);
/** Good counts for 100, neither for 60 and bad for 10. */
export function weighted(positive: number, neutral: number, negative: number): number {
  const read = positive + neutral + negative;
  return read ? Math.round((positive * 100 + neutral * 60 + negative * 10) / read) : 0;
}
