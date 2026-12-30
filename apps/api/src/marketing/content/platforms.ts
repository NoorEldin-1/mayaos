/** The most characters a caption may have on each network. The one place that says so. */
export const LIMITS: Record<string, number> = { instagram: 2200, facebook: 2000, linkedin: 3000, x: 280, tiktok: 2200, whatsapp: 4096 };
export const PLATFORMS = ["instagram", "facebook", "linkedin", "x", "tiktok", "youtube", "snapchat", "threads"] as const;
/** Where the AI writes for and where a post can be sent. The others can be stored. */
export const PUBLISHABLE = ["instagram", "facebook", "linkedin", "x", "tiktok"] as const;
export const POST_TYPES = ["post", "carousel", "image", "reel", "story", "video"] as const;
/** The card of the integrations screen that publishes for each. */
export const CARDS: Record<string, string> = { instagram: "instagram", facebook: "facebook", linkedin: "linkedin", x: "twitter", tiktok: "tiktok", youtube: "youtube", threads: "threads" };
export const platformOf = (identifier: string): string | null => Object.keys(CARDS).find((p) => CARDS[p] === identifier) ?? null;
export const among = (list: readonly string[], value: string | null | undefined): string | null => { const v = (value ?? "").trim().toLowerCase(); return list.includes(v) ? v : null; };
/** These refuse a post that is only text. */
export const NEEDS_MEDIA = ["instagram", "tiktok", "youtube"];

export const HASHTAGS_MAX = 30;

/** From a list or from "one, #two three"; kept without the "#". */
export function cleanHashtags(raw: unknown, max = HASHTAGS_MAX): string[] {
  const all = typeof raw === "string" ? raw.split(/[\s,]+/) : Array.isArray(raw) ? raw : [];
  const tags = all.filter((t): t is string | number => typeof t === "string" || typeof t === "number").map((t) => String(t).trim().replace(/^#+/, "").trim()).filter(Boolean);
  return [...new Set(tags)].slice(0, max).map((t) => [...t].slice(0, 60).join(""));
}

/** What goes to the network: the caption, and under it the hashtags that are not in it already. Whole tags only, and never past the limit. */
export function withHashtags(content: string | null, hashtags: unknown, limit = Infinity): string | null {
  const text = (content ?? "").trim();
  const said = new Set((text.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? []).map((t) => t.toLowerCase()));
  let out = text;
  let first = true;
  for (const tag of cleanHashtags(hashtags).map((t) => `#${t.replace(/\s+/g, "_")}`)) {
    if (said.has(tag.toLowerCase())) continue;
    const next: string = `${out}${first ? (out ? "\n\n" : "") : " "}${tag}`;
    if (next.length > limit) continue;
    [out, first] = [next, false];
  }
  return first ? content : out;
}
