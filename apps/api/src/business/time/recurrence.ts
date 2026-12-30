import { DAY } from "../support";

/** Rules of events that repeat (RFC 5545), counted on the clock of the event: a daily 9:00 stays 9:00 when the clocks change. */
const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WEEK = 7 * DAY;
/** Turns that are looked at, so that a broken rule cannot run forever. */
const MAX_STEPS = 5000;

/** What the clocks there show, written as if it were UTC. */
export function wallOf(at: Date, timezone: string): number {
  if (timezone === "UTC") return at.getTime();
  return Date.parse(`${new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, dateStyle: "short", timeStyle: "medium" }).format(at).replace(" ", "T")}Z`);
}
/** The moment when the clocks there show this. Twice, because they may change between the guess and the answer. */
export function fromWall(wall: number, timezone: string): Date {
  let at = wall;
  for (let i = 0; i < 2 && timezone !== "UTC"; i++) at += wall - wallOf(new Date(at), timezone);
  return new Date(at);
}

type Parts = Record<string, string>;
export interface Series {
  rule: string | null;
  start: Date;
  timezone: string;
  allDay?: boolean;
}

const lineOf = (rule: string, name: string): string[] => rule.split(/\r?\n/).map((l) => l.trim()).filter((l) => (name === "RRULE" ? /^(RRULE:|[^:]*FREQ=)/i.test(l) : l.toUpperCase().startsWith(name)));
function partsOf(rule: string): Parts {
  const [line = ""] = lineOf(rule, "RRULE");
  return Object.fromEntries(line.replace(/^RRULE:/i, "").split(";").filter((p) => p.includes("=")).map((p) => [p.slice(0, p.indexOf("=")).trim().toUpperCase(), p.slice(p.indexOf("=") + 1).trim()]));
}

/** 20270131, 20270131T090000 or 20270131T090000Z, on the clock of the event. */
function readWall(value: string, timezone: string, endOfDay = false): number | null {
  const m = /^(\d{4})-?(\d\d)-?(\d\d)(?:T(\d\d):?(\d\d):?(\d\d)?(Z)?)?$/i.exec(value.trim());
  if (!m) return null;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
  if (m[7]) return wallOf(new Date(wall), timezone);
  return m[4] === undefined && endOfDay ? wall + DAY - 1 : wall;
}

/** The last moment a rule reaches, when it says one. */
export function untilOf({ rule, timezone, allDay }: Series): Date | null {
  const until = rule && partsOf(rule).UNTIL;
  const zone = allDay ? "UTC" : timezone;
  const wall = until ? readWall(until, zone, true) : null;
  return wall === null ? null : fromWall(wall, zone);
}

const monthDays = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** The days of a month a rule names, such as the second Tuesday, the last Friday or the 31st. A day that month does not have is left out. */
function daysOfMonth(year: number, month: number, parts: Parts, usual: number): number[] {
  const last = monthDays(year, month);
  if (parts.BYDAY) {
    const found = parts.BYDAY.split(",").flatMap((token) => {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(token.trim());
      if (!m) return [];
      const weekday = DAYS.indexOf(m[2].toUpperCase());
      const first = 1 + ((weekday - new Date(Date.UTC(year, month, 1)).getUTCDay() + 7) % 7);
      const all = Array.from({ length: 5 }, (_, i) => first + i * 7).filter((d) => d <= last);
      if (!m[1]) return all;
      const n = Number(m[1]);
      return [n > 0 ? all[n - 1] : all[all.length + n]].filter((d) => d !== undefined);
    });
    const sorted = [...new Set(found)].sort((a, b) => a - b);
    if (!parts.BYSETPOS) return sorted;
    return parts.BYSETPOS.split(",").map(Number).map((n) => (n > 0 ? sorted[n - 1] : sorted[sorted.length + n])).filter((d) => d !== undefined);
  }
  const wanted = parts.BYMONTHDAY ? parts.BYMONTHDAY.split(",").map(Number).map((d) => (d < 0 ? last + 1 + d : d)) : [usual];
  return wanted.filter((d) => d >= 1 && d <= last).sort((a, b) => a - b);
}

