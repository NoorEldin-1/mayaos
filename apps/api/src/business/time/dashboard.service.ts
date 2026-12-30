import { Injectable } from "@nestjs/common";
import { Db } from "../../common/db";
import { ActionRegistry } from "../actions/registry";
import { type Actor, addDays, hasRole, isoDay, isTimezone, zonedDay } from "../support";
import { configured } from "./calendars";
import { type CalendarEvent, CalendarEvents } from "./events.service";
import type { Block } from "./planner.service";
import { midnight, minutesBetween, PROVIDERS, workingMinutes, workingWindow } from "./rules";
import { TimeSettingsStore } from "./settings.service";

const RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };
const HUB = "operations-hub";
const lengthOf = (e: CalendarEvent): number => (e.all_day ? 0 : minutesBetween(e.start_at, e.end_at));
const hours = (minutes: number): number => Math.round(minutes / 6) / 10;

/** What the page shows first. Nothing here asks the AI or a provider. */
@Injectable()
export class CalendarDashboard {
  constructor(private readonly db: Db, private readonly settings: TimeSettingsStore, private readonly calendar: CalendarEvents, private readonly registry: ActionRegistry) {}

  async build(organization_id: string, zone?: string | null) {
    const s = await this.settings.get(organization_id);
    const timezone = zone && isTimezone(zone) ? zone : s.timezone;
    const now = new Date();
    const day = zonedDay(now, timezone);
    const open = { organization_id, status: "pending_approval", expires_at: { gt: now } };
    const [cards, today, week, changes, plans, report] = await Promise.all([
      this.settings.connections(organization_id), this.calendar.window(organization_id, midnight(day, timezone), midnight(addDays(day, 1), timezone)), this.calendar.window(organization_id, midnight(day, timezone), midnight(addDays(day, 7), timezone)),
      this.db.reschedule_proposals.findMany({ where: open, orderBy: { expires_at: "asc" } }), this.db.time_block_proposals.findMany({ where: open, orderBy: { created_at: "desc" }, take: 3 }), this.db.time_reports.findFirst({ where: { organization_id }, orderBy: { week_start: "desc" } }),
    ]);
    const firm = today.filter((e) => e.busy);
    const ahead = firm.filter((e) => !e.all_day && new Date(e.start_at) > now);
    const work = workingWindow(day, { ...s, timezone });
    const left = work ? Math.max(0, minutesBetween(work[0] > now ? work[0] : now, work[1])) : 0;
    const of = (type: string): number => firm.filter((e) => e.event_type === type).reduce((t, e) => t + lengthOf(e), 0);
    const busy = week.filter((e) => e.busy);
    const scheduled = busy.reduce((t, e) => t + lengthOf(e), 0);
    const titles = await this.titles(organization_id, changes.flatMap((p) => p.affected_event_ids as string[]));
    const recommended = (p: (typeof changes)[number]) => p.recommendation as { action?: string; proposed_start_at?: string | null; proposed_end_at?: string | null } | null;
    return {
      status: "ok", timezone,
      setup: PROVIDERS.map((provider) => ({ provider, ready: configured(provider) })),
      connections: cards.map((c) => ({ connection_id: c.id, provider: c.provider, email: c.primary_email, name: c.calendar_name, sync_status: c.sync_status, last_sync_error: c.last_sync_error, needs_reconnect: c.sync_status === "auth_failed", last_synced_at: c.last_synced_at })),
      today: {
        date: isoDay(day), events_count: today.length, next_event: ahead[0] ? { id: ahead[0].id, title: ahead[0].title, start_at: ahead[0].start_at, location: ahead[0].location } : null,
        free_time_remaining_min: Math.max(0, left - ahead.reduce((t, e) => t + lengthOf(e), 0)), focus_time_scheduled_min: of("deep_work"), meetings_time_min: of("meeting"), events: today,
      },
      week_ahead: {
        week_start: midnight(day, timezone).toISOString(), week_end: midnight(addDays(day, 7), timezone).toISOString(), total_events: week.length, total_scheduled_hours: hours(scheduled), total_free_hours: hours(Math.max(0, workingMinutes(day, 7, { ...s, timezone }) - scheduled)),
        days: Array.from({ length: 7 }, (_, i) => {
          const date = isoDay(addDays(day, i));
          const own = week.filter((e) => isoDay(zonedDay(new Date(e.start_at), timezone)) === date);
          return { date, events_count: own.length, scheduled_hours: hours(own.filter((e) => e.busy).reduce((t, e) => t + lengthOf(e), 0)) };
        }),
      },
      pending_reschedule_proposals: [...changes].sort((a, b) => (RANK[b.severity] ?? 1) - (RANK[a.severity] ?? 1)).slice(0, 5).map((p) => ({
        proposal_id: p.id, issue_type: p.issue_type, severity: p.severity, expires_at: p.expires_at, reasoning: p.reasoning, action: recommended(p)?.action ?? null, start_at: recommended(p)?.proposed_start_at ?? null, end_at: recommended(p)?.proposed_end_at ?? null,
        events: [...new Set((p.affected_event_ids as string[]).flatMap((id) => titles.get(id.split("@")[0]) ?? []))],
      })),
      pending_block_proposals: plans.map((p) => ({ proposal_id: p.id, week_start: isoDay(p.week_start), blocks_count: (p.blocks as unknown as Block[]).length, expires_at: p.expires_at })),
      latest_report: report && { report_id: report.id, week_start: isoDay(report.week_start), deep_work_pct: (report.ratios as Record<string, number>).deep_work_pct ?? null, meetings_pct: (report.ratios as Record<string, number>).meetings_pct ?? null, recommendations_preview: (report.recommendations as string[]).slice(0, 2), report },
      generated_at: now.toISOString(),
    };
  }

