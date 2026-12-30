import { Injectable, Logger } from "@nestjs/common";
import type { calendar_connections, time_events } from "@prisma/client";
import { randomUUID } from "crypto";
import { Db } from "../../common/db";
import { type ActionContext, refuse } from "../actions/registry";
import { Events } from "../events";
import { addDays, DAY, isoDay, momentIn } from "../support";
import { asJson, bodyFor, change, erase, type EventData, freshKey, insert, nameOf, outlookTurn, SignedOut, turnId } from "./calendars";
import { endBefore, expand, fromWall, isRule, rest, type Series, untilOf, wallOf } from "./recurrence";
import { type CalendarProvider, CHANNELS, type EventType, later, LIMITS, type ReminderChannel, type TimeSettings } from "./rules";
import { TimeSettingsStore } from "./settings.service";

export interface CalendarEvent {
  /** One turn of a series is the number of the series, an @, and when it is. */
  id: string;
  external_id: string | null;
  provider: string;
  title: string | null;
  description: string | null;
  start_at: string;
  end_at: string;
  timezone: string | null;
  all_day: boolean;
  location: string | null;
  attendees: string[];
  recurring_master_id: string | null;
  is_recurrence_instance: boolean;
  original_start: string | null;
  recurrence_rule: string | null;
  status: string;
  visibility: string;
  event_type: EventType;
  busy: boolean;
  has_conflict: boolean;
  conflict_with: string[];
}
export interface EventFilters { provider?: string | null; event_types?: string[] | null; status?: string | null }
export const SCOPES = ["this_instance", "this_and_future", "entire_series"] as const;
export type Scope = (typeof SCOPES)[number];
export interface ReminderInput { minutes_before: number; channels?: ReminderChannel[] | null }
export interface EventInput {
  title?: string | null;
  description?: string | null;
  location?: string | null;
  visibility?: string | null;
  event_type?: EventType | null;
  recurrence_rule?: string | null;
  recurrence_end?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  timezone?: string | null;
  all_day?: boolean | null;
  attendees?: string[] | null;
}

/** A time without a zone is meant on the clock of the workspace; a day alone starts at its midnight. */
export function readTime(value: string | null | undefined, timezone: string): Date | null {
  const text = value?.trim();
  if (!text) return null;
  const day = /^\d{4}-\d\d-\d\d$/.test(text);
  const bare = !/(Z|[+-]\d\d:?\d\d)$/i.test(text);
  const at = new Date(day ? `${text}T00:00:00Z` : bare ? `${text}Z` : text);
  if (Number.isNaN(at.getTime()) || Math.abs(at.getUTCFullYear() - 2050) > 100) return null;
  return bare ? fromWall(at.getTime(), timezone) : at;
}
const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const seriesOf = (row: Pick<time_events, "recurrence_rule" | "start_at" | "timezone" | "all_day">, s: TimeSettings): Series => ({ rule: row.recurrence_rule, start: row.start_at, timezone: row.timezone || s.timezone, allDay: row.all_day });
const dataOf = (row: time_events): EventData => ({ ...row, attendees: listOf(row.attendees) });
const spans = (e: { start_at: Date | string; end_at: Date | string }): [number, number] => [new Date(e.start_at).getTime(), new Date(e.end_at).getTime()];

/** The events of the workspace: read from our copy, written at Google or Outlook first. */
@Injectable()
export class CalendarEvents {
  private readonly log = new Logger("calendar");

  constructor(private readonly db: Db, private readonly settings: TimeSettingsStore, private readonly events: Events) {}

