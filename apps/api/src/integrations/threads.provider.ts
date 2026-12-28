import type { posts } from "@prisma/client";
import { audienceRows, card, clip, DIMENSIONS, guard, percent, round, series, totalValue } from "./insights";
import type { IntegrationsService } from "./integrations.service";
import { callbackUrl, env, expiry, get, Json, Media, metric, must, num, post as send, postMedia, requireApp } from "./meta/graph";
import { Authorization, Breakdown, Connection, PageInsights, PostData, PostMetrics, Provider, PublishResult } from "./provider";

const GRAPH = "https://graph.threads.net/v1.0";
const MAX_CAROUSEL = 20;
const POLL_ATTEMPTS = 40;
const MAX_PERIOD_POSTS = 100;
const POST_METRICS = ["views", "likes", "replies", "reposts", "quotes", "shares", "clicks"];
const unix = (d: Date) => Math.floor(Math.min(d.getTime(), Date.now()) / 1000);

export class ThreadsProvider extends Provider {
  readonly identifier: string = "threads";
  readonly name: string = "Threads";
  readonly supportsPageInsights = true;

  constructor(private readonly store: IntegrationsService, private readonly pollMs = 3000) {
    super();
  }

  private app() {
    return requireApp({ id: env("THREADS_APP_ID"), secret: env("THREADS_APP_SECRET") }, this.name);
  }

