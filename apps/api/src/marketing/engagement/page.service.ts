import { Injectable, Logger } from "@nestjs/common";
import type { comment_records } from "@prisma/client";
import { refuse } from "../../business/actions/registry";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { IntegrationsService } from "../../integrations/integrations.service";
import { pagePicture, selectedPage } from "../../integrations/meta/facebook.provider";
import { call, debugToken, env, facebookGraph, get, getAs, type GraphResponse, type Json, metric, num, post } from "../../integrations/meta/graph";
import type { Connection } from "../../integrations/provider";
import { Registry } from "../../integrations/registry";
import { scrub } from "../../messaging/failures";
import { Channels } from "../content/channels.service";
import { platformOf } from "../content/platforms";

type Meta = "facebook" | "instagram";
/** Everything needed to speak to one account of Meta. */
interface Door { card: Connection; platform: Meta; host: string; id: string; token: string; /** Every id and handle it writes with. */ self: Set<string>; page: Identity }
export interface Identity { id: string; name: string | null; picture: string | null }
export interface Comment {
  id: string; text: string; author: string | null; authorId: string | null; authorPicture: string | null; createdAt: string | null; likeCount: number; fromPage: boolean; parentId: string | null; hidden: boolean; replies: Comment[];
}
interface Feed { status: string; platform: string; supported: boolean; message?: string; posts: FeedPost[]; canModerate: boolean; canReadNames?: boolean; page?: Identity }
interface FeedPost { id: string; text: string; imageUrl: string | null; mediaType?: string; permalink: string | null; createdAt: string | null; likeCount: number; commentCount: number; shareCount: number }

const X_API = "https://api.x.com/2";
const FB_COMMENT = "id,message,created_time,like_count,from{id,name,picture{url}}";
const IG_COMMENT = "id,text,username,timestamp,like_count,from{id,username},parent_id,hidden";
const SIZE = 25;
const FEED = 15;
const CLOSED: Record<string, string> = {
  linkedin: "Reading LinkedIn posts isn’t available via their API (your access is publish-only).",
  tiktok: "Reading TikTok videos isn’t available via their API (your access is publish-only).",
};
const NAMES: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", x: "X" };
const said = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const rowsOf = (res: GraphResponse): Json[] => (res.ok && Array.isArray(res.json.data) ? (res.json.data as Json[]) : []);
const oldest = (a: Comment, b: Comment): number => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? ""));
/** Ids of Facebook are made of two numbers. */
const kindOf = (id: string): Meta => (id.includes("_") ? "facebook" : "instagram");
/** An id goes into an address, so nothing but an id may be one. */
const ID = /^[\w-]{1,120}$/;