/** Every start from `from` to `to`, both included. A rule nobody can read repeats every week. */
export function expand(series: Series, from: Date, to: Date): Date[] {
  if (!series.rule) return [];
  const zone = series.allDay ? "UTC" : series.timezone;
  const parts = partsOf(series.rule);
  const every = Math.max(1, Number.parseInt(parts.INTERVAL ?? "1", 10) || 1);
  const count = parts.COUNT ? Number.parseInt(parts.COUNT, 10) : null;
  const first = wallOf(series.start, zone);
  const time = ((first % DAY) + DAY) % DAY;
  const begin = new Date(first);
  const [low, high] = [wallOf(from, zone), wallOf(to, zone)];
  const until = parts.UNTIL ? readWall(parts.UNTIL, zone, true) : null;
  const end = Math.min(high, until ?? Infinity);
  const skipped = new Set(lineOf(series.rule, "EXDATE").flatMap((l) => l.slice(l.indexOf(":") + 1).split(",")).map((v) => readWall(v, zone)));

  const freq = (parts.FREQ ?? "WEEKLY").toUpperCase();
  const weekdays = parts.BYDAY?.split(",").map((d) => DAYS.indexOf(d.trim().slice(-2).toUpperCase())).filter((d) => d >= 0);
  const weekFrom = Math.max(0, DAYS.indexOf((parts.WKST ?? "MO").toUpperCase()));
  const week = first - time - ((begin.getUTCDay() - weekFrom + 7) % 7) * DAY;
  const turn = (n: number): { at: number; starts: number[] } => {
    if (freq === "DAILY") {
      const at = first + n * every * DAY;
      return { at, starts: !weekdays?.length || weekdays.includes(new Date(at).getUTCDay()) ? [at] : [] };
    }
    if (freq === "MONTHLY" || freq === "YEARLY") {
      const month = freq === "MONTHLY" ? begin.getUTCMonth() + n * every : parts.BYMONTH ? Number(parts.BYMONTH.split(",")[0]) - 1 : begin.getUTCMonth();
      const at = new Date(Date.UTC(begin.getUTCFullYear() + (freq === "YEARLY" ? n * every : 0), month, 1));
      return { at: at.getTime(), starts: daysOfMonth(at.getUTCFullYear(), at.getUTCMonth(), parts, begin.getUTCDate()).map((d) => at.getTime() + (d - 1) * DAY + time) };
    }
    const at = week + n * every * WEEK;
    const days = weekdays?.length ? [...new Set(weekdays.map((d) => (d - weekFrom + 7) % 7))].sort((a, b) => a - b) : [(begin.getUTCDay() - weekFrom + 7) % 7];
    return { at, starts: days.map((d) => at + d * DAY + time) };
  };

  // Without a number of turns nothing before the window has to be counted.
  const step = freq === "DAILY" ? every * DAY : freq === "MONTHLY" || freq === "YEARLY" ? null : every * WEEK;
  const skip = count === null && step ? Math.max(0, Math.floor((low - first) / step) - 1) : 0;
  const out: Date[] = [];
  let made = 0;
  for (let n = skip; n < skip + MAX_STEPS; n++) {
    const { at, starts } = turn(n);
    if (at > end) break;
    for (const start of starts) {
      if (start < first) continue;
      if (start > end || (count !== null && made >= count)) return out;
      made++;
      if (start >= low && !skipped.has(start)) out.push(fromWall(start, zone));
    }
  }
  return out;
}

