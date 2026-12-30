import { Injectable } from "@nestjs/common";
import type { Role } from "../../auth/context";
import { Db } from "../../common/db";
import { OPEN_TICKETS } from "../../shared/support";
import { type ActionContext, ActionRegistry } from "../actions/registry";
import { chanceOf, isClosed, PIPELINE } from "../crm/deal-rules";
import { CLOSED } from "../finance/cases";
import { leftOf } from "../finance/state";
import { MEASURES } from "../measures";
import { TeamReporter } from "../people/reporter.service";
import { addDays, DAY, hasRole, isoDay, round2, settingsOf, todayAt } from "../support";
import { monthStart } from "../usage.service";

type Section = "finance" | "sales" | "support" | "collections" | "hr" | "time" | "ai";
/** The same rights as the pages of the sections: money and staff are for admins. */
const SECTIONS: Record<Section, { module: string; role: Role }> = {
  finance: { module: "finance", role: "ADMIN" }, sales: { module: "sales", role: "USER" }, support: { module: "support", role: "USER" }, collections: { module: "collections", role: "MANAGER" },
  hr: { module: "hr", role: "ADMIN" }, time: { module: "time", role: "ADMIN" }, ai: { module: "usage", role: "ADMIN" },
};
export type Snapshot = Record<Section, Record<string, unknown>>;
type Who = Pick<ActionContext, "organizationId" | "me">;

const MAX_DAYS = 365;

