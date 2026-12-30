import type { posts, Prisma } from "@prisma/client";
import { IntegrationsService } from "../integrations.service";
import { AccountData, Authorization, Connection, PageInsights, PostData, PostMetrics, Provider, PublishResult } from "../provider";
import { instagramPageInsights } from "./instagram.insights";
import {
  callbackUrl, debugToken, dialogUrl, env, exchangeCode, expiry, extendToken, facebookGraph, get, getAll, Json, Media, metric, MetaApp, must, num, post as send,
  postMedia, requireApp,
} from "./graph";

const INSTAGRAM_GRAPH = "https://graph.instagram.com";
const MAX_CAROUSEL = 10;
const POLL_ATTEMPTS = 40;
const SIXTY_DAYS = 60 * 86_400;
const IG_FIELDS = "id,username,name,profile_picture_url";

/**
 * Two logins exist: through Facebook ("unified", when a configuration id is set) and the older
 * direct Instagram login. Each connection remembers which one created it.
 */
export class InstagramProvider extends Provider {
  readonly identifier: string = "instagram";
  readonly name: string = "Instagram";
  readonly supportsPageInsights: boolean = true;
  protected readonly directScopes: string = "instagram_business_basic,instagram_business_content_publish,instagram_business_manage_insights,instagram_business_manage_comments";
  protected readonly unifiedScopes: string =
    "instagram_basic,instagram_content_publish,instagram_manage_insights,instagram_manage_comments,pages_show_list,pages_read_engagement,business_management";

  constructor(protected readonly store: IntegrationsService, private readonly pollMs = 3000) {
    super();
  }

  protected app(): MetaApp {
    return { id: env("INSTAGRAM_APP_ID", "FACEBOOK_APP_ID"), secret: env("INSTAGRAM_APP_SECRET", "FACEBOOK_APP_SECRET") };
  }

  protected configId(): string {
    return env("INSTAGRAM_CONFIG_ID");
  }

  protected promptLogin(): boolean {
    return env("INSTAGRAM_PROMPT_LOGIN") === "true";
  }

  protected base(connection: Connection): string {
    return (connection.additional_settings as Json | null)?.login === "facebook" ? facebookGraph() : `${INSTAGRAM_GRAPH}/v22.0`;
  }

