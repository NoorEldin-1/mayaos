import { extname } from "path";
import { fileContents } from "./files";
import { card, guard, round } from "./insights";
import type { IntegrationsService } from "./integrations.service";
import { bearer, call, callbackUrl, env, expiry, getAs, GraphResponse, Json, MetaApp, must, num, post as send, postMedia, requireApp } from "./meta/graph";
import { Authorization, Breakdown, CardFormat, Connection, DailyMetrics, PageInsights, PostData, Provider, PublishResult } from "./provider";

const TOKEN = "https://oauth2.googleapis.com/token";
const DATA = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status";
const REPORTS = "https://youtubeanalytics.googleapis.com/v2/reports";
const SCOPES = ["youtube.upload", "youtube.readonly", "yt-analytics.readonly"].map((s) => `https://www.googleapis.com/auth/${s}`).join(" ");
const PEOPLE_AND_BLOGS = "22";
const PRIVACY = ["public", "unlisted", "private"];
const MIME: Record<string, string> = {
  ".mov": "video/quicktime", ".avi": "video/x-msvideo", ".webm": "video/webm", ".wmv": "video/x-ms-wmv", ".flv": "video/x-flv", ".mpeg": "video/mpeg", ".mpg": "video/mpeg",
};
const EXTRAS: [metric: string, key: string, label: string, format: CardFormat][] = [
  ["estimatedMinutesWatched", "watch_time", "Watch time", "duration_min"],
  ["averageViewDuration", "avg_view_duration", "Avg. view duration", "duration_sec"],
  ["averageViewPercentage", "avg_view_percentage", "Avg. % viewed", "percent"],
  ["likes", "likes", "Likes", "number"],
  ["dislikes", "dislikes", "Dislikes", "number"],
  ["comments", "comments", "Comments", "number"],
  ["shares", "shares", "Shares", "number"],
  ["subscribersGained", "subs_gained", "Subscribers gained", "number"],
  ["subscribersLost", "subs_lost", "Subscribers lost", "number"],
  ["videosAddedToPlaylists", "playlist_adds", "Added to playlists", "number"],
  ["cardImpressions", "card_impressions", "Card impressions", "number"],
  ["cardClickRate", "card_click_rate", "Card click rate", "percent"],
  ["engagedViews", "engaged_views", "Engaged views", "number"],
  ["redViews", "premium_views", "Premium views", "number"],
  ["estimatedRedMinutesWatched", "premium_watch_time", "Premium watch time", "duration_min"],
  ["playlistStarts", "playlist_starts", "Playlist starts", "number"],
  ["viewsPerPlaylistStart", "views_per_playlist", "Views per playlist start", "decimal"],
  ["averageTimeInPlaylist", "time_in_playlist", "Avg. time in playlist", "duration_min"],
];
const DIMENSIONS: Record<string, string> = {
  insightTrafficSourceType: "Traffic sources", country: "Views by country", deviceType: "Views by device",
  operatingSystem: "Views by operating system", insightPlaybackLocationType: "Playback location",
};
const NAMES: Record<string, string> = {
  YT_SEARCH: "YouTube search", YT_CHANNEL: "Channel page", YT_OTHER_PAGE: "Other YouTube page", RELATED_VIDEO: "Suggested videos",
  SUBSCRIBER: "Subscriptions feed", EXT_URL: "External sites", NO_LINK_OTHER: "Direct or unknown", SHORTS: "Shorts feed", PLAYLIST: "Playlists",
  NOTIFICATION: "Notifications", TV: "TV", WATCH: "Watch page", EMBEDDED: "Embedded player", CHANNEL: "Channel page", SEARCH: "Search results",
  IOS: "iOS", MACINTOSH: "macOS",
};

export class YouTubeProvider extends Provider {
  readonly identifier: string = "youtube";
  readonly name: string = "YouTube";
  readonly supportsPageInsights = true;

  constructor(private readonly store: IntegrationsService) {
    super();
  }

  private app(): MetaApp {
    return requireApp({ id: env("YOUTUBE_CLIENT_ID", "GOOGLE_CLIENT_ID"), secret: env("YOUTUBE_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET") }, this.name);
  }

