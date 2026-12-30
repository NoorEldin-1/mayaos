import { Injectable, Logger } from "@nestjs/common";
import { Prisma, type time_events, type time_reminders } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { ChannelSender } from "../../messaging/sender.service";
import { ActionRegistry } from "../actions/registry";
import { Events } from "../events";
import { addDays, zonedDay } from "../support";
import { CalendarEvents } from "./events.service";
import { CHANNELS, later, LIMITS, midnight, minutesBetween, type ReminderChannel, type TimeSettings } from "./rules";
import { TimePlanner } from "./planner.service";
import { CalendarReview } from "./review.service";
import { TimeSettingsStore } from "./settings.service";

const MESSAGE = z.object({ short_message: z.string().min(1), detailed_message: z.string().catch("") });
interface Words { short: string; detailed: string }
type Delivered = [status: "sent" | "failed" | "skipped", id: string | null, error: string | null];

/** Tells the owner that something starts soon, once on each channel. */
@Injectable()
export class CalendarReminders {
  private readonly log = new Logger("calendar-reminders");

  constructor(
    private readonly db: Db, private readonly cache: Cache, private readonly settings: TimeSettingsStore, private readonly calendar: CalendarEvents, private readonly planner: TimePlanner, private readonly review: CalendarReview,
    private readonly events: Events, private readonly sender: ChannelSender, private readonly registry: ActionRegistry,
  ) {}

  async tick(): Promise<void> {
    const waiting = await this.db.time_reminders.findMany({ where: this.due(), distinct: ["organization_id"], select: { organization_id: true } });
    for (const { organization_id } of waiting) {
      try {
        if (await this.registry.enabled(organization_id, "time")) await this.send(organization_id);
      } catch (e) {
        this.log.error(`${organization_id}: ${(e as Error).message}`);
      }
    }
  }

  private due(): Prisma.time_remindersWhereInput {
    return { delivered: false, cancelled: false, scheduled_for: { lte: new Date() } };
  }

  /** One round at a time: the job and an admin who asks for it do not work on the same lines. */
  async send(organizationId: string, batch?: number | null): Promise<object> {
    return (await this.cache.withLock(`time-reminders:${organizationId}`, 600, () => this.round(organizationId, batch))) ?? { status: "ok", skipped: "already_running" };
  }

  private async round(organization_id: string, batch?: number | null) {
    const s = await this.settings.get(organization_id);
    const on = CHANNELS.filter((c) => s.reminder_channels_enabled[c]);
    const rows = await this.db.time_reminders.findMany({ where: { organization_id, ...this.due() }, orderBy: { scheduled_for: "asc" }, take: Math.min(LIMITS.batchMax, Math.max(1, batch ?? LIMITS.batch)) });
    const summary: Record<ReminderChannel, number> = { dashboard: 0, email: 0, whatsapp: 0 };
    let delivered = 0;
    let failed = 0;
    for (const row of rows) {
      const event = await this.db.time_events.findUnique({ where: { id: row.event_id } });
      // Gone, called off, or already begun while nothing ran here: too late to say it is soon.
      if (!event || event.status !== "confirmed" || later(row.occurrence_at, 5) < new Date()) {
        await this.db.time_reminders.update({ where: { id: row.id }, data: { cancelled: true, cancelled_at: new Date() } });
        if (event?.status === "confirmed") await this.calendar.next(event, row.occurrence_at, s);
        continue;
      }
      const channels = (row.channels as ReminderChannel[]).filter((c) => on.includes(c));
      const words = await this.words(event, row, s);
      const results = new Map<ReminderChannel, string>();
      for (const channel of channels) results.set(channel, await this.once(row, event, channel, words, s));
      for (const [channel, status] of results) if (status === "sent") summary[channel]++;
      const sent = [...results.values()].includes("sent");
      const attempts = row.delivery_attempts + 1;
      const over = sent || attempts >= LIMITS.attempts;
      await this.db.time_reminders.update({ where: { id: row.id }, data: sent ? { delivered: true, delivered_at: new Date() } : { delivery_attempts: attempts, delivered: over, all_channels_failed: over } });
      if (sent) delivered++;
      else failed++;
      if (over) await this.calendar.next(event, row.occurrence_at, s);
    }
    return { status: "ok", reminders_due: rows.length, reminders_delivered: delivered, reminders_failed: failed, channels_summary: summary, completed_at: new Date().toISOString() };
  }

