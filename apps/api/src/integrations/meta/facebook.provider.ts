import type { posts, Prisma } from "@prisma/client";
import { IntegrationsService } from "../integrations.service";
import { AccountData, Authorization, Connection, PageInsights, PostData, PostMetrics, Provider, PublishResult } from "../provider";
import { facebookPageInsights } from "./facebook.insights";
import {
  call, callbackUrl, debugToken, dialogUrl, env, exchangeCode, extendToken, facebookGraph, get, getAll, GraphResponse, Json, Media, metric, MetaApp, must, num,
  post as send, postMedia, requireApp,
} from "./graph";

export interface FacebookPage {
  id: string;
  name?: string | null;
  access_token?: string;
  picture?: unknown;
}
interface Settings {
  login?: string;
  pages?: FacebookPage[];
  selected_page_id?: string | null;
}

class TokenInvalid extends Error {}

const PAGE_FIELDS = "id,name,access_token,picture";
const settingsOf = (c: Pick<Connection, "additional_settings">) => (c.additional_settings ?? {}) as Settings;

export const pagePicture = (page: FacebookPage | undefined): string | null => {
  const picture = page?.picture as { data?: { url?: string } } | string | undefined;
  return typeof picture === "string" ? picture : (picture?.data?.url ?? null);
};

export function selectedPage(settings: Settings): FacebookPage | undefined {
  if (!settings.selected_page_id) return settings.pages?.[0];
  return settings.pages?.find((p) => String(p.id) === String(settings.selected_page_id));
}

export class FacebookProvider extends Provider {
  readonly identifier: string = "facebook";
  readonly name: string = "Facebook Page";
  readonly supportsPageInsights = true;
  protected readonly scopes: string = "pages_manage_posts,pages_read_engagement,pages_show_list,read_insights,pages_manage_engagement,pages_read_user_content";

  constructor(private readonly store: IntegrationsService) {
    super();
  }

  protected app(): MetaApp {
    return { id: env("FACEBOOK_APP_ID"), secret: env("FACEBOOK_APP_SECRET") };
  }

  protected configId(): string {
    return env("FACEBOOK_LOGIN_CONFIG_ID");
  }

  redirectUrl(state: string): string {
    return dialogUrl(requireApp(this.app(), this.name), callbackUrl(this.identifier), state, this.scopes, this.configId());
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const app = requireApp(this.app(), this.name);
    const short = await exchangeCode(app, callbackUrl(this.identifier), code);
    if ((await debugToken(app, short.token))?.type === "SYSTEM_USER") return this.systemUser(short.token);
    const long = await extendToken(app, short.token);
    const user = must(await get(`${facebookGraph()}/me`, { fields: "id,name,picture", access_token: long.token }), "Facebook");
    const pages = await userPages(this.app(), long.token);
    return {
      name: pages[0]?.name ?? user.name,
      username: pages[0]?.id ?? user.id,
      profile_picture: pagePicture(pages[0]) ?? user.picture?.data?.url ?? null,
      provider_identifier: String(user.id),
      access_token: long.token,
      token_expiration: long.expires,
      additional_settings: { pages: pages as unknown as Prisma.InputJsonArray, selected_page_id: pages[0]?.id ?? null },
    };
  }

