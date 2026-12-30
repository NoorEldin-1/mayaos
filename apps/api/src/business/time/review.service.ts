import { Injectable, Logger } from "@nestjs/common";
import type { Prisma, reschedule_proposals } from "@prisma/client";
import { randomUUID } from "crypto";
import { z } from "zod";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { MailService } from "../../mail/mail.service";
import { ChannelSender } from "../../messaging/sender.service";
import { type ActionContext, ActionRegistry, refuse } from "../actions/registry";
import { Events } from "../events";
import { addDays, isoDay, zonedDay } from "../support";
import { type CalendarEvent, CalendarEvents, readTime } from "./events.service";
import { dayName, LIMITS, localHour, midnight, minutesBetween, mondayOf, type Ratios, type TimeSettings, workingMinutes } from "./rules";
import { codeOf, type Heatmap, TimePlanner } from "./planner.service";
import { TimeSettingsStore } from "./settings.service";

type Who = Pick<ActionContext, "organizationId" | "me">;
export const ISSUES = ["hard_conflict", "over_packed_day", "missing_break", "back_to_back", "poor_focus_alignment", "isolated_meeting"] as const;
const SEVERITIES = ["low", "medium", "high"] as const;
export interface Issue { issue_type: (typeof ISSUES)[number]; severity: (typeof SEVERITIES)[number]; affected_event_ids: string[]; day?: string }

const said = z.string().catch("");
const time = z.string().refine((v) => !Number.isNaN(Date.parse(v))).nullish().catch(null);
const FIX = z.object({
  issue_type: z.enum(ISSUES), severity: z.enum(SEVERITIES).catch("medium"), affected_event_ids: z.array(z.string()).catch([]), reasoning: said, confidence: z.coerce.number().min(0).max(1).catch(0),
  recommendation: z.object({
    action: z.enum(["move", "split", "shorten", "add_break", "cancel_suggestion"]), target_event_id: z.string().nullish().catch(null), proposed_start_at: time, proposed_end_at: time,
    additional_event: z.object({ title: z.string().max(200).nullish(), start_at: time, end_at: time }).nullish().catch(null),
  }),
});
type Fix = z.output<typeof FIX>;
const FIXES = z.object({ proposals: z.array(z.unknown()).transform((all) => all.flatMap((p) => { const read = FIX.safeParse(p); return read.success ? [read.data] : []; })) });
const NARRATIVE = z.object({ qualitative_summary: said, recommendations: z.array(z.unknown()).catch([]).transform((all) => all.filter((v): v is string => typeof v === "string" && v.trim() !== "").slice(0, 3)) });

const dayOf = (e: CalendarEvent, zone: string): string => isoDay(zonedDay(new Date(e.start_at), zone));
const lengthOf = (e: CalendarEvent): number => minutesBetween(e.start_at, e.end_at);
/** From the end of one to the start of the other. Negative when they overlap. */
const gap = (a: CalendarEvent, b: CalendarEvent): number => (Date.parse(b.start_at) - Date.parse(a.end_at)) / 60_000;

