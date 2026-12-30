import { momentIn } from "../../support";
import { bag, type Bag, dig, isBlank, isNumeric, lookUp, numberOf, said } from "./values";

const MAX_LENGTH = 2000;
const MAX_DEPTH = 20;
/** No text may grow past this, however the functions are put inside each other. */
const MAX_TEXT = 1_000_000;

type Token = { kind: "string" | "number" | "word" | "(" | ")" | "," | "." | "end"; text: string };
class Wrong extends Error {}

/**
 * The words between {{ and }}: a path, a text, a number, or one of the functions below with those inside it.
 * It is read letter by letter and never given to the engine of the language, so nothing else can be reached from it.
 */
export function evaluate(text: string, context: Bag, timezone = "UTC"): unknown {
  if (text.length > MAX_LENGTH) return null;
  try {
    return new Reader(tokens(text), context, timezone).all();
  } catch {
    return null;
  }
}

function tokens(s: string): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < s.length; ) {
    const ch = s[i];
    const rest = s.slice(i);
    if (/\s/.test(ch)) i++;
    else if (ch === "(" || ch === ")" || ch === "," || ch === ".") {
      out.push({ kind: ch, text: ch });
      i++;
    } else if (ch === "'" || ch === '"') {
      let text = "";
      for (i++; i < s.length && s[i] !== ch; i++) {
        if (s[i] === "\\" && i + 1 < s.length) i++;
        text += s[i];
      }
      if (i >= s.length) throw new Wrong("The text has no end.");
      i++;
      out.push({ kind: "string", text });
    } else {
      // In "items.0.name" the number is a place in a path and ends at the next dot.
      const found = (out.at(-1)?.kind === "." ? /^\d+/ : /^-?\d[\d.]*/).exec(rest) ?? /^[A-Za-z_]\w*/.exec(rest);
      if (!found) throw new Wrong(`Unknown sign ${ch}`);
      out.push({ kind: /^[-\d]/.test(found[0]) ? "number" : "word", text: found[0] });
      i += found[0].length;
    }
  }
  return out;
}

class Reader {
  private at = 0;
  constructor(private readonly list: Token[], private readonly context: Bag, private readonly timezone: string) {}

  all(): unknown {
    const value = this.value(0);
    if (this.peek().kind !== "end") throw new Wrong("Something is left over.");
    return value;
  }

  private peek(): Token {
    return this.list[this.at] ?? { kind: "end", text: "" };
  }

  private take(kind?: Token["kind"]): Token {
    const token = this.peek();
    if (kind && token.kind !== kind) throw new Wrong(`Expected ${kind}`);
    this.at++;
    return token;
  }

  private value(depth: number): unknown {
    if (depth > MAX_DEPTH) throw new Wrong("Too deep.");
    const { kind, text } = this.take();
    if (kind === "string") return text;
    if (kind === "number") return numberOf(text);
    if (kind !== "word") throw new Wrong(`Unexpected ${kind}`);
    if (this.peek().kind === "(") return this.call(text.toLowerCase(), depth);
    if (/^(true|false|null)$/i.test(text)) return JSON.parse(text.toLowerCase()) as unknown;
    let path = text;
    while (this.peek().kind === ".") {
      this.take();
      const part = this.take();
      if (part.kind !== "word" && part.kind !== "number") throw new Wrong("A bad path.");
      path += `.${part.text}`;
    }
    return lookUp(this.context, path);
  }

  private call(name: string, depth: number): unknown {
    this.take("(");
    const given: unknown[] = [];
    if (this.peek().kind !== ")") {
      do given.push(this.value(depth + 1));
      while (this.peek().kind === "," && this.take());
    }
    this.take(")");
    if (!Object.hasOwn(FUNCTIONS, name)) throw new Wrong(`Unknown function ${name}`);
    const result = FUNCTIONS[name](given, this.timezone);
    if (typeof result === "string" && result.length > MAX_TEXT) throw new Wrong("Too long.");
    return result;
  }
}

const n = (v: unknown): number => (isNumeric(v) ? numberOf(v) : 0);
const items = (v: unknown): unknown[] => (Array.isArray(v) ? v : Object.values(bag(v)));
const isList = (v: unknown): boolean => typeof v === "object" && v !== null;
const truthy = (v: unknown): boolean => (typeof v === "boolean" ? v : isNumeric(v) ? numberOf(v) !== 0 : !isBlank(v) && said(v).toLowerCase() !== "false");
/** Looked at before it is built, so that a short formula cannot fill the memory. */
const joined = (parts: string[], by: string): string => {
  if (parts.reduce((sum, p) => sum + p.length + by.length, 0) > MAX_TEXT) throw new Wrong("Too long.");
  return parts.join(by);
};
function rounded(v: number, places: number): number {
  const f = 10 ** Math.max(-10, Math.min(10, Math.trunc(places)));
  return (Math.sign(v) * Math.round(Math.abs(v) * f * (1 + Number.EPSILON))) / f;
}

