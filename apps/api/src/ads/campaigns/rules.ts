import { addDays, isoDay, isTimezone, momentIn, zonedDay } from "../../business/support";
import type { Json } from "../../integrations/meta/graph";

/** What Meta is asked for. Leads, sales and installs need a pixel, a form or an app, so they run as visits, and the answer says so. */
const VISITS = ["OUTCOME_TRAFFIC", "LINK_CLICKS"] as const;
export const GOALS: Record<string, readonly [objective: string, goal: string]> = {
  AWARENESS: ["OUTCOME_AWARENESS", "REACH"], TRAFFIC: VISITS, ENGAGEMENT: ["OUTCOME_ENGAGEMENT", "POST_ENGAGEMENT"], LEADS: VISITS, SALES: VISITS, APP_PROMOTION: VISITS,
};
export const PLATFORMS = ["facebook", "instagram", "linkedin"] as const;
export const SLOTS = 3;
export const ANGLES = ["pain_point", "social_proof", "feature_highlight", "urgency"] as const;
/** The AI chooses among a few; a person may choose any that works with a link. */
export const AI_CTAS = ["LEARN_MORE", "SIGN_UP", "SHOP_NOW", "CONTACT_US", "DOWNLOAD"] as const;
export const CTAS = ["LEARN_MORE", "SHOP_NOW", "ORDER_NOW", "SIGN_UP", "SUBSCRIBE", "BOOK_NOW", "CONTACT_US", "DOWNLOAD", "GET_OFFER", "GET_QUOTE", "APPLY_NOW", "GET_STARTED", "WATCH_MORE", "DONATE"] as const;
const META_CTA: Record<string, string> = { BOOK_NOW: "BOOK_TRAVEL", DONATE: "DONATE_NOW" };
export const LENGTH = { headline: 40, primary_text: 125, description: 30, image_prompt: 600 };

const member = <T extends string>(list: readonly T[], value: unknown): T | null => list.find((x) => x === value) ?? null;
export const ctaOf = (value: unknown): string => member(CTAS, String(value ?? "").trim().toUpperCase().replace(/ /g, "_")) ?? "LEARN_MORE";
export const angleOf = (value: unknown): string => member(ANGLES, value) ?? "feature_highlight";
export const metaCta = (cta: string | null): string => META_CTA[ctaOf(cta)] ?? ctaOf(cta);
/** Only a web address may reach Meta or a click. */
export function webUrl(value: unknown, max = 500): string | null {
  const url = typeof value === "string" ? value.trim() : "";
  return url.length <= max && /^https?:\/\//i.test(url) && URL.canParse(url) ? url : null;
}

/* ── Money ────────────────────────────────────────────────────────────── */

/** These currencies have no smaller unit at Meta; every other one is counted in hundredths. */
const WHOLE = new Set(["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"]);
const unit = (currency: string | null | undefined): number => (WHOLE.has((currency ?? "").toUpperCase()) ? 1 : 100);
export const minorOf = (amount: number, currency?: string | null): number => Math.round(amount * unit(currency));
export const majorOf = (minor: bigint | number | null, currency?: string | null): number => Number(minor ?? 0) / unit(currency);

const HOME: Record<string, string> = { SAR: "SA", AED: "AE", EGP: "EG", KWD: "KW", QAR: "QA", BHD: "BH", OMR: "OM", JOD: "JO", USD: "US", GBP: "GB", EUR: "DE", TRY: "TR", INR: "IN", PKR: "PK", MAD: "MA" };
export const homeOf = (currency: string | null): string | null => HOME[(currency ?? "").toUpperCase()] ?? null;

/** Why an account may not show ads, when that is known. */
export const blocked = (status: number | null): string | null =>
  status === 2 ? "Your Meta ad account is disabled. Resolve it in Meta Ads Manager before launching."
    : status === 3 || status === 8 ? "Your Meta ad account has an unsettled balance. Settle it in Meta Ads Manager under Billing to launch this campaign."
      : status === 7 ? "Your Meta ad account is under review. Launching has to wait until Meta clears it."
        : status === 100 || status === 101 ? "Your Meta ad account is closed. No new ads can be shown."
          : null;

