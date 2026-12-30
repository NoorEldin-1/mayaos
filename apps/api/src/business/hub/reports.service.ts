import { Injectable } from "@nestjs/common";
import type { operations_intake, Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { Cache } from "../../common/redis";
import { ActionRegistry, refuse } from "../actions/registry";
import { OPEN_TICKETS } from "../../shared/support";
import { type Actor, addDays, DAY, hasRole, settingsOf } from "../support";
import { executedOf, suggestedOf } from "./executor.service";
import { channelsOf, hubOf } from "./settings";

const MAX_AS_OF_DAYS = 30;
const TOP = 5;
export const WINDOWS: Record<string, number> = { "24h": 1, "7d": 7, "14d": 14, "30d": 30, "90d": 90 };
const BUCKETS = ["hour", "day", "week"];
const MAX_HOURLY_DAYS = 7;
const SERIES = ["intake", "hr_tasks", "tickets", "ai_replies", "governance_blocks"];
const DONE_WITH = ["executed", "cancelled", "expired", "auto_executed", "handed_over"];
const OPEN_TASK = ["todo", "doing"];
const HOUR = 3_600_000;
const APPROVALS = 50;

type Point = { t: string; count: number };
type Text = string | null | undefined;
const percent = (part: number, all: number): number => (all ? Math.round((part / all) * 100) : 0);

/** The numbers of the hub. */
@Injectable()
export class HubReports {
  constructor(private readonly db: Db, private readonly cache: Cache, private readonly registry: ActionRegistry) {}

  /** How things stood at a moment, by what existed then. */
  async dashboard(org: string, raw: Text) {
    const now = new Date();
    const asked = raw?.trim() ? new Date(raw) : now;
    if (Number.isNaN(asked.getTime()) || asked < addDays(now, -MAX_AS_OF_DAYS)) throw refuse("as_of_too_old", `Choose a time in the last ${MAX_AS_OF_DAYS} days.`, { max_days: MAX_AS_OF_DAYS });
    const at = asked > now ? now : asked;
    return this.cache.remember(`hub-dashboard:${org}:${raw?.trim() ? at.getTime() : "now"}`, 30, async () => {
      const own = { organization_id: org, created_at: { lte: at } };
      const tasks = { ...own, status: { in: OPEN_TASK } };
      const late = { ...tasks, due_at: { lt: at } };
      const support = await this.registry.enabled(org, "support");
      const tickets: Prisma.support_ticketsWhereInput = { ...own, status: { in: OPEN_TICKETS } };
      const breaching = { ...tickets, first_reply_at: null, due_at: { lt: at } };
      const [intake_pending, intake_pending_approval, intake_failed, tasks_open, tasks_overdue, tickets_open, tickets_breaching_sla, approvals, overdue, breaches] = await Promise.all([
        this.db.operations_intake.count({ where: { ...own, intake_status: { notIn: DONE_WITH } } }), this.db.operations_intake.count({ where: { ...own, intake_status: "pending_approval" } }), this.db.operations_intake.count({ where: { ...own, intake_status: "error" } }),
        this.db.work_tasks.count({ where: tasks }), this.db.work_tasks.count({ where: late }), support ? this.db.support_tickets.count({ where: tickets }) : 0, support ? this.db.support_tickets.count({ where: breaching }) : 0,
        this.db.operations_intake.findMany({ where: { ...own, intake_status: "pending_approval" }, orderBy: { created_at: "desc" }, take: TOP }), this.db.work_tasks.findMany({ where: late, orderBy: { due_at: "asc" }, take: TOP }),
        support ? this.db.support_tickets.findMany({ where: breaching, orderBy: { due_at: "asc" }, take: TOP }) : [],
      ]);
      const names = await this.names(overdue.map((t) => t.assignee_id));
      return {
        snapshot_at: at.toISOString(), counters: { intake_pending, intake_pending_approval, intake_failed, tasks_open, tasks_overdue, tickets_open, tickets_breaching_sla },
        top_pending_approvals: approvals.map((i) => ({ intake_id: i.id, created_at: i.created_at.toISOString(), criticality_score: Number(i.criticality_score ?? 0), channel: i.channel })),
        top_overdue_tasks: overdue.map((t) => ({ task_id: t.id, title: t.title, due_date: t.due_at?.toISOString() ?? null, priority: t.priority, assignee: names.get(t.assignee_id ?? "") ?? null })),
        top_sla_breaches: breaches.map((t) => ({ ticket_id: t.id, ticket_number: t.number, status: t.status, priority: t.priority, due_at: t.due_at?.toISOString() ?? null })),
      };
    });
  }

  async analytics(org: string, input: { window?: Text; bucket?: Text; series?: string[] | null }) {
    const window = input.window && Object.hasOwn(WINDOWS, input.window) ? input.window : "14d";
    const days = WINDOWS[window];
    const bucket = input.bucket ?? "day";
    if (!BUCKETS.includes(bucket)) throw refuse("unknown_bucket", "Choose hour, day or week.", { field: "bucket" });
    if (bucket === "hour" && days > MAX_HOURLY_DAYS) throw refuse("bucket_too_fine", "Hours can be shown for 7 days at most.", { max_window: "7d" });
    const series = input.series?.length ? [...new Set(input.series)] : ["intake", "hr_tasks"];
    if (series.some((s) => !SERIES.includes(s))) throw refuse("unknown_series", "This number is not known.", { allowed: SERIES });
    return this.cache.remember(`hub-analytics:${org}:${window}:${bucket}:${series.join(",")}`, 60, async () => {
      const { timezone } = await settingsOf(this.db, org);
      const now = new Date();
      const keyOf = clock(timezone, bucket);
      const from = addDays(now, bucket === "hour" ? -days : 1 - days);
      // An hour at a time never jumps over a day or a week, whatever the clocks do.
      const keys = new Set<string>();
      for (let t = from.getTime(); t < now.getTime(); t += HOUR) keys.add(keyOf(new Date(t)));
      keys.add(keyOf(now));
      const first = [...keys][0];
      // Whole days and weeks: a little more is read than asked for, and what lies before the first one is left out.
      const since = { gte: addDays(from, bucket === "week" ? -8 : -1) };
      const fill = (dates: (Date | null)[]): Point[] => {
        const counts = new Map<string, number>([...keys].map((k) => [k, 0]));
        for (const d of dates) {
          const key = d && keyOf(d);
          if (key && counts.has(key)) counts.set(key, counts.get(key)! + 1);
        }
        return [...counts].map(([t, count]) => ({ t, count }));
      };
      const out: Record<string, Point[]> = {};
      const own = { organization_id: org };
      const created = { ...own, created_at: since };
      const dates = (rows: { created_at: Date }[]) => fill(rows.map((r) => r.created_at));
      const select = { created_at: true } as const;
      for (const name of series) {
        if (name === "intake") out.intake = dates(await this.db.operations_intake.findMany({ where: created, select }));
        if (name === "hr_tasks") {
          out.hr_tasks_opened = dates(await this.db.work_tasks.findMany({ where: created, select }));
          out.hr_tasks_closed = fill((await this.db.work_tasks.findMany({ where: { ...own, status: "done", completed_at: since }, select: { completed_at: true } })).map((r) => r.completed_at));
        }
        if (name === "tickets") {
          const on = await this.registry.enabled(org, "support");
          out.tickets_opened = on ? dates(await this.db.support_tickets.findMany({ where: created, select })) : fill([]);
          out.tickets_resolved = on ? fill((await this.db.support_tickets.findMany({ where: { ...own, solved_at: since }, select: { solved_at: true } })).map((r) => r.solved_at)) : fill([]);
        }
        if (name === "ai_replies") out.ai_replies = fill((await this.db.messages.findMany({ where: { ...own, by_ai: true, status: { not: "failed" }, created_at: since }, select: { created_at: true } })).map((r) => r.created_at));
        if (name === "governance_blocks") out.governance_blocks = dates(await this.db.governance_logs.findMany({ where: { ...created, decision: "blocked" }, select }));
      }
      return { window, bucket, range: { from: first, to: now.toISOString() }, series: out };
    });
  }

  /** Everything the screen shows about the hub. */
  async page(me: Actor) {
    const org = me.org.id;
    const own = { organization_id: org };
    const month = { ...own, created_at: { gte: new Date(Date.now() - 30 * DAY) } };
    const week = { gte: new Date(Date.now() - 7 * DAY) };
    const s = await hubOf(this.db, org);
    const waiting = { ...own, intake_status: "pending_approval" };
    const [approvals, in_queue, failed, states, decisions, counted, tasks, priorities, channels, blocks, automations] = await Promise.all([
      this.db.operations_intake.findMany({ where: waiting, orderBy: [{ criticality_score: { sort: "desc", nulls: "last" } }, { created_at: "desc" }], take: APPROVALS }), this.db.operations_intake.count({ where: waiting }),
      this.db.operations_intake.findMany({ where: { ...own, intake_status: { in: ["executed", "auto_executed"] }, updated_at: week, executed_actions: { array_contains: [{ status: "failed" }] } }, orderBy: { updated_at: "desc" }, take: 20 }),
      this.db.operations_intake.groupBy({ by: ["intake_status"], where: month, _count: { _all: true } }),
      this.db.intake_decisions.findMany({ where: own, orderBy: { created_at: "desc" }, take: 20 }), this.db.intake_decisions.groupBy({ by: ["decision"], where: own, _count: { _all: true } }),
      this.db.work_tasks.groupBy({ by: ["status"], where: own, _count: { _all: true } }), this.db.work_tasks.groupBy({ by: ["priority"], where: { ...own, status: { in: OPEN_TASK } }, _count: { _all: true } }),
      this.db.operations_intake.groupBy({ by: ["channel"], where: waiting, _count: { _all: true } }), this.db.governance_logs.groupBy({ by: ["reason_code"], where: { ...month, decision: "blocked" }, _count: { _all: true } }),
      this.db.automations.count({ where: { ...own, active: true } }),
    ]);
    const [subjects, names, people] = await Promise.all([
      this.db.operations_intake.findMany({ where: { id: { in: decisions.map((d) => d.intake_id) }, deleted_at: undefined }, select: { id: true, subject: true, channel: true, ai_suggested_actions: true, undo_window_expires_at: true } }),
      this.names(decisions.map((d) => d.decided_by)), this.contacts([...approvals, ...failed]),
    ]);
    const sum = (rows: { _count: { _all: number } }[]) => rows.reduce((n, r) => n + r._count._all, 0);
    const of = <K extends string>(rows: ({ _count: { _all: number } } & Record<K, string | null>)[], key: K) => rows.map((r) => ({ name: r[key] ?? "other", count: r._count._all })).sort((a, b) => b.count - a.count);
    const decided = (kind: string) => counted.find((c) => c.decision === kind)?._count._all ?? 0;
    const [approved, rejected] = [decided("approve"), decided("reject")];
    const status = (names: string[]) => sum(tasks.filter((t) => names.includes(t.status)));
    return {
      approvals: approvals.map((i) => ({ ...card(i, people), decided: false })), failed: failed.map((i) => ({ ...card(i, people), retry_count: i.retry_count, results: executedOf(i).map(({ type, status, detail, last_error_class }) => ({ type, status, detail, permanent: last_error_class === "permanent" })) })),
      stats: { in_queue, approved, rejected, approval_rate: percent(approved, approved + rejected), decisions: approved + rejected, automation_rate: percent(sum(states.filter((x) => x.intake_status === "auto_executed")), sum(states)), tasks_active: status(OPEN_TASK), tasks_done: status(["done"]), automations },
      decisions: decisions.map((d) => {
        const about = subjects.find((i) => i.id === d.intake_id);
        const undo = about?.undo_window_expires_at;
        return { id: d.id, intake_id: d.intake_id, decision: d.decision, note: d.note, by: names.get(d.decided_by ?? "") ?? null, at: d.created_at, title: about ? titleOf(about) : null, channel: about?.channel ?? null, undo_until: d.decision === "approve" && undo && undo > new Date() ? undo : null };
      }),
      priorities: of(priorities, "priority"), channels: of(channels, "channel"), blocks: of(blocks, "reason_code"),
      settings: hasRole(me.role, "ADMIN") ? { ...s, enabled_channels: channelsOf(s) } : { is_enabled: s.is_enabled, auto_reply_enabled: s.auto_reply_enabled, ops_mode: s.ops_mode },
    };
  }

  private async names(ids: (string | null)[]): Promise<Map<string, string>> {
    const rows = await this.db.users.findMany({ where: { id: { in: [...new Set(ids.filter((i): i is string => Boolean(i)))] }, deleted_at: undefined }, select: { id: true, name: true } });
    return new Map(rows.map((u) => [u.id, u.name]));
  }

  private async contacts(rows: operations_intake[]): Promise<Map<string, { name: string | null; said: string | null }>> {
    const ids = [...new Set(rows.flatMap((r) => r.conversation_id ?? []))];
    const [chats, messages] = await Promise.all([
      this.db.conversations.findMany({ where: { id: { in: ids } }, select: { id: true, contact_name: true } }),
      this.db.messages.findMany({ where: { id: { in: rows.flatMap((r) => r.message_id ?? []) } }, select: { id: true, body: true } }),
    ]);
    return new Map(rows.map((r) => [r.id, { name: chats.find((c) => c.id === r.conversation_id)?.contact_name ?? null, said: messages.find((m) => m.id === r.message_id)?.body?.slice(0, 500) ?? null }]));
  }
}

const first = (p: Record<string, unknown> | undefined): string | null => [p?.title, p?.message, p?.summary, p?.content, p?.name, p?.description].find((v): v is string => typeof v === "string" && v.trim() !== "") ?? null;
/** What it is about, in the words of whoever asked for it. */
const titleOf = (i: Pick<operations_intake, "subject" | "ai_suggested_actions">): string | null => i.subject ?? first(suggestedOf(i)[0]?.parameters)?.slice(0, 200) ?? null;

const card = (i: operations_intake, people: Map<string, { name: string | null; said: string | null }>) => ({
  id: i.id, title: titleOf(i), customer: people.get(i.id)?.name ?? null, said: people.get(i.id)?.said ?? null, channel: i.channel, source: i.source_type, tag: i.tag, reason: i.pending_reason, criticality: Number(i.criticality_score ?? 0), confidence: Number(i.confidence_score ?? 0),
  link: i.link, conversation_id: i.conversation_id, created_at: i.created_at, actions: suggestedOf(i).map((a) => ({ type: a.type, text: first(a.parameters)?.slice(0, 1000) ?? null })),
});

/** The name of the hour, the day or the week (its Monday) a moment belongs to, where the workspace is. */
function clock(timeZone: string, bucket: string): (at: Date) => string {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  return (at) => {
    const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, x.value]));
    const day = `${p.year}-${p.month}-${p.day}`;
    if (bucket === "hour") return `${day} ${p.hour}:00`;
    if (bucket === "day") return day;
    const d = new Date(`${day}T00:00:00.000Z`);
    return addDays(d, -((d.getUTCDay() + 6) % 7)).toISOString().slice(0, 10);
  };
}