  redirectUrl(state: string): string {
    const params = {
      client_id: this.app().id, redirect_uri: callbackUrl(this.identifier), scope: "threads_basic,threads_content_publish,threads_manage_insights", response_type: "code", state,
    };
    return `https://threads.net/oauth/authorize?${new URLSearchParams(params)}`;
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const app = this.app();
    const short = must(
      await send("https://graph.threads.net/oauth/access_token", {
        client_id: app.id, client_secret: app.secret, code: code.replace(/#_$/, ""), grant_type: "authorization_code", redirect_uri: callbackUrl(this.identifier),
      }),
      "Threads",
    );
    const long = must(await get("https://graph.threads.net/access_token", { grant_type: "th_exchange_token", client_secret: app.secret, access_token: short.access_token }), "Threads");
    // The id is larger than JavaScript's safe integers, so the profile's text id is the one to trust.
    const user = must(await get(`${GRAPH}/me`, { fields: "id,username,name,threads_profile_picture_url,threads_biography", access_token: long.access_token }), "Threads");
    return {
      name: user.name ?? user.username ?? "",
      username: user.username ?? "",
      profile_picture: user.threads_profile_picture_url ?? null,
      provider_identifier: String(user.id),
      access_token: long.access_token,
      token_expiration: expiry(long.expires_in),
    };
  }

  /** Threads has no refresh token: a live token is simply extended. */
  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.access_token) return connection;
    const json = must(await get("https://graph.threads.net/refresh_access_token", { grant_type: "th_refresh_token", access_token: connection.access_token }), "Threads");
    return this.store.save(connection.id, { access_token: json.access_token, token_expiration: expiry(json.expires_in) });
  }

  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const token = connection.access_token;
    if (!token) throw new Error("Threads integration has no access token. Reconnect the account.");
    const base = `${GRAPH}/${connection.provider_identifier}`;
    const text = data.content ?? "";
    const media = postMedia(data).slice(0, MAX_CAROUSEL);
    const container = async (params: Record<string, string>): Promise<string> => {
      const { id } = must(await send(`${base}/threads`, { ...params, access_token: token }), "Threads");
      if (!id) throw new Error("Threads did not return a media container id.");
      return String(id);
    };
    const file = (m: Media): Record<string, string> => (m.isVideo ? { media_type: "VIDEO", video_url: m.url } : { media_type: "IMAGE", image_url: m.url });

    let creation: string;
    if (!media.length) creation = await container({ media_type: "TEXT", text });
    else if (media.length === 1) creation = await container({ ...file(media[0]), ...(text ? { text } : {}) });
    else {
      const children: string[] = [];
      for (const m of media) children.push(await container({ ...file(m), is_carousel_item: "true" }));
      for (const child of children) await this.ready(child, token);
      creation = await container({ media_type: "CAROUSEL", text, children: children.join(",") });
    }
    if (media.length) await this.ready(creation, token);
    const id = String(must(await send(`${base}/threads_publish`, { creation_id: creation, access_token: token }), "Threads").id ?? "");
    // The post is live here: a failed permalink lookup must not turn it into an error.
    const link = id ? await get(`${GRAPH}/${id}`, { fields: "permalink", access_token: token }).catch(() => null) : null;
    return { id, url: link?.json.permalink ?? `https://threads.net/@${connection.username}` };
  }

  private async ready(id: string, token: string): Promise<void> {
    for (let i = 0; i < POLL_ATTEMPTS; i++) {
      const { json } = await get(`${GRAPH}/${id}`, { fields: "status,error_message", access_token: token });
      if (json.status === "FINISHED") return;
      if (["ERROR", "EXPIRED"].includes(json.status)) throw new Error(`Threads container failed: ${json.error_message ?? json.status}`);
      await new Promise((r) => setTimeout(r, this.pollMs));
    }
    throw new Error("Threads container did not finish processing in time.");
  }

  async fetchInsights(connection: Connection, item: posts): Promise<PostMetrics | null> {
    const token = connection.access_token;
    if (!item.release_id || !token) return null;
    const names = ["views", "likes", "replies", "reposts", "quotes", "shares"];
    const read = await Promise.all(names.map((name) => get(`${GRAPH}/${item.release_id}/insights`, { metric: name, access_token: token })));
    if (!read.some((r) => r.ok)) return null;
    const [views, likes, replies, reposts, quotes, shares] = read.map((r, i) => (r.ok ? metric((r.json.data as Json[]) ?? [], names[i]) : undefined));
    return { reach: 0, impressions: num(views), likes: num(likes), comments: num(replies), shares: shares === undefined ? num(reposts) + num(quotes) : num(shares), clicks: 0 };
  }

  async fetchPageInsights(connection: Connection, from: Date, to: Date): Promise<PageInsights | null> {
    const token = connection.access_token;
    if (!token) return null;
    const since = unix(from);
    const until = unix(to); // Threads refuses a future date.
    const res = await get(`${GRAPH}/me/threads_insights`, { metric: "views,likes,replies,reposts,quotes,clicks,followers_count", since, until, access_token: token });
    guard(res, "Threads");
    if (!res.ok) return null;
    const data = (res.json.data as Json[]) ?? [];
    const total = (name: string) => totalValue(data, name);
    // Views is the only metric Threads gives per day.
    const { daily, totals } = series(data, { impressions: "views" }, total("followers_count"));
    totals.impressions ||= total("views");
    totals.engagement = total("likes") + total("replies") + total("reposts") + total("quotes");

    const clicks = data.find((m) => m.name === "clicks") ?? {};
    const links = ((clicks.link_total_values as Json[]) ?? []).map((l) => ({ label: String(l.link_url ?? "—"), value: num(l.value) }));
    const linkClicks =
      links.reduce((n, l) => n + l.value, 0) || num(clicks.total_value?.value) || ((clicks.values as Json[]) ?? []).reduce((n: number, p) => n + num(p.value), 0);

    const [audience, profile, items] = await Promise.all([
      Promise.all(DIMENSIONS.map((d) => get(`${GRAPH}/me/threads_insights`, { metric: "follower_demographics", breakdown: d, access_token: token }))),
      get(`${GRAPH}/me`, { fields: "username,name,threads_biography,is_verified", access_token: token }),
      this.periodPosts(token, since, until),
    ]);
    const breakdowns: Breakdown[] = DIMENSIONS.flatMap((d, i): Breakdown[] => {
      const rows = audienceRows(audience[i], d);
      return rows.length ? [{ key: `followers_${d}`, label: `Followers by ${d}`, type: "bar", rows }] : [];
    });
    breakdowns.push(
      { key: "link_clicks", label: "Link clicks by URL", type: "bar", rows: links.sort((a, b) => b.value - a.value).slice(0, 10) },
      { key: "engagement_mix", label: "Engagement mix", type: "bar", rows: ["Likes", "Replies", "Reposts", "Quotes"].map((label) => ({ label, value: total(label.toLowerCase()) })) },
    );
    if (profile.ok) {
      const p = profile.json;
      const records = [
        ["Username", p.username ? `@${p.username}` : ""], ["Name", p.name ?? ""], ["Followers", String(totals.followers)],
        ["Verified", p.is_verified ? "Yes" : "No"], ["Bio", p.threads_biography ?? ""],
      ].filter((row) => row[1] !== "");
      breakdowns.push({ key: "threads_profile", label: "Profile", type: "table", columns: ["Detail", "Value"], records });
    }
    const types = new Map<string, { views: number; posts: number }>();
    for (const p of items) {
      const t = types.get(p.type) ?? { views: 0, posts: 0 };
      types.set(p.type, { views: t.views + p.n.views, posts: t.posts + 1 });
    }
    if (types.size) {
      const sorted = [...types].sort((a, b) => b[1].views - a[1].views);
      breakdowns.push(
        { key: "views_by_type", label: "Views by post type", type: "bar", rows: sorted.map(([label, v]) => ({ label, value: v.views })) },
        { key: "posts_by_type", label: "Posts by type", type: "bar", rows: sorted.map(([label, v]) => ({ label, value: v.posts })) },
      );
    }
    breakdowns.push({
      key: "top_posts", label: "Posts in this period", type: "table",
      columns: ["Post", "Type", "Date", "Views", "Likes", "Replies", "Reposts", "Quotes", "Shares", "Clicks", "Post link"],
      records: items.map((p) => [p.text, p.type, p.date, ...POST_METRICS.map((m) => p.n[m]), p.permalink]),
    });
    const sum = (name: string) => items.reduce((n, p) => n + p.n[name], 0);
    return {
      totals,
      daily,
      extra: [
        card("likes", "Likes", total("likes")),
        card("replies", "Replies", total("replies")),
        card("reposts", "Reposts", total("reposts")),
        card("quotes", "Quotes", total("quotes")),
        card("link_clicks", "Link clicks", linkClicks),
        card("engagement_rate", "Engagement rate (per view)", percent(totals.engagement, totals.impressions, 1), "percent"),
        card("posts_period", "Posts in period", items.length),
        card("post_shares", "Shares (posts in period)", sum("shares")),
        card("post_clicks", "Post link clicks (posts in period)", sum("clicks")),
        card("avg_views_post", "Average views per post", items.length ? round(sum("views") / items.length) : 0),
      ],
      breakdowns,
    };
  }

  private async periodPosts(token: string, since: number, until: number) {
    const found: Json[] = [];
    let res = await get(`${GRAPH}/me/threads`, { fields: "id,media_type,text,timestamp,permalink,is_quote_post", since, until, limit: 25, access_token: token });
    while (res.ok) {
      found.push(...((res.json.data as Json[]) ?? []));
      const next = res.json.paging?.next;
      if (!next || found.length >= MAX_PERIOD_POSTS) break;
      res = await get(next);
    }
    const rows = [];
    for (let i = 0; i < Math.min(found.length, MAX_PERIOD_POSTS); i += 25) {
      const chunk = found.slice(i, Math.min(i + 25, MAX_PERIOD_POSTS));
      const read = await Promise.all(chunk.map((p) => get(`${GRAPH}/${p.id}/insights`, { metric: POST_METRICS.join(","), access_token: token }).catch(() => null)));
      rows.push(...chunk.map((p, j) => {
        const data = (read[j]?.ok ? (read[j]!.json.data as Json[]) : null) ?? [];
        const type = String(p.media_type ?? "").replace(/_/g, " ").toLowerCase();
        return {
          text: clip(String(p.text ?? "").trim() || "(no text)", 80),
          type: `${type.charAt(0).toUpperCase()}${type.slice(1)}${p.is_quote_post ? " (quote)" : ""}`,
          date: String(p.timestamp ?? "").slice(0, 10),
          permalink: String(p.permalink ?? ""),
          n: Object.fromEntries(POST_METRICS.map((m) => [m, num(metric(data, m))])) as Record<string, number>,
        };
      }));
    }
    return rows.sort((a, b) => b.n.views - a.n.views);
  }

  insightsPlatform(): string {
    return "threads";
  }
}

export class ThreadsPageInsightsProvider extends ThreadsProvider {
  readonly identifier = "threads_page_insights";
  readonly name = "Threads Page Insights";

  async publish(): Promise<PublishResult> {
    throw new Error("Threads Page Insights is a read-only analytics connection. Use the Threads connection to publish.");
  }
}