  redirectUrl(state: string): string {
    const app = requireApp(this.app(), this.name);
    const redirect = callbackUrl(this.identifier);
    if (this.configId()) return dialogUrl(app, redirect, state, this.unifiedScopes, this.configId(), this.promptLogin());
    return `https://www.instagram.com/oauth/authorize?${new URLSearchParams({ client_id: app.id, redirect_uri: redirect, scope: this.directScopes, state, response_type: "code" })}`;
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    return this.configId() ? this.unified(code) : this.direct(code.replace(/#_$/, ""));
  }

  private async direct(code: string): Promise<Authorization> {
    const app = requireApp(this.app(), this.name);
    const short = must(
      await send("https://api.instagram.com/oauth/access_token", {
        client_id: app.id, client_secret: app.secret, grant_type: "authorization_code", redirect_uri: callbackUrl(this.identifier), code,
      }),
      "Instagram",
    );
    if (!short.access_token) throw new Error("Instagram did not return a valid access token.");
    const long = must(await get(`${INSTAGRAM_GRAPH}/access_token`, { grant_type: "ig_exchange_token", client_secret: app.secret, access_token: short.access_token }), "Instagram");
    const token: string = long.access_token ?? short.access_token;
    const user = must(await get(`${INSTAGRAM_GRAPH}/v22.0/me`, { fields: `${IG_FIELDS},account_type`, access_token: token }), "Instagram");
    return {
      name: user.name ?? user.username ?? String(user.id),
      username: user.username ?? String(user.id),
      profile_picture: user.profile_picture_url ?? null,
      provider_identifier: String(user.id),
      access_token: token,
      token_expiration: expiry(long.expires_in ?? SIXTY_DAYS),
      additional_settings: { account_type: user.account_type ?? null },
    };
  }

  protected async unified(code: string): Promise<Authorization> {
    const app = requireApp(this.app(), this.name);
    let user = await exchangeCode(app, callbackUrl(this.identifier), code);
    // Only user tokens can be extended; a system-user token already never expires.
    user = await extendToken(app, user.token).catch(() => user);
    const { accounts, systemUser } = await this.discover(app, user.token);
    if (!accounts.length) {
      throw new Error(
        "No Instagram professional account was shared. Make sure the Instagram account is a Business or Creator account, and select it when connecting (and, if Meta asks, its business portfolio or Facebook Page).",
      );
    }
    const rows = accounts.map((a): AccountData => ({
      name: a.name || a.username || a.id,
      username: a.username || a.id,
      profile_picture: a.picture,
      provider_identifier: a.id,
      // A Page token does not expire and is what Instagram messaging needs.
      access_token: a.pageToken ?? user.token,
      token_expiration: a.pageToken ? null : user.expires,
      additional_settings: { login: "facebook", page_id: a.pageId, user_token: user.token },
    }));
    return { ...rows[0], accounts: rows, systemUser };
  }

  /** Accounts come from shared Pages, from Meta's assigned list, and from the ids in the grant. */
  private async discover(app: MetaApp, token: string) {
    const base = facebookGraph();
    const found = new Map<string, { id: string; username: string | null; name: string | null; picture: string | null; pageId: string | null; pageToken: string | null }>();
    const add = (ig: Json, pageId: string | null = null, pageToken: string | null = null) => {
      const id = String(ig.id ?? "");
      if (id && !found.get(id)?.pageToken) found.set(id, { id, username: ig.username ?? null, name: ig.name ?? null, picture: ig.profile_picture_url ?? null, pageId, pageToken });
    };
    const pages = await getAll(`${base}/me/accounts`, { fields: `id,name,access_token,instagram_business_account{${IG_FIELDS}}`, limit: 100, access_token: token });
    for (const p of pages) if (p.instagram_business_account?.id) add(p.instagram_business_account, String(p.id), p.access_token ?? null);
    for (const ig of await getAll(`${base}/me/assigned_instagram_accounts`, { fields: IG_FIELDS, limit: 100, access_token: token })) add(ig);
    const grant = await debugToken(app, token);
    const granted = ((grant?.granular_scopes as Json[]) ?? []).filter((s) => String(s.scope).startsWith("instagram_")).flatMap((s) => (s.target_ids ?? []).map(String));
    for (const id of new Set<string>(granted)) {
      if (found.has(id)) continue;
      const res = await get(`${base}/${id}`, { fields: IG_FIELDS, access_token: token });
      if (res.ok) add(res.json);
    }
    return { accounts: [...found.values()], systemUser: grant?.type === "SYSTEM_USER" };
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.access_token) return connection;
    const settings = (connection.additional_settings ?? {}) as Prisma.JsonObject;
    if (settings.login === "facebook") {
      const long = await extendToken(this.app(), connection.access_token);
      return this.store.save(connection.id, {
        access_token: long.token,
        token_expiration: long.expires,
        additional_settings: { ...settings, user_token: long.token } as Prisma.InputJsonObject,
      });
    }
    const json = must(await get(`${INSTAGRAM_GRAPH}/refresh_access_token`, { grant_type: "ig_refresh_token", access_token: connection.access_token }), "Instagram");
    return this.store.save(connection.id, { access_token: json.access_token ?? connection.access_token, token_expiration: expiry(json.expires_in ?? SIXTY_DAYS) });
  }

  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const token = connection.access_token;
    if (!token) throw new Error("Instagram integration has no access token. Reconnect the account.");
    const media = postMedia(data);
    if (!media.length) throw new Error("Instagram requires at least one image or video to publish.");
    if (media.length > MAX_CAROUSEL) throw new Error(`Instagram carousels support a maximum of ${MAX_CAROUSEL} items.`);
    const base = this.base(connection);
    const caption = data.content ?? "";
    const container = async (params: Record<string, string>): Promise<string> => {
      const { id } = must(await send(`${base}/${connection.provider_identifier}/media`, { ...params, access_token: token }), "Instagram");
      if (!id) throw new Error("Instagram did not return a media container id.");
      return String(id);
    };
    const file = (m: Media): Record<string, string> => (m.isVideo ? { video_url: m.url } : { image_url: m.url });

    let creation: string;
    // A story is one picture or video, and has no caption.
    if (data.settings.post_type === "story") creation = await container({ ...file(media[0]), media_type: "STORIES" });
    else if (media.length === 1) creation = await container({ ...file(media[0]), ...(media[0].isVideo ? { media_type: "REELS" } : {}), caption });
    else {
      const children: string[] = [];
      for (const m of media) children.push(await container({ ...file(m), ...(m.isVideo ? { media_type: "VIDEO" } : {}), is_carousel_item: "true" }));
      for (const child of children) await this.ready(base, child, token);
      creation = await container({ media_type: "CAROUSEL", children: children.join(","), caption });
    }
    await this.ready(base, creation, token);
    const { id } = must(await send(`${base}/${connection.provider_identifier}/media_publish`, { creation_id: creation, access_token: token }), "Instagram");
    if (!id) throw new Error("Instagram did not return a published media id.");
    // The post is live here: a failed permalink lookup must not turn it into an error.
    const link = await get(`${base}/${id}`, { fields: "permalink", access_token: token }).catch(() => null);
    return { id: String(id), url: link?.json.permalink ?? null };
  }

