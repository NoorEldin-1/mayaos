import { breakdownTotals, card, clip, guard, percent, series, sumValues } from "../insights";
import type { Breakdown, ExtraCard, PageInsights } from "../provider";
import { facebookGraph, get, Json, metric, num } from "./graph";

/** Graph drops metric names between versions and then rejects the whole request, so names are retried one by one. */
const MAIN = { impressions: "page_media_view", reach: "page_total_media_view_unique", engagement: "page_post_engagements", profile_views: "page_views_total" };
const EXTRA: [key: string, label: string, metric: string, format?: ExtraCard["format"]][] = [
  ["organic_post_impressions", "Organic post impressions", "page_posts_impressions_organic"],
  ["follows", "New follows", "page_daily_follows"],
  ["follows_unique", "Unique new followers", "page_daily_follows_unique"],
  ["unfollows", "Unfollows", "page_daily_unfollows"],
  ["unfollows_unique", "Unique unfollowers", "page_daily_unfollows_unique"],
  ["cta_clicks", "Actions on Page", "page_total_actions"],
  ["video_views", "Video views", "page_video_views"],
  ["video_views_organic", "Organic video views", "page_video_views_organic"],
  ["video_views_paid", "Paid video views", "page_video_views_paid"],
  ["video_views_autoplayed", "Autoplayed video views", "page_video_views_autoplayed"],
  ["video_views_click", "Click-to-play video views", "page_video_views_click_to_play"],
  ["video_repeat_views", "Repeat video views", "page_video_repeat_views"],
  ["video_watch_time", "Video watch time", "page_video_view_time", "duration_ms"],
  ["video_complete_30s", "30s+ video views", "page_video_complete_views_30s"],
  ["video_complete_30s_unique", "Unique 30s+ viewers", "page_video_complete_views_30s_unique"],
  ["video_complete_30s_organic", "Organic 30s+ views", "page_video_complete_views_30s_organic"],
  ["video_complete_30s_paid", "Paid 30s+ views", "page_video_complete_views_30s_paid"],
  ["video_complete_30s_auto", "Autoplayed 30s+ views", "page_video_complete_views_30s_autoplayed"],
  ["video_complete_30s_click", "Click-to-play 30s+ views", "page_video_complete_views_30s_click_to_play"],
  ["video_complete_30s_repeat", "Repeat 30s+ views", "page_video_complete_views_30s_repeat_views"],
  ["new_conversations", "New message conversations", "page_messages_new_conversations_unique"],
  ["blocked_conversations", "Blocked conversations", "page_messages_blocked_conversations_unique"],
  ["reported_conversations", "Reported conversations", "page_messages_reported_conversations_unique"],
];
const REACTIONS = "page_actions_post_reactions_total";
const REACTION_LABELS: Record<string, string> = { like: "Like", love: "Love", wow: "Wow", haha: "Haha", sorry: "Sad", anger: "Angry" };
const POST_METRICS = "post_media_view,post_total_media_view_unique,post_clicks,post_activity_by_action_type,post_reactions_by_type_total,post_video_views";
const PROFILE = "name,username,category,followers_count,fan_count,talking_about_count,were_here_count,rating_count,overall_star_rating,verification_status,link";

