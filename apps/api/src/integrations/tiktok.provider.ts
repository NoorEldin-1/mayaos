import { mkdir, readFile, writeFile } from "fs/promises";
import { dirname } from "path";
import sharp from "sharp";
import { cuid } from "../common/crypto";
import type { Db } from "../common/db";
import { localFile, uploadedFile } from "../media/media.service";
import { appUrl } from "../mail/mail.service";
import { card, clip, guard, InsightsUnavailable, percent, ratio, round } from "./insights";
import type { IntegrationsService } from "./integrations.service";
import { call, env, expiry, getAs, Json, num, postJson, postMedia } from "./meta/graph";
import { Authorization, Connection, PageInsights, PostData, Provider, PublishResult, PublishStatus } from "./provider";

const API = "https://open.tiktokapis.com/v2";
const POLL_ATTEMPTS = 10;
const MAX_PHOTOS = 35;
const INSIGHT_FIELDS =
  "open_id,union_id,avatar_url,avatar_url_100,avatar_large_url,display_name,bio_description,profile_deep_link,profile_web_link,is_verified,username,follower_count,following_count,likes_count,video_count";
const VIDEO_FIELDS =
  "id,create_time,cover_image_url,share_url,video_description,duration,height,width,title,embed_html,embed_link,like_count,comment_count,share_count,view_count";
const BLOCKED: Record<string, string> = {
  spam_risk_too_many_posts: "This TikTok account has reached its daily posting limit. Please try again later.",
  spam_risk_user_banned_from_posting: "This TikTok account is currently not allowed to post. Please try again later.",
  reached_active_user_cap: "TikTok posting is temporarily unavailable for this app. Please try again later.",
  unaudited_client_can_only_post_to_private_accounts:
    "TikTok has not approved this app for public posting yet, so it only posts to private accounts. Turn on Private account in TikTok's privacy settings, then try again.",
};

/** TikTok sends an `error` object with code "ok" even when everything worked. */
function unwrap(res: Awaited<ReturnType<typeof call>>): Json {
  const code = res.json.error?.code ?? (typeof res.json.error === "string" ? res.json.error : "ok");
  if (res.ok && code === "ok") return res.json;
  throw new Error(BLOCKED[code] ?? `TikTok: ${res.json.error?.message || res.json.error_description || code || `HTTP ${res.status}`}`);
}

export class TikTokProvider extends Provider {
  readonly identifier: string = "tiktok";
  readonly name: string = "TikTok";
  readonly pageInsightsRequirement: string = "TikTok account insights need the user.info.profile and user.info.stats scopes, which require TikTok app review.";
  protected readonly callbackName: string = "oauth";
  protected readonly userFields: string = "open_id,union_id,avatar_url,display_name";

  constructor(protected readonly store: IntegrationsService, protected readonly db: Db, private readonly pollMs = 2000) {
    super();
  }

  protected app() {
    return { client_key: env("TIKTOK_CLIENT_KEY"), client_secret: env("TIKTOK_CLIENT_SECRET") };
  }

  protected scopes(): string {
    return "user.info.basic,video.publish";
  }

  private readyApp() {
    const app = this.app();
    if (!app.client_key || !app.client_secret) throw new Error(`${this.name} is not configured yet.`);
    return app;
  }

  private callback(): string {
    return appUrl(`/integrations/callback/${this.callbackName}`);
  }

  redirectUrl(state: string): string {
    const params = { client_key: this.readyApp().client_key, scope: this.scopes(), response_type: "code", redirect_uri: this.callback(), state };
    return `https://www.tiktok.com/v2/auth/authorize/?${new URLSearchParams(params)}`;
  }