  /** Everything that touches this time, each turn of a series by itself, with what overlaps. */
  async window(organization_id: string, from: Date, to: Date, filters: EventFilters = {}): Promise<CalendarEvent[]> {
    const s = await this.settings.get(organization_id);
    // A whole day is kept as a day, so near the edges it can belong to the day before or after.
    const [low, high] = [addDays(from, -1), addDays(to, 1)];
    const rows = await this.db.time_events.findMany({
      where: {
        organization_id,
        OR: [
          { recurrence_rule: null, is_exception: false, status: { not: "cancelled" }, start_at: { lt: high }, end_at: { gt: low } },
          { recurrence_rule: { not: null }, is_exception: false, status: { not: "cancelled" }, start_at: { lt: high }, OR: [{ recurrence_end: null }, { recurrence_end: { gt: low } }] },
          { is_exception: true },
        ],
      },
      orderBy: { start_at: "asc" },
    });
    const all = rows.flatMap((row): CalendarEvent[] => {
      if (row.is_exception) return row.status === "cancelled" ? [] : [this.shown(row, row.start_at, row.end_at, s, row.original_start)];
      if (!row.recurrence_rule) return [this.shown(row, row.start_at, row.end_at, s, null)];
      const length = row.end_at.getTime() - row.start_at.getTime();
      const changed = new Set(rows.filter((r) => r.is_exception && r.recurring_master_id === row.id).map((r) => r.original_start?.getTime()));
      const end = new Date(Math.min(high.getTime(), Date.now() + LIMITS.expandDays * DAY));
      return expand(seriesOf(row, s), new Date(low.getTime() - length), end).filter((at) => !changed.has(at.getTime())).map((at) => this.shown(row, at, new Date(at.getTime() + length), s, at));
    });
    const [start, end] = [from.getTime(), to.getTime()];
    const found = all.filter((e) => {
      const [a, b] = spans(e);
      return a < end && (b > start || (a === b && a >= start)) && (!filters.provider || filters.provider === "all" || e.provider === filters.provider) && (!filters.event_types?.length || filters.event_types.includes(e.event_type)) && (!filters.status || filters.status === "all" || e.status === filters.status);
    }).sort((a, b) => spans(a)[0] - spans(b)[0]);
    const firm = found.filter((e) => e.status === "confirmed" && e.busy);
    firm.forEach((a, i) => {
      for (let j = i + 1; j < firm.length && spans(firm[j])[0] < spans(a)[1]; j++) {
        const b = firm[j];
        a.has_conflict = b.has_conflict = true;
        a.conflict_with.push(b.id);
        b.conflict_with.push(a.id);
      }
    });
    return found;
  }

  async list(ctx: ActionContext, input: { start?: string | null; end?: string | null; timezone?: string | null } & EventFilters) {
    const org = ctx.organizationId;
    const s = await this.settings.get(org);
    const zone = input.timezone || s.timezone;
    const [start, end] = [readTime(input.start, zone), readTime(input.end, zone)];
    if (!start || !end || start >= end) throw refuse("INVALID_RANGE", "Choose a start and a later end.");
    if (end.getTime() - start.getTime() > LIMITS.listDays * DAY + 60 * 60_000) throw refuse("RANGE_TOO_LARGE", `Choose at most ${LIMITS.listDays} days.`);
    const events = await this.window(org, start, end, input);
    const waiting = await this.db.time_reminders.findMany({ where: { organization_id: org, delivered: false, cancelled: false, scheduled_for: { gt: new Date() } }, select: { event_id: true, occurrence_at: true, minutes_before: true } });
    const shown = events.map((e) => ({
      ...e, reminders_pending: waiting.filter((r) => r.event_id === e.id.split("@")[0] && r.occurrence_at.toISOString() === e.start_at).map((r) => ({ minutes_before: r.minutes_before, delivered: false })),
    }));
    return { status: "ok", range: { start: start.toISOString(), end: end.toISOString(), timezone: zone }, events: shown, total_count: shown.length };
  }

  async create(ctx: ActionContext, input: EventInput & { provider?: string | null; enforce_no_conflict?: boolean | null; reminders?: ReminderInput[] | null; notify_attendees?: boolean | null }, source = "owner") {
    const org = ctx.organizationId;
    const s = await this.settings.get(org);
    const card = await this.settings.connection(org, input.provider);
    if (!card) throw refuse("NO_CALENDAR_CONNECTED", "Connect a calendar first.");
    const all_day = input.all_day ?? false;
    const zone = input.timezone || s.timezone;
    const [start, end] = this.times(input, all_day, zone);
    if (!start || !end || end <= start) throw refuse("INVALID_TIMES", "The end must be after the start.");
    const conflicts = await this.conflicts(org, start, end);
    if (input.enforce_no_conflict && conflicts.length) throw refuse("HAS_CONFLICTS", "Something else is planned at that time.", { conflicts });
    const recurrence_rule = this.rule(input.recurrence_rule, input.recurrence_end, start, zone, all_day);
    const data: EventData = {
      title: input.title?.trim() || "(untitled)", description: input.description ?? null, start_at: start, end_at: end, timezone: zone, all_day, location: input.location ?? null, attendees: (input.attendees ?? []).slice(0, LIMITS.attendees),
      recurrence_rule, recurrence_end: untilOf({ rule: recurrence_rule, start, timezone: zone, allDay: all_day }), status: "confirmed", visibility: input.visibility ?? "default", event_type: input.event_type ?? "other", busy: true,
    };
    const row = await this.add(card, data, input.notify_attendees ?? s.notify_attendees_on_change, s, source);
    const reminders = await this.remind(row, s, input.reminders);
    return { status: "ok", id: row.id, name: row.title, external_id: row.external_id, provider: row.provider, created_at: row.created_at.toISOString(), conflicts, reminders_scheduled: reminders };
  }