  /** One card per Page; each holds only its own Page, so an unchosen Page can never be used. */
  private async systemUser(token: string): Promise<Authorization> {
    const pages = await systemUserPages(token);
    if (!pages.length) {
      throw new Error("No Facebook Page was shared. Connect again and select your Page. With this login Meta only lists Pages that belong to a business portfolio.");
    }
    const accounts = pages.map((page): AccountData => ({
      name: page.name ?? page.id,
      username: page.id,
      profile_picture: pagePicture(page),
      provider_identifier: page.id,
      access_token: token,
      token_expiration: null,
      additional_settings: { login: "system_user", pages: [page as unknown as Prisma.InputJsonObject], selected_page_id: page.id },
    }));
    return { ...accounts[0], accounts, systemUser: true };
  }

  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const settings = settingsOf(connection);
    if (!settings.pages?.length) throw new Error("لم نعثر على صفحة Facebook متصلة. تأكد من أنك مسؤول (admin) لصفحة Facebook، ثم افصل الحساب وأعد ربطه.");
    const page = selectedPage(settings);
    if (!page) throw new Error("The selected Facebook Page is no longer available. Select another Page or reconnect Facebook.");
    if (!page.access_token) throw new Error("الصفحة المربوطة ليس لديها access token صالح. افصل الحساب وأعد ربطه من جديد.");
    const media = postMedia(data);
    let started = false;
    const publishWith = (token: string) => {
      const live = (): boolean => (started = true);
      const [first] = media;
      return data.settings.post_type === "reel" && first?.isVideo ? this.reel(page.id, token, data.content ?? "", first.url, live) : this.dispatch(page.id, token, data.content ?? "", media, live);
    };
    try {
      return await publishWith(page.access_token);
    } catch (e) {
      // Another Facebook login replaces the grant and kills older Page tokens; the user token
      // can often issue a new one. Not retried once anything went live, to avoid a double post.
      if (!(e instanceof TokenInvalid) || started) throw e;
      const fresh = await this.rediscover(connection).catch(() => undefined);
      if (!fresh?.access_token || fresh.access_token === page.access_token) throw e;
      return publishWith(fresh.access_token);
    }
  }

  /** Graph cannot mix videos into a photo post: the photos go together and each video is its own post. */
  private async dispatch(pageId: string, token: string, caption: string, media: Media[], live: () => void): Promise<PublishResult> {
    const base = `${facebookGraph()}/${pageId}`;
    const create = async (edge: string, params: Record<string, string>): Promise<PublishResult> => {
      const json = this.check(await send(`${base}/${edge}`, { ...params, access_token: token }));
      live();
      const id = String(json.post_id ?? json.id ?? "");
      return { id, url: `https://facebook.com/${id}` };
    };
    const photos = media.filter((m) => !m.isVideo);
    const results: PublishResult[] = [];
    if (photos.length === 1) results.push(await create("photos", { url: photos[0].url, caption }));
    else if (photos.length > 1) {
      const attached: Record<string, string> = {};
      for (const [i, photo] of photos.entries()) {
        const { id } = this.check(await send(`${base}/photos`, { url: photo.url, published: "false", access_token: token }));
        attached[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id });
      }
      results.push(await create("feed", { message: caption, ...attached }));
    }
    for (const video of media.filter((m) => m.isVideo)) results.push(await create("videos", { file_url: video.url, description: caption }));
    return results[0] ?? create("feed", { message: caption });
  }

  /** A reel has a road of its own: ask for a place, let Meta fetch the video, then publish it. */
  private async reel(pageId: string, token: string, caption: string, video: string, live: () => void): Promise<PublishResult> {
    const edge = `${facebookGraph()}/${pageId}/video_reels`;
    const start = this.check(await send(edge, { upload_phase: "start", access_token: token }));
    if (!start.video_id || !start.upload_url) throw new Error("Facebook did not give a place to upload the reel to.");
    this.check(await call(String(start.upload_url), { method: "POST", headers: { Authorization: `OAuth ${token}`, file_url: video } }, 180_000));
    live();
    this.check(await send(edge, { upload_phase: "finish", video_id: String(start.video_id), video_state: "PUBLISHED", description: caption, access_token: token }));
    return { id: String(start.video_id), url: `https://www.facebook.com/reel/${start.video_id}` };
  }

  private check(res: GraphResponse): Json {
    if (res.ok) return res.json;
    if (Number(res.json.error?.code) === 190 || [401, 403].includes(res.status)) {
      throw new TokenInvalid("انتهت صلاحية ربط Facebook أو تم سحبها. افصل الحساب وأعد ربطه من جديد.");
    }
    return must(res, "Facebook");
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    const settings = settingsOf(connection);
    if (settings.login === "system_user" || !connection.access_token) return connection;
    const long = await extendToken(this.app(), connection.access_token);
    const pages = mergePages(settings.pages, await userPages(this.app(), long.token));
    return this.store.save(connection.id, {
      access_token: long.token,
      token_expiration: long.expires,
      additional_settings: { ...settings, pages, selected_page_id: settings.selected_page_id ?? pages[0]?.id ?? null } as unknown as Prisma.InputJsonObject,
    });
  }

  async fetchInsights(connection: Connection, item: posts): Promise<PostMetrics | null> {
    if (!item.release_id) return null;
    const settings = settingsOf(connection);
    const owner = settings.pages?.find((p) => item.release_id!.startsWith(`${p.id}_`)) ?? selectedPage(settings);
    if (!owner?.access_token) return null;
    const post = `${facebookGraph()}/${item.release_id}`;
    // The post itself counts what people did even when its insights are refused.
    const [res, seen] = await Promise.all([
      get(`${post}/insights`, { metric: "post_media_view,post_total_media_view_unique,post_clicks,post_activity_by_action_type,post_reactions_by_type_total,post_video_views", access_token: owner.access_token }),
      get(post, { fields: "likes.summary(true),comments.summary(true),shares", access_token: owner.access_token }),
    ]);
    if (!res.ok && !seen.ok) return null;
    const data = (res.ok ? (res.json.data as Json[]) : null) ?? [];
    const activity = (metric(data, "post_activity_by_action_type") ?? {}) as Json;
    const kinds = Object.fromEntries(Object.entries((metric(data, "post_reactions_by_type_total") ?? {}) as Json).map(([kind, n]) => [kind, num(n)]).filter(([, n]) => Number(n) > 0)) as Record<string, number>;
    const reactions = Object.values(kinds).reduce((sum, n) => sum + n, 0);
    const total = (part: Json | undefined): number => num(part?.summary?.total_count);
    return {
      // What was refused is left out, so that a zero never takes the place of a number.
      ...(res.ok ? { reach: num(metric(data, "post_total_media_view_unique")), impressions: num(metric(data, "post_media_view")), clicks: num(metric(data, "post_clicks")), video_views: num(metric(data, "post_video_views")) } : {}),
      likes: reactions || num(activity.like) || total(seen.json.likes),
      comments: num(activity.comment) || total(seen.json.comments),
      shares: num(activity.share) || num(seen.json.shares?.count),
      ...(reactions ? { reactions_breakdown: kinds } : {}),
    };
  }

  async fetchPageInsights(connection: Connection, from: Date, to: Date): Promise<PageInsights | null> {
    const page = selectedPage(settingsOf(connection));
    return page?.access_token ? facebookPageInsights(page.id, page.access_token, from, to) : null;
  }

  insightsPlatform(): string {
    return "facebook";
  }

  /** Insights belong to the Page; provider_identifier can be the Facebook user. */
  insightsAccountKey(connection: Connection): string {
    return `facebook:${selectedPage(settingsOf(connection))?.id ?? (connection.provider_identifier || connection.id)}`;
  }

  /** Gets this card's Page a new token. Never answers with a different Page. */
  private async rediscover(connection: Connection): Promise<FacebookPage | undefined> {
    const settings = settingsOf(connection);
    if (!connection.access_token) return undefined;
    const system = settings.login === "system_user";
    let found = system ? await systemUserPages(connection.access_token) : await userPages(this.app(), connection.access_token);
    if (system) found = found.filter((p) => p.id === String(settings.selected_page_id));
    if (!found.length) return undefined;
    const pages = mergePages(settings.pages, found);
    await this.store.save(connection.id, { additional_settings: { ...settings, pages } as unknown as Prisma.InputJsonObject });
    return found.find((p) => String(p.id) === String(selectedPage(settings)?.id));
  }
}