/** What stands on the page of the business right now, and what can be done with it. */
@Injectable()
export class PageDesk {
  private readonly log = new Logger("page-desk");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly store: IntegrationsService, private readonly registry: Registry, private readonly channels: Channels) {}

  /* ── Reading ────────────────────────────────────────────────────────── */

  async feed(org: string, platform: string, cardId?: string | null): Promise<Feed> {
    const shown = (posts: FeedPost[], more: Partial<Feed> = {}): Feed => ({ status: "ok", platform, supported: true, posts, canModerate: false, ...more });
    const closed = (message: string): Feed => ({ status: "ok", platform, supported: false, message, posts: [], canModerate: false });
    if (Object.hasOwn(CLOSED, platform)) return closed(CLOSED[platform]);
    if (platform === "x") return this.tweets(org, cardId, shown, closed);
    if (platform !== "facebook" && platform !== "instagram") return closed("This platform isn’t supported in the feed.");
    const door = await this.door(org, platform, cardId);
    if (!door) return shown([]);
    const [res, may] = await Promise.all([
      platform === "facebook"
        ? get(`${door.host}/${door.id}/published_posts`, { fields: "id,message,created_time,full_picture,permalink_url,shares,comments.summary(true),likes.summary(true)", limit: FEED, access_token: door.token })
        : get(`${door.host}/${door.id}/media`, { fields: "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count", limit: FEED, access_token: door.token }),
      this.rights(door),
    ]);
    if (!res.ok) throw this.refusal(res, platform);
    return shown(rowsOf(res).map(platform === "facebook" ? fbPost : igPost), { ...may, page: door.page });
  }

  private async tweets(org: string, cardId: string | null | undefined, shown: (posts: FeedPost[]) => Feed, closed: (message: string) => Feed): Promise<Feed> {
    const card = await this.card(org, "x", cardId);
    if (!card) return closed("Connect X to read your posts.");
    const res = await getAs(card.access_token, `${X_API}/users/${card.provider_identifier}/tweets`, { max_results: FEED, "tweet.fields": "created_at,public_metrics" }).catch(() => null);
    if (!res?.ok) return closed("Reading X posts needs a paid X API plan (Basic tier or higher).");
    return shown(rowsOf(res).map((t) => ({
      id: String(t.id), text: String(t.text ?? ""), imageUrl: null, permalink: `https://x.com/${card.username ?? "i"}/status/${t.id}`, createdAt: said(t.created_at),
      likeCount: num(t.public_metrics?.like_count), commentCount: num(t.public_metrics?.reply_count), shareCount: num(t.public_metrics?.retweet_count),
    })));
  }

  async comments(org: string, platform: string, postId: string, cardId?: string | null) {
    const id = this.id(postId, "missing_post_id", "Choose a post first.");
    if (platform !== "facebook" && platform !== "instagram") throw refuse("unsupported_platform", "Comments can be read from Facebook and Instagram only.", { platform });
    const door = await this.need(org, platform, cardId);
    const [res, may, records] = await Promise.all([
      get(`${door.host}/${id}/comments`, platform === "facebook"
        ? { fields: `${FB_COMMENT},comments.limit(${SIZE}){${FB_COMMENT}}`, limit: SIZE, filter: "toplevel", order: "chronological", access_token: door.token }
        : { fields: `${IG_COMMENT},replies.limit(${SIZE}){${IG_COMMENT}}`, limit: SIZE, access_token: door.token }),
      this.rights(door), this.db.comment_records.findMany({ where: { organization_id: org, platform, post_id: id }, orderBy: { created_at: "desc" }, take: 500 }),
    ]);
    if (!res.ok) throw this.refusal(res, platform);
    const rows = rowsOf(res).map((c) => comment(c, door));
    if (platform === "instagram") await this.addHidden(door, rows, records);
    const known = new Map(records.map((r) => [r.comment_id, r]));
    for (const c of rows.flatMap((r) => [r, ...r.replies])) if (!c.author && !c.fromPage) c.author = known.get(c.id)?.author_name ?? null;
    for (const c of rows) c.replies.sort(oldest);
    return { status: "ok", platform, post_id: id, comments: rows.sort(oldest), page: door.page, canModerate: may.canModerate, ...(may.canReadNames === undefined ? {} : { canReadNames: may.canReadNames }) };
  }

  /** Instagram stops listing a comment once it is hidden: without this nobody could ever show it again. */
  private async addHidden(door: Door, rows: Comment[], records: comment_records[]): Promise<void> {
    const listed = new Set(rows.flatMap((r) => [r.id, ...r.replies.map((x) => x.id)]));
    const gone = records.filter((r) => r.hidden && !listed.has(r.comment_id)).slice(0, SIZE);
    const found = await Promise.all(gone.map((r) => get(`${door.host}/${r.comment_id}`, { fields: IG_COMMENT, access_token: door.token }).catch(() => null)));
    for (const res of found) {
      if (!res?.ok || !res.json.id) continue;
      const c = { ...comment(res.json, door), hidden: true };
      const parent = c.parentId && rows.find((r) => r.id === c.parentId);
      if (parent) parent.replies.push(c);
      else rows.push(c);
    }
  }

  /** The followers of a page and what happened on it, day by day. */
  async insights(org: string, platform: string, days: number, cardId?: string | null) {
    if (platform !== "facebook" && platform !== "instagram") throw refuse("UNSUPPORTED_PLATFORM", "These numbers can be read from Facebook and Instagram only.", { platform });
    const door = await this.need(org, platform, cardId);
    const until = Math.floor(Date.now() / 1000);
    const window = { since: until - days * 86_400, until, access_token: door.token };
    const own = `${door.host}/${door.id}`;
    const fb = platform === "facebook";
    const daily: Record<string, string> = fb ? { page_post_engagements: "Post engagements", page_views_total: "Page views", page_daily_follows: "New follows" } : { reach: "Reach", follower_count: "New followers" };
    const summed: Record<string, string> = fb ? {} : { profile_views: "Profile views", website_clicks: "Website clicks" };
    const [profile, series, totals] = await Promise.all([
      get(own, { fields: fb ? "name,fan_count,followers_count" : "username,followers_count,media_count", access_token: door.token }),
      this.each(Object.keys(daily), (names) => get(`${own}/insights`, { metric: names, period: "day", ...window })),
      fb ? [] : this.each(Object.keys(summed), (names) => get(`${own}/insights`, { metric: names, metric_type: "total_value", period: "day", ...window })),
    ]);
    if (!profile.ok && !series.length && !totals.length) throw refuse("INSIGHTS_UNAVAILABLE", `${NAMES[platform]} did not give any numbers for this account.`, { platform });
    const p = profile.ok ? profile.json : {};
    return {
      status: "ok", platform, days, name: said(p.name) ?? said(p.username) ?? door.page.name, followers: profile.ok ? num(p.followers_count ?? p.fan_count) : null, media_count: !fb && profile.ok ? num(p.media_count) : null,
      series: Object.keys(daily).flatMap((name) => {
        const row = series.find((s) => s.name === name);
        const points = ((row?.values as Json[]) ?? []).map((v) => ({ date: String(v.end_time ?? "").slice(0, 10), value: num(v.value) }));
        return row ? [{ metric: name, label: daily[name], total: points.reduce((s, x) => s + x.value, 0), points }] : [];
      }),
      totals: Object.keys(summed).flatMap((name) => (totals.some((t) => t.name === name) ? [{ metric: name, label: summed[name], total: num(metric(totals, name)) }] : [])),
    };
  }

  /** One name Meta no longer knows would refuse all of them. */
  private async each(names: string[], read: (names: string) => Promise<GraphResponse>): Promise<Json[]> {
    const all = await read(names.join(","));
    return all.ok ? rowsOf(all) : (await Promise.all(names.map(read))).flatMap(rowsOf);
  }

  /** What people wrote under a post lately, the newest first. For the round that looks for news. */
  async latest(card: Connection, postId: string): Promise<Json[]> {
    const door = this.open(card);
    if (!door) return [];
    const fb = door.platform === "facebook";
    return rowsOf(await get(`${door.host}/${postId}/comments`, { fields: fb ? "id,message,created_time,from{id,name}" : "id,text,username,timestamp,from{id,username}", limit: SIZE, ...(fb ? { order: "reverse_chronological" } : {}), access_token: door.token }))
      .filter((c) => !door.self.has(String(c.from?.id ?? "")) && !door.self.has(String(c.username ?? c.from?.username ?? "")));
  }

  /* ── Writing ────────────────────────────────────────────────────────── */

  async reply(org: string, commentId: string, message: string, cardId?: string | null) {
    const id = this.id(commentId, "missing_comment_id", "Choose a comment first.");
    const door = await this.need(org, kindOf(id), cardId);
    const res = await post(`${door.host}/${id}/${door.platform === "facebook" ? "comments" : "replies"}`, { message: this.words(message), access_token: door.token });
    if (!res.ok) throw this.refusal(res, door.platform);
    return { status: "ok", platform: door.platform, parent_id: id, ...(await this.written(door, res)) };
  }

  async commentOn(org: string, platform: string, postId: string, message: string, cardId?: string | null) {
    if (platform !== "instagram") throw refuse("unsupported_platform", "Writing a new comment works on Instagram only. On Facebook you can answer the comments of others.", { platform });
    const id = this.id(postId, "missing_input", "Choose a post first.");
    const door = await this.need(org, platform, cardId);
    const res = await post(`${door.host}/${id}/comments`, { message: this.words(message, "missing_input"), access_token: door.token });
    if (!res.ok) throw this.refusal(res, platform);
    return { status: "ok", platform, post_id: id, ...(await this.written(door, res)) };
  }

  /** It is out already, so nothing that goes wrong while reading it back may look like a failure. */
  private async written(door: Door, res: GraphResponse) {
    const id = said(res.json.id);
    const back = id ? await get(`${door.host}/${id}`, { fields: door.platform === "facebook" ? FB_COMMENT : IG_COMMENT, access_token: door.token }).catch(() => null) : null;
    return { comment_id: id, comment: back?.ok && back.json.id ? { ...comment(back.json, door), fromPage: true } : null, page: door.page };
  }

  async editPost(org: string, postId: string, message: string, cardId?: string | null) {
    const { door, id } = await this.facebookPost(org, postId, cardId);
    const text = this.words(message, "missing_input");
    const res = await post(`${door.host}/${id}`, { message: text, access_token: door.token });
    if (!res.ok) throw this.refusal(res, "facebook");
    // The one written here says the same as the one people see.
    await this.db.posts.updateMany({ where: { organization_id: org, release_id: id, deleted_at: null }, data: { content: text } });
    return { status: "ok", post_id: id };
  }

  async deletePost(org: string, postId: string, cardId?: string | null) {
    const { door, id } = await this.facebookPost(org, postId, cardId);
    await this.drop(door, id);
    return { status: "ok", post_id: id };
  }

  async like(org: string, commentId: string, cardId?: string | null) {
    const id = this.id(commentId, "missing_comment_id", "Choose a comment first.");
    const door = await this.need(org, kindOf(id), cardId);
    const res = await post(`${door.host}/${id}/likes`, { access_token: door.token });
    if (!res.ok && door.platform === "instagram") {
      throw refuse("IG_LIKE_UNSUPPORTED", "Instagram’s API has no endpoint for liking a comment — Meta only allows replying, hiding and deleting. Like it in the Instagram app instead.");
    }
    if (!res.ok) throw this.refusal(res, door.platform);
    return { status: "ok", comment_id: id };
  }

  async hide(org: string, commentId: string, hidden: boolean, postId?: string | null, cardId?: string | null) {
    const id = this.id(commentId, "missing_comment_id", "Choose a comment first.");
    const door = await this.need(org, kindOf(id), cardId);
    const res = await post(`${door.host}/${id}`, { [door.platform === "facebook" ? "is_hidden" : "hide"]: String(hidden), access_token: door.token });
    if (!res.ok || res.json.success === false) throw this.refusal(res, door.platform);
    const post_id = postId && ID.test(postId) ? postId : null;
    const key = { organization_id: org, platform: door.platform, comment_id: id };
    await this.db.comment_records.upsert({ where: { organization_id_platform_comment_id: key }, create: { ...key, post_id, hidden }, update: { hidden, ...(post_id ? { post_id } : {}) } });
    return { status: "ok", comment_id: id, hidden };
  }

  async deleteComment(org: string, commentId: string, cardId?: string | null) {
    const id = this.id(commentId, "missing_comment_id", "Choose a comment first.");
    const door = await this.need(org, kindOf(id), cardId);
    await this.drop(door, id);
    await this.db.comment_records.deleteMany({ where: { organization_id: org, platform: door.platform, comment_id: id } });
    return { status: "ok", comment_id: id };
  }

  /* ── The way in ─────────────────────────────────────────────────────── */

  private async drop(door: Door, id: string): Promise<void> {
    const res = await call(`${door.host}/${id}?access_token=${encodeURIComponent(door.token)}`, { method: "DELETE" });
    if (!res.ok || res.json.success === false) throw this.refusal(res, door.platform);
  }

  private async facebookPost(org: string, postId: string, cardId?: string | null) {
    const id = this.id(postId, "missing_post_id", "Choose a post first.");
    return { id, door: await this.need(org, "facebook", cardId) };
  }

  private id(value: string, code: string, message: string): string {
    const id = value.trim();
    if (!ID.test(id)) throw refuse(code, message);
    return id;
  }

  private words(message: string, code = "missing_message"): string {
    const text = message.trim();
    if (!text) throw refuse(code, "Write something first.");
    return text;
  }

  /** The account that was picked when it belongs to this network, else the first one. */
  private async card(org: string, platform: string, cardId?: string | null): Promise<Connection | null> {
    const fit = (await this.channels.cards(org)).filter((c) => platformOf(c.identifier) === platform);
    const card = fit.find((c) => c.id === cardId) ?? fit[0];
    if (!card) return null;
    const open = this.store.open(card);
    // The keys of X live two hours.
    if (platform !== "x" || !open.token_expiration || open.token_expiration > new Date(Date.now() + 60_000)) return open;
    return this.registry.get(open.identifier).refreshToken(open).catch(() => open);
  }

  private async door(org: string, platform: Meta, cardId?: string | null): Promise<Door | null> {
    const card = await this.card(org, platform, cardId);
    return card && this.open(card);
  }

  private async need(org: string, platform: Meta, cardId?: string | null): Promise<Door> {
    const door = await this.door(org, platform, cardId);
    if (!door) throw refuse("MISSING_EXTERNAL_CREDS", `Connect ${NAMES[platform]} in Integrations first.`, { platform });
    return door;
  }

  /** Whose page this account writes for. */
  identity(card: Connection): Identity | null {
    return this.open(card)?.page ?? null;
  }

  private open(card: Connection): Door | null {
    const settings = (card.additional_settings ?? {}) as Json;
    if (platformOf(card.identifier) === "facebook") {
      const page = selectedPage(settings);
      if (!page?.access_token) return null;
      const id = String(page.id);
      return { card, platform: "facebook", host: facebookGraph(), id, token: page.access_token, self: new Set([id]), page: { id, name: page.name ?? card.name, picture: pagePicture(page) } };
    }
    if (!card.access_token) return null;
    const id = card.provider_identifier;
    const others = Array.isArray(settings.alt_ids) ? settings.alt_ids.map(String) : [];
    return {
      card, platform: "instagram", host: settings.login === "facebook" ? facebookGraph() : "https://graph.instagram.com/v22.0", id, token: card.access_token,
      self: new Set([id, ...others, ...(card.username ? [card.username.replace(/^@/, "")] : [])]), page: { id, name: card.username?.replace(/^@/, "") ?? card.name, picture: card.profile_picture },
    };
  }

  /** What the owner allowed when they connected. Instagram asks for comments at the login itself. */
  private async rights(door: Door): Promise<{ canModerate: boolean; canReadNames?: boolean }> {
    if (door.platform === "instagram") return { canModerate: true, canReadNames: true };
    const key = `page-rights:${door.card.id}:${door.id}`;
    let scopes = await this.cache.get<string[]>(key);
    if (!scopes) {
      const token = await debugToken({ id: env("FACEBOOK_APP_ID"), secret: env("FACEBOOK_APP_SECRET") }, door.token).catch(() => null);
      if (!Array.isArray(token?.scopes)) return { canModerate: false };
      scopes = token.scopes.map(String);
      // Short, so that connecting again is noticed soon.
      await this.cache.put(key, scopes, 300);
    }
    return { canModerate: scopes.includes("pages_manage_engagement"), canReadNames: scopes.includes("pages_read_user_content") };
  }

  private refusal(res: GraphResponse, platform: string) {
    const message = String(res.json.error?.message ?? "");
    this.log.warn(`${platform} answered ${res.status}: ${scrub(cut(message, 300))}`);
    if (platform === "facebook" && (Number(res.json.error?.code) === 200 || /sufficient permission|permissions error/i.test(message))) {
      return refuse("NEEDS_ENGAGEMENT_PERMISSION", "Facebook needs the “Manage engagement” permission (pages_manage_engagement) for this. Reconnect Facebook in Integrations and allow it.");
    }
    return refuse("meta_error", `${NAMES[platform]} refused: ${cut(scrub(message), 300) || `HTTP ${res.status}`}`, { platform });
  }
}

