import type { Check } from "../site.service";
import { round2 } from "../support";

/** Ten points each. */
export const GBP_ITEMS = ["business_name", "address", "phone", "hours", "categories", "description", "photos", "services", "posts_frequency", "qa_responsiveness"] as const;
/** Good to have on Google, and not counted. */
export const GBP_EXTRAS = ["claimed", "website"] as const;
export const PILLARS = ["reviews", "website_seo", "gbp", "local_seo"] as const;
export type Pillar = (typeof PILLARS)[number];
export type Weights = Record<Pillar, number>;
export type Checklist = Record<string, boolean>;
export const EQUAL: Weights = { reviews: 25, website_seo: 25, gbp: 25, local_seo: 25 };

/** The names two items had before there were ten of them. */
const BEFORE: Record<string, string> = { category: "categories", posts: "posts_frequency" };
export const itemOf = (key: string): string | null => {
  const now = Object.hasOwn(BEFORE, key) ? BEFORE[key] : key;
  return ([...GBP_ITEMS, ...GBP_EXTRAS] as string[]).includes(now) ? now : null;
};
export const ticksOf = (raw: unknown): Checklist =>
  Object.fromEntries(Object.entries(raw && typeof raw === "object" ? raw : {}).flatMap(([key, on]) => { const item = itemOf(key); return item ? [[item, on === true]] : []; }));

export const weightsOf = (raw: unknown): Weights => {
  const given = (raw ?? {}) as Partial<Record<Pillar, unknown>>;
  return Object.fromEntries(PILLARS.map((p) => [p, typeof given[p] === "number" && Number.isFinite(given[p]) ? Math.max(0, given[p]) : EQUAL[p]])) as Weights;
};
const within = (n: number): number => round2(Math.max(0, Math.min(100, n)));
const NOTHING = { score: 0, breakdown: { no_data: true } as Record<string, unknown> };

export interface Opinions {
  count: number;
  /** Null when nobody gave stars. */
  average: number | null;
  recent: number;
  answered: number;
  /** From 0 to 1, of those that were read. */
  mood: number | null;
}
export function reviewsScore(o: Opinions) {
  if (!o.count) return NOTHING;
  const rating = o.average === null ? 0 : (Math.max(1, Math.min(5, o.average)) / 5) * 100;
  const [count, recency, response, mood] = [Math.min(100, (o.count / 50) * 100), (o.recent / o.count) * 100, (o.answered / o.count) * 100, (o.mood ?? 0) * 100];
  return {
    score: within(rating * 0.35 + count * 0.2 + recency * 0.2 + response * 0.15 + mood * 0.1),
    breakdown: {
      avg_rating: o.average === null ? null : round2(o.average), avg_rating_score: round2(rating), count: o.count, count_score: round2(count), recency_score: round2(recency), response_rate: round2(response), sentiment_score: round2(mood),
      weights: { avg_rating: 0.35, count: 0.2, recency: 0.2, response_rate: 0.15, sentiment: 0.1 },
    } as Record<string, unknown>,
  };
}

/** Which checks of a page speak for which part of its health. */
const HEALTH: [name: string, share: number, keys: string[]][] = [
  ["performance", 0.3, ["speed"]], ["seo", 0.3, ["title", "description", "h1", "indexable", "sharing", "content", "robots", "sitemap"]], ["accessibility", 0.15, ["mobile", "alt"]],
  ["best_practices", 0.15, ["https", "answers"]], ["trust", 0.1, ["phone", "address", "map", "schema", "social", "contact"]],
];
export function websiteScore(checks: Pick<Check, "key" | "ok" | "weight">[] | null) {
  if (!checks?.length) return NOTHING;
  const parts = HEALTH.map(([name, share, keys]) => {
    const mine = checks.filter((c) => keys.includes(c.key));
    const all = mine.reduce((s, c) => s + c.weight, 0);
    return { name, share, score: all ? round2((mine.reduce((s, c) => s + (c.ok ? c.weight : 0), 0) / all) * 100) : 0 };
  });
  return { score: within(parts.reduce((s, p) => s + p.score * p.share, 0)), breakdown: Object.fromEntries(parts.map((p) => [p.name, p.score])) as Record<string, unknown> };
}