  async update(ctx: ActionContext, input: EventInput & { id?: string | null; original_start?: string | null; recurrence_scope?: string | null; notify_attendees?: boolean | null }) {
    const org = ctx.organizationId;
    const s = await this.settings.get(org);
    const { row, master, original } = await this.find(org, input.id, input.original_start, s);
    const scope = this.scopeOf(row, input.recurrence_scope);
    const card = await this.connected(org, row.provider);
    const named = Object.entries(input).filter(([k, v]) => v !== undefined && !["id", "original_start", "recurrence_scope", "notify_attendees", "timezone"].includes(k));
    if (!named.length) throw refuse("NO_FIELDS_TO_UPDATE", "Nothing was changed.");
    const notify = input.notify_attendees ?? s.notify_attendees_on_change;

    const series = master ?? row;
    const turn = original ?? row.original_start ?? row.start_at;
    // The times the person was looking at: one turn of the series, or the event itself.
    const seen = row.is_exception || !original ? { start: row.start_at, end: row.end_at } : { start: original, end: new Date(original.getTime() + row.end_at.getTime() - row.start_at.getTime()) };
    const all_day = input.all_day ?? row.all_day;
    const zone = input.timezone || row.timezone || s.timezone;
    const [asked, till] = this.times(input, all_day, zone);
    if ((input.start_at != null && !asked) || (input.end_at != null && !till)) throw refuse("INVALID_TIMES", "The time is not valid.");
    const start = asked ?? seen.start;
    const end = till ?? new Date(start.getTime() + seen.end.getTime() - seen.start.getTime());
    if (end <= start) throw refuse("INVALID_TIMES", "The end must be after the start.");
    const moved = start.getTime() !== seen.start.getTime() || end.getTime() !== seen.end.getTime() || all_day !== row.all_day;
    const words = {
      ...(input.title !== undefined ? { title: input.title?.trim() || "(untitled)" } : {}), ...(input.description !== undefined ? { description: input.description } : {}), ...(input.location !== undefined ? { location: input.location } : {}),
      ...(input.visibility ? { visibility: input.visibility } : {}), ...(input.event_type ? { event_type: input.event_type } : {}), ...(input.attendees !== undefined ? { attendees: (input.attendees ?? []).slice(0, LIMITS.attendees) } : {}), ...(input.timezone ? { timezone: input.timezone } : {}),
    };

    let result = row;
    let made: time_events | null = null;
    if (!scope || (scope === "this_instance" && row.is_exception)) {
      const rule = scope ? null : input.recurrence_rule === undefined && input.recurrence_end === undefined ? row.recurrence_rule : this.rule(input.recurrence_rule === undefined ? row.recurrence_rule : input.recurrence_rule, input.recurrence_end, start, zone, all_day);
      result = await this.change(card, row, { ...dataOf(row), ...words, start_at: start, end_at: end, all_day, recurrence_rule: rule, recurrence_end: untilOf({ rule, start, timezone: zone, allDay: all_day }) }, notify, s);
    } else if (scope === "this_instance") {
      made = await this.changeTurn(card, row, turn, { ...dataOf(row), ...words, start_at: start, end_at: end, all_day, recurrence_rule: null, recurrence_end: null }, notify, s);
    } else {
      const whole = scope === "entire_series" || turn <= series.start_at;
      // Nine o'clock moves to ten in summer and in winter, so the clock is moved and not the moment.
      const shift = wallOf(start, zone) - wallOf(seen.start, zone);
      const first = whole ? fromWall(wallOf(series.start_at, zone) + shift, zone) : start;
      const kept = input.recurrence_rule !== undefined || input.recurrence_end !== undefined ? this.rule(input.recurrence_rule === undefined ? series.recurrence_rule : input.recurrence_rule, input.recurrence_end, first, zone, all_day) : onNewDay(whole ? series.recurrence_rule : rest(seriesOf(series, s), turn), seen.start, start, zone);
      const data: EventData = { ...dataOf(series), ...words, start_at: first, end_at: new Date(first.getTime() + end.getTime() - start.getTime()), all_day, recurrence_rule: kept, recurrence_end: untilOf({ rule: kept, start: first, timezone: zone, allDay: all_day }) };
      if (whole) {
        result = await this.change(card, series, data, notify, s);
        // Turns that were changed one by one belong to the old times. What the provider kept of them comes back with the next sync.
        if (moved || kept !== series.recurrence_rule) await this.db.time_events.deleteMany({ where: { organization_id: org, recurring_master_id: series.id } });
      } else {
        made = await this.add(card, data, notify, s, series.created_by_source);
        await this.stop(card, series, turn, notify, s);
        const list = await this.usualFor(series.id);
        await this.db.time_reminders.deleteMany({ where: { event_id: series.id, delivered: false, occurrence_at: { gte: turn } } });
        if (list.length) await this.remind(made, s, list);
        result = series;
      }
      await this.refresh(card);
    }
    const target = made ?? result;
    if (moved && !made) await this.keepReminders(result.id, result, s);
    return {
      status: "ok", id: row.id, name: target.title, external_id: target.external_id, provider: row.provider, updated_at: new Date().toISOString(), recurrence_scope_applied: scope, new_exception_id: scope === "this_instance" ? (made?.id ?? row.id) : null, new_series_id: scope === "this_and_future" ? (made?.id ?? null) : null,
      conflicts: await this.conflicts(org, start, end, [target.id, series.id]), reminders_updated: moved,
    };
  }