  private async token(params: Record<string, string>): Promise<Json> {
    const json = unwrap(await call(`${API}/oauth/token/`, { method: "POST", body: new URLSearchParams({ ...this.readyApp(), ...params }) }));
    const data = json.data ?? json;
    if (!data.access_token) throw new Error("TikTok did not return an access token.");
    return data;
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const data = await this.token({ code, grant_type: "authorization_code", redirect_uri: this.callback() });
    const user = unwrap(await getAs(data.access_token, `${API}/user/info/`, { fields: this.userFields })).data?.user ?? {};
    if (!user.open_id) throw new Error("TikTok did not return the account.");
    return {
      name: user.display_name ?? "",
      username: user.username ?? user.display_name ?? user.open_id,
      profile_picture: user.avatar_url ?? null,
      provider_identifier: user.open_id,
      access_token: data.access_token,
      refresh_token: data.refresh_token ?? null,
      token_expiration: expiry(data.expires_in),
      refresh_token_expiration: expiry(data.refresh_expires_in),
    };
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.refresh_token) return connection;
    const data = await this.token({ grant_type: "refresh_token", refresh_token: connection.refresh_token });
    return this.store.save(connection.id, {
      access_token: data.access_token,
      refresh_token: data.refresh_token ?? connection.refresh_token,
      token_expiration: expiry(data.expires_in),
    });
  }

  /** TikTok's rules: show the creator these options, and stop when the account cannot post now. */
  async creatorInfo(connection: Connection) {
    const res = await postJson(connection.access_token, `${API}/post/publish/creator_info/query/`, {});
    const data = unwrap(res).data ?? {};
    return {
      creator_nickname: data.creator_nickname ?? "",
      creator_username: data.creator_username ?? "",
      creator_avatar_url: data.creator_avatar_url ?? null,
      privacy_level_options: data.privacy_level_options ?? [],
      comment_disabled: Boolean(data.comment_disabled),
      duet_disabled: Boolean(data.duet_disabled),
      stitch_disabled: Boolean(data.stitch_disabled),
      max_video_post_duration_sec: data.max_video_post_duration_sec ?? null,
    };
  }

  /** A video and photos cannot share a TikTok post, so having both makes two posts, video first. */
  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const media = postMedia(data);
    const video = media.find((m) => m.isVideo);
    const photos = media.filter((m) => !m.isVideo).slice(0, MAX_PHOTOS);
    if (!video && !photos.length) throw new Error("TikTok requires a video or at least one image to publish.");
    if (!video) return this.publishPhotos(connection, data, photos.map((p) => p.url));
    const result = await this.publishVideo(connection, data, video.url);
    if (!photos.length) return result;
    try {
      const second = await this.publishPhotos(connection, data, photos.map((p) => p.url));
      return { ...result, verify: [...(result.verify ?? []), ...(second.verify ?? [])] };
    } catch (e) {
      throw new Error(`TikTok video posted, but the photo post failed: ${(e as Error).message}`);
    }
  }

  private publishVideo(connection: Connection, data: PostData, url: string): Promise<PublishResult> {
    return this.start(connection, "video/init", {
      post_info: postInfo(data, clipTo(data.content, 150)),
      source_info: { source: "PULL_FROM_URL", video_url: url },
    });
  }

  private async publishPhotos(connection: Connection, data: PostData, urls: string[]): Promise<PublishResult> {
    // Duet and stitch exist for videos only; TikTok rejects them on photos.
    const { disable_duet: _d, disable_stitch: _s, ...info } = postInfo(data, clipTo(data.content, 90));
    return this.start(connection, "content/init", {
      post_info: { ...info, description: clipTo(data.content, 4000), auto_add_music: false },
      source_info: { source: "PULL_FROM_URL", photo_cover_index: 0, photo_images: await Promise.all(urls.map(fitPhoto)) },
      post_mode: "DIRECT_POST",
      media_type: "PHOTO",
    });
  }

  /** Starting only queues the post: TikTok downloads the media afterwards and can still refuse it. */
  private async start(connection: Connection, path: string, body: object): Promise<PublishResult> {
    const id = unwrap(await postJson(connection.access_token, `${API}/post/publish/${path}/`, body)).data?.publish_id;
    if (!id) throw new Error("TikTok did not return a publish id.");
    for (let i = 0; i < POLL_ATTEMPTS; i++) {
      // The post is already accepted, so a failed check is left for the later verification.
      const status = await this.publishStatus(connection, id).catch((): PublishStatus => ({ state: "processing" }));
      if (status.state === "published") return { id, url: "https://tiktok.com" };
      if (status.state === "failed") throw new Error(`TikTok rejected the post: ${status.reason}`);
      await new Promise((r) => setTimeout(r, this.pollMs));
    }
    return { id, url: "https://tiktok.com", verify: [id] };
  }

  async publishStatus(connection: Connection, publishId: string): Promise<PublishStatus> {
    const data = unwrap(await postJson(connection.access_token, `${API}/post/publish/status/fetch/`, { publish_id: publishId })).data ?? {};
    if (["PUBLISH_COMPLETE", "SEND_TO_USER_INBOX"].includes(data.status)) return { state: "published" };
    if (data.status === "FAILED") return { state: "failed", reason: data.fail_reason ?? "unknown reason" };
    return { state: "processing" };
  }

  insightsPlatform(): string {
    return "tiktok";
  }
}