  private async titles(organization_id: string, ids: string[]): Promise<Map<string, string>> {
    const rows = await this.db.time_events.findMany({ where: { organization_id, id: { in: [...new Set(ids.map((id) => id.split("@")[0]))] } }, select: { id: true, title: true } });
    return new Map(rows.map((r) => [r.id, r.title ?? ""]));
  }

  /** One calendar of everything with a date: tasks, meetings, deadlines and, for those who run the place, the events of its calendars. */
  async everything(me: Actor, from: Date, to: Date) {
    const own = { organization_id: me.org.id };
    const admin = hasRole(me.role, "ADMIN");
    const [hub, legal] = await Promise.all([this.registry.enabled(me.org.id, HUB), this.registry.enabled(me.org.id, "legal")]);
    const [tasks, meetings, obligations, contracts, events, people] = await Promise.all([
      this.db.work_tasks.findMany({ where: { ...own, status: { not: "cancelled" }, due_at: { gte: from, lt: to } }, orderBy: { due_at: "asc" }, take: 1000, select: { id: true, title: true, due_at: true, status: true, priority: true, assignee_id: true, employee_id: true } }),
      hub ? this.db.meetings.findMany({ where: { ...own, started_at: { gte: from, lt: to } }, orderBy: { started_at: "asc" }, take: 500, select: { id: true, title: true, started_at: true, ended_at: true, external_id: true } }) : [],
      admin && legal ? this.db.legal_obligations.findMany({ where: { ...own, done: false, due_on: { gte: addDays(from, -1), lt: to } }, take: 300, select: { id: true, title: true, due_on: true } }) : [],
      admin && legal ? this.db.legal_documents.findMany({ where: { ...own, status: "active", ends_on: { gte: addDays(from, -1), lt: to } }, take: 300, select: { id: true, title: true, ends_on: true } }) : [],
      admin ? this.calendar.window(me.org.id, from, to) : [],
      this.db.hr_employees.findMany({ where: own, select: { id: true, name: true, user_id: true, department: true } }),
    ]);
    const members = await this.db.users.findMany({ where: { id: { in: [...new Set(tasks.flatMap((t) => t.assignee_id ?? []))] } }, select: { id: true, name: true } });
    const who = (t: (typeof tasks)[number]) => {
      const e = people.find((p) => (t.employee_id ? p.id === t.employee_id : t.assignee_id !== null && p.user_id === t.assignee_id));
      const name = e?.name ?? members.find((m) => m.id === t.assignee_id)?.name ?? null;
      return { person: name, person_id: name && (e?.id ?? t.assignee_id), team: e?.department ?? null };
    };
    // The same meeting from the calendar and from the hub is shown once.
    const known = new Set(events.map((e) => e.external_id));
    return {
      items: [
        ...tasks.map((t) => ({ id: `t-${t.id}`, type: "task", title: t.title, at: t.due_at, end: null, all_day: false, status: t.status, priority: t.priority, ...who(t) })),
        ...meetings.filter((m) => !known.has(m.external_id)).map((m) => ({ id: `m-${m.id}`, type: "meeting", title: m.title, at: m.started_at, end: m.ended_at, all_day: false })),
        ...[...obligations.map((o) => ({ id: `o-${o.id}`, title: o.title, day: o.due_on })), ...contracts.map((c) => ({ id: `c-${c.id}`, title: c.title, day: c.ends_on! }))].map((d) => ({ id: d.id, type: "deadline", title: d.title, at: d.day, end: null, all_day: true })),
        ...events.map((e) => ({ id: `e-${e.id}`, type: "event", title: e.title, at: e.start_at, end: e.end_at, all_day: e.all_day, kind: e.event_type, conflict: e.has_conflict, location: e.location, repeats: e.recurring_master_id !== null })),
      ],
    };
  }
}
