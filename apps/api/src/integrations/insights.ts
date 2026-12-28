import type { DailyMetrics, ExtraCard, PageInsights } from "./provider";
import type { GraphResponse, Json } from "./meta/graph";

export type Reason = "throttled" | "auth" | "platform";

/** A fetch that failed for a reason worth showing. Only throttling should stop us from calling again. */
export class InsightsUnavailable extends Error {
  constructor(readonly reason: Reason, message: string, readonly retryAt: Date | null = null) {
    super(message);
  }
}

const HOUR = 3_600_000;
const later = (ms: number) => new Date(Date.now() + ms);

function retryAt(res: GraphResponse): Date {
  const millis = Number(res.json.errorDetails?.nextRefreshTimeMillis ?? 0);
  if (millis > 0) return new Date(millis);
  const after = Number(res.headers.get("retry-after") ?? "");
  if (after > 0) return later(after * 1000);
  try {
    // Meta puts the wait, in minutes, inside its usage header.
    const usage = JSON.parse(res.headers.get("x-business-use-case-usage") ?? "{}") as Record<string, Json[]>;
    for (const entries of Object.values(usage)) {
      const minutes = Number(entries[0]?.estimated_time_to_regain_access ?? 0);
      if (minutes > 0) return later(minutes * 60_000);
    }
  } catch {
    // Not JSON: fall through to the defaults.
  }
  if (String(res.json.message ?? "").includes("DAY limit")) {
    const midnight = later(24 * HOUR);
    midnight.setUTCHours(0, 0, 0, 0);
    return midnight;
  }
  return later(HOUR);
}

/** Explains a failed response, or answers null when there is nothing useful to say. */
export function explain(res: GraphResponse, platform: string): InsightsUnavailable | null {
  if (res.ok) return null;
  const auth = () =>
    new InsightsUnavailable(
      "auth",
      Number(res.json.error?.error_subcode) === 460
        ? `${platform} invalidated this connection because the account password was changed. Reconnect the account to restore insights.`
        : `${platform} rejected the stored credentials. Disconnect and reconnect this account to restore insights.`,
    );
  const throttled = () =>
    new InsightsUnavailable(
      "throttled",
      res.json.code === "TABLE_MAX_PRIVACY_COST_EXCEEDED"
        ? `${platform} limits how often audience demographics can be queried. The figures shown are the last ones retrieved.`
        : `${platform} is rate limiting this app. The figures shown are the last ones retrieved.`,
      retryAt(res),
    );
  // Meta answers 400 to nearly everything, so its own code decides.
  const code = Number(res.json.error?.code) || 0;
  if ([190, 102, 10].includes(code) || (code >= 200 && code <= 299)) return auth();
  if ([4, 17, 32, 613].includes(code) || (code >= 80000 && code <= 80999)) return throttled();
  // Google reports an exhausted quota as 403.
  if (["quotaExceeded", "rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"].includes(res.json.error?.errors?.[0]?.reason)) {
    return new InsightsUnavailable("throttled", `${platform}'s daily API quota for this app is used up. It resets at midnight Pacific Time.`, later(HOUR));
  }
  if ([401, 403].includes(res.status)) return auth();
  if (res.status === 429) return throttled();
  if (res.status >= 500) return new InsightsUnavailable("platform", `${platform} is having trouble responding. This usually clears on its own.`);
  return null;
}

export function guard(res: GraphResponse, platform: string): void {
  const failure = explain(res, platform);
  if (failure) throw failure;
}

type Metric = "reach" | "impressions" | "engagement" | "profile_views";
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const points = (data: Json[], name: string): Json[] => data.filter((m) => m.name === name).flatMap((m) => m.values ?? []);

export const emptyDay = (date: string): DailyMetrics => ({ date, reach: 0, impressions: 0, engagement: 0, profile_views: 0 });

/** Turns Meta's day values into our daily rows; `map` is our metric to theirs. */
export function series(data: Json[], map: Partial<Record<Metric, string>>, followers: number): Pick<PageInsights, "daily"> & { totals: Required<PageInsights["totals"]> } {
  const days = new Map<string, DailyMetrics>();
  for (const [local, name] of Object.entries(map) as [Metric, string][]) {
    for (const [date, value] of Object.entries(dailyValues(data, name))) {
      if (!days.has(date)) days.set(date, emptyDay(date));
      days.get(date)![local] = value;
    }
  }
  const daily = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  const sum = (key: Metric) => daily.reduce((total, d) => total + d[key], 0);
  return { daily, totals: { followers, reach: sum("reach"), impressions: sum("impressions"), engagement: sum("engagement"), profile_views: sum("profile_views") } };
}

export function totalValue(data: Json[], name: string): number {
  const row = data.find((m) => m.name === name);
  const value = isNumber(row?.total_value?.value) ? row?.total_value?.value : row?.values?.[0]?.value;
  return isNumber(value) ? Math.trunc(value) : 0;
}

export function dailyValues(data: Json[], name: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of points(data, name)) if (isNumber(p.value) && typeof p.end_time === "string") out[p.end_time.slice(0, 10)] = Math.trunc(p.value);
  return out;
}

export const sumValues = (data: Json[], name: string): number => points(data, name).reduce((sum: number, p) => sum + (isNumber(p.value) ? Math.trunc(p.value) : 0), 0);

/** Totals of a metric whose daily value is itself a list, such as reactions by type. */
export function breakdownTotals(data: Json[], name: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of points(data, name)) {
    if (!p.value || typeof p.value !== "object") continue;
    for (const [key, value] of Object.entries(p.value)) if (isNumber(value)) out[key] = (out[key] ?? 0) + Math.trunc(value);
  }
  return out;
}

export const card = (key: string, label: string, value: number, format: ExtraCard["format"] = "number"): ExtraCard => ({ key, label, value, format });

export function round(value: number, places = 0): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}
export const ratio = (a: number, b: number, places = 2): number => (b > 0 ? round(a / b, places) : 0);
export const percent = (a: number, b: number, places = 2): number => (b > 0 ? round((a * 100) / b, places) : 0);

export function clip(text: string, max: number): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}

export const DIMENSIONS = ["age", "gender", "country", "city"] as const;
const GENDERS: Record<string, string> = { F: "Female", M: "Male", U: "Unknown" };

/** Audience rows: ages in order, everything else by size, at most ten. */
export function audienceRows(res: GraphResponse, dimension: string): { label: string; value: number }[] {
  const results = (res.ok ? (res.json.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? []) : []) as Json[];
  const rows = results
    .filter((r) => r.dimension_values?.[0] != null)
    .map((r) => {
      const name = String(r.dimension_values[0]);
      return { label: dimension === "gender" ? (GENDERS[name] ?? name) : name, value: Number(r.value) || 0 };
    });
  if (dimension === "age") return rows.sort((a, b) => a.label.localeCompare(b.label));
  return rows.sort((a, b) => b.value - a.value).slice(0, 10);
}
