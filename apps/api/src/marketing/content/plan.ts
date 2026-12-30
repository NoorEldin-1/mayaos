import { type Persona, rowsOf, strings, text } from "./persona";

/** Days of the week that get a post; 0 is Sunday. */
export const FREQUENCIES: Record<string, number[]> = { daily: [0, 1, 2, 3, 4, 5, 6], "3x_week": [1, 3, 5], "2x_week": [2, 5], weekly: [1] };
export const DURATIONS: Record<string, number> = { "1_week": 7, "2_weeks": 14, "4_weeks": 28, "1_month": 28 };
/** What a plan is for: the word the posts are made for, and the one it is listed under. */
export const OBJECTIVES: Record<string, { goal: string; shown: string }> = {
  brand_awareness: { goal: "awareness", shown: "AWARENESS" }, lead_generation: { goal: "leads", shown: "LEADS" }, product_launch: { goal: "launch", shown: "AWARENESS" }, engagement: { goal: "engagement", shown: "ENGAGEMENT" }, sales: { goal: "sales", shown: "SALES" },
};
export const ANGLES = ["pain_point", "curiosity", "contrast", "transformation", "insight", "social_proof", "celebration"];
/** What each channel can carry. Several pictures in one post cannot go to X or TikTok from here. */
const CARRIES: Record<string, string[]> = { instagram: ["single_image", "carousel"], facebook: ["single_image", "carousel"], linkedin: ["single_image", "carousel"] };
const SUITS: Record<string, string> = {
  instagram: "warm and personal, the hook in the first line, carousels welcome", facebook: "conversational, for a community, a little longer, carousels welcome", linkedin: "professional, an insight, results for the business, carousels welcome",
  x: "short and sharp (under 280 characters), one idea, one picture", tiktok: "energetic and current, one picture",
};
export const MIN_PILLARS = 3;
const USUAL_WEIGHT = 0.2;

export type Pillar = { id: string; name: string; weight: number };
export type Slot = { day: string; week: number };
export type Idea = { topic: string; type: string; hook?: string; hook_angle?: string; pillar?: Pillar };

/** The days of a plan that get a post. */
export function slotsOf(start: Date, days: number, frequency: string): Slot[] {
  const on = FREQUENCIES[frequency];
  return Array.from({ length: days }, (_, i) => ({ date: new Date(start.getTime() + i * 86_400_000), week: Math.floor(i / 7) })).filter(({ date }) => on.includes(date.getUTCDay())).map(({ date, week }) => ({ day: date.toISOString().slice(0, 10), week }));
}

/** Gives every one its part of the places by its weight, and spreads them so that none comes three times in a row when that can be helped. */
export function share<T extends { weight: number }>(items: T[], count: number): T[] {
  if (!items.length) return [];
  const sum = items.reduce((s, i) => s + Math.max(0, i.weight), 0);
  const exact = items.map((i) => (sum > 0 ? Math.max(0, i.weight) / sum : 1 / items.length) * count);
  const left = exact.map((e) => Math.floor(e));
  const rest = count - left.reduce((s, n) => s + n, 0);
  [...exact.keys()].sort((a, b) => (exact[b] % 1) - (exact[a] % 1)).slice(0, rest).forEach((i) => left[i]++);
  const out: T[] = [];
  while (out.length < count) {
    const order = [...left.keys()].filter((i) => left[i] > 0).sort((a, b) => left[b] - left[a]);
    if (!order.length) break;
    const pick = order.find((i) => out.at(-1) !== items[i] || out.at(-2) !== items[i]) ?? order[0];
    out.push(items[pick]);
    left[pick]--;
  }
  return out;
}

/** How often a pillar should come, under either of the names the library has used for it. */
export const weightOf = (row: Record<string, unknown>): number | null => { const w = Number(row.frequency_weight ?? row.weight ?? NaN); return Number.isFinite(w) ? w : null; };

/** Pillars are written in full, or only as names. */
export function pillarsOf(persona: Persona, chosen: string[] = []): Pillar[] {
  const all = (Array.isArray(persona.content_pillars) ? persona.content_pillars : []).flatMap((p: unknown): Pillar[] => {
    const [row] = rowsOf([p]);
    const name = row ? text(row.name) || text(row.id) : text(p);
    const weight = row ? weightOf(row) : null;
    return name ? [{ id: (row && text(row.id)) || name, name, weight: weight && weight > 0 ? weight : USUAL_WEIGHT }] : [];
  });
  const picked = all.filter((p) => chosen.includes(p.id));
  return picked.length ? picked : all;
}

/** A brand with a voice but few pillars gets general ones beside its own. */
export function topUp(pillars: Pillar[], topic: string): Pillar[] {
  const general = [["derived_value", "Value & education"], ["derived_story", `Brand story — ${[...topic.trim()].slice(0, 40).join("")}`], ["derived_offer", "Offers & highlights"], ["derived_social", "Social proof"]];
  const have = new Set(pillars.map((p) => p.name.toLowerCase()));
  const added = general.filter(([, name]) => !have.has(name.toLowerCase())).slice(0, Math.max(0, MIN_PILLARS - pillars.length));
  return [...pillars, ...added.map(([id, name]) => ({ id, name, weight: USUAL_WEIGHT }))];
}

