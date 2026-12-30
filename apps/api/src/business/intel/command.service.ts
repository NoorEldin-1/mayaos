import { Injectable } from "@nestjs/common";
import { Db } from "../../common/db";
import { Licenses } from "../../licensing/licenses.service";
import { CONNECTED } from "../../shared/connectors";
import { OPEN_TASK } from "../../shared/people";
import { OPEN_TICKETS } from "../../shared/support";
import { ActionRegistry } from "../actions/registry";
import { PIPELINE } from "../crm/deal-rules";
import { leftOf } from "../finance/state";
import { suggestedOf } from "../hub/executor.service";
import { MODULE_KEYS } from "../modules";
import { OperationsService } from "../operations.service";
import { type Actor, addDays, DAY, hasRole, round2, settingsOf, todayAt, zonedDay } from "../support";

const DAYS = 10;
const TOP = 6;
const OPEN_CHAT = ["open", "pending", "waiting_user_response"];
/** The sections with a card, and where they are. */
const CARDS: [module: string, href: string, admin?: true][] = [
  ["operations-hub", "/inbox"], ["sales", "/sales"], ["marketing", "/marketing"], ["finance", "/finance", true], ["support", "/support"], ["warehouse", "/warehouse"], ["products", "/products"], ["hr", "/hr", true], ["time", "/time"],
  ["call-center", "/call-center"], ["reputation", "/reputation-intelligence"], ["legal", "/legal-advisor", true], ["automations", "/smart-automations"],
];