/* ── Who sees it, and when ────────────────────────────────────────────── */

export type Narrowing = { age_min?: number; age_max?: number; genders?: "men" | "women"; countries?: string[] };

/** Only what was really narrowed is kept, so that nothing chosen means everybody. */
export function narrowingOf(p: { age_min?: number | null; age_max?: number | null; genders?: string | null; countries?: string[] }): Narrowing | null {
  const out: Narrowing = {};
  if (p.age_min && p.age_min >= 13 && p.age_min !== 18 && p.age_min <= 65) out.age_min = Math.trunc(p.age_min);
  if (p.age_max && p.age_max < 65 && p.age_max >= 13) out.age_max = Math.trunc(p.age_max);
  if (p.genders === "men" || p.genders === "women") out.genders = p.genders;
  if (p.countries?.length) out.countries = p.countries;
  return Object.keys(out).length ? out : null;
}

/** Meta refuses an ad set that does not say whether it may choose the audience by itself. It may not: the people chosen here are the people who see it. */
export function targetingOf(countries: string[], n: Narrowing | null): Json {
  return {
    geo_locations: { countries }, targeting_automation: { advantage_audience: 0 }, ...(n?.age_min ? { age_min: n.age_min } : {}), ...(n?.age_max ? { age_max: n.age_max } : {}),
    ...(n?.genders ? { genders: [n.genders === "men" ? 1 : 2] } : {}),
  };
}

/**
 * The first and last moment on the clock of the ad account. A start that has passed is now, and an end needs a whole day before it,
 * because Meta refuses anything shorter. The last day counts until its end.
 */
export function scheduleOf(start: Date | null, end: Date | null, timezone: string | null, now = new Date()): { start_time?: Date; end_time?: Date } {
  const tz = timezone && isTimezone(timezone) ? timezone : "UTC";
  const from = start && momentIn(isoDay(start), "00:00", tz);
  const until = end && new Date(momentIn(isoDay(addDays(end, 1)), "00:00", tz).getTime() - 1000);
  const begins = from && from > now ? from : now;
  return { ...(from && from > now ? { start_time: from } : {}), ...(until && until.getTime() - begins.getTime() >= 86_400_000 ? { end_time: until } : {}) };
}
export const over = (end: Date | null, timezone: string | null, now = new Date()): boolean => end !== null && end < zonedDay(now, timezone && isTimezone(timezone) ? timezone : "UTC");

/* ── How well an ad does ──────────────────────────────────────────────── */