  /** The line is written before the message goes out, so whatever happens nobody is told twice. Only one that failed is tried again. */
  private async once(row: time_reminders, event: time_events, channel: ReminderChannel, words: Words, s: TimeSettings): Promise<string> {
    const where = { reminder_id_channel: { reminder_id: row.id, channel } };
    const { count } = await this.db.time_reminder_deliveries.createMany({ data: [{ organization_id: row.organization_id, reminder_id: row.id, event_id: event.id, channel, status: "sending" }], skipDuplicates: true });
    if (!count) {
      const again = await this.db.time_reminder_deliveries.updateMany({ where: { reminder_id: row.id, channel, status: "failed" }, data: { status: "sending" } });
      if (!again.count) return (await this.db.time_reminder_deliveries.findUnique({ where }))?.status ?? "failed";
    }
    let result: Delivered;
    try {
      result = await this.deliver(row, event, channel, words, s);
    } catch (e) {
      this.log.warn(`${channel}: ${(e as Error).message}`);
      result = ["failed", null, (e as Error).message];
    }
    const [status, provider_message_id, error] = result;
    await this.db.time_reminder_deliveries.update({ where, data: { status, provider_message_id, error: error && cut(error, 500), sent_at: status === "sent" ? new Date() : null } });
    return status;
  }

  private async deliver(row: time_reminders, event: time_events, channel: ReminderChannel, words: Words, s: TimeSettings): Promise<Delivered> {
    const org = row.organization_id;
    if (channel === "dashboard") {
      await this.events.tellAdmins(org, "time_reminder", cut(words.short, 500), "/time#planner");
      return ["sent", null, null];
    }
    if (channel === "email") {
      if (await this.review.email(org, `Reminder: ${event.title} in ${row.minutes_before} min`, words.detailed)) return ["sent", null, null];
      return ["skipped", null, "email_not_ready"];
    }
    if (!s.owner_phone) return ["skipped", null, "no_owner_phone"];
    // The owner asked for it, so it may ring at seven in the morning.
    const out = await this.sender.send(org, "whatsapp", s.owner_phone, { body: words.short }, { ignoreQuiet: true, ignoreThrottle: true, key: `time-reminder:${row.id}` });
    return out.sent ? ["sent", out.id, null] : [out.reason === "not_connected" ? "skipped" : "failed", null, out.reason ?? out.error ?? "whatsapp_send_failed"];
  }

  private async words(event: time_events, row: time_reminders, s: TimeSettings): Promise<Words> {
    const start = row.occurrence_at;
    const minutes = minutesBetween(event.start_at, event.end_at);
    if (s.ai_auto) {
      const day = zonedDay(start, s.timezone);
      const all = (await this.calendar.window(row.organization_id, midnight(day, s.timezone), midnight(addDays(day, 1), s.timezone))).filter((e) => e.status === "confirmed");
      const next = all.find((e) => Date.parse(e.start_at) > start.getTime());
      const facts = { event: { title: event.title, start_at: start.toISOString(), timezone: s.timezone, location: event.location }, minutes_before: row.minutes_before, events_today: all.length, next_event_title: next?.title ?? null, is_back_to_back: next ? minutesBetween(later(start, minutes), next.start_at) < LIMITS.breakBetween : false };
      const { answer } = await this.planner.ask({ organizationId: row.organization_id, me: null }, s, "send_smart_reminder", 'Write a friendly reminder. Return ONLY JSON: {"short_message":"at most 40 words","detailed_message":"at most 100 words"}', facts, MESSAGE, 0.4, 300);
      if (answer) return { short: answer.short_message, detailed: answer.detailed_message || answer.short_message };
    }
    const place = event.location || "no location";
    const when = new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, dateStyle: "full", timeStyle: "short" }).format(start);
    return { short: `${event.title} in ${row.minutes_before} min — ${place}`, detailed: `Reminder: ${event.title} starts at ${when}. Duration ${minutes} min. Location: ${place}.` };
  }
}
