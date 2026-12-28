import { createHash, createHmac } from "crypto";
import { readFile } from "fs/promises";
import type { Cache } from "../common/redis";
import { safeFetch } from "../common/ssrf";
import { localFile } from "../media/media.service";
import { card, clip, emptyDay, explain, guard, percent, ratio, round } from "./insights";
import type { IntegrationsService } from "./integrations.service";
import { bearer, call, callbackUrl, env, expiry, getAs, GraphResponse, Json, num, postJson } from "./meta/graph";
import { AccountData, Authorization, Connection, DailyMetrics, PageInsights, PostData, Provider, PublishResult } from "./provider";

const API = "https://api.x.com/2";
const MEDIA = `${API}/media/upload`;
const CHUNK = 4 * 1024 * 1024;
const MAX_IMAGES = 4;
const MB = 1024 * 1024;
const PROCESSING_MS = 300_000;
const LOCK_SECONDS = 60;
const MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime",
};
const CATEGORY = { video: "tweet_video", gif: "tweet_gif", image: "tweet_image" };

interface Item {
  url: string;
  mime: string;
  kind: "video" | "gif" | "image";
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Derived from the state, so nothing secret has to be kept while the user is on X. */
const verifierFor = (state: string) => createHmac("sha256", process.env.APP_KEY ?? "").update(`x-pkce:${state}`).digest("base64url");

export class TwitterProvider extends Provider {
  readonly identifier: string = "twitter";
  readonly name: string = "Twitter / X";
  readonly pageInsightsRequirement: string = 'Connect "X Page Insights" on the Integrations page to see analytics for this X account.';
  // media.write is needed for every upload; accounts connected without it can only post text.
  protected readonly scopes: string = "tweet.read tweet.write users.read media.write offline.access";

  constructor(protected readonly store: IntegrationsService, protected readonly cache: Cache) {
    super();
  }

  protected app() {
    return { id: env("TWITTER_CLIENT_ID"), secret: env("TWITTER_CLIENT_SECRET") };
  }

  private readyApp() {
    const app = this.app();
    if (!app.id || !app.secret) throw new Error(`${this.name} is not set up yet: its X developer app keys are missing.`);
    return app;
  }

  redirectUrl(state: string): string {
    const params = {
      response_type: "code",
      client_id: this.readyApp().id,
      redirect_uri: callbackUrl(this.identifier),
      scope: this.scopes,
      state,
      code_challenge: createHash("sha256").update(verifierFor(state)).digest("base64url"),
      code_challenge_method: "S256",
    };
    // X expects %20 between scopes, not a plus sign.
    return `https://x.com/i/oauth2/authorize?${new URLSearchParams(params).toString().replace(/\+/g, "%20")}`;
  }

  private async token(params: Record<string, string>): Promise<Json> {
    const app = this.readyApp();
    const headers = { Authorization: `Basic ${Buffer.from(`${app.id}:${app.secret}`).toString("base64")}` };
    const res = await call(`${API}/oauth2/token`, { method: "POST", headers, body: new URLSearchParams(params) });
    if (!res.ok || !res.json.access_token) throw new Error(`X: ${res.json.error_description ?? res.json.detail ?? `HTTP ${res.status}`}`);
    return res.json;
  }

  async handleCallback({ code, state }: Record<string, string>): Promise<Authorization> {
    const token = await this.token({ code, grant_type: "authorization_code", redirect_uri: callbackUrl(this.identifier), code_verifier: verifierFor(state) });
    const res = await getAs(token.access_token, `${API}/users/me`, { "user.fields": "profile_image_url,name,username" });
    if (!res.ok || !res.json.data) friendly(res);
    const user = res.json.data as Json;
    return {
      name: user.name,
      username: user.username,
      profile_picture: user.profile_image_url ?? null,
      provider_identifier: String(user.id),
      access_token: token.access_token,
      refresh_token: token.refresh_token ?? null,
      token_expiration: expiry(token.expires_in),
    };
  }

  /** X keeps one grant per account and app: other workspaces with this account need the new tokens. */
  async afterConnect(account: AccountData): Promise<void> {
    await this.store.shareTokens(this.identifier, account);
  }

