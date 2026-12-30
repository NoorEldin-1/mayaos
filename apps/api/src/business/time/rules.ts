import type { time_settings } from "@prisma/client";
import { DAY, momentIn, zonedDay, isoDay } from "../support";

export const PROVIDERS = ["google", "outlook"] as const;
export type CalendarProvider = (typeof PROVIDERS)[number];
export const EVENT_TYPES = ["meeting", "deep_work", "admin", "break", "personal", "other"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const CHANNELS = ["dashboard", "email", "whatsapp"] as const;
export type ReminderChannel = (typeof CHANNELS)[number];
export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

export const MINUTE = 60_000;
export const LIMITS = {
  pastDays: 30, futureDays: 180, listDays: 90, expandDays: 366, attendees: 50,
  slotMin: 15, slotMax: 480, candidates: 30, searchDays: 7, searchMaxDays: 30,
  blocksHours: 72, tolerance: 5,
  backToBack: 3, breakBetween: 10, packedHours: 6, deepWithoutBreak: 120, confidence: 0.6,
  batch: 50, batchMax: 200, attempts: 3, historyWeeks: 8,
} as const;

/** A type, not an interface: only a type may be stored as JSON. */
export type Hours = { start: string; end: string };
export type Ratios = Record<string, number>;
export interface TimeSettings extends Omit<time_settings, "working_hours" | "avoid_days" | "focus_windows" | "reminder_channels_enabled" | "default_reminder_offsets_min" | "target_ratios"> {
  working_hours: Record<string, Hours>;
  avoid_days: string[];
  focus_windows: unknown[];
  reminder_channels_enabled: Partial<Record<ReminderChannel, boolean>>;
  default_reminder_offsets_min: number[];
  target_ratios: Ratios;
  timezone: string;
  language: string | null;
}
const nine: Hours = { start: "09:00", end: "17:00" };
export const DEFAULTS = {
  working_hours: { mon: nine, tue: nine, wed: nine, thu: nine, fri: nine },
  // WhatsApp spends the number of the business and rings the owner's phone, so somebody has to ask for it.
  reminder_channels_enabled: { dashboard: true, email: true, whatsapp: false },
  default_reminder_offsets_min: [60, 30, 10],
  target_ratios: { deep_work_pct: 40, admin_pct: 20, meetings_pct: 25, break_pct: 10, personal_pct: 5 },
};

const HINTS: Record<Exclude<EventType, "other">, string[]> = {
  deep_work: ["deep work", "focus", "writing", "design", "coding", "development", "analysis", "strategy", "تركيز", "كتابة", "تصميم", "برمجة", "تحليل"],
  meeting: ["meeting", "sync", "call", "standup", "stand-up", "1:1", "one on one", "interview", "demo", "review with", "catch up", "اجتماع", "مكالمة", "مقابلة"],
  admin: ["admin", "email", "invoicing", "paperwork", "expenses", "planning", "inbox", "فواتير", "إداري", "اداري", "تخطيط"],
  break: ["break", "lunch", "coffee", "rest", "gym", "workout", "استراحة", "غداء", "غدا"],
  personal: ["personal", "doctor", "dentist", "family", "birthday", "holiday", "vacation", "appointment", "شخصي", "طبيب", "دكتور", "عائلة", "عيد ميلاد", "إجازة", "اجازة"],
};
/** The kind of an event, from its words. The first list with a match wins. */
export function typeOf(title: string, description = ""): EventType {
  const text = `${title} ${description}`.toLowerCase();
  return (Object.keys(HINTS) as (keyof typeof HINTS)[]).find((type) => HINTS[type].some((word) => text.includes(word))) ?? "other";
}

export const minutesBetween = (from: Date | string, to: Date | string): number => Math.round((new Date(to).getTime() - new Date(from).getTime()) / MINUTE);
export const later = (at: Date, minutes: number): Date => new Date(at.getTime() + minutes * MINUTE);
export const midnight = (day: Date, timezone: string): Date => momentIn(isoDay(day), "00:00", timezone);
export const dayName = (day: Date): string => WEEKDAYS[(day.getUTCDay() + 6) % 7];
export const localHour = (at: Date, timezone: string): number => Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: timezone }).format(at));
/** The Monday of the week a moment falls in, there, as a calendar day. */
export function mondayOf(at: Date, timezone: string): Date {
  const day = zonedDay(at, timezone);
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
}

/** When work starts and ends on a calendar day, or null when nobody works. */
export function workingWindow(day: Date, s: Pick<TimeSettings, "working_hours" | "avoid_days" | "timezone">): [Date, Date] | null {
  const name = dayName(day);
  if (s.avoid_days.some((d) => d.toLowerCase() === name)) return null;
  const hours = s.working_hours[name.slice(0, 3)];
  if (!hours?.start || !hours.end) return null;
  const window: [Date, Date] = [momentIn(isoDay(day), hours.start, s.timezone), momentIn(isoDay(day), hours.end, s.timezone)];
  return window[1] > window[0] ? window : null;
}
export function workingMinutes(from: Date, days: number, s: TimeSettings): number {
  let total = 0;
  for (let i = 0; i < days; i++) {
    const window = workingWindow(new Date(from.getTime() + i * DAY), s);
    if (window) total += minutesBetween(...window);
  }
  return total;
}