  async remove(ctx: ActionContext, input: { id?: string | null; original_start?: string | null; recurrence_scope?: string | null; notify_attendees?: boolean | null }) {
    const org = ctx.organizationId;
    const s = await this.settings.get(org);
    const { row, master, original } = await this.find(org, input.id, input.original_start, s);
    const scope = this.scopeOf(row, input.recurrence_scope);
    const card = await this.settings.connection(org, row.provider);
    const notify = input.notify_attendees ?? s.notify_attendees_on_change;
    const series = master ?? row;
    const turn = original ?? row.original_start ?? row.start_at;
    let cancelled = 0;
    const forget = async (ids: string[], from?: Date) => {
      const { count } = await this.db.time_reminders.updateMany({ where: { organization_id: org, event_id: { in: ids }, delivered: false, cancelled: false, ...(from ? { occurrence_at: { gte: from } } : {}) }, data: { cancelled: true, cancelled_at: new Date() } });
      cancelled += count;
    };
    const write = (work: (token: string) => Promise<void>) => (card ? this.provider(card, "PROVIDER_DELETE_FAILED", work) : Promise.resolve());

    if (scope === "this_instance") {
      await write(async (token) => {
        const name = row.is_exception ? row.external_id : row.external_id && (await this.turnName(card!, token, row, turn));
        if (name) await erase(card!, token, name, notify);
      });
      const gone = { status: "cancelled", is_exception: true, recurring_master_id: series.id, original_start: turn };
      if (row.is_exception) await this.db.time_events.update({ where: { id: row.id }, data: gone });
      else await this.db.time_events.create({ data: { ...gone, organization_id: org, connection_id: row.connection_id, provider: row.provider, title: row.title, start_at: turn, end_at: new Date(turn.getTime() + row.end_at.getTime() - row.start_at.getTime()), all_day: row.all_day, timezone: row.timezone } });
      const list = await this.usualFor(series.id);
      const about = await this.db.time_reminders.updateMany({ where: { organization_id: org, event_id: { in: [row.id, series.id] }, occurrence_at: { in: [turn, row.start_at] }, delivered: false, cancelled: false }, data: { cancelled: true, cancelled_at: new Date() } });
      cancelled = about.count;
      if (!row.is_exception && list.length) await this.remind(series, s, list, new Date(Math.max(turn.getTime() + 1, Date.now())));
    } else if (scope === "this_and_future" && turn > series.start_at) {
      if (!card) throw refuse("NO_CALENDAR_CONNECTED", "Connect a calendar first.");
      await this.stop(card, series, turn, notify, s, "PROVIDER_DELETE_FAILED");
      await forget([series.id], turn);
    } else {
      const { external_id } = series;
      if (external_id) await write((token) => erase(card!, token, external_id, notify));
      const own = await this.db.time_events.findMany({ where: { organization_id: org, recurring_master_id: series.id }, select: { id: true } });
      const ids = [series.id, ...own.map((e) => e.id)];
      await forget(ids);
      await this.db.time_events.deleteMany({ where: { organization_id: org, id: { in: ids } } });
    }
    return { status: "ok", id: input.id, name: row.title, external_id: row.external_id, provider: row.provider, recurrence_scope_applied: scope, reminders_cancelled: cancelled, deleted_at: new Date().toISOString() };
  }

