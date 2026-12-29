import { Injectable } from "@nestjs/common";
import type { business_settings, Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { ApiError } from "../common/http";
import { Events } from "./events";
import { addDays, isoDay, zonedDay } from "./support";

/** Opening hours: a weekday (0 is Sunday) to its first and last minute. A day left out is closed; none at all means always open. */
export type Hours = Partial<Record<string, [string, string] | null>>;
export interface Slot {
  /** Local time of the business, as it is said and written: 2026-12-30 10:00. */
  label: string;
  at: Date;
}
type Settings = Pick<business_settings, "organization_id" | "timezone" | "call_hours" | "booking_minutes">;

const DAYS_AHEAD = 14;
const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The minute of the day in a time zone. */
export function localMinutes(at: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return minutesOf(parts);
}

/** The moment a local clock shows this time on this day; null for a time the clock jumps over. */
export function zonedMoment(day: Date, minutes: number, timezone: string): Date | null {
  const wanted = day.getTime() + minutes * 60_000;
  let at = wanted;
  // Twice, for a day on which the clock changes.
  for (let i = 0; i < 2; i++) at += wanted - (zonedDay(new Date(at), timezone).getTime() + localMinutes(new Date(at), timezone) * 60_000);
  const found = new Date(at);
  return zonedDay(found, timezone).getTime() + localMinutes(found, timezone) * 60_000 === wanted ? found : null;
}

export function isOpen(settings: Pick<Settings, "timezone" | "call_hours">, now = new Date()): boolean {
  const hours = settings.call_hours as Hours | null;
  if (!hours) return true;
  const range = hours[String(zonedDay(now, settings.timezone).getUTCDay())];
  const minute = localMinutes(now, settings.timezone);
  return Boolean(range && minute >= minutesOf(range[0]) && minute < minutesOf(range[1]));
}

@Injectable()
export class AppointmentsService {
  constructor(private readonly db: Db, private readonly events: Events) {}

  /** Free times inside the opening hours, from an hour from now. Without opening hours: nine to five. */
  async free(settings: Settings, limit = 300): Promise<Slot[]> {
    const step = settings.booking_minutes;
    if (!step) return [];
    const now = new Date();
    const taken = await this.db.appointments.findMany({ where: { organization_id: settings.organization_id, status: "booked", ends_at: { gt: now }, starts_at: { lt: addDays(now, DAYS_AHEAD + 2) } }, select: { starts_at: true, ends_at: true } });
    const hours = settings.call_hours as Hours | null;
    const first = zonedDay(now, settings.timezone);
    const slots: Slot[] = [];
    for (let d = 0; d < DAYS_AHEAD && slots.length < limit; d++) {
      const day = addDays(first, d);
      const range = hours ? hours[String(day.getUTCDay())] : (["09:00", "17:00"] as const);
      if (!range) continue;
      for (let m = minutesOf(range[0]); m + step <= minutesOf(range[1]) && slots.length < limit; m += step) {
        const at = zonedMoment(day, m, settings.timezone);
        if (!at || at.getTime() < now.getTime() + 3_600_000) continue;
        const end = at.getTime() + step * 60_000;
        if (!taken.some((t) => t.starts_at.getTime() < end && t.ends_at > at)) slots.push({ label: `${isoDay(day)} ${clock(m)}`, at });
      }
    }
    return slots;
  }

  /** Only a time that is offered can be booked by a visitor; two who ask at once do not both get it. */
  async book(settings: Settings, at: Date, person: { name: string; phone?: string | null; email?: string | null; topic?: string | null; contact_id?: string | null }) {
    const slot = (await this.free(settings)).find((s) => s.at.getTime() === at.getTime());
    if (!slot) throw new ApiError(422, "This time is not free any more. Choose another one.");
    const ends_at = new Date(at.getTime() + settings.booking_minutes! * 60_000);
    const row = await this.db.$transaction(async (tx) => {
      await claim(tx, settings.organization_id, at, ends_at);
      return tx.appointments.create({ data: { ...person, organization_id: settings.organization_id, starts_at: at, ends_at } });
    });
    await this.events.emit(settings.organization_id, "appointment.booked", bookedEvent(row, settings.timezone));
    return row;
  }
}

/** What an automation knows about an appointment; its time is told in the workspace's own zone. */
export const bookedEvent = (a: { id: string; name: string; phone: string | null; email: string | null; topic: string | null; contact_id: string | null; starts_at: Date }, timezone: string) => ({
  appointment_id: a.id, contact_id: a.contact_id, name: a.name, phone: a.phone, email: a.email, text: a.topic, title: `${isoDay(zonedDay(a.starts_at, timezone))} ${clock(localMinutes(a.starts_at, timezone))}`,
});

/** Refuses a time that touches another appointment. */
export async function claim(tx: Prisma.TransactionClient, organizationId: string, starts_at: Date, ends_at: Date, except?: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`appointments:${organizationId}`}))`;
  const clash = await tx.appointments.count({ where: { organization_id: organizationId, status: "booked", id: { not: except ?? "" }, starts_at: { lt: ends_at }, ends_at: { gt: starts_at } } });
  if (clash) throw new ApiError(422, "This time is not free any more. Choose another one.");
}