/** Read-only connection: it never asks for permission to publish. */
export class FacebookPageInsightsProvider extends FacebookProvider {
  readonly identifier = "facebook_page_insights";
  readonly name = "Facebook Page Insights";
  protected readonly scopes = "pages_read_engagement,pages_show_list,read_insights";

  protected app(): MetaApp {
    return { id: env("FACEBOOK_PAGE_INSIGHTS_APP_ID", "FACEBOOK_APP_ID"), secret: env("FACEBOOK_PAGE_INSIGHTS_APP_SECRET", "FACEBOOK_APP_SECRET") };
  }

  protected configId(): string {
    return env("FACEBOOK_PAGE_INSIGHTS_CONFIG_ID");
  }

  async publish(): Promise<PublishResult> {
    throw new Error("Facebook Page Insights is a read-only analytics connection. Use the Facebook connection to publish.");
  }
}

/** The newest entry wins; Pages missing from this login are kept. */
export function mergePages(...lists: (FacebookPage[] | undefined)[]): FacebookPage[] {
  return [...new Map(lists.flatMap((l) => l ?? []).filter((p) => p.id).map((p) => [String(p.id), p])).values()];
}

export async function systemUserPages(token: string): Promise<FacebookPage[]> {
  const pages = new Map<string, FacebookPage>();
  const add = (p: Json) => {
    if (p.id && p.access_token) pages.set(String(p.id), { id: String(p.id), name: p.name ?? null, access_token: p.access_token, picture: p.picture ?? null });
  };
  (await getAll(`${facebookGraph()}/me/accounts`, { fields: PAGE_FIELDS, limit: 100, access_token: token })).forEach(add);
  for (const { id } of await getAll(`${facebookGraph()}/me/assigned_pages`, { fields: "id", limit: 100, access_token: token })) {
    if (!pages.has(String(id))) add((await get(`${facebookGraph()}/${id}`, { fields: PAGE_FIELDS, access_token: token })).json);
  }
  return [...pages.values()];
}

/** Classic Pages come from /me/accounts; "new experience" Pages only appear in the token's grant. */
export async function userPages(app: MetaApp, token: string): Promise<FacebookPage[]> {
  const pages = new Map<string, FacebookPage>();
  for (const p of await getAll(`${facebookGraph()}/me/accounts`, { fields: PAGE_FIELDS, limit: 100, access_token: token })) pages.set(String(p.id), p as FacebookPage);
  const grant = await debugToken(app, token);
  const granted = new Set<string>(((grant?.granular_scopes as Json[]) ?? []).flatMap((s) => (s.target_ids ?? []).map(String)));
  for (const id of granted) {
    if (pages.has(id)) continue;
    const { json } = await get(`${facebookGraph()}/${id}`, { fields: PAGE_FIELDS, access_token: token });
    if (json.access_token) pages.set(String(json.id), json as FacebookPage);
  }
  return [...pages.values()];
}