/** The six things that make a week hard, found by counting. */
export function issuesIn(events: CalendarEvent[], heat: Heatmap, zone: string): Issue[] {
  const firm = events.filter((e) => e.status === "confirmed" && e.busy && !e.all_day);
  const meetings = firm.filter((e) => e.event_type === "meeting");
  const deep = firm.filter((e) => e.event_type === "deep_work");
  const found: Issue[] = firm.filter((e) => e.has_conflict).map((e) => ({ issue_type: "hard_conflict", severity: "high", affected_event_ids: [e.id, ...e.conflict_with] }));

  const byDay = group(meetings, (e) => dayOf(e, zone));
  for (const [day, all] of byDay) if (all.reduce((s, e) => s + lengthOf(e), 0) > LIMITS.packedHours * 60) found.push({ issue_type: "over_packed_day", severity: "medium", affected_event_ids: all.map((e) => e.id), day });

  const breaks = firm.filter((e) => e.event_type === "break");
  for (const e of deep) if (lengthOf(e) > LIMITS.deepWithoutBreak && !breaks.some((b) => Math.abs(gap(e, b)) <= 15 || Math.abs(gap(b, e)) <= 15)) found.push({ issue_type: "missing_break", severity: "low", affected_event_ids: [e.id] });

  let run: CalendarEvent[] = [];
  const close = () => {
    if (run.length >= LIMITS.backToBack) found.push({ issue_type: "back_to_back", severity: run.length >= LIMITS.backToBack + 2 ? "high" : "medium", affected_event_ids: run.map((e) => e.id) });
  };
  for (const e of meetings) {
    if (run.length && follows(run[run.length - 1], e)) run.push(e);
    else {
      close();
      run = [e];
    }
  }
  close();

  for (const e of deep) if (isLow(heat, new Date(e.start_at), zone)) found.push({ issue_type: "poor_focus_alignment", severity: "low", affected_event_ids: [e.id] });

  // Alone in its half of a day whose other half has meetings too: moved there, a whole half day is free again.
  const halves = group(meetings, (e) => `${dayOf(e, zone)}|${localHour(new Date(e.start_at), zone) < 12 ? "am" : "pm"}`);
  for (const [half, all] of halves) {
    const [day, part] = half.split("|");
    if (all.length === 1 && halves.has(`${day}|${part === "am" ? "pm" : "am"}`)) found.push({ issue_type: "isolated_meeting", severity: "low", affected_event_ids: [all[0].id] });
  }

  // A and B, and B and A, is one conflict.
  const seen = new Set<string>();
  return found.filter((i) => {
    const key = [i.issue_type, ...[...i.affected_event_ids].sort(), i.day ?? ""].join("|");
    return !seen.has(key) && seen.add(key);
  });
}
function group<T>(items: T[], keyOf: (item: T) => string): Map<string, T[]> {
  const all = new Map<string, T[]>();
  for (const item of items) all.set(keyOf(item), [...(all.get(keyOf(item)) ?? []), item]);
  return all;
}
const follows = (a: CalendarEvent, b: CalendarEvent): boolean => gap(a, b) >= 0 && gap(a, b) < LIMITS.breakBetween;
/** One of the worst hours, unless it is among the best as well: that says nothing. */
export function isLow(heat: Heatmap, at: Date, zone: string): boolean {
  const [day, hour] = [dayName(zonedDay(at, zone)), localHour(at, zone)];
  const is = (c: { day_of_week: string; hour_start: number }): boolean => c.day_of_week === day && c.hour_start === hour;
  return heat.bottom.some(is) && !heat.top.some(is);
}

/** What the calendar says about a week: what to change in the coming one, and how the last one went. */
@Injectable()
export class CalendarReview {
  private readonly log = new Logger("calendar-review");

  constructor(
    private readonly db: Db, private readonly cache: Cache, private readonly settings: TimeSettingsStore, private readonly calendar: CalendarEvents, private readonly planner: TimePlanner,
    private readonly events: Events, private readonly mail: MailService, private readonly sender: ChannelSender, private readonly registry: ActionRegistry,
  ) {}

  /** Monday at six and Sunday at eight, where the workspace is. Each is started once, also when it finds nothing. */
  async weekly(now = new Date()): Promise<void> {
    const cards = await this.db.calendar_connections.findMany({ where: { is_active: true }, distinct: ["organization_id"], select: { organization_id: true } });
    for (const { organization_id } of cards) {
      try {
        const s = await this.settings.get(organization_id);
        const [day, hour] = [zonedDay(now, s.timezone), localHour(now, s.timezone)];
        const monday = day.getUTCDay() === 1 && hour >= 6 && hour < 12;
        const sunday = day.getUTCDay() === 0 && hour >= 8 && hour < 14;
        if (!monday && !sunday) continue;
        if (!(await this.registry.enabled(organization_id, "time")) || !(await this.cache.add(`calendar-weekly:${organization_id}:${isoDay(day)}`, 1, 3 * 24 * 3600))) continue;
        if (monday) await this.reschedule({ organizationId: organization_id, me: null }, {}, s.ai_auto, now);
        else await this.report({ organizationId: organization_id, me: null }, {}, s.ai_auto, now);
      } catch (e) {
        this.log.error(`${organization_id}: ${(e as Error).message}`);
      }
    }
  }