/** Read-only connection with its own TikTok app keys, so analytics tests never touch publishing. */
export class TikTokPageInsightsProvider extends TikTokProvider {
  readonly identifier = "tiktok_page_insights";
  readonly name = "TikTok Page Insights";
  readonly supportsPageInsights = true;
  readonly insightsCounters = { followers: "Followers", following: "Following", likes: "Total likes", videos: "Videos" };
  protected readonly callbackName = "analytics";
  protected readonly userFields =
    "open_id,union_id,avatar_url,display_name,username,bio_description,profile_deep_link,is_verified,follower_count,following_count,likes_count,video_count";

  protected app() {
    return { client_key: env("TIKTOK_PAGE_INSIGHTS_CLIENT_KEY"), client_secret: env("TIKTOK_PAGE_INSIGHTS_CLIENT_SECRET") };
  }

  /** Only once TikTok has approved video.list for this app. */
  private videoList(): boolean {
    return ["true", "1"].includes(env("TIKTOK_INSIGHTS_VIDEO_LIST"));
  }

  protected scopes(): string {
    return `user.info.basic,user.info.profile,user.info.stats${this.videoList() ? ",video.list" : ""}`;
  }

  async publish(): Promise<PublishResult> {
    throw new Error("TikTok Page Insights is a read-only analytics connection. Use the TikTok connection to publish.");
  }

