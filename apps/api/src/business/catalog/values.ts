import { randomUUID } from "crypto";

/** What a field of the workspace can hold. The last four belong to the fields every workspace starts with. */
export const CREATABLE = ["text", "textarea", "number", "decimal", "currency", "boolean", "date", "select", "multi_select", "url", "email"] as const;
const NUMERIC = ["number", "decimal", "currency"];

/** Arabic letters stay: a field named in Arabic still gets a key that can be read. */
export function deriveKey(label: string, fallback = ""): string {
  const key = [...label.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "")].slice(0, 48).join("");
  return key || fallback;
}

export function uniqueKey(label: string, taken: readonly string[], fallback = "option"): string {
  const base = deriveKey(label, fallback);
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; n < 1000; n++) if (!used.has(`${base}_${n}`.toLowerCase())) return `${base}_${n}`;
  return `${base}_${randomUUID().slice(0, 8)}`;
}

/** safe: cannot fail. checked: every stored value has to pass first. unsafe: loses something, so it is refused. */
export function classify(from: string, to: string): "safe" | "checked" | "unsafe" {
  if (from === to) return "safe";
  // A reference or a category is an id: as text it would name nothing.
  if (["image", "reference", "category", "tags"].some((t) => t === from || t === to)) return "unsafe";
  if (to === "text" || to === "textarea") return "safe";
  const toNumber = NUMERIC.includes(to);
  if (NUMERIC.includes(from) && toNumber) return "safe";
  if ((from === "text" || from === "textarea") && (toNumber || ["date", "select", "url", "email"].includes(to))) return "checked";
  if (from === "select" && to === "multi_select") return "safe";
  if (from === "select" && (toNumber || to === "date")) return "checked";
  return "unsafe";
}

const plainText = (raw: unknown): string => (Array.isArray(raw) ? raw.join(",") : String(raw));
const numeric = (text: string): boolean => /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text.trim());
const dayOf = (text: string): string | null => {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text.trim());
  const at = iso ? new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))) : new Date(`${text.trim()} UTC`);
  if (Number.isNaN(at.getTime())) return null;
  if (iso && at.getUTCDate() !== Number(iso[3])) return null;
  return at.toISOString().slice(0, 10);
};

export function convertible(raw: unknown, target: string): boolean {
  if (raw === null || raw === undefined || raw === "") return true;
  const text = plainText(raw);
  if (NUMERIC.includes(target)) return numeric(text);
  if (target === "date") return dayOf(text) !== null;
  if (target === "boolean") return ["true", "false", "1", "0", "yes", "no"].includes(text.toLowerCase());
  if (target === "email") return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text);
  if (target === "url") return /^https?:\/\//i.test(text);
  if (target === "select") return !Array.isArray(raw);
  return true;
}

export interface Stored { value_text: string | null; value_number: number | null; value_json: string[] | null; is_null: boolean }

/** One value as it is stored. The text is what search and filters read; a list is kept between bars so "ce" is never found in "certified". */
export function store(type: string, raw: unknown): Stored {
  const none: Stored = { value_text: null, value_number: null, value_json: null, is_null: true };
  if (raw === null || raw === undefined || raw === "" || (Array.isArray(raw) && !raw.length)) return none;
  const text = plainText(raw);
  const filled = { ...none, is_null: false };
  if (NUMERIC.includes(type)) {
    const n = Number(text);
    if (!Number.isFinite(n) || Math.abs(n) >= 1e13) return none;
    const value = type === "number" ? Math.round(n) : n;
    return { ...filled, value_number: value, value_text: String(value) };
  }
  if (type === "boolean") return { ...filled, value_text: raw === true || ["true", "1", "yes"].includes(text.toLowerCase()) ? "true" : "false" };
  if (type === "date") return dayOf(text) === null ? none : { ...filled, value_text: dayOf(text) };
  if (type === "multi_select") {
    const values = (Array.isArray(raw) ? raw : [raw]).map(String);
    return { ...filled, value_json: values, value_text: `|${values.join("|")}|` };
  }
  return { ...filled, value_text: text };
}

/** The stored value as the screens see it. Null is "somebody emptied it", which is not the same as never filled. */
export function read(type: string, row: { value_text: string | null; value_number: unknown; value_json: unknown; is_null: boolean }): unknown {
  if (row.is_null) return null;
  if (NUMERIC.includes(type)) return row.value_number === null ? null : Number(row.value_number);
  if (type === "boolean") return row.value_text === "true";
  if (type === "multi_select") return row.value_json ?? [];
  return row.value_text;
}
