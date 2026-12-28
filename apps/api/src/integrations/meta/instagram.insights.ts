import { audienceRows, card, clip, dailyValues, DIMENSIONS, guard, round, series, totalValue } from "../insights";
import type { Breakdown, ExtraCard, PageInsights } from "../provider";
import { get, GraphResponse, Json, metric, num } from "./graph";

const DAY = 86_400_000;
const EXTRA = [
  ["likes", "Likes"], ["comments", "Comments"], ["shares", "Shares"], ["saves", "Saves"], ["website_clicks", "Website clicks"],
  ["accounts_engaged", "Accounts engaged"], ["reposts", "Reposts"],
];
/** The Facebook host serves the last four of these only as totals, and fails the whole day request otherwise. */
const DAILY: [key: string, label: string, metric: string][] = [
  ["new_followers", "New followers", "follower_count"],
  ["replies", "Replies", "replies"],
  ["link_taps", "Link taps", "profile_links_taps"],
  ["content_views", "Content views", "content_views"],
  ["online_followers", "Followers online", "online_followers"],
];
const HOST_TOTALS = DAILY.slice(1, 4);
const ACCOUNT: [key: string, metric: string, breakdown: string, label: string][] = [
  ["views_by_type", "views", "media_product_type", "Views by content type"],
  ["reach_by_type", "reach", "media_product_type", "Reach by content type"],
  ["interactions_by_type", "total_interactions", "media_product_type", "Interactions by content type"],
  ["likes_by_type", "likes", "media_product_type", "Likes by content type"],
  ["comments_by_type", "comments", "media_product_type", "Comments by content type"],
  ["shares_by_type", "shares", "media_product_type", "Shares by content type"],
  ["saves_by_type", "saves", "media_product_type", "Saves by content type"],
  ["views_by_follow", "views", "follow_type", "Views: followers vs non-followers"],
  ["reach_by_follow", "reach", "follow_type", "Reach: followers vs non-followers"],
  ["link_taps_by_button", "profile_links_taps", "contact_button_type", "Profile link taps by button"],
];
const AUDIENCES = [["engaged_audience_demographics", "Engaged audience"], ["reached_audience_demographics", "Reached audience"]];
const LABELS: Record<string, string> = {
  POST: "Posts", FEED: "Post", REEL: "Reels", REELS: "Reel", STORY: "Stories", CAROUSEL_CONTAINER: "Carousels", AD: "Ads", IGTV: "Videos",
  FOLLOWER: "Followers", NON_FOLLOWER: "Non-followers", UNKNOWN: "Unknown",
  BOOK_NOW: "Book now", CALL: "Call", DIRECTION: "Directions", EMAIL: "Email", TEXT: "Text", INSTANT_EXPERIENCE: "Instant experience",
};
const words = (raw: string) => raw.toLowerCase().split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
const rowsOf = (res: GraphResponse) => (res.ok ? ((res.json.data as Json[]) ?? []) : []);
const results = (res: GraphResponse) => (rowsOf(res)[0]?.total_value?.breakdowns?.[0]?.results ?? []) as Json[];

/** Instagram counts its days in Pacific time. */
export function pacificMidnight(offsetDays: number, now = new Date()): Date {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now).split("-").map(Number);
  const hour = (date: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", hourCycle: "h23" }).format(date);
  const summer = new Date(Date.UTC(y, m - 1, d + offsetDays, 7));
  return hour(summer) === "00" ? summer : new Date(summer.getTime() + 3_600_000);
}