  async reschedule(ctx: Who, input: { week_start?: string | null; dry_run?: boolean | null }, useAi = true, now = new Date()) {
    const org = ctx.organizationId;
    if (!(await this.settings.connections(org)).length) return { status: "ok", issues_detected: 0, proposals: [], skipped: "no_connection" };
    const s = await this.settings.get(org);
    const monday = mondayOf(readTime(input.week_start, s.timezone) ?? now, s.timezone);
    const [from, to] = [midnight(monday, s.timezone), midnight(addDays(monday, 7), s.timezone)];
    const about = { status: "ok", week_start: from.toISOString() };
    const before = await this.db.reschedule_proposals.findMany({ where: { organization_id: org, week_start: monday }, orderBy: { created_at: "asc" } });
    if (before.length && !input.dry_run) return { ...about, run_id: before[0].run_id, issues_detected: before.length, proposals: before.map((p) => ({ proposal_id: p.id, issue_type: p.issue_type, severity: p.severity })), idempotent: true };

    const heat = await this.planner.heatmap(org);
    const events = await this.calendar.window(org, from, to);
    const issues = issuesIn(events, heat, s.timezone);
    if (!issues.length) return { ...about, issues_detected: 0, issue_types: [], proposals: [] };
    const fixes = (await this.fixes(ctx, s, issues, events, heat, to, useAi, now)).filter((p) => p.confidence >= LIMITS.confidence);
    const issue_types = [...new Set(issues.map((i) => i.issue_type))];
    if (input.dry_run) return { ...about, issues_detected: issues.length, issue_types, proposals: fixes, dry_run: true };

    const run_id = randomUUID();
    const proposals = [];
    for (const p of fixes) {
      const row = await this.db.reschedule_proposals.create({ data: { organization_id: org, run_id, week_start: monday, issue_type: p.issue_type, severity: p.severity, affected_event_ids: p.affected_event_ids, recommendation: p.recommendation as Prisma.InputJsonObject, reasoning: p.reasoning || null, confidence: p.confidence, expires_at: to } });
      proposals.push({ proposal_id: row.id, ...p });
    }
    let escalated = false;
    if (proposals.length) {
      await this.events.tellAdmins(org, "time_reschedule_digest", `Weekly schedule review: ${proposals.length} suggestions for the week of ${isoDay(monday)}`, "/time#planner");
      if (s.reminder_channels_enabled.email) await this.email(org, "Weekly schedule review", this.reviewText(proposals, isoDay(monday)));
      escalated = await this.escalate(org, s, proposals.filter((p) => p.severity === "high").length, isoDay(monday));
    }
    return { ...about, run_id, issues_detected: issues.length, issue_types, proposals, escalated, generated_at: new Date().toISOString() };
  }