const stamp = (at: Date, allDay?: boolean): string => {
  const text = at.toISOString().replace(/[-:]/g, "").slice(0, 15);
  return allDay ? text.slice(0, 8) : `${text}Z`;
};
const rewritten = (rule: string, change: (parts: Parts) => Parts): string => {
  const [line] = lineOf(rule, "RRULE");
  return rule.split(/\r?\n/).map((l) => (l.trim() === line ? `RRULE:${Object.entries(change(partsOf(rule))).map(([k, v]) => `${k}=${v}`).join(";")}` : l)).join("\n");
};

/** The same rule, over before this moment. */
export const endBefore = (rule: string, at: Date, allDay?: boolean): string =>
  rewritten(rule, ({ COUNT: _count, UNTIL: _until, ...rest }) => ({ ...rest, UNTIL: stamp(new Date(at.getTime() - (allDay ? DAY : 1000)), allDay) }));

/** What is left of a rule from this turn on. */
export function rest(series: Series, at: Date): string {
  const { COUNT } = partsOf(series.rule!);
  if (!COUNT) return series.rule!;
  const before = expand(series, series.start, new Date(at.getTime() - 1000)).length;
  return rewritten(series.rule!, (parts) => ({ ...parts, COUNT: String(Math.max(1, Number(COUNT) - before)) }));
}

/** What Google wants: one line each, the rule with its prefix. */
export const linesOf = (rule: string): string[] => rule.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => (/^(RRULE|EXDATE|RDATE|EXRULE)/i.test(l) ? l : `RRULE:${l}`));

/** Whether a rule can be read at all. */
export const isRule = (rule: string): boolean => /^(RRULE:)?([A-Z]+=[A-Z0-9,+\-:]+;)*FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Z0-9,+\-:]+)*;?$/i.test(rule.trim());

/** The way Microsoft writes the same rule. */
export function toOutlook({ rule, start, timezone, allDay }: Series): object | null {
  if (!rule) return null;
  const parts = partsOf(rule);
  const zone = allDay ? "UTC" : timezone;
  const wall = new Date(wallOf(start, zone));
  const NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const tokens = (parts.BYDAY ?? "").split(",").filter(Boolean);
  const days = tokens.map((t) => NAMES[DAYS.indexOf(t.trim().slice(-2).toUpperCase())]).filter(Boolean);
  const nth = Number.parseInt(parts.BYSETPOS ?? /^[+-]?\d+/.exec(tokens[0] ?? "")?.[0] ?? "0", 10);
  const index = nth ? (["first", "second", "third", "fourth"][nth - 1] ?? "last") : null;
  const interval = Math.max(1, Number.parseInt(parts.INTERVAL ?? "1", 10) || 1);
  const month = wall.getUTCMonth() + 1;
  const dayOfMonth = Number.parseInt(parts.BYMONTHDAY ?? "0", 10) > 0 ? Number.parseInt(parts.BYMONTHDAY, 10) : wall.getUTCDate();
  const pattern = {
    DAILY: { type: "daily", interval },
    MONTHLY: index ? { type: "relativeMonthly", interval, daysOfWeek: days, index } : { type: "absoluteMonthly", interval, dayOfMonth },
    YEARLY: index ? { type: "relativeYearly", interval, daysOfWeek: days, index, month } : { type: "absoluteYearly", interval, dayOfMonth, month },
  }[parts.FREQ?.toUpperCase() ?? ""] ?? { type: "weekly", interval, daysOfWeek: days.length ? days : [NAMES[wall.getUTCDay()]], firstDayOfWeek: "monday" };
  const until = parts.UNTIL ? readWall(parts.UNTIL, zone) : null;
  const startDate = wall.toISOString().slice(0, 10);
  const range = parts.COUNT ? { type: "numbered", startDate, numberOfOccurrences: Number(parts.COUNT) } : until !== null ? { type: "endDate", startDate, endDate: new Date(until).toISOString().slice(0, 10) } : { type: "noEnd", startDate };
  return { pattern, range: { ...range, recurrenceTimeZone: zone } };
}
