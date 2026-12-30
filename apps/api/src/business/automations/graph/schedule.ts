import { FREQUENCIES } from "../../../shared/flows";
import { isTimezone } from "../../support";
import { bag, numberOf } from "./values";

export type Schedule = { frequency: (typeof FREQUENCIES)[number]; time: string; day_of_week: number; day_of_month: number; timezone: string };
const between = (v: unknown, least: number, most: number, usual: number): number => (v === undefined || v === null ? usual : Math.max(least, Math.min(most, Math.trunc(numberOf(v)))));

export function cleanSchedule(given: unknown, timezone: string): Schedule {
  const c = bag(given);
  const time = /^(\d{1,2}):(\d{2})$/.exec(typeof c.time === "string" ? c.time.trim() : "");
  return {
    frequency: (FREQUENCIES as readonly unknown[]).includes(c.frequency) ? (c.frequency as Schedule["frequency"]) : "daily",
    time: time ? `${String(Math.min(23, Number(time[1]))).padStart(2, "0")}:${String(Math.min(59, Number(time[2]))).padStart(2, "0")}` : "09:00",
    day_of_week: between(c.day_of_week, 0, 6, 1),
    day_of_month: between(c.day_of_month, 1, 31, 1),
    timezone: typeof c.timezone === "string" && c.timezone && isTimezone(c.timezone) ? c.timezone : timezone,
  };
}

/** Whether it is time: once in each period, at the first look after its hour has come. */
export function isDue(given: unknown, last: Date | null, now: Date, usual = "UTC"): boolean {
  const s = cleanSchedule(given, isTimezone(usual) ? usual : "UTC");
  if (s.frequency === "hourly") return !last || last.getTime() + 55 * 60_000 <= now.getTime();
  const shown = (at: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: s.timezone, dateStyle: "short", timeStyle: "short" }).format(at).split(" ");
  const [day, time] = shown(now);
  // One started by hand before the hour does not use up the day.
  if (time < s.time || (last && shown(last).join(" ") >= `${day} ${s.time}`)) return false;
  const at = new Date(`${day}T00:00:00Z`);
  if (s.frequency === "weekly") return at.getUTCDay() === s.day_of_week;
  // The 31st of a short month is its last day.
  if (s.frequency === "monthly") return at.getUTCDate() === Math.min(s.day_of_month, new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate());
  return true;
}