  private async fixes(ctx: Who, s: TimeSettings, issues: Issue[], events: CalendarEvent[], heat: Heatmap, until: Date, useAi: boolean, now: Date): Promise<Fix[]> {
    const known = new Set(events.map((e) => e.id));
    if (useAi) {
      const facts = { timezone: s.timezone, issues, events: events.map(({ id, title, start_at, end_at, event_type, status, attendees }) => ({ id, title, start_at, end_at, event_type, status, attendees: attendees.length })), working_hours: s.working_hours, focus_windows: s.focus_windows, productive_windows: heat.top, unproductive_windows: heat.bottom };
      const { answer } = await this.planner.ask(ctx, s, "auto_reschedule", 'For each issue propose ONE concrete change that does not clash with the other events and stays inside the working hours. Move deep work INTO the productive windows and away from the unproductive ones. Use the event ids exactly as given. For add_break fill additional_event. Return ONLY JSON: {"proposals":[{"issue_type":"...","severity":"low|medium|high","affected_event_ids":["id"],"recommendation":{"action":"move|split|shorten|add_break|cancel_suggestion","target_event_id":"id","proposed_start_at":"ISO|null","proposed_end_at":"ISO|null","additional_event":{"title":"...","start_at":"ISO","end_at":"ISO"}},"reasoning":"...","confidence":0.0}]}', facts, FIXES, 0.3, 3000);
      // An event it made up cannot be moved.
      if (answer) return answer.proposals.map((p) => ({ ...p, affected_event_ids: p.affected_event_ids.filter((id) => known.has(id)) })).filter((p) => p.recommendation.action === "add_break" || p.recommendation.action === "cancel_suggestion" || known.has(p.recommendation.target_event_id ?? ""));
    }
    // Without the AI only what cannot stay is said, with the next free time of the same length.
    const fixed: Fix[] = [];
    const taken: { start_at: string; end_at: string }[] = [];
    for (const i of issues.filter((v) => v.issue_type === "hard_conflict")) {
      const target = events.find((e) => e.id === i.affected_event_ids[0])!;
      const start = Math.max(now.getTime(), Date.parse(target.start_at));
      const windows = start < until.getTime() ? await this.planner.free(ctx.organizationId, lengthOf(target), 0, new Date(start), until, "any", LIMITS.candidates) : [];
      const slot = windows.find((w) => !taken.some((t) => w.start_at < t.end_at && w.end_at > t.start_at));
      if (slot) taken.push(slot);
      fixed.push({ issue_type: i.issue_type, severity: i.severity, affected_event_ids: i.affected_event_ids, confidence: 0.6, reasoning: slot ? "These overlap. This is the next free time of the same length." : "These overlap. Move one of them by hand.", recommendation: { action: "move", target_event_id: target.id, proposed_start_at: slot?.start_at ?? null, proposed_end_at: slot?.end_at ?? null } });
    }
    return fixed;
  }

  async apply(ctx: ActionContext, id: string | null | undefined, provider?: string | null) {
    const row = await this.proposal(ctx.organizationId, id);
    // Taken first: two presses move the event once.
    if (row.expires_at <= new Date() || !(await this.db.reschedule_proposals.updateMany({ where: { id: row.id, status: "pending_approval" }, data: { status: "approved", applied_at: new Date() } })).count) throw refuse("EXPIRED_PROPOSAL", "This suggestion is not waiting any more.");
    const r = (row.recommendation ?? {}) as Partial<Fix["recommendation"]>;
    try {
      const applied = r.action === "add_break"
        ? await this.calendar.create(ctx, { provider, title: r.additional_event?.title || "Break", start_at: r.additional_event?.start_at, end_at: r.additional_event?.end_at, event_type: "break" }, "ai_proposal")
        : ["move", "shorten", "split"].includes(r.action ?? "")
          ? await this.calendar.update(ctx, { id: r.target_event_id, recurrence_scope: "this_instance", ...(r.proposed_start_at ? { start_at: r.proposed_start_at } : {}), ...(r.proposed_end_at ? { end_at: r.proposed_end_at } : {}) })
          : null;
      if (!applied) throw refuse("UNSUPPORTED_ACTION", "This suggestion has to be done by hand.");
      return { status: "ok", proposal_id: row.id, applied };
    } catch (e) {
      await this.db.reschedule_proposals.update({ where: { id: row.id }, data: { status: "apply_failed", applied_at: null } });
      throw refuse("APPLY_FAILED", "This suggestion could not be applied. Change the event by hand.", { detail: codeOf(e) ?? (e as Error).message });
    }
  }

