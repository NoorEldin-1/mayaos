import type { Cache } from "../common/redis";
import { card, clip, explain, percent, round } from "./insights";
import type { IntegrationsService } from "./integrations.service";
import { LinkedInBase } from "./linkedin.provider";
import { bearer, call, env, GraphResponse, Json, MetaApp, num, requireApp } from "./meta/graph";
import { Authorization, Breakdown, Connection, DailyMetrics, PageInsights, PublishResult } from "./provider";

const REST = "https://api.linkedin.com/rest";
const HOUR = 3600;
const MONTH = 30 * 24 * HOUR;
const MAX_LOOKUPS = 12;
const TOP_POSTS = 10;
const SECTIONS: Record<string, string> = {
  overviewPageViews: "Overview", aboutPageViews: "About", careersPageViews: "Careers", jobsPageViews: "Jobs",
  peoplePageViews: "People", lifeAtPageViews: "Life", productsPageViews: "Products", insightsPageViews: "Insights",
};

type Row = { label: string; value: number };
type Lookup = "geo" | "industry" | "seniority" | "function";
/** Field in LinkedIn's answer, our label, the key naming the row, and which names to look up. */
type Spec = [field: string, label: string, key: string, lookup: Lookup | null];
const FOLLOWERS: Spec[] = [
  ["followerCountsByGeoCountry", "Followers by country", "geo", "geo"],
  ["followerCountsByGeo", "Followers by region", "geo", "geo"],
  ["followerCountsByIndustry", "Followers by industry", "industry", "industry"],
  ["followerCountsBySeniority", "Followers by seniority", "seniority", "seniority"],
  ["followerCountsByFunction", "Followers by function", "function", "function"],
  ["followerCountsByStaffCountRange", "Followers by company size", "staffCountRange", null],
  ["followerCountsByAssociationType", "Followers by relationship", "associationType", null],
];
const VIEWS: Spec[] = [
  ["pageStatisticsByGeoCountry", "Page views by country", "geo", "geo"],
  ["pageStatisticsByGeo", "Page views by region", "geo", "geo"],
  ["pageStatisticsByIndustryV2", "Page views by industry", "industryV2", "industry"],
  ["pageStatisticsBySeniority", "Page views by seniority", "seniority", "seniority"],
  ["pageStatisticsByFunction", "Page views by function", "function", "function"],
  ["pageStatisticsByStaffCountRange", "Page views by company size", "staffCountRange", null],
  ["pageStatisticsByTargetedContent", "Page views by targeted content", "targetedContent", null],
];

export class LinkedInPageInsightsProvider extends LinkedInBase {
  readonly identifier = "linkedin_page_insights";
  readonly name = "LinkedIn Page Insights";
  readonly supportsPageInsights = true;
  protected readonly scopes = "r_organization_social rw_organization_admin";

  constructor(store: IntegrationsService, private readonly cache: Cache) {
    super(store);
  }

  /** LinkedIn allows this API only on an app that has no other product. */
  protected app(): MetaApp {
    return requireApp({ id: env("LINKEDIN_PAGE_CLIENT_ID"), secret: env("LINKEDIN_PAGE_CLIENT_SECRET") }, this.name);
  }

  insightsPlatform(): string {
    return "linkedin";
  }

  async publish(): Promise<PublishResult> {
    throw new Error("LinkedIn Page Insights is a read-only analytics connection. Use the LinkedIn connection to publish.");
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const tokens = await this.exchange(code);
    const pages = await this.pages(tokens.access_token);
    if (!pages.length) {
      throw new Error("This LinkedIn account does not administer any Company Page. Add it as an admin of the Page (Page → Admin tools → Manage admins), then connect again.");
    }
    const [page] = pages;
    return { ...tokens, name: page.name, username: page.vanity_name ?? page.name, provider_identifier: page.id, additional_settings: { pages, selected_page_id: page.id } };
  }

  private async pages(token: string) {
    const acls = await this.read(token, "/organizationAcls", { q: "roleAssignee", role: "ADMINISTRATOR", state: "APPROVED" });
    const ids = elements(acls).filter((e) => typeof e.organization === "string").map((e) => tail(e.organization));
    return Promise.all(ids.map(async (id) => {
      const { ok, json } = await this.read(token, `/organizations/${id}`);
      return { id, name: String((ok && json.localizedName) || `Organization ${id}`), vanity_name: ok ? ((json.vanityName as string) ?? null) : null, logo: null };
    }));
  }