function fbPost(p: Json): FeedPost {
  return {
    id: String(p.id), text: String(p.message ?? ""), imageUrl: said(p.full_picture), permalink: said(p.permalink_url), createdAt: said(p.created_time), likeCount: num(p.likes?.summary?.total_count), commentCount: num(p.comments?.summary?.total_count),
    shareCount: num(p.shares?.count),
  };
}

function igPost(p: Json): FeedPost {
  return {
    id: String(p.id), text: String(p.caption ?? ""), imageUrl: said(p.media_type === "VIDEO" ? p.thumbnail_url : p.media_url), mediaType: String(p.media_type ?? ""), permalink: said(p.permalink), createdAt: said(p.timestamp),
    likeCount: num(p.like_count), commentCount: num(p.comments_count), shareCount: 0,
  };
}

function comment(c: Json, door: Door): Comment {
  const handle = said(c.username) ?? said(c.from?.username);
  const author = said(c.from?.name) ?? handle;
  const authorId = c.from?.id ? String(c.from.id) : null;
  const inside = rowsIn(c.comments) ?? rowsIn(c.replies) ?? [];
  return {
    id: String(c.id), text: String(c.message ?? c.text ?? ""), author, authorId, authorPicture: said(c.from?.picture?.data?.url), createdAt: said(c.created_time) ?? said(c.timestamp), likeCount: num(c.like_count),
    fromPage: (authorId !== null && door.self.has(authorId)) || (handle !== null && door.self.has(handle)), parentId: said(c.parent_id), hidden: c.hidden === true, replies: inside.map((r) => ({ ...comment(r, door), parentId: String(c.id) })),
  };
}

const rowsIn = (edge: Json | undefined): Json[] | null => (Array.isArray(edge?.data) ? (edge.data as Json[]) : null);