  async reject(organizationId: string, id: string | null | undefined, reason?: string | null) {
    const row = await this.proposal(organizationId, id);
    await this.db.reschedule_proposals.updateMany({ where: { id: row.id, status: { not: "approved" } }, data: { status: "rejected", rejected_at: new Date(), rejection_reason: reason } });
    return { status: "ok", proposal_id: row.id };
  }

  private async proposal(organization_id: string, id: string | null | undefined): Promise<reschedule_proposals> {
    const row = id ? await this.db.reschedule_proposals.findFirst({ where: { id, organization_id } }) : null;
    if (!row) throw refuse("PROPOSAL_NOT_FOUND", "This suggestion was not found.");
    return row;
  }

  /** The week before this one, written once. */
  async report(ctx: Who, input: { week_start?: string | null }, useAi = true, now = new Date()) {
    const org = ctx.organizationId;
    const s = await this.settings.get(org);
    const asked = readTime(input.week_start, s.timezone);
    // On a Sunday this week is not over yet, so it is the one before.
    const monday = asked ? mondayOf(asked, s.timezone) : addDays(mondayOf(now, s.timezone), -7);
    const [from, to] = [midnight(monday, s.timezone), midnight(addDays(monday, 7), s.timezone)];
    const own = { organization_id: org, week_start: monday };
    const before = await this.db.time_reports.findUnique({ where: { organization_id_week_start: own } });
    if (before) return { status: "ok", report_id: before.id, idempotent: true, totals: before.totals, ratios: before.ratios, patterns: before.patterns, qualitative_summary: before.qualitative_summary, recommendations: before.recommendations };

    const events = (await this.calendar.window(org, from, to)).filter((e) => !e.all_day);
    const of = (type: string): number => events.filter((e) => e.event_type === type).reduce((t, e) => t + lengthOf(e), 0);
    const scheduled = events.reduce((t, e) => t + lengthOf(e), 0);
    const hours = (minutes: number): number => Math.round(minutes / 6) / 10;
    const totals = { total_scheduled_hours: hours(scheduled), total_free_hours: hours(Math.max(0, workingMinutes(monday, 7, s) - scheduled)), meetings_hours: hours(of("meeting")), deep_work_hours: hours(of("deep_work")), admin_hours: hours(of("admin")), break_hours: hours(of("break")), personal_hours: hours(of("personal")) };
    const share = (type: string): number => (scheduled ? Math.round((100 * of(type)) / scheduled) : 0);
    const ratios: Ratios = { deep_work_pct: share("deep_work"), meetings_pct: share("meeting"), admin_pct: share("admin"), break_pct: share("break"), personal_pct: share("personal") };

    const last = (await this.db.time_reports.findUnique({ where: { organization_id_week_start: { ...own, week_start: addDays(monday, -7) } } }))?.ratios as Ratios | undefined;
    // In points. Without a week before there is nothing to compare with, which is not the same as no change.
    const delta = (key: string): number | null => (typeof last?.[key] === "number" ? ratios[key] - last[key] : null);
    const days = [...group(events, (e) => dayName(zonedDay(new Date(e.start_at), s.timezone)))].sort((a, b) => b[1].length - a[1].length);
    const patterns = { peak_productive_windows: await this.planner.peaks(org), most_fragmented_day: days[0]?.[0] ?? null, back_to_back_streaks: streaks(events.filter((e) => e.event_type === "meeting")), meetings_vs_last_week_delta_pct: delta("meetings_pct"), deep_work_vs_last_week_delta_pct: delta("deep_work_pct") };

    let summary: string | null = "No scheduled activity this week.";
    let recommendations: string[] = [];
    let ai_failure = false;
    if (scheduled) {
      const { answer } = useAi ? await this.planner.ask(ctx, s, "generate_time_report", 'Write a look back of 100 to 150 words at the week of the owner and exactly 3 concrete recommendations for next week. Return ONLY JSON: {"qualitative_summary":"...","recommendations":["...","...","..."]}', { totals, ratios, patterns, target_ratios: s.target_ratios }, NARRATIVE, 0.4, 1200) : { answer: null };
      ai_failure = useAi && !answer;
      summary = answer?.qualitative_summary || null;
      recommendations = answer?.recommendations ?? [];
    }
    const { count } = await this.db.time_reports.createMany({ data: [{ ...own, week_end: addDays(monday, 7), totals, ratios, patterns, qualitative_summary: summary, recommendations }], skipDuplicates: true });
    const row = await this.db.time_reports.findUniqueOrThrow({ where: { organization_id_week_start: own } });
    if (count) {
      const { dashboard, email } = s.reminder_channels_enabled;
      if (dashboard) await this.events.tellAdmins(org, "time_report", `Your weekly time report is ready: ${isoDay(monday)}`, "/time#planner");
      const emailed = email ? await this.email(org, "Your weekly time report", reportText(totals, ratios, summary, recommendations)) : false;
      await this.db.time_reports.update({ where: { id: row.id }, data: { channels_delivered: { dashboard: Boolean(dashboard), email: emailed } } });
      await this.db.time_settings.update({ where: { organization_id: org }, data: { last_report_generated_at: new Date() } });
    }
    return { status: "ok", report_id: row.id, week_start: from.toISOString(), totals, ratios, patterns, qualitative_summary: summary, recommendations, ai_failure };
  }