  /** A refresh token works once, so only one worker may use it. */
  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.refresh_token) return connection;
    const key = `x-grant:${this.identifier}:${connection.provider_identifier || connection.id}`;
    for (let waited = 0; waited < 45_000; waited += 500) {
      const done = await this.cache.withLock(key, LOCK_SECONDS, () => this.refreshOnce(connection));
      if (done) return done;
      await sleep(500);
    }
    throw new Error("X is still renewing this connection. Try again in a moment.");
  }

  private async refreshOnce(connection: Connection): Promise<Connection> {
    const fresh = await this.store.find(connection.id);
    if (fresh && fresh.refresh_token !== connection.refresh_token && fresh.token_expiration && fresh.token_expiration > new Date()) return fresh;
    const token = await this.token({ grant_type: "refresh_token", refresh_token: connection.refresh_token! });
    const tokens = { access_token: token.access_token, refresh_token: token.refresh_token ?? connection.refresh_token, token_expiration: expiry(token.expires_in) };
    const saved = await this.store.save(connection.id, tokens);
    await this.store.shareTokens(this.identifier, { name: saved.name, provider_identifier: saved.provider_identifier, ...tokens }, saved.id);
    return saved;
  }

  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const text = (data.content ?? "").trim();
    const items = mediaItems(data);
    if (!text && !items.length) throw new Error("لا يمكن نشر منشور فارغ على X (Twitter). أضف نصاً أو صورة أو فيديو.");
    if (items.length > 1 && items.some((i) => i.kind !== "image")) {
      throw new Error("X (Twitter) يسمح بفيديو واحد أو صورة GIF واحدة فقط في المنشور، ولا يمكن دمجها مع صور أخرى.");
    }
    if (items.length > MAX_IMAGES) throw new Error("X (Twitter) يسمح بـ 4 صور كحد أقصى في المنشور الواحد.");
    const media_ids: string[] = [];
    for (const item of items) media_ids.push(await this.upload(connection, item));
    const res = await postJson(connection.access_token, `${API}/tweets`, { ...(text ? { text } : {}), ...(media_ids.length ? { media: { media_ids } } : {}) });
    if (!res.ok || !res.json.data?.id) friendly(res);
    return { id: res.json.data.id, url: `https://x.com/i/web/status/${res.json.data.id}` };
  }

  private async upload(connection: Connection, item: Item): Promise<string> {
    const file = await contentsOf(item.url);
    if ((item.kind === "image" && file.length > 5 * MB) || (item.kind === "gif" && file.length > 15 * MB)) {
      throw new Error("حجم الملف أكبر من المسموح على X (Twitter): 5 ميجابايت للصور و15 ميجابايت لصور GIF.");
    }
    const token = connection.access_token;
    const init = await postJson(token, `${MEDIA}/initialize`, { media_type: item.mime, total_bytes: file.length, media_category: CATEGORY[item.kind] });
    guardMedia(init);
    const id = init.json.data?.id;
    if (!id) throw new Error("X (Twitter) لم يُرجع معرّف الوسائط عند بدء رفع الملف.");
    for (let segment = 0; segment * CHUNK < file.length; segment++) {
      const form = new FormData();
      form.set("segment_index", String(segment));
      form.set("media", new Blob([new Uint8Array(file.subarray(segment * CHUNK, (segment + 1) * CHUNK))]), `segment-${segment}`);
      guardMedia(await call(`${MEDIA}/${id}/append`, { method: "POST", headers: bearer(token), body: form }, 120_000));
    }
    const done = await call(`${MEDIA}/${id}/finalize`, { method: "POST", headers: bearer(token) }, 120_000);
    guardMedia(done);
    await this.processed(token, String(id), done.json.data?.processing_info);
    return String(id);
  }

  private async processed(token: string | null, id: string, info?: Json): Promise<void> {
    const deadline = Date.now() + PROCESSING_MS;
    while (["pending", "in_progress"].includes(info?.state)) {
      if (Date.now() >= deadline) throw new Error("X (Twitter) لا يزال يعالج الفيديو. حاول النشر مرة أخرى بعد قليل.");
      await sleep(Math.min(10, Math.max(1, num(info?.check_after_secs ?? 2))) * 1000);
      const res = await getAs(token, MEDIA, { media_id: id, command: "STATUS" });
      guardMedia(res);
      info = res.json.data?.processing_info;
    }
    if (info?.state === "failed") {
      const reason = info.error?.message ?? info.error?.name;
      throw new Error(`X (Twitter) رفض معالجة الملف${reason ? `: ${reason}` : ". تأكد من صيغة الفيديو (MP4 بترميز H.264 وصوت AAC)."}`);
    }
  }

  insightsPlatform(): string {
    return "twitter";
  }
}