  async fetchPageInsights(connection: Connection, from: Date, to: Date): Promise<PageInsights | null> {
    if (!connection.access_token || !connection.provider_identifier) return null;
    const res = await getAs(connection.access_token, `${API}/user/info/`, { fields: INSIGHT_FIELDS });
    guard(res, "TikTok");
    if (!res.ok) return null;
    const user = (res.json.data?.user ?? {}) as Json;
    const [followers, following, likes, videos] = [num(user.follower_count), num(user.following_count), num(user.likes_count), num(user.video_count)];
    const link = user.profile_web_link || user.profile_deep_link;
    const activity = await this.activity(connection, from, to);
    const video = await this.videoCards(connection.access_token, videos);
    return {
      totals: { followers, reach: 0, impressions: 0, engagement: 0, profile_views: 0 },
      counters: { followers, following, likes, videos },
      daily: [],
      note:
        "TikTok shares lifetime profile counters (followers, following, total likes, videos). " +
        "Growth is measured from the daily snapshots Kha Marketing takes, starting the day the account was connected. " +
        (video.extra.length
          ? "Video metrics cover your public videos. Profile views, reach and audience demographics are not available from TikTok for this connection."
          : "Video views, comments, shares, profile views, reach and audience demographics are not available from TikTok for this connection."),
      extra: [
        card("likes_per_video", "Avg. likes per video", ratio(likes, videos), "decimal"),
        card("likes_per_follower", "Likes per follower", ratio(likes, followers), "decimal"),
        card("follower_following_ratio", "Followers / following", ratio(followers, following), "decimal"),
        card("kha_published", "Published via Kha (period)", activity.published),
        card("kha_failed", "Failed via Kha (period)", activity.failed),
        card("kha_scheduled", "Scheduled (upcoming)", activity.scheduled),
        card("kha_success_rate", "Publish success rate", percent(activity.published, activity.published + activity.failed, 1), "percent"),
        ...video.extra,
      ],
      breakdowns: [
        {
          key: "tiktok_profile", label: "TikTok profile", type: "table", columns: ["Profile detail", "Value"],
          records: [
            ["Display name", user.display_name || "Not provided"],
            ["Username", user.username ? `@${user.username}` : "Not provided"],
            ["Verified account", user.is_verified ? "Yes" : "No"],
            ["Bio", user.bio_description || "No bio"],
            ...(link ? [["Profile link", String(link)]] : []),
          ],
        },
        { key: "kha_tiktok_posts", label: "Posts sent through Kha Marketing (period)", type: "table", columns: ["Post", "Date", "Status"], records: activity.posts },
        ...video.breakdowns,
      ],
    };
  }

  /** What this workspace published to the same account through the publishing connection. */
  private async activity(connection: Connection, from: Date, to: Date) {
    const cards = await this.db.integrations.findMany({
      where: { organization_id: connection.organization_id, identifier: "tiktok", provider_identifier: connection.provider_identifier, deleted_at: undefined },
      select: { id: true },
    });
    const integration_id = { in: cards.map((c) => c.id) };
    const [sent, scheduled] = await Promise.all([
      this.db.posts.findMany({
        where: { integration_id, state: { in: ["PUBLISHED", "ERROR"] }, published_at: { gte: from, lte: to } },
        orderBy: { published_at: "desc" },
        select: { content: true, state: true, published_at: true },
      }),
      this.db.posts.count({ where: { integration_id, state: "QUEUE", published_at: { gt: new Date() } } }),
    ]);
    const published = sent.filter((p) => p.state === "PUBLISHED").length;
    return {
      published,
      failed: sent.length - published,
      scheduled,
      posts: sent.slice(0, 20).map((p) => [
        clip((p.content ?? "").replace(/<[^>]*>/g, "").trim() || "(no caption)", 80),
        p.published_at ? `${p.published_at.toISOString().slice(0, 16).replace("T", " ")} UTC` : "—",
        p.state === "PUBLISHED" ? "Published" : "Failed",
      ]),
    };
  }