  redirectUrl(state: string): string {
    const params = {
      client_id: this.app().id, redirect_uri: callbackUrl(this.identifier), response_type: "code", scope: SCOPES, access_type: "offline",
      // Without the consent screen Google leaves out the refresh token for returning users.
      prompt: "consent", include_granted_scopes: "true", state,
    };
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams(params)}`;
  }

  private async token(params: Record<string, string>): Promise<Json> {
    const { id, secret } = this.app();
    const res = await send(TOKEN, { ...params, client_id: id, client_secret: secret });
    if (!res.ok || !res.json.access_token) throw new Error(`YouTube: ${res.json.error_description ?? `HTTP ${res.status}`}`);
    return res.json;
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const token = await this.token({ grant_type: "authorization_code", code, redirect_uri: callbackUrl(this.identifier) });
    const channel = must(await getAs(token.access_token, `${DATA}/channels`, { part: "snippet,contentDetails", mine: "true" }), "YouTube").items?.[0];
    if (!channel) throw new Error("No YouTube channel found for this Google account. Make sure the account has a YouTube channel, then try again.");
    return {
      name: channel.snippet.title,
      username: channel.snippet.customUrl ?? channel.id,
      profile_picture: channel.snippet.thumbnails?.default?.url ?? null,
      provider_identifier: String(channel.id),
      access_token: token.access_token,
      refresh_token: token.refresh_token ?? null,
      token_expiration: expiry(token.expires_in),
    };
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.refresh_token) return connection;
    const token = await this.token({ grant_type: "refresh_token", refresh_token: connection.refresh_token });
    return this.store.save(connection.id, { access_token: token.access_token, token_expiration: expiry(token.expires_in) });
  }

  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const video = postMedia(data).find((m) => m.isVideo);
    if (!video) throw new Error("YouTube requires a video file. Attach an .mp4 (or other supported video) to this post before publishing.");
    const body = new Uint8Array(await fileContents(video.url));
    if (!body.length) throw new Error("Could not read the video file for upload. Re-upload the video and try again.");
    const type = MIME[extname(new URL(video.url).pathname).toLowerCase()] ?? "video/mp4";
    const content = data.content ?? "";
    const wanted = data.settings.youtube_privacy ?? (connection.additional_settings as { default_privacy?: string } | null)?.default_privacy;
    const privacy = String(wanted ?? "public").toLowerCase();
    const auth = bearer(connection.access_token);
    const session = await call(UPLOAD, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json", "X-Upload-Content-Length": String(body.length), "X-Upload-Content-Type": type },
      body: JSON.stringify({
        snippet: { title: clean(content.trim().split("\n")[0], 100) || "Untitled video", description: clean(content, 5000), categoryId: PEOPLE_AND_BLOGS },
        status: { privacyStatus: PRIVACY.includes(privacy) ? privacy : "public", selfDeclaredMadeForKids: false },
      }),
    });
    uploaded(session);
    const target = session.headers.get("location");
    if (!target) throw new Error("YouTube did not return an upload session. Please try again.");
    const sent = await call(target, { method: "PUT", headers: { ...auth, "Content-Type": type }, body }, 600_000);
    uploaded(sent);
    if (!sent.json.id) throw new Error("Upload completed but YouTube did not return a video id.");
    return { id: sent.json.id, url: `https://youtu.be/${sent.json.id}` };
  }

  insightsPlatform(): string {
    return "youtube";
  }

  async fetchPageInsights(connection: Connection, from: Date, to: Date): Promise<PageInsights | null> {
    const token = connection.access_token;
    if (!token || !connection.provider_identifier) return null;
    const channel = await getAs(token, `${DATA}/channels`, { part: "statistics", id: connection.provider_identifier });
    guard(channel, "YouTube");
    if (!channel.ok) return null;
    const stats = (channel.json.items?.[0]?.statistics ?? {}) as Json;
    const followers = num(stats.subscriberCount);
    const report = (metrics: string, more: Record<string, string | number> = {}) =>
      getAs(token, REPORTS, { ids: "channel==MINE", startDate: from.toISOString().slice(0, 10), endDate: to.toISOString().slice(0, 10), metrics, ...more });

    const days = await report("views,estimatedMinutesWatched,likes,comments,shares,subscribersGained,subscribersLost", { dimensions: "day", sort: "day" });
    // Channels connected before analytics access was asked for only have lifetime totals.
    if (!days.ok) {
      return {
        totals: { followers, reach: 0, impressions: num(stats.viewCount), engagement: 0, profile_views: 0 },
        daily: [], extra: [], breakdowns: [],
        note: "Showing lifetime channel totals — YouTube Analytics is not available for this connection yet. Enable the YouTube Analytics API in Google Cloud, then disconnect and reconnect the channel to grant the analytics scope.",
      };
    }
    const names = Object.keys(DIMENSIONS);
    const [scalars, top, ...split] = await Promise.all([
      report(EXTRAS.map(([metric]) => metric).join(",")),
      report("views,estimatedMinutesWatched,likes,comments", { dimensions: "video", sort: "-views", maxResults: 10 }),
      ...names.map((dimensions) => report("views", { dimensions, sort: "-views", maxResults: 10 })),
    ]);

    const rows = table(days).filter((r) => r.day);
    const daily: DailyMetrics[] = rows.map((r) => ({ date: String(r.day), reach: 0, impressions: num(r.views), engagement: num(r.likes) + num(r.comments) + num(r.shares), profile_views: 0 }));
    const sum = (key: string) => rows.reduce((n, r) => n + num(r[key]), 0);
    const watched = sum("estimatedMinutesWatched");
    const net = sum("subscribersGained") - sum("subscribersLost");
    const notes = ["Impressions are YouTube views; YouTube exposes no reach or profile-views metric"];
    if (watched) notes.push(`${watched.toLocaleString("en-US")} minutes watched`);
    if (net) notes.push(`${net > 0 ? "+" : ""}${net} subscribers`);

    const values = table(scalars)[0] ?? {};
    const breakdowns: Breakdown[] = split.flatMap((res, i): Breakdown[] => {
      const list = table(res).map((r) => ({ label: readable(String(r[names[i]] ?? "")), value: num(r.views) }));
      return list.length ? [{ key: names[i], label: DIMENSIONS[names[i]], type: "bar", rows: list }] : [];
    });
    const videos = table(top);
    if (videos.length) breakdowns.push(await this.topVideos(token, videos));
    return {
      totals: { followers, reach: 0, impressions: sum("views"), engagement: daily.reduce((n, d) => n + d.engagement, 0), profile_views: 0 },
      daily,
      note: `${notes.join(" · ")}.`,
      extra: scalars.ok
        ? EXTRAS.map(([metric, key, label, format]) => card(key, label, ["percent", "decimal"].includes(format) ? round(Number(values[metric] ?? 0), 1) : num(values[metric] ?? 0), format))
        : [],
      breakdowns,
    };
  }

  private async topVideos(token: string, rows: Json[]): Promise<Breakdown> {
    const res = await getAs(token, `${DATA}/videos`, { part: "snippet", id: rows.map((r) => r.video).join(",") });
    const titles = new Map(((res.ok ? (res.json.items as Json[]) : null) ?? []).map((v) => [v.id, String(v.snippet?.title ?? "")]));
    return {
      key: "top_videos", label: "Top videos", type: "table", columns: ["Video", "Views", "Watch min.", "Likes", "Comments"],
      records: rows.map((r) => [titles.get(r.video) || String(r.video), num(r.views), num(r.estimatedMinutesWatched), num(r.likes), num(r.comments)]),
    };
  }
}