const NON_PUBLIC_DAYS = 30;
const DAY = 86_400_000;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Read-only connection. X bills each post it returns, hence the cache and the post limit. */
export class TwitterPageInsightsProvider extends TwitterProvider {
  readonly identifier = "twitter_page_insights";
  readonly name = "X (Twitter) Page Insights";
  readonly supportsPageInsights = true;
  readonly insightsCounters = { followers: "Followers", following: "Following", posts: "Posts", listed: "Listed" };
  readonly insightsPeriodKpis = { impressions: "Impressions", engagement: "Engagements" };
  protected readonly scopes = "tweet.read users.read offline.access";

  protected app() {
    return { id: env("TWITTER_PAGE_INSIGHTS_CLIENT_ID"), secret: env("TWITTER_PAGE_INSIGHTS_CLIENT_SECRET") };
  }

  async publish(): Promise<PublishResult> {
    throw new Error("X (Twitter) Page Insights is a read-only analytics connection. Use the X (Twitter) connection to publish.");
  }

  async fetchPageInsights(connection: Connection, from: Date): Promise<PageInsights | null> {
    if (!connection.access_token || !connection.provider_identifier) return null;
    const key = `x-insights:${connection.provider_identifier}:${from.toISOString().slice(0, 10)}`;
    return this.cache.remember(key, 600, () => this.read(connection.access_token!, from));
  }

