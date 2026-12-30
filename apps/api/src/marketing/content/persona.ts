/** Turns the library of a workspace into short pieces of a prompt. A piece whose field is missing is left out, never replaced by a general one. */
export type Persona = Record<string, unknown>;
type Row = Record<string, unknown>;

const PILLAR_ABOUT = 80;
const EXAMPLES = 2;
const TAGS = 8;
/** What a stored template may leave open. Anything else would be printed as it stands. */
const PLACES = ["topic", "hook", "body", "cta", "hashtags"];

const isRow = (v: unknown): v is Row => v !== null && typeof v === "object" && !Array.isArray(v);
export const rowsOf = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
export const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
export const strings = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).map(text).filter(Boolean);
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s);

/** The entry a channel has in a list of templates. Another channel's is never borrowed. */
export function templateOf(persona: Persona, field: "caption_templates" | "image_templates", platform: string): Row | string | null {
  const all = persona[field];
  const entry = isRow(all) && Object.hasOwn(all, platform) ? all[platform] : null;
  if (typeof entry === "string") return entry.trim() || null;
  return isRow(entry) && Object.keys(entry).length ? entry : null;
}

/** A pillar is known by its id and by its name: the library uses both. */
export function pillarOf(persona: Persona, pillar: string | null | undefined): Row | null {
  if (!pillar) return null;
  const wanted = pillar.toLowerCase();
  return rowsOf(persona.content_pillars).find((p) => text(p.id).toLowerCase() === wanted || text(p.name).toLowerCase() === wanted) ?? null;
}
export function isPillar(persona: Persona, pillar: string, names: string[]): boolean {
  const row = pillarOf(persona, pillar);
  const keys = [pillar, text(row?.id), text(row?.name)].filter(Boolean).map((k) => k.toLowerCase());
  return names.some((n) => keys.includes(n.toLowerCase()));
}

/** The one pillar of this post, in full. */
export function pillarBlock(persona: Persona, pillar: string | null | undefined): string {
  const p = pillarOf(persona, pillar);
  if (!p) return "";
  const examples = strings(p.example_topics).slice(0, EXAMPLES);
  return [
    `PILLAR: ${text(p.name) || pillar}`, text(p.tone) && `TONE: ${text(p.tone)}`, text(p.description) && `ABOUT: ${clip(text(p.description), PILLAR_ABOUT)}`, examples.length && `EXAMPLE TOPICS: ${examples.join(" · ")}`,
  ].filter(Boolean).join("\n");
}

const isArabic = (language: string): boolean => /^(ar\b|arabic|العربية)/i.test(language.trim());

/** What always holds, at the end of the system message. */
export function directives(persona: Persona): string {
  const [language] = strings(persona.languages);
  const topics = strings(persona.forbidden_topics);
  const phrases = strings(persona.safe_language_forbidden);
  const context = text(persona.domain_context);
  return `\n\n---\nBRAND CONSTRAINTS:\n${[
    context && `CONTEXT: ${context}`,
    language && `LANGUAGE: Write ALL output in ${language}${isArabic(language) ? " — natural Arabic phrasing, punctuation and numerals" : ""}. Never mix languages.`,
    topics.length && `NEVER mention or reference these forbidden topics: ${topics.join(", ")}.`,
    phrases.length && `NEVER use these words/phrases: ${phrases.join(", ")}.`,
    "NEVER invent statistics, customer counts, prices, success rates or any figure not supplied in this request. If a number is needed, use a placeholder like {{customer_count}} or {{seats_left}}: the brand fills these in.",
  ].filter(Boolean).join("\n")}`;
}

export const forbiddenTerms = (persona: Persona): string[] => [...new Set([...strings(persona.forbidden_topics), ...strings(persona.safe_language_forbidden)])];

/** The first forbidden term that stands in the text as a word of its own, in any alphabet. */
export function findViolation(said: string, terms: string[]): string | null {
  const inWord = "[\\p{L}\\p{M}\\p{N}_]";
  return terms.find((t) => new RegExp(`(?<!${inWord})${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!${inWord})`, "iu").test(said)) ?? null;
}