  /** True only when it went out. */
  async email(organizationId: string, subject: string, body: string): Promise<boolean> {
    const to = await this.settings.ownerEmail(organizationId);
    if (!to || !this.mail.ready) return false;
    const org = await this.db.organizations.findUnique({ where: { id: organizationId }, select: { name: true } });
    try {
      await this.mail.note(to, subject, org?.name ?? "", body);
      return true;
    } catch (e) {
      this.log.warn(`email: ${(e as Error).message}`);
      return false;
    }
  }

  /** More than two that cannot wait go to the owner's phone as well, when they asked for that. */
  private async escalate(organizationId: string, s: TimeSettings, high: number, week: string): Promise<boolean> {
    if (high <= 2 || !s.reminder_channels_enabled.whatsapp || !s.owner_phone) return false;
    const { sent } = await this.sender.send(organizationId, "whatsapp", s.owner_phone, { body: `${high} scheduling conflicts need your attention for the week of ${week}. Open your schedule review to resolve them.` }, { ignoreQuiet: true, ignoreThrottle: true, key: `time-reschedule:${organizationId}:${week}` });
    return sent;
  }

  private reviewText(proposals: Fix[], week: string): string {
    const lines = [...proposals].sort((a, b) => SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity)).map((p) => `· [${p.severity.toUpperCase()}] ${p.issue_type.replace(/_/g, " ")}${p.reasoning ? ` — ${p.reasoning}` : ""}`);
    return cut([`Your schedule for the week of ${week} has ${proposals.length} suggestion(s):`, "", ...lines, "", "Open your schedule review to approve or dismiss them."].join("\n"), 10_000);
  }
}

const streaks = (meetings: CalendarEvent[]): number => {
  let run = 0;
  let count = 0;
  for (let i = 1; i < meetings.length; i++) {
    run = follows(meetings[i - 1], meetings[i]) ? run + 1 : 0;
    if (run + 1 >= LIMITS.backToBack) count++;
  }
  return count;
};
const reportText = (t: Record<string, number>, r: Ratios, summary: string | null, recommendations: string[]): string =>
  [summary ?? "Your weekly time report is ready.", "", `Scheduled: ${t.total_scheduled_hours}h  ·  Meetings: ${t.meetings_hours}h (${r.meetings_pct}%)  ·  Deep work: ${t.deep_work_hours}h (${r.deep_work_pct}%)`, ...(recommendations.length ? ["", "For next week:", ...recommendations.map((v, i) => `${i + 1}. ${v}`)] : [])].join("\n");