/** One picture or several: how much of each the brand wants. Films are not planned here. */
export function formatsOf(persona: Persona): { id: string; weight: number }[] {
  const sum: Record<string, number> = {};
  for (const f of Array.isArray(persona.content_formats) ? persona.content_formats : []) {
    const [row] = rowsOf([f]);
    const name = (row ? text(row.name) || text(row.id) : text(f)).toLowerCase();
    const kind = name.includes("carousel") ? "carousel" : /image|single|photo|post|static/.test(name) ? "single_image" : null;
    const weight = Number(row?.weight);
    if (kind) sum[kind] = (sum[kind] ?? 0) + (weight > 0 ? weight : 0.25);
  }
  const found = Object.entries(sum).map(([id, weight]) => ({ id, weight }));
  return found.length ? found : [{ id: "single_image", weight: 0.7 }, { id: "carousel", weight: 0.3 }];
}

/** The kind of post a channel can really take. */
export const carried = (platform: string, format: string): "carousel" | "image" => (format === "carousel" && CARRIES[platform]?.includes("carousel") ? "carousel" : "image");

/** One question for the whole calendar. Which channel and which day each post has is settled already. */
export function plannerPrompt(plan: { name: string; topic: string; goal: string; frequency: string; days: number; tone: string | null }, persona: Persona, pillars: Pillar[], formats: { id: string; weight: number }[], channels: string[]): string {
  const share = (rows: [string, number][]) => rows.map(([name, weight]) => `- ${name} (weight ${Math.round(weight * 1000) / 1000})`).join("\n");
  const forbidden = strings(persona.forbidden_topics).slice(0, 20);
  return [
    "\n\n--- TASK: generate_content_plan ---", `You plan content. Spread exactly ${channels.length} social posts for the campaign "${plan.name}" over this theme, in the voice of the brand:`, plan.topic,
    `Goal: ${plan.goal}. Rhythm: ${plan.frequency}, ${plan.days} days.${plan.tone ? ` Tone: ${plan.tone}.` : ""}`,
    "", "CHANNELS (the only ones this brand publishes to):", ...[...new Set(channels)].map((c) => `- ${c}: ${SUITS[c] ?? "one picture"}. Formats: ${(CARRIES[c] ?? ["single_image"]).join(" / ")}`),
    "", "THE CHANNEL OF EACH POST (settled; write each post for its own):", ...channels.map((c, i) => `- post_index ${i + 1} → ${c}`),
    "", "CONTENT PILLARS (keep to these weights):", share(pillars.map((p) => [p.name, p.weight])), "", "FORMATS (keep to these weights):", share(formats.map((f) => [f.id, f.weight])),
    ...(forbidden.length ? ["", `NEVER write about: ${forbidden.join(", ")}`] : []),
    "", "RULES:", `1. Exactly ${channels.length} items.`, "2. Every sub_topic serves the theme and the goal.", "3. pillar is one of the names above.", '4. format is "single_image" or "carousel", and one that the channel of the post takes.', `5. hook_angle is one of: ${ANGLES.join(", ")}.`, "6. Never the same idea on two channels.",
    'Return STRICT JSON: {"posts":[{"post_index":1,"sub_topic":"...","pillar":"...","format":"single_image","hook_angle":"insight"}]}',
  ].join("\n");
}

/** What the library holds, as the screen shows it. */
export function libraryOf(persona: Persona) {
  const channels = (field: unknown) => (field && typeof field === "object" && !Array.isArray(field) ? Object.entries(field) : []).flatMap(([channel, entry]) => {
    const said = typeof entry === "string" ? entry : text(rowsOf([entry])[0]?.template) || Object.values(rowsOf([entry])[0] ?? {}).map(text).filter(Boolean).join(" · ");
    return said ? [{ channel, template: said }] : [];
  });
  return {
    pillars: (Array.isArray(persona.content_pillars) ? persona.content_pillars : []).flatMap((p: unknown) => {
      const [own] = pillarsOf({ content_pillars: [p] });
      const [row] = rowsOf([p]);
      return own ? [{ id: own.id, name: own.name, weight: row ? weightOf(row) : null, tone: text(row?.tone) || null, description: text(row?.description) || null }] : [];
    }),
    styles: rowsOf(persona.visual_styles).flatMap((s) => (text(s.name) ? [{ id: text(s.id) || text(s.name), name: text(s.name), description: text(s.description) || null }] : [])),
    formats: (Array.isArray(persona.content_formats) ? persona.content_formats : []).flatMap((f: unknown) => { const [row] = rowsOf([f]); const name = row ? text(row.name) || text(row.id) : text(f); return name ? [{ name, weight: Number(row?.weight) || null }] : []; }),
    ctas: (Array.isArray(persona.cta_library) ? persona.cta_library : []).flatMap((c: unknown) => { const [row] = rowsOf([c]); const said = row ? text(row.text) : text(c); return said ? [{ text: said, emotion: text(row?.emotion) || null }] : []; }),
    captions: channels(persona.caption_templates), images: channels(persona.image_templates),
  };
}