/** The numbers of the whole business, counted from the sections themselves. No AI is asked here. */
@Injectable()
export class BusinessReporter {
  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly team: TeamReporter) {}

  /** What this person may see. Null stands for an automation, which only an admin can draw. */
  async sees(who: Who, section: Section): Promise<boolean> {
    const { module, role } = SECTIONS[section];
    return (!who.me || hasRole(who.me.role, role)) && this.registry.enabled(who.organizationId, module);
  }

  /** A section that is off, or not for this person, is empty. */
  async snapshot(who: Who): Promise<Snapshot> {
    const org = who.organizationId;
    const read: Record<Section, () => Promise<Record<string, unknown>>> = {
      finance: () => this.finance(org), sales: () => this.sales(org), support: () => this.support(org), collections: () => this.collections(org), hr: () => this.hr(org), time: () => this.time(org), ai: () => this.spent(org),
    };
    const all = await Promise.all((Object.keys(read) as Section[]).map(async (name) => [name, (await this.sees(who, name)) ? await read[name]() : {}] as const));
    return Object.fromEntries(all) as Snapshot;
  }

  /** What came in each day, also the days on which nothing did. */
  async revenueTrend(who: Who, days = 30): Promise<{ date: string; revenue: number }[]> {
    if (!(await this.sees(who, "finance"))) return [];
    const organization_id = who.organizationId;
    const count = Math.min(MAX_DAYS, Math.max(1, Math.trunc(days)));
    const [{ currency }, today] = await Promise.all([settingsOf(this.db, organization_id), todayAt(this.db, organization_id)]);
    const from = addDays(today, 1 - count);
    const [paid, back] = await Promise.all([
      this.db.finance_payments.groupBy({ by: ["paid_on"], where: { organization_id, currency, paid_on: { gte: from } }, _sum: { amount: true } }),
      this.db.finance_credit_notes.groupBy({ by: ["issued_on"], where: { organization_id, currency, issued_on: { gte: from } }, _sum: { amount: true } }),
    ]);
    const sums = new Map<string, number>();
    const add = (day: Date, amount: number) => sums.set(isoDay(day), (sums.get(isoDay(day)) ?? 0) + amount);
    for (const p of paid) add(p.paid_on, Number(p._sum.amount ?? 0));
    for (const b of back) add(b.issued_on, -Number(b._sum.amount ?? 0));
    return Array.from({ length: count }, (_, i) => isoDay(addDays(from, i))).map((date) => ({ date, revenue: round2(sums.get(date) ?? 0) }));
  }

  async topCustomers(who: Who, limit = 5): Promise<{ name: string; spend: number; tier: string | null }[]> {
    if (!(await this.sees(who, "finance"))) return [];
    const rows = await this.db.crm_contacts.findMany({ where: { organization_id: who.organizationId, total_spend: { gt: 0 } }, orderBy: { total_spend: "desc" }, take: Math.min(50, Math.max(1, limit)) });
    return rows.map((c) => ({ name: c.name, spend: Number(c.total_spend), tier: c.customer_tier }));
  }

  private async finance(organization_id: string) {
    const [{ currency }, today] = await Promise.all([settingsOf(this.db, organization_id), todayAt(this.db, organization_id)]);
    const [income, spent, open, total] = await Promise.all([
      MEASURES.income(this.db, organization_id, new Date(0), addDays(new Date(), 2)), this.db.finance_expenses.aggregate({ where: { organization_id }, _sum: { amount: true } }),
      this.db.finance_invoices.findMany({ where: { organization_id, status: "sent", currency }, select: { total: true, paid_amount: true, due_on: true } }), this.db.finance_invoices.count({ where: { organization_id } }),
    ]);
    const expenses = round2(Number(spent._sum.amount ?? 0));
    return {
      currency, income, expenses, net: round2(income - expenses), outstanding: round2(open.reduce((s, i) => s + leftOf(i), 0)), overdue_invoices: open.filter((i) => i.due_on < today).length, total_invoices: total,
    };
  }

  /** Forecasts: a sale that came as an order was never an opportunity, and would push the win rate towards 100%. */
  private async sales(organization_id: string) {
    const [deals, leads] = await Promise.all([
      this.db.crm_deals.findMany({ where: { organization_id, ...PIPELINE }, select: { stage: true, value: true, probability: true } }),
      this.db.crm_contacts.groupBy({ by: ["classification"], where: { organization_id, lead_status: { not: null } }, _count: { _all: true } }),
    ]);
    const open = deals.filter((d) => !isClosed(d.stage));
    const [won, lost] = ["won", "lost"].map((stage) => deals.filter((d) => d.stage === stage).length);
    const sum = (rows: typeof deals, of: (d: (typeof deals)[number]) => number) => round2(rows.reduce((s, d) => s + of(d), 0));
    return {
      pipeline_value: sum(open, (d) => Number(d.value)), weighted_pipeline: sum(deals.filter((d) => d.stage !== "lost"), (d) => Number(d.value) * chanceOf(d)), open_deals: open.length, won_deals: won,
      win_rate_pct: won + lost ? Math.round((won / (won + lost)) * 1000) / 10 : null, leads_by_classification: Object.fromEntries(leads.map((l) => [l.classification ?? "not_scored", l._count._all])),
    };
  }

  private async support(organization_id: string) {
    const [open, all, rated] = await Promise.all([
      this.db.support_tickets.count({ where: { organization_id, status: { in: OPEN_TICKETS } } }), this.db.support_tickets.count({ where: { organization_id } }),
      this.db.support_tickets.aggregate({ where: { organization_id, rating: { not: null } }, _avg: { rating: true } }),
    ]);
    return { open_tickets: open, resolved_tickets: all - open, total_tickets: all, csat_avg: rated._avg.rating === null ? null : round2(rated._avg.rating) };
  }

  private async collections(organization_id: string) {
    const [open, risk] = await Promise.all([
      this.db.collection_cases.aggregate({ where: { organization_id, case_status: { notIn: CLOSED } }, _count: { _all: true }, _sum: { outstanding_amount: true } }),
      this.db.collection_cases.aggregate({ where: { organization_id, risk_score: { not: null } }, _avg: { risk_score: true } }),
    ]);
    return { open_cases: open._count._all, outstanding: Number(open._sum.outstanding_amount ?? 0), avg_risk_score: risk._avg.risk_score === null ? null : Math.round(risk._avg.risk_score * 10) / 10 };
  }

  private async hr(org: string) {
    const { headcount, by_status, attendance_avg, pending_leaves } = await this.team.snapshot(org);
    return { headcount, by_status, attendance_avg, pending_leaves };
  }

  private async time(organization_id: string) {
    const rows = await this.db.time_entries.findMany({ where: { organization_id, ended_at: { not: null }, started_at: { gte: new Date(Date.now() - 30 * DAY) } }, select: { started_at: true, ended_at: true, billable: true, category: true } });
    const work = rows.filter((r) => r.category !== "break");
    const hours = (all: typeof rows) => Math.round(all.reduce((s, r) => s + (r.ended_at!.getTime() - r.started_at.getTime()), 0) / 360_000) / 10;
    const [total, billable] = [hours(work), hours(work.filter((r) => (r.category ? r.category === "billable" : r.billable)))];
    return { total_hours_30d: total, billable_hours_30d: billable, billable_pct: total ? Math.round((billable / total) * 1000) / 10 : 0 };
  }

  private async spent(organization_id: string) {
    const { _sum } = await this.db.ai_usage.aggregate({ where: { organization_id, created_at: { gte: monthStart() } }, _sum: { cost: true } });
    return { cost_month: Math.round(Number(_sum.cost ?? 0) * 10_000) / 10_000 };
  }
}
