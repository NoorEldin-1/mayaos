import { AiFailure } from "../../ai/failures";
import { PARTS } from "./parts";
import type { PartKey } from "./templates";

export type Library = Record<string, unknown>;
type Row = Record<string, unknown>;

/** How long a post may be, by the rules of each platform. */
const CAPTION_LIMITS: Record<string, number> = { instagram: 2200, facebook: 2000, linkedin: 3000, x: 280, twitter: 280, tiktok: 2200, whatsapp: 4096 };

const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((v): v is Row => v !== null && typeof v === "object" && !Array.isArray(v)) : []);
const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value : typeof value === "string" ? [value] : []).map((v) => String(v).trim()).filter(Boolean);
const isRow = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);

export const pillarNames = (b1: unknown): string[] => rowsOf(isRow(b1) ? b1.content_pillars : null).map((p) => String(p.name ?? "").trim()).filter(Boolean);

/** The real pillar that was meant, or null: a wrong name is worse than none. */
function pillarOf(value: string, names: string[]): string | null {
  const v = value.trim().toLowerCase();
  if (!v) return null;
  return names.find((n) => n.toLowerCase() === v) ?? names.find((n) => n.toLowerCase().includes(v) || v.includes(n.toLowerCase())) ?? null;
}

/** Puts the parts together and settles what they could not agree on. `warn` hears about thin spots; they do not stop the library. */
export function assemble(parts: Partial<Record<PartKey, unknown>>, channels: string[], warn: (text: string) => void = () => undefined): Library {
  const lib: Library = {};
  for (const { key } of PARTS) if (isRow(parts[key])) Object.assign(lib, parts[key]);
  if (!textsOf(lib.system_marketing).length && !textsOf(lib.brand_voice_block).length) throw new AiFailure("Prompt generation returned no usable content.", "empty_response");

  const names = pillarNames(parts.b1);
  if (names.length) {
    for (const key of ["visual_styles", "brand_hashtag_taxonomy"]) {
      if (Array.isArray(lib[key])) lib[key] = rowsOf(lib[key]).map((r) => ("best_for_pillars" in r ? { ...r, best_for_pillars: [...new Set(textsOf(r.best_for_pillars).map((v) => pillarOf(v, names)).filter(Boolean))] } : r));
    }
    if (Array.isArray(lib.cta_library)) lib.cta_library = rowsOf(lib.cta_library).map((r) => ("pillar" in r ? { ...r, pillar: pillarOf(String(r.pillar ?? ""), names) } : r));
  }
  if (Array.isArray(lib.content_formats) && channels.length) {
    const allowed = channels.map((c) => (c.toLowerCase() === "twitter" ? "x" : c.toLowerCase()));
    lib.content_formats = rowsOf(lib.content_formats)
      .map((f) => ({ ...f, platforms: [...new Set(textsOf(f.platforms).map((p) => (p.toLowerCase() === "twitter" ? "x" : p.toLowerCase())))].filter((p) => allowed.includes(p)) }))
      .filter((f) => f.platforms.length);
  }
  if (isRow(lib.caption_templates)) {
    lib.caption_templates = Object.fromEntries(Object.entries(lib.caption_templates).map(([channel, template]) => {
      if (!isRow(template)) return [channel, template];
      const { max_length: _guess, ...rest } = template;
      const limit = CAPTION_LIMITS[channel.toLowerCase()];
      return [channel, limit ? { ...rest, max_length: limit } : rest];
    }));
  }

  const used = (key: string, field: string) => new Set(rowsOf(lib[key]).flatMap((r) => textsOf(r[field])));
  const styled = used("visual_styles", "best_for_pillars");
  const called = used("cta_library", "pillar");
  for (const name of names) if (!styled.has(name) || !called.has(name)) warn(`The pillar "${name}" has no ${styled.has(name) ? "call to action" : "visual style"}.`);
  for (const key of ["system_marketing", "system_support", "system_sales", "system_hr", "system_finance", "system_operations"]) {
    const words = String(lib[key] ?? "").split(/\s+/).filter(Boolean).length;
    if (words && words < 100) warn(`${key} has only ${words} words.`);
  }
  if (!textsOf(lib.safe_language_allowed).length) warn("safe_language_allowed is empty.");
  return lib;
}