  private async videoCards(token: string, total: number): Promise<Pick<PageInsights, "extra" | "breakdowns">> {
    const none = { extra: [], breakdowns: [] };
    if (!this.videoList()) return none;
    let items: Json[];
    let truncated: boolean;
    try {
      ({ items, truncated } = await this.videos(token));
    } catch (e) {
      // An account connected before video.list was approved only misses these cards.
      if (e instanceof InsightsUnavailable && e.reason !== "throttled") return none;
      throw e;
    }
    const sum = (field: string) => items.reduce((n, v) => n + num(v[field]), 0);
    const [views, likes, comments, shares, duration] = ["view_count", "like_count", "comment_count", "share_count", "duration"].map(sum);
    const count = items.length;
    const engagement = likes + comments + shares;
    return {
      extra: [
        card("videos_analysed", "Videos analysed", count),
        card("video_views", "Public-video views", views),
        card("video_likes", "Public-video likes", likes),
        card("video_comments", "Public-video comments", comments),
        card("video_shares", "Public-video shares", shares),
        card("video_engagement", "Public-video engagement", engagement),
        card("engagement_rate", "Engagement rate (per view)", percent(engagement, views), "percent"),
        card("avg_views_per_video", "Avg. views per video", ratio(views, count, 1), "decimal"),
        card("avg_comments_per_video", "Avg. comments per video", ratio(comments, count, 1), "decimal"),
        card("avg_shares_per_video", "Avg. shares per video", ratio(shares, count, 1), "decimal"),
        card("average_video_duration", "Average video duration", count ? round(duration / count) : 0, "duration_sec"),
      ],
      breakdowns: [{
        key: "top_videos",
        label: `Top public videos by views${truncated ? ` (latest ${count} of ${total})` : ""}`,
        type: "table",
        columns: ["Video", "Posted", "Views", "Likes", "Comments", "Shares", "Duration"],
        records: [...items].sort((a, b) => num(b.view_count) - num(a.view_count)).slice(0, 20).map((v) => [
          String(v.title || v.video_description || v.id || "Untitled video"),
          v.create_time ? new Date(num(v.create_time) * 1000).toISOString().slice(0, 10) : "—",
          num(v.view_count), num(v.like_count), num(v.comment_count), num(v.share_count), length(num(v.duration)),
        ]),
      }],
    };
  }

  /** Twenty per call; ten calls keep the shared quota safe. */
  private async videos(token: string): Promise<{ items: Json[]; truncated: boolean }> {
    const items: Json[] = [];
    let cursor: number | undefined;
    let more = true;
    for (let page = 0; more && page < 10; page++) {
      const res = await postJson(token, `${API}/video/list/?fields=${encodeURIComponent(VIDEO_FIELDS)}`, { max_count: 20, ...(cursor === undefined ? {} : { cursor }) });
      guard(res, "TikTok");
      if (!res.ok) break;
      items.push(...((res.json.data?.videos as Json[]) ?? []));
      more = Boolean(res.json.data?.has_more);
      const next = res.json.data?.cursor;
      if (next == null || next === cursor) break;
      cursor = next;
    }
    return { items, truncated: more };
  }
}

const length = (seconds: number) => (seconds >= 60 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : `${seconds}s`);
const clipTo = (text: string | null, max: number) => [...(text ?? "")].slice(0, max).join("");

function postInfo(data: PostData, title: string) {
  const settings = (data.settings.tiktok ?? {}) as Json;
  const privacy = settings.privacy_level || env("TIKTOK_PRIVACY_LEVEL") || "SELF_ONLY";
  const branded = Boolean(settings.brand_content_toggle);
  if (branded && privacy === "SELF_ONLY") {
    throw new Error('TikTok does not allow branded content to be posted with "Only you" visibility. Choose a different audience or turn off the branded-content disclosure.');
  }
  return {
    title,
    privacy_level: privacy,
    disable_comment: Boolean(settings.disable_comment),
    disable_duet: Boolean(settings.disable_duet),
    disable_stitch: Boolean(settings.disable_stitch),
    brand_organic_toggle: Boolean(settings.brand_organic_toggle),
    brand_content_toggle: branded,
  };
}

/** TikTok refuses photos over 1080 px on the short side: it gets a smaller copy, the original stays. */
async function fitPhoto(url: string): Promise<string> {
  const file = localFile(url);
  const contents = file && (await readFile(file).catch(() => null));
  if (!contents) return url;
  const { width = 0, height = 0 } = await sharp(contents).metadata().catch(() => ({ width: 0, height: 0 }));
  if (!width || !height) return url;
  const factor = Math.min(1080 / Math.min(width, height), 2048 / Math.max(width, height));
  if (factor >= 1) return url;
  const path = `media/tiktok/${cuid()}.jpg`;
  const target = uploadedFile(path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, await sharp(contents).resize(Math.round(width * factor), Math.round(height * factor)).flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer());
  return appUrl(`/storage/${path}`);
}