const WANTED = new Set(["purchase", "lead", "complete_registration", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_purchase"]);
export type Result = { impressions: number; reach: number; clicks: number; spend: number; ctr: number; conversions: number };
const n = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function resultOf(raw: Json): Result {
  const conversions = (Array.isArray(raw.actions) ? raw.actions : []).filter((a: Json) => WANTED.has(String(a?.action_type))).reduce((sum: number, a: Json) => sum + n(a.value), 0);
  return { impressions: n(raw.impressions), reach: n(raw.reach), clicks: n(raw.clicks), spend: n(raw.spend), ctr: n(raw.ctr), conversions };
}

const clicked = (r: Result): number => (r.impressions > 0 ? r.clicks / r.impressions : 0);
const earned = (r: Result): number => (r.spend > 0 ? r.conversions / r.spend : 0);
const mean = (list: number[]): number => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const r4 = (v: number): number => Math.round(v * 1e4) / 1e4;

/** What is usual in this campaign, counted over the ads that have really run. */
export const usual = (all: Result[]): { ctr: number; value: number } => ({ ctr: mean(all.filter((r) => r.impressions > 0).map(clicked)), value: mean(all.filter((r) => r.spend > 0).map(earned)) });

/** Compared with the other ads of the same campaign: what the money brought counts for 0.6 and the clicks for 0.4, or the clicks alone when nothing is ever bought. */
export function scoreOf(r: Result, avg: { ctr: number; value: number }): { score: number | null; classification: string | null } {
  const c = avg.ctr > 0 ? r4(clicked(r) / avg.ctr) : null;
  const v = avg.value > 0 ? r4(earned(r) / avg.value) : null;
  if (c === null) return { score: null, classification: null };
  if (v === null) return { score: c, classification: c > 1.2 ? "leading" : c < 0.9 ? "low" : "promising" };
  const score = r4(v * 0.6 + c * 0.4);
  return { score, classification: c >= 1 && v >= 1 && score > 1.2 ? "leading" : c < 0.9 && v >= 1 ? "promising" : c >= 1 && v < 1 ? "bubble" : "low" };
}

/* ── What a finished campaign teaches ─────────────────────────────────── */

export type Patterns = { objective: string | null; platform: string | null; winning_ads: number; scored_ads: number; angle?: string; cta?: string; headline_length?: string; primary_text_length?: string; best_headline?: string };
export interface Scored { headline: string | null; primary_text: string | null; cta: string | null; angle: string | null; score: number | null; classification: string | null }

const MIN_SCORED = 3;
const MOST = 0.6;

/** Null when there is too little to learn from: with fewer than three ads a pattern is only luck. */
export function patternsOf(ads: Scored[], objective: string | null, platform: string | null): Patterns | null {
  const scored = ads.filter((a) => a.classification);
  const winners = scored.filter((a) => ["leading", "promising"].includes(a.classification!));
  if (scored.length < MIN_SCORED || !winners.length) return null;
  // Counted over every winner: one without an angle speaks for no angle.
  const common = (values: (string | null)[]): string | undefined => {
    const counts = new Map<string, number>();
    for (const v of values) if (v?.trim()) counts.set(v, (counts.get(v) ?? 0) + 1);
    const [top] = [...counts].sort((a, b) => b[1] - a[1]);
    return top && top[1] / winners.length >= MOST ? top[0] : undefined;
  };
  const length = (values: (string | null)[]): string | undefined => {
    const sizes = values.filter((v): v is string => Boolean(v?.trim())).map((v) => [...v.trim()].length);
    if (!sizes.length) return undefined;
    const avg = Math.round(mean(sizes));
    return avg <= 30 ? "very short (under 30 characters)" : avg <= 60 ? "short (30-60 characters)" : avg <= 120 ? "medium (60-120 characters)" : "long (over 120 characters)";
  };
  const best = [...winners].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0].headline;
  const found = {
    angle: common(winners.map((a) => a.angle)), cta: common(winners.map((a) => a.cta)), headline_length: length(winners.map((a) => a.headline)), primary_text_length: length(winners.map((a) => a.primary_text)), best_headline: best || undefined,
  };
  return { objective, platform, winning_ads: winners.length, scored_ads: scored.length, ...Object.fromEntries(Object.entries(found).filter(([, v]) => v)) };
}

/** Told to the AI as something seen, not as a rule. */
export function provenLine(p: Patterns | null): string {
  if (!p) return "";
  const lines = [
    p.angle && `the winning ads used the "${p.angle}" angle`, p.cta && `their CTA was ${p.cta}`, p.headline_length && `headlines were ${p.headline_length}`, p.primary_text_length && `body copy was ${p.primary_text_length}`,
    p.best_headline && `the single best-performing headline was: "${p.best_headline}"`,
  ].filter(Boolean);
  if (!lines.length) return "";
  return `\n\nWHAT THIS BRAND'S PREVIOUS CAMPAIGNS PROVED (from ${p.winning_ads} winning ads): ${lines.join("; ")}. Treat this as evidence about THIS audience, not as a template: keep the angles distinct, and only lean on the proven angle where it genuinely fits the product below.`;
}
