import type { PostMetrics } from "../../integrations/provider";

export const CLASSES = ["leading", "promising", "bubble", "low"] as const;
export type Classification = (typeof CLASSES)[number];
export interface Score {
  points: number;
  reach_index: number | null;
  engagement_index: number | null;
  score: number | null;
  classification: Classification | null;
}

const four = (n: number): number => Math.round((n + Number.EPSILON) * 10_000) / 10_000;

/** What people did, weighed by how much it says. Keeping a post says the most on Instagram. */
export const pointsOf = (platform: string, m: PostMetrics): number => (m.likes ?? 0) + (m.comments ?? 0) * 2 + (m.shares ?? 0) * 3 + (platform === "instagram" ? (m.saves ?? 0) * 5 : 0);

/** A post against what the same account usually gets. Without that there is nothing to judge by. */
export function scoreOf(platform: string, m: PostMetrics, usualReach: number, usualPoints: number): Score {
  const points = pointsOf(platform, m);
  const reach_index = usualReach > 0 ? four((m.reach ?? 0) / usualReach) : null;
  const engagement_index = usualPoints > 0 ? four(points / usualPoints) : null;
  const score = reach_index === null || engagement_index === null ? null : four(engagement_index * 0.6 + reach_index * 0.4);
  return { points, reach_index, engagement_index, score, classification: classify(reach_index, engagement_index, score) };
}

export function classify(reach: number | null, engagement: number | null, score: number | null): Classification | null {
  if (reach === null || engagement === null || score === null) return null;
  if (reach >= 1 && engagement >= 1 && score > 1.2) return "leading";
  if (reach < 0.9 && engagement >= 1) return "promising";
  if (reach >= 1 && engagement < 1) return "bubble";
  return "low";
}

/** Clear enough to change how the next posts are made. */
export const DOMINANT = 0.6;
/** Fewer posts than this teach nothing. */
export const ENOUGH = 10;

export interface Judged { platform: string; classification: string; made: Record<string, unknown> }
type Fields = Record<string, unknown>;
const isRow = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
const said = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const same = (a: string, b: unknown): boolean => a.toLowerCase() === said(b).toLowerCase();

/** The one value most of a group shares. Those that say nothing count too, or a single post could decide for all. */
function dominant(group: Judged[], key: string): string | null {
  const times = new Map<string, number>();
  for (const { made } of group) { const v = said(key === "hook_angle" ? made.hook_angle ?? made.hook : made[key]); if (v) times.set(v, (times.get(v) ?? 0) + 1); }
  const [top] = [...times].sort((a, b) => b[1] - a[1]);
  return top && top[1] / group.length >= DOMINANT ? top[0] : null;
}

const LOOK = ["lighting", "color_palette", "composition"] as const;
const WORDS = [["hook_angle", "proven_hook"], ["cta_id", "proven_cta_id"]] as const;

/** What the posts that did well had in common and the library does not say yet. Null when there is nothing new. */
export function lessons(posts: Judged[], library: Fields): Fields | null {
  if (posts.length < ENOUGH) return null;
  const winners = posts.filter((p) => ["leading", "promising"].includes(p.classification));
  if (!winners.length) return null;
  const images = { ...(isRow(library.image_templates) ? library.image_templates : {}) };
  const captions = { ...(isRow(library.caption_templates) ? library.caption_templates : {}) };
  const changed: Fields = {};
  for (const platform of new Set(winners.map((w) => w.platform).filter(Boolean))) {
    const group = winners.filter((w) => w.platform === platform);
    // A bare text is a template without anything proven yet.
    const own = (entry: unknown, name: string): Fields => (isRow(entry) ? entry : said(entry) ? { [name]: entry } : {});
    const [image, caption] = [own(images[platform], "visual_style"), own(captions[platform], "template")];
    const looks = LOOK.flatMap((key) => { const v = dominant(group, key); return v && !same(v, image[key]) ? [[key, v]] : []; });
    const words = WORDS.flatMap(([key, name]) => { const v = dominant(group, key); return v && !same(v, caption[name]) ? [[name, v]] : []; });
    if (looks.length) { images[platform] = { ...image, ...Object.fromEntries(looks) }; changed.image_templates = images; }
    if (words.length) { captions[platform] = { ...caption, ...Object.fromEntries(words) }; changed.caption_templates = captions; }
  }
  // One style for the whole brand: it has to win everywhere together.
  const style = dominant(winners, "image_style");
  if (style && !same(style, library.image_base_style)) changed.image_base_style = style;
  return Object.keys(changed).length ? changed : null;
}