/** One look at the whole workspace. A section that is off, or that this person may not open, is not here at all. */
@Injectable()
export class CommandCenter {
  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly operations: OperationsService, private readonly licenses: Licenses) {}

  async page(me: Actor) {
    const own = { organization_id: me.org.id };
    const now = new Date();
    const week = addDays(now, -7);
    const [{ currency, timezone }, today, off] = await Promise.all([
      settingsOf(this.db, me.org.id), todayAt(this.db, me.org.id), this.licenses.closed(me.org.id),
    ]);
    const on = new Set<string>(MODULE_KEYS.filter((k) => !off.includes(k)));
    const admin = hasRole(me.role, "ADMIN");
    const money = admin && on.has("finance");
    const pending = { ...own, intake_status: "pending_approval" };

    const [paid, sent, drafts, deals, won, tasks, chats, channels, intakes, tickets, calls, people, posts, mentions, documents, automations, operations, activity, worker_online] = await Promise.all([
      money ? this.db.finance_invoices.findMany({ where: { ...own, currency, status: "paid" }, select: { total: true, credited: true, paid_on: true, updated_at: true } }) : [],
      money ? this.db.finance_invoices.findMany({ where: { ...own, currency, status: "sent" }, select: { total: true, paid_amount: true, due_on: true } }) : [],
      money ? this.db.finance_invoices.count({ where: { ...own, status: "draft" } }) : 0,
      on.has("sales") ? this.db.crm_deals.findMany({ where: { ...own, ...PIPELINE, stage: { notIn: ["won", "lost"] } }, select: { value: true, created_at: true } }) : [],
      on.has("sales") ? this.db.crm_deals.count({ where: { ...own, ...PIPELINE, stage: "won", closed_at: { gte: addDays(now, -30) } } }) : 0,
      this.db.work_tasks.findMany({ where: { ...own, status: { in: OPEN_TASK } }, select: { status: true, created_at: true } }),
      this.db.conversations.count({ where: { ...own, status: { in: OPEN_CHAT } } }),
      this.db.integrations.count({ where: { ...own, disabled: false, deleted_at: null, identifier: { notIn: [...CONNECTED] } } }),
      // Whoever may not use the hub could not answer them either.
      on.has("operations-hub") ? this.db.operations_intake.findMany({ where: pending, orderBy: [{ criticality_score: { sort: "desc", nulls: "last" } }, { created_at: "desc" }], take: TOP }) : [],
      this.db.support_tickets.count({ where: { ...own, status: { in: OPEN_TICKETS } } }),
      this.db.calls.findMany({ where: { ...own, created_at: { gte: addDays(now, -2) } }, select: { created_at: true } }),
      admin ? this.db.hr_employees.count({ where: { ...own, status: { not: "left" } } }) : 0,
      this.db.posts.count({ where: { ...own, state: "QUEUE", deleted_at: null } }),
      this.db.reputation_items.count({ where: { ...own, posted_at: { gte: week } } }),
      admin ? this.db.legal_documents.count({ where: { ...own, status: "active" } }) : 0,
      this.db.automations.count({ where: { ...own, active: true } }),
      this.operations.overview(me), this.operations.activity(me), this.operations.workerOnline(),
    ]);
    const waiting = intakes.length < TOP ? intakes.length : await this.db.operations_intake.count({ where: pending });
    const late = sent.filter((i) => i.due_on < today);
    const owed = round2(sent.reduce((s, i) => s + leftOf(i), 0));
    const callsToday = calls.filter((c) => zonedDay(c.created_at, timezone).getTime() === today.getTime()).length;

    /** The last ten days, today last. */
    const days = <T>(rows: T[], day: (r: T) => Date, value: (r: T) => number): number[] => {
      const out = Array<number>(DAYS).fill(0);
      for (const r of rows) {
        const at = DAYS - 1 - Math.round((today.getTime() - day(r).getTime()) / DAY);
        if (at >= 0 && at < DAYS) out[at] = round2(out[at] + value(r));
      }
      return out;
    };
    const born = (r: { created_at: Date }) => zonedDay(r.created_at, timezone);
    const got = (i: (typeof paid)[number]) => Math.max(0, Number(i.total) - Number(i.credited));
    const kpi = (key: string, value: number, more: number | null, spark: number[]) => ({ key, value: round2(value), more, spark, change: change(spark) });
    const count = (module: string): number | null =>
      (({ "operations-hub": chats, sales: deals.length, marketing: posts, finance: owed, support: tickets, hr: people, time: tasks.length, "call-center": callsToday, reputation: mentions, legal: documents, automations }) as Record<string, number>)[module] ?? null;

    return {
      currency, updated_at: now.toISOString(), worker_online,
      kpis: [
        ...(money ? [kpi("revenue", paid.reduce((s, i) => s + got(i), 0), paid.length, days(paid, (i) => i.paid_on ?? zonedDay(i.updated_at, timezone), got))] : []),
        ...(on.has("sales") ? [kpi("pipeline", deals.reduce((s, d) => s + Number(d.value), 0), null, days(deals, born, (d) => Number(d.value))), kpi("deals", deals.length, won, days(deals, born, () => 1))] : []),
        kpi("tasks", tasks.length, tasks.filter((t) => t.status === "doing").length, days(tasks, born, () => 1)),
      ],
      pulse: ([
        ["conversations", chats, "/inbox", on.has("operations-hub") || on.has("support")], ["channels", channels, "/integrations", true], ["intake", waiting, "/operations-hub#approvals", on.has("operations-hub")],
        ["support", tickets, "/support", on.has("support")], ["calls", callsToday, "/call-center", on.has("call-center")], ["deals", deals.length, "/sales", on.has("sales")], ["collections", owed, "/finance", money],
        ["team", people, "/hr", admin && on.has("hr")], ["marketing", posts, "/calendar", on.has("marketing")], ["mentions", mentions, "/reputation-intelligence", on.has("reputation")],
      ] as const).filter(([, , , shown]) => shown).map(([key, value, href]) => ({ key, value, href })),
      modules: CARDS.filter(([key, , only]) => on.has(key) && (!only || admin)).map(([key, href]) => ({ key, href, value: count(key) })),
      agents: [
        ...(on.has("sales") ? [{ key: "sales", value: deals.length }] : []), ...(money ? [{ key: "finance", value: drafts + late.length }] : []),
        ...(on.has("support") ? [{ key: "support", value: tickets }] : []), ...(on.has("operations-hub") ? [{ key: "operations", value: waiting }] : []),
      ],
      waiting,
      intakes: intakes.map((i) => {
        const [step] = suggestedOf(i);
        const text = Object.values((step?.parameters ?? {}) as Record<string, unknown>).find((v): v is string => typeof v === "string" && v.trim() !== "");
        return { id: i.id, title: (i.subject ?? text)?.slice(0, 200) ?? null, channel: i.channel, criticality: Number(i.criticality_score ?? 0), confidence: Number(i.confidence_score ?? 0) };
      }),
      facts: { revenue: money ? round2(paid.reduce((s, i) => s + got(i), 0)) : null, owed: money ? owed : null, late: late.length, late_sum: round2(late.reduce((s, i) => s + leftOf(i), 0)), waiting, tickets: on.has("support") ? tickets : 0, posts: on.has("marketing") ? posts : 0 },
      attention: operations.attention, activity: activity.slice(0, 12), intel: on.has("business-intel"),
    };
  }
}

/** The last five days beside the five before them. Without anything before there is nothing to compare with. */
export function change(spark: number[]): number | null {
  const sum = (part: number[]) => part.reduce((s, n) => s + n, 0);
  const [before, last] = [sum(spark.slice(0, 5)), sum(spark.slice(5))];
  return before > 0 ? Math.round(((last - before) / before) * 100) : null;
}