  private read(token: string, path: string, params: Record<string, string | number> = {}): Promise<GraphResponse> {
    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const url = `${REST}${path}${query && `${path.includes("?") ? "&" : "?"}${query}`}`;
    return call(url, { headers: { ...bearer(token), "LinkedIn-Version": env("LINKEDIN_PAGE_API_VERSION") || "202606" } });
  }

  async fetchPageInsights(connection: Connection, from: Date, to: Date): Promise<PageInsights | null> {
    const token = connection.access_token;
    const id = (connection.additional_settings as { selected_page_id?: string } | null)?.selected_page_id ?? connection.provider_identifier;
    if (!token || !id) return null;
    const urn = `urn:li:organization:${id}`;
    const range = {
      "timeIntervals.timeGranularityType": "DAY",
      "timeIntervals.timeRange.start": new Date(from).setUTCHours(0, 0, 0, 0),
      "timeIntervals.timeRange.end": new Date(to).setUTCHours(0, 0, 0, 0),
    };
    const entity = { q: "organizationalEntity", organizationalEntity: urn };
    const organization = { q: "organization", organization: urn };
    const [size, shares, page, gains] = await Promise.all([
      this.read(token, `/networkSizes/${urn}`, { edgeType: "COMPANY_FOLLOWED_BY_MEMBER" }),
      this.read(token, "/organizationalEntityShareStatistics", { ...entity, ...range }),
      this.read(token, "/organizationPageStatistics", { ...organization, ...range }),
      this.read(token, "/organizationalEntityFollowerStatistics", { ...entity, ...range }),
    ]);
    // LinkedIn limits each report separately: one that is used up must not hide the others.
    const failure = explain(shares, "LinkedIn");
    if (failure?.reason === "auth") throw failure;
    if (!shares.ok && !page.ok) {
      if (failure) throw failure;
      return null;
    }

    const views = new Map(elements(page).map((e) => [day(e), num(e.totalPageStatistics?.views?.allPageViews?.pageViews)]));
    const sum = { likes: 0, comments: 0, shares: 0, clicks: 0 };
    const daily: DailyMetrics[] = [];
    for (const e of elements(shares)) {
      const date = day(e);
      if (!date) continue;
      const s = (e.totalShareStatistics ?? {}) as Json;
      const parts = { likes: num(s.likeCount), comments: num(s.commentCount), shares: num(s.shareCount), clicks: num(s.clickCount) };
      for (const k of Object.keys(parts) as (keyof typeof parts)[]) sum[k] += parts[k];
      daily.push({
        date, reach: num(s.uniqueImpressionsCount), impressions: num(s.impressionCount),
        engagement: parts.likes + parts.comments + parts.shares + parts.clicks, profile_views: views.get(date) ?? 0,
      });
    }
    daily.sort((a, b) => a.date.localeCompare(b.date));
    const total = (key: "reach" | "impressions" | "engagement") => daily.reduce((n, d) => n + d[key], 0);
    const impressions = total("impressions");
    const rates = elements(shares).map((e) => e.totalShareStatistics?.engagement).filter((r) => r != null && Number.isFinite(Number(r))).map(Number);
    const rate = rates.length ? round((rates.reduce((a, b) => a + b, 0) / elements(shares).length) * 100, 2) : percent(total("engagement"), impressions);
    const gained = (kind: string) => elements(gains).reduce((n, e) => n + num(e.followerGains?.[kind]), 0);
    const pageViews = viewTotals(elements(page));

    const [followers, visitors, top] = await Promise.all([
      this.demographics(connection.id, "followers", "/organizationalEntityFollowerStatistics", entity, token),
      this.demographics(connection.id, "pageviews", "/organizationPageStatistics", organization, token),
      shares.ok ? this.topPosts(urn, token) : null,
    ]);
    return {
      totals: {
        ...(size.ok ? { followers: num(size.json.firstDegreeSize) } : {}),
        ...(page.ok ? { profile_views: [...views.values()].reduce((a, b) => a + b, 0) } : {}),
        ...(shares.ok ? { reach: total("reach"), impressions, engagement: total("engagement") } : {}),
      },
      unavailable: failure && { reason: failure.reason, message: failure.message, retry_at: failure.retryAt?.toISOString() ?? null },
      daily,
      partial: !shares.ok,
      extra: [
        card("likes", "Reactions", sum.likes),
        card("comments", "Comments", sum.comments),
        card("shares", "Reposts", sum.shares),
        card("clicks", "Clicks", sum.clicks),
        card("ctr", "Click rate", percent(sum.clicks, impressions), "percent"),
        card("engagement_rate", "Engagement rate", rate, "percent"),
        card("organic_followers", "New followers (organic)", gained("organicFollowerGain")),
        card("paid_followers", "New followers (paid)", gained("paidFollowerGain")),
        card("desktop_views", "Desktop page views", pageViews.allDesktopPageViews ?? 0),
        card("mobile_views", "Mobile page views", pageViews.allMobilePageViews ?? 0),
      ],
      breakdowns: [...(await this.breakdowns(followers[0] ?? {}, visitors[0] ?? {}, token)), ...viewBreakdowns(visitors), ...(top ? [top] : [])],
    };
  }