  private async read(token: string, from: Date): Promise<PageInsights | null> {
    const res = await getAs(token, `${API}/users/me`, {
      "user.fields": "public_metrics,description,verified,verified_type,created_at,location,url,profile_image_url,name,username,protected,entities",
    });
    guard(res, "X");
    if (!res.ok) return null;
    const user = (res.json.data ?? {}) as Json;
    const life = (user.public_metrics ?? {}) as Json;
    const [followers, following] = [num(life.followers_count), num(life.following_count)];
    const { posts, truncated, clicks } = await this.ownPosts(token, String(user.id), from);

    const sum = { impressions: 0, likes: 0, replies: 0, reposts: 0, quotes: 0, bookmarks: 0, link_clicks: 0, profile_clicks: 0, engagement: 0 };
    const daily = new Map<string, DailyMetrics>();
    const weekdays = new Map<string, { posts: number; impressions: number }>();
    const rows: (string | number)[][] = [];
    for (const post of posts) {
      const open = (post.public_metrics ?? {}) as Json;
      const own = (post.non_public_metrics ?? {}) as Json;
      const p = {
        impressions: num(own.impression_count ?? open.impression_count),
        likes: num(open.like_count),
        replies: num(open.reply_count),
        reposts: num(open.retweet_count),
        quotes: num(open.quote_count),
        bookmarks: num(open.bookmark_count),
        link_clicks: num(own.url_link_clicks),
        profile_clicks: num(own.user_profile_clicks),
        engagement: 0,
      };
      p.engagement = own.engagements != null ? num(own.engagements) : p.likes + p.replies + p.reposts + p.quotes + p.bookmarks;
      for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += p[k];
      const date = post.created_at ? new Date(post.created_at) : null;
      const day = date?.toISOString().slice(0, 10);
      if (date && day) {
        const row = daily.get(day) ?? emptyDay(day);
        row.impressions += p.impressions;
        row.engagement += p.engagement;
        daily.set(day, row);
        const name = WEEKDAYS[(date.getUTCDay() + 6) % 7];
        const w = weekdays.get(name) ?? { posts: 0, impressions: 0 };
        weekdays.set(name, { posts: w.posts + 1, impressions: w.impressions + p.impressions });
      }
      const text = String(post.text ?? "").replace(/\s+/g, " ").trim();
      rows.push([clip(text || "(media post)", 90), day ?? "—", p.impressions, p.likes, p.replies, p.reposts, p.bookmarks, p.link_clicks]);
    }
    rows.sort((a, b) => Number(b[2]) - Number(a[2]));

    const count = posts.length;
    const joined = user.created_at ? new Date(user.created_at) : null;
    const website = user.entities?.url?.urls?.[0]?.expanded_url ?? user.url;
    const verified = user.verified ? `Yes${user.verified_type && user.verified_type !== "none" ? ` (${user.verified_type})` : ""}` : "No";
    return {
      totals: { followers, reach: 0, impressions: sum.impressions, engagement: sum.engagement, profile_views: 0 },
      counters: { followers, following, posts: num(life.post_count ?? life.tweet_count), listed: num(life.listed_count) },
      daily: [...daily.values()],
      note:
        "Followers, following, posts and listed are lifetime counters; growth is measured from the daily snapshots Kha Marketing takes. " +
        `Impressions and engagements are for the ${count} post${count === 1 ? "" : "s"} published in this period${truncated ? ` (the most recent ${count})` : ""}, charted by the day each post was published. ` +
        (clicks ? "Link clicks and profile clicks are available for posts from the last 30 days only. " : "Link and profile clicks were not available for this account. ") +
        "X does not provide reach, profile visits or audience demographics through its API.",
      extra: [
        card("x_posts_in_period", "Posts in period", count),
        card("x_engagement_rate", "Engagement rate", percent(sum.engagement, sum.impressions), "percent"),
        card("x_avg_impressions", "Avg. impressions per post", ratio(sum.impressions, count, 1), "decimal"),
        card("x_avg_engagement", "Avg. engagements per post", ratio(sum.engagement, count, 1), "decimal"),
        card("x_likes", "Likes received", sum.likes),
        card("x_replies", "Replies", sum.replies),
        card("x_reposts", "Reposts", sum.reposts),
        card("x_quotes", "Quotes", sum.quotes),
        card("x_bookmarks", "Bookmarks", sum.bookmarks),
        card("x_link_clicks", "Link clicks", sum.link_clicks),
        card("x_profile_clicks", "Profile clicks", sum.profile_clicks),
        card("x_link_ctr", "Link click-through rate", percent(sum.link_clicks, sum.impressions), "percent"),
        card("x_media_count", "Media posted (lifetime)", num(life.media_count)),
        card("x_likes_given", "Posts liked (lifetime)", num(life.like_count)),
        card("x_follower_ratio", "Followers / following", ratio(followers, following), "decimal"),
        card("x_account_age", "Account age (days)", joined ? Math.floor((Date.now() - joined.getTime()) / DAY) : 0),
      ],
      breakdowns: [
        {
          key: "x_profile", label: "X profile", type: "table", columns: ["Profile detail", "Value"],
          records: [
            ["Name", user.name ?? ""],
            ["Username", `@${user.username ?? ""}`],
            ["Verified", verified],
            ["Protected (private) account", user.protected ? "Yes" : "No"],
            ["Bio", user.description || "No bio"],
            ["Location", user.location || "Not set"],
            ["Joined", joined ? joined.toISOString().slice(0, 10) : "—"],
            ...(website ? [["Website", String(website)]] : []),
            ["Profile link", `https://x.com/${user.username ?? ""}`],
          ],
        },
        {
          key: "x_engagement_mix", label: "Engagement mix (period)", type: "bar",
          rows: [
            ["Likes", sum.likes], ["Replies", sum.replies], ["Reposts", sum.reposts], ["Quotes", sum.quotes],
            ["Bookmarks", sum.bookmarks], ["Link clicks", sum.link_clicks], ["Profile clicks", sum.profile_clicks],
          ].map(([label, value]) => ({ label: String(label), value: Number(value) })),
        },
        {
          key: "x_weekday", label: "Avg. impressions per post by weekday", type: "bar",
          rows: WEEKDAYS.flatMap((label) => {
            const w = weekdays.get(label);
            return w ? [{ label, value: round(w.impressions / w.posts) }] : [];
          }),
        },
        {
          key: "x_top_posts", label: "Top posts by impressions (period)", type: "table",
          columns: ["Post", "Date", "Impressions", "Likes", "Replies", "Reposts", "Bookmarks", "Link clicks"], records: rows.slice(0, 20),
        },
      ],
    };
  }