export async function instagramPageInsights(base: string, id: string, token: string, viaFacebook: boolean, from: Date, to: Date): Promise<PageInsights | null> {
  const account = `${base}/${id}`;
  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / DAY));
  const since = pacificMidnight(1 - days).getTime() / 1000;
  const until = pacificMidnight(1).getTime() / 1000;
  const window = { period: "day", since, until, access_token: token };
  const read = (params: Record<string, string | number>) => get(`${account}/insights`, params);

  const totalNames = "reach,views,profile_views,total_interactions,likes,comments,shares,saves,website_clicks,accounts_engaged";
  const [profile, day, whole] = await Promise.all([
    get(account, { fields: "username,name,followers_count,follows_count,media_count,website", access_token: token }),
    read({ metric: ["reach", ...(viaFacebook ? ["follower_count"] : DAILY.map((d) => d[2]))].join(","), ...window }),
    read({ metric: viaFacebook ? [totalNames, ...HOST_TOTALS.map((d) => d[2])].join(",") : totalNames, metric_type: "total_value", ...window }),
  ]);
  guard(profile, "Instagram");
  guard(day, "Instagram");
  if (!profile.ok && !day.ok && !whole.ok) return null;

  const totals = rowsOf(whole);
  const total = (name: string) => Math.max(0, totalValue(totals, name)); // -1 means "not disclosed"
  const base1 = series(rowsOf(day), { reach: "reach" }, num(profile.json.followers_count));
  // Meta counts each person once over the period, unlike the sum of days.
  Object.assign(base1.totals, { impressions: total("views"), profile_views: total("profile_views"), engagement: total("total_interactions") });
  if (total("reach") > 0) base1.totals.reach = total("reach");

  const extra: ExtraCard[] = EXTRA.map(([key, label]) => card(key, label, total(key)));
  for (const [key, label, name] of DAILY) {
    const values = Object.values(dailyValues(rowsOf(day), name));
    if (!values.length) continue;
    const sum = values.reduce((a, b) => a + b, 0);
    extra.push(card(key, label, key === "online_followers" ? round(sum / values.length) : sum));
  }
  if (viaFacebook) {
    for (const [key, label, name] of HOST_TOTALS) if (totals.some((t) => t.name === name)) extra.push(card(key, label, total(name)));
    const online = await onlineFollowers(account, token, since, until);
    if (online !== null) extra.push(card("online_followers", "Followers online", online));
  }

  const demographic = (name: string, dimension: string, more: Record<string, string> = {}) =>
    read({ metric: name, period: "lifetime", metric_type: "total_value", breakdown: dimension, ...more, access_token: token });
  const [followers, flow, byAccount, audiences, media] = await Promise.all([
    Promise.all(DIMENSIONS.map((d) => demographic("follower_demographics", d))),
    read({ metric: "follows_and_unfollows", breakdown: "follow_type", metric_type: "total_value", ...window }),
    Promise.all(ACCOUNT.map(([, name, breakdown]) => read({ metric: name, breakdown, metric_type: "total_value", ...window }))),
    Promise.all(AUDIENCES.map(([name]) => Promise.all(DIMENSIONS.map((d) => demographic(name, d, { timeframe: "this_month" }))))),
    get(`${account}/media`, { fields: "id,caption,media_type,media_product_type,timestamp,like_count,comments_count", since, until, limit: 25, access_token: token }),
  ]);

  const breakdowns: Breakdown[] = [];
  const bar = (key: string, label: string, rows: { label: string; value: number }[]) => breakdowns.push({ key, label, type: "bar", rows });
  DIMENSIONS.forEach((d, i) => {
    const rows = audienceRows(followers[i], d);
    if (rows.length) bar(`followers_${d}`, `Followers by ${d}`, rows);
  });
  if (flow.ok) {
    const value = (type: string) => num(results(flow).find((r) => r.dimension_values?.[0] === type)?.value);
    const [follows, unfollows] = [value("FOLLOWER"), value("NON_FOLLOWER")];
    extra.push(card("follows", "Follows", follows), card("unfollows", "Unfollows", unfollows));
    bar("follow_flow", "Follows vs unfollows", [{ label: "Follows", value: follows }, { label: "Unfollows", value: unfollows }]);
  }
  ACCOUNT.forEach(([key, , , label], i) => {
    if (!byAccount[i].ok) return;
    const rows = results(byAccount[i]).map((r) => {
      const raw = String(r.dimension_values?.[0] ?? "");
      return { label: LABELS[raw] ?? words(raw), value: num(r.value) };
    });
    bar(key, label, rows.sort((a, b) => b.value - a.value));
  });
  AUDIENCES.forEach(([name, label], a) => DIMENSIONS.forEach((d, i) => {
    const rows = audienceRows(audiences[a][i], d);
    if (rows.length) bar(`${name}_${d}`, `${label} by ${d} (this month)`, rows);
  }));
  if (profile.ok) {
    const p = profile.json;
    const records = [
      ["Username", p.username ? `@${p.username}` : ""], ["Name", p.name ?? ""], ["Followers", String(p.followers_count ?? 0)],
      ["Following", String(p.follows_count ?? 0)], ["Posts", String(p.media_count ?? 0)], ["Website", p.website ?? ""],
    ].filter((row) => row[1] !== "");
    breakdowns.push({ key: "ig_profile", label: "Profile", type: "table", columns: ["Detail", "Value"], records });
    extra.push(card("following", "Following", num(p.follows_count)), card("posts_total", "Posts (all time)", num(p.media_count)));
  }
  const items = rowsOf(media);
  extra.push(card("posts_period", "Posts in period", items.length));
  breakdowns.push({
    key: "top_posts", label: "Posts in this period", type: "table",
    columns: ["Post", "Type", "Date", "Views", "Reach", "Likes", "Comments", "Shares", "Saves", "Interactions"],
    records: (await Promise.all(items.map((m) => mediaRow(base, m, token)))).sort((a, b) => Number(b[3]) - Number(a[3])),
  });
  return { ...base1, extra, breakdowns };
}

async function onlineFollowers(account: string, token: string, since: number, until: number): Promise<number | null> {
  const res = await get(`${account}/insights`, { metric: "online_followers", period: "lifetime", since, until, access_token: token });
  const peaks = ((rowsOf(res)[0]?.values ?? []) as Json[])
    .map((day) => Object.values((day.value ?? {}) as Json).filter((v): v is number => typeof v === "number"))
    .filter((hours) => hours.length)
    .map((hours) => Math.max(...hours));
  return peaks.length ? round(peaks.reduce((a, b) => a + b, 0) / peaks.length) : null;
}

async function mediaRow(base: string, m: Json, token: string): Promise<(string | number)[]> {
  const common = "views,reach,likes,comments,shares,saved,total_interactions";
  const read = (names: string) => get(`${base}/${m.id}/insights`, { metric: names, access_token: token });
  let res = await read(m.media_product_type === "STORY" ? "views,reach,replies,shares,total_interactions" : common);
  if (!res.ok && m.media_product_type === "STORY") res = await read("views,reach");
  const value = (name: string) => num(metric(rowsOf(res), name));
  return [
    clip(String(m.caption ?? "").trim() || "(no caption)", 80), LABELS[m.media_product_type] ?? words(String(m.media_type ?? "")), String(m.timestamp ?? "").slice(0, 10),
    value("views"), value("reach"), value("likes") || num(m.like_count), value("comments") || num(m.comments_count), value("shares"), value("saved"), value("total_interactions"),
  ];
}
