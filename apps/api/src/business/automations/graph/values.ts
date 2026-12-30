import { runInNewContext } from "vm";

export type Bag = Record<string, unknown>;
export const isBag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v);
export const bag = (v: unknown): Bag => (isBag(v) ? v : {});

/** "campaigns.0.id" inside a value. Only what was put there is found, never what every object is born with. */
export function dig(value: unknown, path: string): unknown {
  let at = value;
  const parts = path.split(".");
  for (const [i, part] of parts.entries()) {
    if (part === "*") {
      const rest = parts.slice(i + 1).join(".");
      const items = Array.isArray(at) ? at : isBag(at) ? Object.values(at) : [];
      return rest ? items.map((v) => dig(v, rest)) : items;
    }
    if (typeof at !== "object" || at === null || !Object.hasOwn(at, part) || (Array.isArray(at) && part === "length")) return null;
    at = (at as Bag)[part];
  }
  return at ?? null;
}

/** Reads "nodes.img.url", "steps.img.url" and "trigger.name" the same way. */
export const lookUp = (context: Bag, path: string): unknown => dig(context, path.replace(/^(nodes|steps)\./, ""));

export function said(v: unknown): string {
  if (v === null || v === undefined) return "";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
export const isNumeric = (v: unknown): boolean => /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(said(v));
/** The number a text begins with, as "12 pounds"; 0 without one. */
export function numberOf(v: unknown): number {
  const n = parseFloat(said(v));
  return Number.isFinite(n) ? n : 0;
}
export const isBlank = (v: unknown): boolean => v === null || v === undefined || v === "" || (typeof v === "object" && Object.keys(v).length === 0);

/** The pattern was typed by a person, and a bad one could keep the server busy for ever: it gets a tenth of a second. */
export function fits(pattern: string, subject: string): boolean {
  const [, , body, flags] = /^([/#~])(.*)\1([a-z]*)$/is.exec(pattern) ?? [];
  if (!pattern) return false;
  try {
    return runInNewContext("new RegExp(p, f).test(s)", { p: body ?? pattern, f: (flags ?? "").replace(/[^imsu]/g, ""), s: subject.slice(0, 20_000) }, { timeout: 100 }) === true;
  } catch {
    return false;
  }
}