export interface Cta { id: string; text: string; context: string }
const ctaFits = (persona: Persona, c: Row, platform: string, pillar: string | null | undefined): boolean => {
  const on = strings(c.platform).map((p) => p.toLowerCase());
  return (!on.length || on.includes(platform)) && (!pillar || !text(c.pillar) || isPillar(persona, pillar, [text(c.pillar)]));
};

/** One call to action for the post, never the whole list: the one that was asked for, else the first that fits. */
export function resolveCta(persona: Persona, id: string | null | undefined, platform: string, pillar: string | null | undefined): Cta | null {
  const usable = rowsOf(persona.cta_library).filter((c) => text(c.text));
  const pick = (id && usable.find((c) => text(c.id) === id)) || usable.find((c) => ctaFits(persona, c, platform, pillar)) || usable[0];
  return pick ? { id: text(pick.id), text: text(pick.text), context: text(pick.context) } : null;
}

/** Chosen while planning, so that the posts of a plan take turns. */
export function pickCtaId(persona: Persona, platform: string, pillar: string | null | undefined, turn = 0): string | null {
  const named = rowsOf(persona.cta_library).filter((c) => text(c.id) && text(c.text));
  const fit = named.filter((c) => ctaFits(persona, c, platform, pillar));
  const use = fit.length ? fit : named;
  return use.length ? text(use[turn % use.length].id) : null;
}

/** Some networks end a hashtag at the first vowel sign. */
const bare = (tag: string): string => tag.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, "");

/** The brand's hashtags for a pillar, the far reaching first. `fallback` says that none was made for it and all were used. */
export function hashtagPool(persona: Persona, pillar: string | null | undefined): { tags: string[]; fallback: boolean } {
  const all = rowsOf(persona.brand_hashtag_taxonomy);
  if (!all.length) return { tags: [], fallback: false };
  const fit = all.filter((h) => { const best = strings(h.best_for_pillars); return !pillar || !best.length || isPillar(persona, pillar, best); });
  const rank = (h: Row): number => ({ high: 0, medium: 1, low: 2 })[text(h.reach_potential)] ?? 1;
  const tags = [...(fit.length ? fit : all)].sort((a, b) => rank(a) - rank(b)).map((h) => bare(text(h.hashtag).replace(/^#+/, "").trim())).filter(Boolean);
  return { tags: [...new Set(tags)].slice(0, TAGS), fallback: !fit.length };
}

export function captionTemplate(persona: Persona, platform: string): { template: string; stripped: string[]; hashtags: string | null; emoji: string | null; matched: boolean; hook: string | null; cta: string | null } {
  const entry = templateOf(persona, "caption_templates", platform);
  const row = isRow(entry) ? entry : {};
  const [template, stripped] = sanitizeTemplate(typeof entry === "string" ? entry : text(row.template));
  const count = row.hashtag_count;
  return {
    template, stripped, matched: entry !== null, emoji: text(row.emoji_rule) || null, hashtags: count !== null && count !== "" && Number.isFinite(Number(count ?? NaN)) ? String(Math.trunc(Number(count))) : null,
    // What the last weeks proved to work here. Only fills what the post leaves open.
    hook: text(row.proven_hook) || null, cta: text(row.proven_cta_id) || null,
  };
}

/** Keeps the places everybody knows. A whole phrase, such as {{the worry in the patient's words}}, says what to write and stays as a direction; the rest is taken out. */
export function sanitizeTemplate(template: string): [string, string[]] {
  const stripped: string[] = [];
  const clean = template.replace(/\{\{\s*([^{}]+?)\s*\}\}/gu, (_all, inside: string) => {
    const name = inside.trim();
    if (PLACES.includes(name.toLowerCase())) return `{{${name.toLowerCase()}}}`;
    if (name.split(/\s+/).length >= 3) return `<${name}>`;
    stripped.push(name);
    return "";
  });
  return [clean.trim(), [...new Set(stripped)]];
}