export class YouTubePageInsightsProvider extends YouTubeProvider {
  readonly identifier = "youtube_page_insights";
  readonly name = "YouTube Page Insights";

  async publish(): Promise<PublishResult> {
    throw new Error("YouTube Page Insights is a read-only analytics connection. Use the YouTube connection to publish.");
  }
}

/** Report rows as objects named by their columns. */
function table(res: GraphResponse): Json[] {
  if (!res.ok) return [];
  const columns = ((res.json.columnHeaders as Json[]) ?? []).map((c) => String(c.name));
  return ((res.json.rows as unknown[][]) ?? []).map((row) => Object.fromEntries(columns.map((name, i) => [name, row[i]])));
}

function readable(value: string): string {
  if (!value) return "Unknown";
  if (NAMES[value] || /^[A-Z]{2}$/.test(value)) return NAMES[value] ?? value;
  const text = value.replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** YouTube rejects angle brackets and long texts. */
const clean = (text: string, max: number): string => [...text.replace(/[<>]/g, "").trim()].slice(0, max).join("");

function uploaded(res: GraphResponse): void {
  if (res.ok) return;
  const error = (res.json.error ?? {}) as Json;
  const reason = error.errors?.[0]?.reason ?? error.status;
  if (res.status === 401 || reason === "authError") throw new Error("YouTube authorization expired or was revoked. Disconnect the channel and reconnect it.");
  if (["quotaExceeded", "dailyLimitExceeded"].includes(reason) || res.status === 429) throw new Error("YouTube upload quota exceeded for today. Try again later.");
  if (reason === "youtubeSignupRequired") throw new Error("This Google account has no YouTube channel. Create a channel first, then reconnect.");
  if (res.status === 403) throw new Error(`YouTube refused the upload. Check that the channel allows uploads and the app has the youtube.upload scope. ${error.message ?? ""}`.trim());
  throw new Error(`Failed to upload to YouTube: ${error.message ?? `HTTP ${res.status}`}`);
}