  private async breakdowns(followers: Json, visitors: Json, token: string): Promise<Breakdown[]> {
    const followerCount = (e: Json) => num(e.followerCounts?.organicFollowerCount) + num(e.followerCounts?.paidFollowerCount);
    const viewCount = (e: Json) => num(e.pageStatistics?.views?.allPageViews?.pageViews);
    const read = (source: Json, count: (e: Json) => number) => ([field, label, key, lookup]: Spec) => {
      const rows: Row[] = ((source[field] as Json[]) ?? []).map((e) => ({ label: String(e[key] ?? "Unknown"), value: count(e) }));
      return { field, label, lookup, rows: rows.sort((a, b) => b.value - a.value).slice(0, 10) };
    };
    const cards = [...FOLLOWERS.map(read(followers, followerCount)), ...VIEWS.map(read(visitors, viewCount))].filter((c) => c.rows.length);
    const names = {} as Record<Lookup, Record<string, string>>;
    for (const type of new Set(cards.flatMap((c) => c.lookup ?? []))) {
      const ids = cards.filter((c) => c.lookup === type).flatMap((c) => c.rows.map((r) => tail(r.label)));
      names[type] = await this.names(type, [...new Set(ids)], token);
    }
    return cards.map(({ field, label, lookup, rows }) => ({
      key: field, label, type: "bar",
      rows: rows.map((r) => ({ value: r.value, label: lookup ? (names[lookup][tail(r.label)] ?? tail(r.label)) : humanize(r.label) })),
    }));
  }

  /** Readable names for LinkedIn's numeric ids; they never change, so they are kept for a month. */
  private async names(type: Lookup, ids: string[], token: string): Promise<Record<string, string>> {
    const key = (id: string) => `linkedin:label:${type}:${id}`;
    const names: Record<string, string> = {};
    const missing: string[] = [];
    for (const id of ids) {
      const known = await this.cache.get<string>(key(id));
      if (known) names[id] = known;
      else if (/^\d+$/.test(id)) missing.push(id);
    }
    const wanted = missing.slice(0, MAX_LOOKUPS);
    if (!wanted.length) return names;
    const entries: Record<string, Json> = {};
    if (type === "geo" || type === "industry") {
      const res = await this.read(token, `/${type === "geo" ? "geo" : "industries"}?${wanted.map((id) => `ids=${id}`).join("&")}`);
      if (res.ok) Object.assign(entries, res.json.results);
    } else {
      const read = await Promise.all(wanted.map((id) => this.read(token, `/${type === "seniority" ? "seniorities" : "functions"}/${id}`)));
      read.forEach((res, i) => res.ok && (entries[wanted[i]] = res.json));
    }
    for (const [id, entry] of Object.entries(entries)) {
      const name = entry.defaultLocalizedName?.value ?? entry.name?.localized?.en_US ?? entry.localizedName;
      if (!name) continue;
      names[id] = String(name);
      await this.cache.put(key(id), names[id], MONTH);
    }
    return names;
  }