  /** Writes the reminders of the next time this event happens. Without a list, the usual ones. */
  async remind(event: time_events, s: TimeSettings, wanted?: ReminderInput[] | null, after = new Date()) {
    const on = CHANNELS.filter((c) => s.reminder_channels_enabled[c]);
    const at = event.recurrence_rule ? await this.turnAfter(event, after, s) : event.start_at;
    if (!at) return [];
    const start = event.all_day ? momentIn(isoDay(at), "00:00", s.timezone) : at;
    const list = wanted ?? s.default_reminder_offsets_min.map((minutes_before) => ({ minutes_before, channels: null }));
    const rows = list.flatMap((r) => {
      const channels = r.channels ? on.filter((c) => r.channels!.includes(c)) : on;
      const scheduled_for = later(start, -r.minutes_before);
      return r.minutes_before < 1 || !channels.length || scheduled_for <= new Date() ? [] : [{ id: randomUUID(), organization_id: event.organization_id, event_id: event.id, occurrence_at: start, minutes_before: r.minutes_before, channels: channels as string[], scheduled_for }];
    });
    if (rows.length) await this.db.time_reminders.createMany({ data: rows, skipDuplicates: true });
    return rows.map(({ id, minutes_before, channels, scheduled_for }) => ({ reminder_id: id, minutes_before, channels, scheduled_for: scheduled_for.toISOString() }));
  }

  /** The same reminders for the turn after this one. */
  async next(event: time_events, after: Date, s: TimeSettings): Promise<void> {
    if (event.recurrence_rule) await this.remind(event, s, await this.usualFor(event.id), new Date(Math.max(after.getTime() + 1, Date.now())));
  }

  /** The event was moved, here or at the provider: whoever waited for a reminder gets it at the new time. */
  async keepReminders(from: string, event: time_events, s: TimeSettings): Promise<void> {
    const list = await this.usualFor(from);
    if (!list.length) return;
    await this.db.time_reminders.deleteMany({ where: { event_id: from, delivered: false } });
    await this.remind(event, s, list);
  }

  private async usualFor(event_id: string): Promise<ReminderInput[]> {
    const rows = await this.db.time_reminders.findMany({ where: { event_id, cancelled: false }, distinct: ["minutes_before"], orderBy: { scheduled_for: "desc" }, select: { minutes_before: true, channels: true } });
    return rows.map((r) => ({ minutes_before: r.minutes_before, channels: listOf(r.channels) as ReminderChannel[] }));
  }

  private async turnAfter(event: time_events, after: Date, s: TimeSettings): Promise<Date | null> {
    const own = await this.db.time_events.findMany({ where: { organization_id: event.organization_id, recurring_master_id: event.id }, select: { original_start: true } });
    const changed = new Set(own.map((e) => e.original_start?.getTime()));
    return expand(seriesOf(event, s), after, addDays(after, LIMITS.expandDays)).find((at) => !changed.has(at.getTime())) ?? null;
  }

  /** What else is planned then. */
  async conflicts(organizationId: string, start: Date, end: Date, but: string[] = []) {
    const events = await this.window(organizationId, start, end);
    return events.filter((e) => e.status === "confirmed" && e.busy && !but.includes(e.id.split("@")[0])).slice(0, 20).map(({ id, title, start_at, end_at }) => ({ id, title, start_at, end_at }));
  }

  /** The provider first: what it does not take is not in our copy either. */
  private async add(card: calendar_connections, data: EventData, notify: boolean, s: TimeSettings, source: string): Promise<time_events> {
    const id = randomUUID();
    const external_id = await this.provider(card, "PROVIDER_WRITE_FAILED", (token) => insert(card, token, bodyFor(card.provider as CalendarProvider, { ...data, id }, s.timezone), notify && data.attendees.length > 0));
    const own = { organization_id: card.organization_id, provider: card.provider, external_id };
    const row = { ...pickData(data), created_by_source: source, connection_id: card.id };
    // A sync that ran in between may have brought it already.
    return this.db.time_events.upsert({ where: { organization_id_provider_external_id: own }, create: { id, ...own, ...row }, update: row });
  }