export async function facebookPageInsights(pageId: string, token: string, from: Date, to: Date): Promise<PageInsights | null> {
  const page = `${facebookGraph()}/${pageId}`;
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const window = { since: day(from), until: day(to), access_token: token };

  const profile = await get(page, { fields: PROFILE, access_token: token });
  guard(profile, "Facebook");
  const names = [...Object.values(MAIN), ...EXTRA.map((e) => e[2]), REACTIONS];
  const [data, unique, engaged, top] = await Promise.all([
    dailyMetrics(page, names, window),
    lastValue(page, { metric: MAIN.reach, period: "total_over_range", ...window }),
    lastValue(page, { metric: "page_lifetime_engaged_followers_unique", period: "lifetime", access_token: token }),
    topPosts(page, token, from, to),
  ]);
  if (!profile.ok && !data.length) return null;

  const p = profile.ok ? profile.json : {};
  const { totals, daily } = series(data, MAIN, num(p.followers_count ?? p.fan_count));
  // Daily viewers count returning people twice; Meta's own total for the period does not.
  if (unique !== null) totals.reach = unique;

  const sum = (name: string) => sumValues(data, name);
  const extra = EXTRA.map(([key, label, name, format]) => card(key, label, sum(name), format));
  if (engaged !== null) extra.push(card("engaged_followers", "Engaged followers (lifetime)", engaged));
  extra.push(card("engagement_rate", "Engagement rate (per view)", percent(totals.engagement, totals.impressions, 1), "percent"));

  const breakdowns: Breakdown[] = [];
  const reactions = Object.entries(breakdownTotals(data, REACTIONS));
  if (reactions.length) {
    const rows = reactions.map(([key, value]) => ({ label: REACTION_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1), value }));
    breakdowns.push({ key: "reactions", label: "Reactions by type", type: "bar", rows: rows.sort((a, b) => b.value - a.value) });
  }
  breakdowns.push(
    { key: "video_paid_organic", label: "Video views: organic vs paid", type: "bar", rows: [
      { label: "Organic", value: sum("page_video_views_organic") },
      { label: "Paid", value: sum("page_video_views_paid") },
    ] },
    { key: "video_start", label: "Video views: how they started", type: "bar", rows: [
      { label: "Autoplayed", value: sum("page_video_views_autoplayed") },
      { label: "Clicked to play", value: sum("page_video_views_click_to_play") },
      { label: "Repeat views", value: sum("page_video_repeat_views") },
    ] },
    { key: "follow_flow", label: "Follows vs unfollows", type: "bar", rows: [
      { label: "New follows", value: sum("page_daily_follows") },
      { label: "Unfollows", value: sum("page_daily_unfollows") },
    ] },
  );
  if (profile.ok) {
    const records = [
      ["Name", p.name ?? ""], ["Category", p.category ?? ""], ["Followers", String(p.followers_count ?? 0)], ["Page likes", String(p.fan_count ?? 0)],
      ["Talking about this", String(p.talking_about_count ?? 0)], ["Check-ins (were here)", String(p.were_here_count ?? 0)], ["Ratings", String(p.rating_count ?? 0)],
      ["Average rating", String(p.overall_star_rating ?? "—")], ["Verification", String(p.verification_status ?? "—")],
    ].filter((row) => row[1] !== "");
    breakdowns.push({ key: "page_profile", label: "Page profile", type: "table", columns: ["Detail", "Value"], records });
  }
  breakdowns.push({
    key: "top_posts", label: "Posts in this period", type: "table",
    columns: ["Post", "Date", "Views", "Viewers", "Reactions", "Comments", "Shares", "Clicks", "Video views"], records: top,
  });
  return { totals, daily, note: null, extra, breakdowns };
}

async function dailyMetrics(page: string, names: string[], window: Record<string, string>): Promise<Json[]> {
  const read = (list: string[]) => get(`${page}/insights`, { metric: list.join(","), period: "day", ...window });
  const all = await read(names);
  if (all.ok) return (all.json.data as Json[]) ?? [];
  const found: Json[] = [];
  for (const name of names) {
    const one = await read([name]);
    if (one.ok) found.push(...((one.json.data as Json[]) ?? []));
  }
  return found;
}

async function lastValue(page: string, params: Record<string, string>): Promise<number | null> {
  const res = await get(`${page}/insights`, params);
  const value = res.ok ? (res.json.data?.[0]?.values as Json[] | undefined)?.at(-1)?.value : null;
  return typeof value === "number" ? Math.trunc(value) : null;
}

async function topPosts(page: string, token: string, from: Date, to: Date): Promise<(string | number)[][]> {
  const seconds = (d: Date) => Math.floor(d.getTime() / 1000);
  const { json } = await get(`${page}/published_posts`, { fields: "id,created_time,message,story,permalink_url", since: seconds(from), until: seconds(to), limit: 25, access_token: token });
  const posts = (json.data as Json[]) ?? [];
  const rows = await Promise.all(posts.map(async (post) => {
    const res = await get(`${facebookGraph()}/${post.id}/insights`, { metric: POST_METRICS, access_token: token }).catch(() => null);
    const data = (res?.ok ? (res.json.data as Json[]) : null) ?? [];
    const activity = (metric(data, "post_activity_by_action_type") ?? {}) as Json;
    const reactions = Object.values((metric(data, "post_reactions_by_type_total") ?? {}) as Json).reduce((n: number, v) => n + num(v), 0);
    return [
      clip(String(post.message ?? post.story ?? "").trim() || "(no text)", 80), String(post.created_time ?? "").slice(0, 10),
      num(metric(data, "post_media_view")), num(metric(data, "post_total_media_view_unique")), reactions || num(activity.like),
      num(activity.comment), num(activity.share), num(metric(data, "post_clicks")), num(metric(data, "post_video_views")),
    ];
  }));
  return rows.sort((a, b) => Number(b[2]) - Number(a[2]));
}