export function profileScore(ticks: Checklist) {
  const items = Object.fromEntries(GBP_ITEMS.map((key) => [key, ticks[key] === true]));
  const done = Object.values(items).filter(Boolean).length;
  return { score: done * 10, breakdown: { items, items_count: done, max_score: 100 } };
}

export interface Local {
  business_name: string | null;
  business_address: string | null;
  business_phone: string | null;
  google_place_id: string | null;
  local_seo_config: unknown;
}
export function localScore(p: Local) {
  const config = (p.local_seo_config ?? {}) as { target_keywords?: unknown; citations_count?: unknown };
  const nap = (p.business_name ? 33 : 0) + (p.business_address ? 34 : 0) + (p.business_phone ? 33 : 0);
  const keywords = Array.isArray(config.target_keywords) && config.target_keywords.length ? 60 : 10;
  const maps = p.google_place_id ? 80 : 20;
  const cited = Number(config.citations_count) || 0;
  const citations = cited > 0 ? Math.min(100, (cited / 10) * 100) : 15;
  // Nobody measures this one: it is the same for everybody.
  const authority = 30;
  return {
    score: within(nap * 0.3 + keywords * 0.25 + maps * 0.2 + citations * 0.15 + authority * 0.1),
    breakdown: { nap_score: nap, keywords_score: keywords, maps_score: maps, citations_score: round2(citations), authority_score: authority, weights: { nap: 0.3, keywords: 0.25, maps: 0.2, citations: 0.15, authority: 0.1 } },
  };
}

/** All weights at zero make a score of zero, not an error. */
export function overallOf(scores: Weights, weights: Weights): number {
  const all = PILLARS.reduce((s, p) => s + weights[p], 0);
  return all > 0 ? within(PILLARS.reduce((s, p) => s + scores[p] * weights[p], 0) / all) : 0;
}

export interface Issue {
  /** What the screen translates. */
  key: string;
  severity: "high" | "medium" | "low";
  category: Pillar;
  title: string;
  description: string;
}
export const AUDITS = [...PILLARS, "full"] as const;
export interface Computed extends Weights {
  overall: number;
  breakdown: { reviews: Record<string, unknown>; seo: Record<string, unknown>; gbp: { items: Record<string, boolean> }; local_seo: { nap_score: number }; weights: Weights };
}
export function issuesOf(type: (typeof AUDITS)[number], c: Computed): Issue[] {
  const issues: Issue[] = [];
  const want = (p: Pillar) => type === "full" || type === p;
  if (want("reviews")) {
    const r = c.breakdown.reviews as { avg_rating?: number | null; count?: number; response_rate?: number };
    if ((r.avg_rating ?? 5) < 4) issues.push({ key: "low_rating", severity: "high", category: "reviews", title: "Low average rating", description: "The average on Google is below 4 stars." });
    if ((r.count ?? 0) < 20) issues.push({ key: "few_reviews", severity: "medium", category: "reviews", title: "Too few reviews", description: "Fewer than 20 Google reviews were collected." });
    if ((r.response_rate ?? 0) < 50) issues.push({ key: "low_response", severity: "medium", category: "reviews", title: "Low response rate", description: "Less than half of the reviews have an answer." });
  }
  if (want("website_seo") && c.website_seo < 50) issues.push({ key: "weak_seo", severity: "high", category: "website_seo", title: "Weak website", description: "The score of the website is below 50, or it was not measured yet." });
  if (want("gbp")) for (const [item, on] of Object.entries(c.breakdown.gbp.items)) if (!on) issues.push({ key: `item:${item}`, severity: "low", category: "gbp", title: `Incomplete profile: ${item}`, description: `"${item}" is not complete on the Google profile.` });
  if (want("local_seo") && c.breakdown.local_seo.nap_score < 80) issues.push({ key: "nap", severity: "medium", category: "local_seo", title: "Name, address or phone is missing", description: "The name, address and phone number of the business are not all set." });
  return issues;
}