  private async change(card: calendar_connections, row: time_events, data: EventData, notify: boolean, s: TimeSettings): Promise<time_events> {
    const { external_id } = row;
    if (external_id) await this.provider(card, "PROVIDER_WRITE_FAILED", (token) => change(card, token, external_id, bodyFor(card.provider as CalendarProvider, { ...data, id: row.id }, s.timezone, true), notify && data.attendees.length > 0));
    return this.db.time_events.update({ where: { id: row.id }, data: pickData(data) });
  }

  private async changeTurn(card: calendar_connections, master: time_events, turn: Date, data: EventData, notify: boolean, s: TimeSettings): Promise<time_events> {
    const external_id = await this.provider(card, "PROVIDER_WRITE_FAILED", async (token) => {
      const name = await this.turnName(card, token, master, turn);
      return change(card, token, name, bodyFor(card.provider as CalendarProvider, { ...data, id: master.id }, s.timezone, true), notify && data.attendees.length > 0);
    });
    const own = { organization_id: card.organization_id, provider: card.provider, external_id };
    const row = { ...pickData(data), connection_id: card.id, recurring_master_id: master.id, is_exception: true, original_start: turn, created_by_source: master.created_by_source };
    const made = await this.db.time_events.upsert({ where: { organization_id_provider_external_id: own }, create: { ...own, ...row }, update: row });
    const list = await this.usualFor(master.id);
    await this.db.time_reminders.deleteMany({ where: { event_id: master.id, occurrence_at: turn, delivered: false } });
    if (list.length) await this.remind(made, s, list);
    await this.next(master, turn, s);
    return made;
  }

  /** The series ends before this turn. */
  private async stop(card: calendar_connections, series: time_events, turn: Date, notify: boolean, s: TimeSettings, code = "PROVIDER_WRITE_FAILED"): Promise<void> {
    const recurrence_rule = endBefore(series.recurrence_rule!, turn, series.all_day);
    const data = { ...dataOf(series), recurrence_rule };
    if (series.external_id) await this.provider(card, code, (token) => change(card, token, series.external_id!, bodyFor(card.provider as CalendarProvider, { ...data, id: series.id }, s.timezone, true), notify && data.attendees.length > 0));
    await this.db.time_events.update({ where: { id: series.id }, data: { recurrence_rule, recurrence_end: untilOf(seriesOf({ ...series, recurrence_rule }, s)) } });
    await this.db.time_events.deleteMany({ where: { organization_id: series.organization_id, recurring_master_id: series.id, original_start: { gte: turn } } });
  }

  private turnName(card: calendar_connections, token: string, master: time_events, turn: Date): Promise<string> {
    return card.provider === "google" ? Promise.resolve(turnId(master.external_id!, turn, master.all_day)) : outlookTurn(card, token, master.external_id!, turn);
  }

  private async provider<T>(card: calendar_connections, code: string, work: (token: string) => Promise<T>): Promise<T> {
    try {
      return await work(await freshKey(this.db, card));
    } catch (e) {
      const message = (e as Error).message;
      this.log.warn(`${card.provider}: ${message}`);
      if (e instanceof SignedOut) await this.db.calendar_connections.update({ where: { id: card.id }, data: { sync_status: "auth_failed", last_sync_error: message.slice(0, 500) } });
      throw refuse(code, e instanceof SignedOut ? `Reconnect your ${nameOf(card.provider)} calendar.` : `${nameOf(card.provider)} did not take this change. Please try again.`, { detail: message.slice(0, 300) });
    }
  }

  private async connected(organizationId: string, provider: string): Promise<calendar_connections> {
    const card = await this.settings.connection(organizationId, provider);
    if (!card) throw refuse("NO_CALENDAR_CONNECTED", "Connect a calendar first.");
    return card;
  }

  private scopeOf(row: time_events, scope: string | null | undefined): Scope | null {
    if (!row.recurrence_rule && !row.recurring_master_id) return null;
    const known = SCOPES.find((v) => v === scope);
    if (!known) throw refuse("RECURRENCE_SCOPE_REQUIRED", "This event repeats. Say whether you mean this one, this and the next ones, or all of them.");
    return known;
  }

