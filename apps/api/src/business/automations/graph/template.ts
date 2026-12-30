import { evaluate } from "./expression";
import { type Bag, lookUp, said } from "./values";

const inside = (words: string, context: Bag, timezone: string): unknown => (/^[\w.]+$/.test(words) ? lookUp(context, words) : evaluate(words, context, timezone));

/** Puts what earlier nodes made in the places marked {{…}}. A text that is one mark and nothing else becomes the value itself, also when that is a list. */
export function resolveValue(value: unknown, context: Bag, timezone = "UTC"): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveValue(v, context, timezone));
  if (value && typeof value === "object") return resolve(value as Bag, context, timezone);
  if (typeof value !== "string" || !value.includes("{{")) return value;
  const whole = /^\{\{\s*((?:(?!\}\}).)+?)\s*\}\}$/s.exec(value.trim());
  if (whole) return inside(whole[1], context, timezone);
  return value.replace(/\{\{\s*(.+?)\s*\}\}/gs, (_, words: string) => {
    const found = inside(words, context, timezone);
    return typeof found === "object" ? "" : said(found);
  });
}

export const resolve = (inputs: Bag, context: Bag, timezone = "UTC"): Bag => Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, resolveValue(v, context, timezone)]));