const FUNCTIONS: Record<string, (a: unknown[], timezone: string) => unknown> = {
  concat: (a) => joined(a.map(said), ""),
  upper: ([v]) => said(v).toUpperCase(),
  lower: ([v]) => said(v).toLowerCase(),
  trim: ([v]) => said(v).trim(),
  replace: ([v, from, to]) => (said(from) === "" ? said(v) : joined(said(v).split(said(from)), said(to))),
  split: ([v, by]) => (said(by) === "" ? [said(v)] : said(v).split(said(by))),
  substring: ([v, from, length]) => {
    const letters = [...said(v)];
    const rest = letters.slice(Math.trunc(n(from)));
    return (length === undefined || length === null ? rest : rest.slice(0, Math.trunc(n(length)))).join("");
  },
  length: ([v]) => (isList(v) ? items(v).length : [...said(v)].length),
  contains: ([v, part]) => said(part) !== "" && said(v).toLowerCase().includes(said(part).toLowerCase()),
  add: ([a, b]) => n(a) + n(b),
  sub: ([a, b]) => n(a) - n(b),
  mul: ([a, b]) => n(a) * n(b),
  div: ([a, b]) => (n(b) === 0 ? null : n(a) / n(b)),
  round: ([v, places]) => rounded(n(v), n(places)),
  floor: ([v]) => Math.floor(n(v)),
  ceil: ([v]) => Math.ceil(n(v)),
  abs: ([v]) => Math.abs(n(v)),
  min: (a) => (a.length ? Math.min(...a.map(n)) : null),
  max: (a) => (a.length ? Math.max(...a.map(n)) : null),
  now: ([format], zone) => (format === undefined ? new Date().toISOString() : shown(new Date(), said(format), zone)),
  formatdate: ([v, format], zone) => shown(moment(v, zone), format === undefined ? "Y-m-d" : said(format), zone),
  adddays: ([v, days], zone) => {
    const at = moment(v, zone);
    const p = partsOf(at, zone);
    const day = new Date(Date.UTC(p.year, p.month - 1, p.day + Math.trunc(n(days)))).toISOString().slice(0, 10);
    return new Date(momentIn(day, `${two(p.hour)}:${two(p.minute)}`, zone).getTime() + (at.getTime() % 60_000)).toISOString();
  },
  addhours: ([v, hours], zone) => new Date(moment(v, zone).getTime() + Math.trunc(n(hours)) * 3_600_000).toISOString(),
  diffdays: ([a, b], zone) => (moment(b, zone).getTime() - moment(a, zone).getTime()) / 86_400_000,
  first: ([v]) => items(v)[0] ?? null,
  last: ([v]) => items(v).at(-1) ?? null,
  join: ([v, by]) => (isList(v) ? joined(items(v).map(said), by === undefined ? "," : said(by)) : ""),
  count: ([v]) => (isList(v) ? items(v).length : 0),
  get: ([v, path]) => dig(v, said(path)),
  keys: ([v]) => (isList(v) ? Object.keys(v as object) : []),
  values: ([v]) => items(v),
  unique: ([v]) => [...new Map(items(v).map((i) => [said(i), i])).values()],
  if: ([test, yes, no]) => (truthy(test) ? yes : no) ?? null,
  default: ([v, otherwise]) => (isBlank(v) ? (otherwise ?? null) : v),
  coalesce: (a) => a.find((v) => !isBlank(v)) ?? null,
  eq: ([a, b]) => said(a) === said(b),
  not: ([v]) => !truthy(v),
};
export const FUNCTION_NAMES = Object.keys(FUNCTIONS);

const two = (v: number): string => String(v).padStart(2, "0");
/** A day or an hour without a time zone is one of the workspace. */
function moment(v: unknown, timezone: string): Date {
  const text = said(v).trim();
  if (!text || text.toLowerCase() === "now") return new Date();
  const plain = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(text);
  const at = plain ? momentIn(plain[1], plain[2] ?? "00:00", timezone) : new Date(text);
  if (Number.isNaN(at.getTime())) throw new Wrong("Not a date.");
  return at;
}
function partsOf(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { year: part("year"), month: part("month"), day: part("day"), hour: part("hour"), minute: part("minute"), second: part("second") };
}
/** The usual letters: Y-m-d H:i, d M Y, l. A letter after a backslash stays as it is. */
function shown(at: Date, format: string, timeZone: string): string {
  const p = partsOf(at, timeZone);
  const name = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone, ...options }).format(at);
  const noon = p.hour % 12 || 12;
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  const letters: Record<string, () => string> = {
    d: () => two(p.day), j: () => String(p.day), D: () => name({ weekday: "short" }), l: () => name({ weekday: "long" }), N: () => String(weekday || 7), w: () => String(weekday),
    m: () => two(p.month), n: () => String(p.month), M: () => name({ month: "short" }), F: () => name({ month: "long" }), Y: () => String(p.year), y: () => two(p.year % 100),
    H: () => two(p.hour), G: () => String(p.hour), h: () => two(noon), g: () => String(noon), i: () => two(p.minute), s: () => two(p.second), a: () => (p.hour < 12 ? "am" : "pm"), A: () => (p.hour < 12 ? "AM" : "PM"),
    U: () => String(Math.floor(at.getTime() / 1000)), c: () => at.toISOString(), e: () => timeZone,
  };
  return format.replace(/\\(.)|([A-Za-z])/g, (_, kept: string | undefined, letter: string | undefined) => kept ?? (letter && Object.hasOwn(letters, letter) ? letters[letter]() : (letter ?? "")));
}
