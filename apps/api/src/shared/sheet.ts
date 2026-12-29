/**
 * Reads what people type in a spreadsheet. The browser shows with these functions what the server then does with them,
 * so there is only one copy: the web app imports this file too. It may import nothing from outside this folder.
 */

/* ── The file ─────────────────────────────────────────────────────────── */

/** Excel separates with a semicolon where the comma is the decimal point. Only the first line counts, and only outside quotes. */
function separatorOf(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === "\n" || c === "\r") break;
    else if (c in counts) counts[c]++;
  }
  return Object.keys(counts).reduce((best, c) => (counts[c] > counts[best] ? c : best), ",");
}

/** The cells of a CSV: quotes with commas and lines in them, every kind of line end, and the mark Excel puts in front. */
export function csvGrid(raw: string): string[][] {
  const text = raw.replace(/^\ufeff/, "");
  const separator = separatorOf(text);
  const grid: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => { row.push(cell.trim()); cell = ""; };
  const endRow = () => { endCell(); grid.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === separator) endCell();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else cell += c;
  }
  if (cell || row.length) endRow();
  return grid;
}

export interface Sheet { headers: string[]; rows: Record<string, string>[]; /** The line of the file each row came from. */ lines: number[] }

/** One record for each line, by the words of the first line. Empty lines and nameless empty columns are left out. */
export function readSheet(text: string): Sheet {
  const [first, ...rest] = csvGrid(text);
  if (!first) return { headers: [], rows: [], lines: [] };
  const used = first.map((h, i) => ({ h, i })).filter(({ h, i }) => h || rest.some((r) => r[i]));
  // Two columns with one name are two columns.
  const headers: string[] = [];
  for (const { h, i } of used) {
    let name = h || `(${i + 1})`;
    for (let n = 2; headers.includes(name); n++) name = `${h || `(${i + 1})`} (${n})`;
    headers.push(name);
  }
  const rows: Record<string, string>[] = [];
  const lines: number[] = [];
  rest.forEach((cells, at) => {
    if (!cells.some(Boolean)) return;
    // Our own files put a mark before a cell that would run as a formula, such as a phone number with a plus.
    rows.push(Object.fromEntries(used.map(({ i }, k) => [headers[k], (cells[i] ?? "").replace(/^'(?=[=+\-@])/, "")])));
    lines.push(at + 2);
  });
  return { headers, rows, lines };
}

/* ── Words ────────────────────────────────────────────────────────────── */

const FOLD: Record<string, string> = { أ: "ا", إ: "ا", آ: "ا", ٱ: "ا", ى: "ي", ة: "ه" };
/**
 * One spelling for "Google Meet", "google_meet" and "GOOGLE-MEET", and for الأسم and الاسم. Letters of every script stay.
 * Only for comparing with a closed list: in an open one a hyphen means something.
 */
export const plain = (value: unknown): string =>
  String(value ?? "").trim().toLowerCase().replace(/[\u0640\u064B-\u0652\u0670]/g, "").replace(/[أإآٱىة]/g, (c) => FOLD[c]).replace(/[^\p{L}\p{N}]+/gu, "");

/** The allowed value a cell means, or null. Whoever asks decides what an unreadable cell does. */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[], aliases: Record<string, string> = {}): T | null {
  const key = plain(value);
  if (!key) return null;
  const direct = allowed.find((a) => plain(a) === key);
  if (direct) return direct;
  const alias = Object.entries(aliases).find(([spelling]) => plain(spelling) === key)?.[1];
  return allowed.find((a) => a === alias) ?? null;
}

export interface Choice { value: string; label?: { en?: string; ar?: string } | null; archived?: boolean }
/** A choice of a field by its value, or by its name in either language. A value is never hidden behind the name of another. */
export function choiceOf(value: unknown, options: readonly Choice[] | null | undefined): string | null {
  const key = plain(value);
  if (!key) return null;
  const live = (options ?? []).filter((o) => !o.archived);
  return (live.find((o) => plain(o.value) === key) ?? live.find((o) => plain(o.label?.en) === key || plain(o.label?.ar) === key))?.value ?? null;
}

const YES = ["1", "true", "yes", "y", "on", "t", "نعم", "صح"].map(plain);
const NO = ["0", "false", "no", "n", "off", "f", "لا", "خطأ"].map(plain);
/** Null when it says neither: an empty column must not switch anything off. */
export function yesNo(value: unknown): boolean | null {
  const raw = String(value ?? "").trim();
  if (["✓", "✔", "☑"].includes(raw)) return true;
  if (["×", "✗"].includes(raw)) return false;
  const key = plain(raw);
  return YES.includes(key) ? true : NO.includes(key) ? false : null;
}

/* ── Several values in one cell ───────────────────────────────────────── */

/** What the screen sends for "the whole cell is one value". */
export const WHOLE = "__none__";
/** null finds the separator, "__none__" never splits, anything else is the separator itself. */
export type Separator = string | null | undefined;

/** A hyphen or an underscore is never found by itself: "new-arrival" is one tag. */
export const listOf = (cell: unknown, separator?: Separator): string[] => {
  const text = String(cell ?? "").trim();
  return (separator === WHOLE ? [text] : separator ? text.split(separator) : text.split(/[|,;\u060C\u061B\r\n\t]+/)).map((s) => s.trim()).filter(Boolean);
};

/** The levels of a category. T-Shirts is one word, so a hyphen has to be asked for here too. */
export const levelsOf = (path: unknown, separator?: Separator): string[] => {
  const text = String(path ?? "");
  // Our own files write an arrow, and then a slash is part of a name: "TV/Audio › Screens".
  return (separator === WHOLE ? [text] : separator ? text.split(separator) : text.split(text.includes("›") ? "›" : /[/>]/)).map((s) => s.trim()).filter(Boolean);
};

/** What the categories of a file seem to use. An arrow is proof; a spaced dash only when most cells have one. */
export function levelSeparator(cells: string[]): string | null {
  const filled = cells.map((c) => c.trim()).filter(Boolean);
  if (filled.some((c) => /[›/>]/.test(c))) return null;
  return [" - ", " | "].find((s) => filled.filter((c) => c.includes(s)).length > filled.length / 2) ?? null;
}

/* ── Days ─────────────────────────────────────────────────────────────── */

/** "31/12/2026", "31.12.2026" and "2026-12-31" as the last one. The day comes first, unless only the month can. */
export function dayText(value: unknown): string | null {
  const text = digits(String(value ?? "")).trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(text);
  const own = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:\s.*)?$/.exec(text);
  if (!iso && !own) return null;
  let [year, month, day] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [Number(own![3]), Number(own![2]), Number(own![1])];
  if (month > 12 && own) [month, day] = [day, month];
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCMonth() === month - 1 && at.getUTCDate() === day ? at.toISOString().slice(0, 10) : null;
}

/* ── Numbers ──────────────────────────────────────────────────────────── */

const MONEY = /[$€£¥₹₪₺₦₨¤﷼₩₫₴₸₮؋]|ر\.س|ر\.ع|د\.إ|د\.ك|د\.ب|ج\.م/g;
export const digits = (text: string): string => text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

/** "1455$", "1.234,56" and "١٤٥٥" are numbers. "145 5" is not: importing a price nobody typed is worse than refusing the row. */
export function numberOf(value: unknown): number | null {
  let text = digits(String(value ?? "")).replace(/٬/g, ",").replace(/٫/g, ".").replace(/[\u00a0\u202f]/g, " ").replace(/[\u200e\u200f]/g, "").replace(MONEY, "").trim();
  text = text.replace(/^[A-Za-z]{3}\s+|\s+[A-Za-z]{3}$/g, "").trim();
  const bracket = /^\((.*)\)$/.exec(text);
  let minus = Boolean(bracket);
  if (bracket) text = bracket[1].trim();
  if (text.startsWith("-")) {
    minus = true;
    text = text.slice(1).trim();
  }
  if (!/^[0-9., ]+$/.test(text)) return null;
  const last = Math.max(text.lastIndexOf(","), text.lastIndexOf("."));
  const marks = text.replace(/[^.,]/g, "");
  // Both marks: the last is the decimal point. One mark: it is, unless it groups thousands.
  const decimal = last >= 0 && (new Set(marks).size === 2 || (marks.length === 1 && text.length - last - 1 !== 3)) ? last : -1;
  const fraction = decimal < 0 ? "" : text.slice(decimal + 1);
  if (decimal >= 0 && !/^\d+$/.test(fraction)) return null;
  const groups = (decimal < 0 ? text : text.slice(0, decimal)).split(/[., ]/).filter(Boolean);
  if (!groups.length) return fraction ? Number(`${minus ? "-" : ""}0.${fraction}`) : null;
  if (groups.length > 1 && (groups[0].length > 3 || groups.slice(1).some((g) => g.length !== 3))) return null;
  return Number(`${minus ? "-" : ""}${groups.join("")}${fraction && `.${fraction}`}`);
}