  private async find(organization_id: string, id: string | null | undefined, original: string | null | undefined, s: TimeSettings): Promise<{ row: time_events; master: time_events | null; original: Date | null }> {
    const [key, at] = (id ?? "").split("@");
    let row = key ? await this.db.time_events.findFirst({ where: { id: key, organization_id, status: { not: "cancelled" } } }) : null;
    if (!row) throw refuse("EVENT_NOT_FOUND", "This event is not in the calendar any more.");
    const turn = row.recurrence_rule ? readTime(original, row.timezone || s.timezone) ?? readTime(at, "UTC") : null;
    // That turn may have been changed by itself since the page was opened.
    if (turn) row = (await this.db.time_events.findFirst({ where: { organization_id, recurring_master_id: key, original_start: turn, status: { not: "cancelled" } } })) ?? row;
    const master = row.recurring_master_id ? await this.db.time_events.findFirst({ where: { id: row.recurring_master_id, organization_id } }) : null;
    return { row, master, original: row.is_exception ? null : turn };
  }

  private times(input: EventInput, allDay: boolean, zone: string): [Date | null, Date | null] {
    if (!allDay) return [readTime(input.start_at, zone), readTime(input.end_at, zone)];
    const day = (value: string | null | undefined): Date | null => {
      const at = readTime(value, zone);
      return at && new Date(`${new Date(wallOf(at, zone)).toISOString().slice(0, 10)}T00:00:00Z`);
    };
    const [start, end] = [day(input.start_at), day(input.end_at)];
    // From the 3rd to the 3rd is one day.
    return [start, start && end && end.getTime() === start.getTime() ? addDays(start, 1) : end];
  }

  private rule(rule: string | null | undefined, until: string | null | undefined, start: Date, zone: string, allDay: boolean): string | null {
    const text = rule?.trim();
    if (!text) return null;
    if (!isRule(text)) throw refuse("INVALID_RECURRENCE", "This repetition is not understood.");
    const end = readTime(until, zone);
    return end && end > start ? endBefore(text, /^\d{4}-\d\d-\d\d$/.test(until!.trim()) ? addDays(end, 1) : end, allDay) : text;
  }

  private shown(row: time_events, start: Date, end: Date, s: TimeSettings, turn: Date | null): CalendarEvent {
    const local = (at: Date): Date => (row.all_day ? momentIn(isoDay(at), "00:00", s.timezone) : at);
    return {
      id: row.recurrence_rule && turn ? `${row.id}@${turn.toISOString()}` : row.id, external_id: row.external_id, provider: row.provider, title: row.title, description: row.description, start_at: local(start).toISOString(), end_at: local(end).toISOString(), timezone: row.timezone, all_day: row.all_day, location: row.location,
      attendees: listOf(row.attendees), recurring_master_id: row.recurrence_rule ? row.id : row.recurring_master_id, is_recurrence_instance: turn !== null, original_start: turn?.toISOString() ?? null, recurrence_rule: row.recurrence_rule, status: row.status, visibility: row.visibility, event_type: row.event_type as EventType, busy: row.busy, has_conflict: false, conflict_with: [],
    };
  }

  /** The provider may have changed more than we asked for. */
  private refresh(card: calendar_connections): Promise<void> {
    return this.events.later("calendar-sync", { id: card.id }).catch((e: Error) => this.log.warn(e.message));
  }
}

/** Only what an event says, without the numbers of the row it came from. */
const pickData = (data: EventData): ReturnType<typeof asJson> => {
  const { title, description, start_at, end_at, timezone, all_day, location, attendees, recurrence_rule, recurrence_end, status, visibility, event_type, busy } = data;
  return asJson({ title, description, start_at, end_at, timezone, all_day, location, attendees, recurrence_rule, recurrence_end, status, visibility, event_type, busy });
};

const NAMES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** "Every Monday" that is moved to a Tuesday is every Tuesday from then on. */
function onNewDay(rule: string | null, from: Date, to: Date, zone: string): string | null {
  const [a, b] = [from, to].map((at) => NAMES[new Date(wallOf(at, zone)).getUTCDay()]);
  return rule && a !== b ? rule.replace(/BYDAY=([A-Z]{2})(?=;|$)/im, (all, day: string) => (day.toUpperCase() === a ? `BYDAY=${b}` : all)) : rule;
}