  /** Click counts exist for the last 30 days only, so a longer period needs a second, shorter read. */
  private async ownPosts(token: string, userId: string, from: Date): Promise<{ posts: Json[]; truncated: boolean; clicks: boolean }> {
    const max = Math.max(5, num(env("TWITTER_PAGE_INSIGHTS_MAX_POSTS") || 100));
    const cut = new Date(Date.now() - NON_PUBLIC_DAYS * DAY + 300_000);
    if (from >= cut) {
      const full = await this.timeline(token, userId, from, max, true);
      if (full) return { ...full, clicks: true };
    }
    const open = (await this.timeline(token, userId, from, max, false)) ?? { posts: [], truncated: false };
    const recent = from >= cut ? null : await this.timeline(token, userId, cut, max, true);
    if (!recent) return { ...open, clicks: false };
    const own = new Map(recent.posts.map((p) => [p.id, p.non_public_metrics]));
    return { ...open, posts: open.posts.map((p) => (own.get(p.id) ? { ...p, non_public_metrics: own.get(p.id) } : p)), clicks: true };
  }

  /** Null when X refuses the click counts for this account. */
  private async timeline(token: string, userId: string, start: Date, max: number, nonPublic: boolean): Promise<{ posts: Json[]; truncated: boolean } | null> {
    const posts: Json[] = [];
    let next: string | undefined;
    do {
      const res = await getAs(token, `${API}/users/${userId}/tweets`, {
        max_results: Math.min(100, Math.max(5, max - posts.length)),
        start_time: `${start.toISOString().slice(0, 19)}Z`,
        exclude: "retweets",
        "tweet.fields": `created_at,public_metrics${nonPublic ? ",non_public_metrics" : ""}`,
        ...(next ? { pagination_token: next } : {}),
      });
      if (!res.ok) {
        const failure = explain(res, "X");
        if (failure?.reason === "throttled") throw failure;
        if (nonPublic) return null;
        if (failure) throw failure;
        return { posts: [], truncated: false };
      }
      posts.push(...((res.json.data as Json[]) ?? []));
      next = res.json.meta?.next_token;
    } while (next && posts.length < max);
    return { posts: posts.slice(0, max), truncated: Boolean(next) };
  }
}

function mediaItems(data: PostData): Item[] {
  return data.media.flatMap(({ url }) => {
    if (!url) return [];
    const mime = MIME[/\.(\w+)$/.exec(url.split(/[?#]/)[0])?.[1].toLowerCase() ?? ""];
    if (!mime) throw new Error("نوع الملف غير مدعوم على X (Twitter). الصيغ المدعومة: JPG وPNG وGIF وWEBP للصور، وMP4 وMOV للفيديو.");
    return [{ url, mime, kind: mime.startsWith("video/") ? "video" : mime === "image/gif" ? "gif" : "image" } as Item];
  });
}

async function contentsOf(url: string): Promise<Buffer> {
  const file = localFile(url);
  if (file) return readFile(file).catch(() => { throw new Error("تعذّرت قراءة ملف الوسائط لرفعه إلى X (Twitter)."); });
  const res = await safeFetch(url);
  if (res.status !== 200) throw new Error("تعذّر تحميل ملف الوسائط لرفعه إلى X (Twitter).");
  return res.body;
}

function guardMedia(res: GraphResponse): void {
  if (res.ok) return;
  if (res.status === 403) {
    const detail = res.json.detail ?? res.json.title;
    throw new Error(
      `X (Twitter) رفض رفع الوسائط. إذا كان الحساب مربوطاً قبل إضافة دعم الصور والفيديو، اضغط ربط X من جديد في صفحة الربط لمنح صلاحية رفع الوسائط.${detail ? ` (${detail})` : ""}`,
    );
  }
  friendly(res);
}

function friendly(res: GraphResponse): never {
  const { title, detail } = res.json;
  if (res.status === 402 || title === "CreditsDepleted") {
    throw new Error("رصيد X (Twitter) API نفد أو غير كافٍ للنشر. أضف رصيداً من console.x.com → Billing → Credits ثم حاول مرة أخرى.");
  }
  if (res.status === 401) throw new Error("انتهت صلاحية الربط مع X (Twitter). افصل الحساب وأعد ربطه من جديد.");
  if (res.status === 403) throw new Error("X (Twitter) رفض النشر. تأكد إن صلاحيات التطبيق تشمل tweet.write وإن المحتوى لا يخالف شروط الاستخدام.");
  if (res.status === 429) throw new Error("تجاوزت الحد الأقصى للنشر على X (Twitter). انتظر قليلاً ثم حاول مرة أخرى.");
  throw new Error(`فشل النشر على X (Twitter): ${detail || title || `HTTP ${res.status}`}`);
}