  /** These two reports have a small daily quota: keep the answer, and the last good one while blocked. */
  private async demographics(id: string, kind: string, path: string, params: Record<string, string>, token: string): Promise<Json[]> {
    const key = `linkedin:demographics:${kind}:${id}`;
    const fresh = await this.cache.get<Json[]>(key);
    if (fresh) return fresh;
    const last = async () => (await this.cache.get<Json[]>(`${key}:last`)) ?? [];
    if (await this.cache.get(`${key}:blocked`)) return last();
    const res = await this.read(token, path, params);
    if (!res.ok) {
      const until = num(res.json.errorDetails?.nextRefreshTimeMillis);
      if (until) await this.cache.put(`${key}:blocked`, true, Math.max(60, (until - Date.now()) / 1000));
      return last();
    }
    await this.cache.put(key, elements(res), 6 * HOUR);
    await this.cache.put(`${key}:last`, elements(res), MONTH);
    return elements(res);
  }

  private async topPosts(urn: string, token: string): Promise<Breakdown | null> {
    const res = await this.read(token, "/posts", { q: "author", author: urn, count: 25, sortBy: "LAST_MODIFIED" });
    const text = new Map(elements(res).filter((p) => typeof p.id === "string").map((p) => [p.id as string, String(p.commentary ?? "").trim() || "(no text)"]));
    const stats = async (param: string, urns: string[]) => {
      if (!urns.length) return [];
      const list = urns.map((u) => `${param}=${encodeURIComponent(u)}`).join("&");
      return elements(await this.read(token, `/organizationalEntityShareStatistics?${list}`, { q: "organizationalEntity", organizationalEntity: urn }));
    };
    const ids = [...text.keys()];
    const isUgc = (u: string) => u.includes(":ugcPost:");
    const found = (await Promise.all([stats("shares", ids.filter((u) => !isUgc(u))), stats("ugcPosts", ids.filter(isUgc))])).flat();
    const records = found.flatMap((e) => {
      const post = e.share ?? e.ugcPost;
      if (typeof post !== "string") return [];
      const s = (e.totalShareStatistics ?? {}) as Json;
      const numbers = [s.impressionCount, s.uniqueImpressionsCount, s.clickCount, s.likeCount, s.commentCount, s.shareCount].map(num);
      return [[clip((text.get(post) ?? "(unknown post)").replace(/\s+/g, " "), 80), ...numbers]];
    });
    if (!records.length) return null;
    return {
      key: "top_posts", label: "Top posts (lifetime)", type: "table",
      columns: ["Post", "Impressions", "Reach", "Clicks", "Reactions", "Comments", "Reposts"],
      records: records.sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, TOP_POSTS),
    };
  }
}

const elements = (res: GraphResponse): Json[] => (res.ok ? ((res.json.elements as Json[]) ?? []) : []);
const tail = (urn: string): string => /(\d+)$/.exec(urn)?.[1] ?? urn;

function day(e: Json): string | null {
  const start = e.timeRange?.start ?? e.timeInterval?.timeRange?.start;
  return Number(start) > 0 ? new Date(Number(start)).toISOString().slice(0, 10) : null;
}

/** SIZE_2_TO_10 becomes "2 to 10". */
function humanize(value: string): string {
  const text = value.replace(/^SIZE_/, "").replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function viewTotals(rows: Json[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of rows) for (const [k, v] of Object.entries((e.totalPageStatistics?.views ?? {}) as Json)) out[k] = (out[k] ?? 0) + num(v?.pageViews);
  return out;
}

function viewBreakdowns(rows: Json[]): Breakdown[] {
  const views = viewTotals(rows);
  if (!Object.keys(views).length) return [];
  const sections = Object.entries(SECTIONS).map(([metric, label]) => {
    const name = metric.charAt(0).toUpperCase() + metric.slice(1);
    return { label, total: views[metric] ?? 0, desktop: views[`desktop${name}`] ?? 0, mobile: views[`mobile${name}`] ?? 0 };
  }).sort((a, b) => b.total - a.total);
  const devices = [{ label: "Mobile", value: views.allMobilePageViews ?? 0 }, { label: "Desktop", value: views.allDesktopPageViews ?? 0 }].filter((d) => d.value > 0);
  return [
    { key: "page_sections", label: "Page views by section", type: "bar", rows: sections.map((s) => ({ label: s.label, value: s.total })) },
    ...(devices.length ? [{ key: "page_devices", label: "Page views by device", type: "bar" as const, rows: devices }] : []),
    {
      key: "page_section_device", label: "Page views by section and device", type: "table",
      columns: ["Section", "Desktop", "Mobile", "Total"], records: sections.map((s) => [s.label, s.desktop, s.mobile, s.total]),
    },
  ];
}