  private async ready(base: string, id: string, token: string): Promise<void> {
    for (let i = 0; i < POLL_ATTEMPTS; i++) {
      const { json } = await get(`${base}/${id}`, { fields: "status_code,status", access_token: token });
      if (json.status_code === "FINISHED") return;
      if (["ERROR", "EXPIRED"].includes(json.status_code)) throw new Error(`Instagram container failed: ${json.status ?? json.status_code}`);
      await new Promise((r) => setTimeout(r, this.pollMs));
    }
    throw new Error("Instagram container did not finish processing in time.");
  }

  async fetchInsights(connection: Connection, item: posts): Promise<PostMetrics | null> {
    const token = connection.access_token;
    if (!item.release_id || !token) return null;
    const url = `${this.base(connection)}/${item.release_id}`;
    // One request per metric: Meta rejects the whole request when one name is not served.
    const [fields, views, reach, shares, saves] = await Promise.all([
      get(url, { fields: "like_count,comments_count,media_type,media_product_type", access_token: token }),
      ...["views", "reach", "shares", "saved"].map((name) => get(`${url}/insights`, { metric: name, access_token: token })),
    ]);
    if (![fields, views, reach, shares, saves].some((r) => r.ok)) return null;
    const value = (res: typeof views, name: string) => num(metric((res.json.data as Json[]) ?? [], name));
    return {
      // What was refused is left out, so that a zero never takes the place of a number.
      ...(reach.ok ? { reach: value(reach, "reach") } : {}),
      ...(shares.ok ? { shares: value(shares, "shares") } : {}),
      ...(saves.ok ? { saves: value(saves, "saved") } : {}),
      ...(fields.ok ? { likes: num(fields.json.like_count), comments: num(fields.json.comments_count) } : {}),
      // Meta replaced "plays" and "video views" with one number for everything that is watched.
      ...(views.ok ? { impressions: value(views, "views"), ...(fields.json.media_type === "VIDEO" ? { video_views: value(views, "views") } : {}) } : {}),
    };
  }

  async fetchPageInsights(connection: Connection, from: Date, to: Date): Promise<PageInsights | null> {
    if (!connection.access_token) return null;
    const viaFacebook = (connection.additional_settings as Json | null)?.login === "facebook";
    return instagramPageInsights(this.base(connection), connection.provider_identifier, connection.access_token, viaFacebook, from, to);
  }

  insightsPlatform(): string {
    return "instagram";
  }
}

/** Read-only connection with its own login configuration. */
export class InstagramPageInsightsProvider extends InstagramProvider {
  readonly identifier = "instagram_page_insights";
  readonly name = "Instagram Page Insights";
  protected readonly unifiedScopes = "instagram_basic,instagram_manage_insights,pages_show_list,pages_read_engagement,business_management";

  protected configId(): string {
    return env("INSTAGRAM_PAGE_INSIGHTS_CONFIG_ID", "INSTAGRAM_CONFIG_ID");
  }

  protected promptLogin(): boolean {
    return env("INSTAGRAM_PAGE_INSIGHTS_PROMPT_LOGIN") === "true";
  }

  async publish(): Promise<PublishResult> {
    throw new Error("Instagram Page Insights is a read-only analytics connection. Use the Instagram connection to publish.");
  }
}
