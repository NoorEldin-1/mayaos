import { Injectable } from "@nestjs/common";
import type { posts, Prisma } from "@prisma/client";
import { refuse } from "../../business/actions/registry";
import { cuid } from "../../common/crypto";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { MediaService } from "../../media/media.service";
import { Publisher } from "../../posts/publisher.service";
import { Channels } from "./channels.service";
import { ContentJobs } from "./jobs.service";
import { cleanHashtags, NEEDS_MEDIA, platformOf, PLATFORMS, POST_TYPES, PUBLISHABLE } from "./platforms";
import { type Ask, ContentWriter, lineage, type Who } from "./writer.service";

export interface PostInput {
  caption?: string | null; platform?: string | null; post_type?: string | null; topic?: string | null; cta?: string | null; hashtags?: unknown; variations?: string[] | null;
  media_id?: string | null; media_ids?: string[] | null; integration_id?: string | null;
}
const PICTURE = ["jpg", "jpeg", "png", "gif", "webp"];
const VIDEO = ["mp4", "mov", "avi"];
const among = (list: readonly string[], value: string | null | undefined): string | null => { const v = (value ?? "").trim().toLowerCase(); return list.includes(v) ? v : null; };
const title = (platform: string): string => ({ x: "X", tiktok: "TikTok", linkedin: "LinkedIn", youtube: "YouTube" })[platform] ?? platform.charAt(0).toUpperCase() + platform.slice(1);

/** The posts themselves: written by hand or by the AI, changed until they are live, then planned or published. */
@Injectable()
export class ContentPosts {
  constructor(private readonly db: Db, private readonly channels: Channels, private readonly writer: ContentWriter, private readonly jobs: ContentJobs, private readonly media: MediaService, private readonly publisher: Publisher) {}

  /** Words by the AI, kept as a draft unless the caller only wants to see them. */
  async generate(who: Who, ask: Ask & { post_type?: string | null; persist?: boolean | null }) {
    const copy = await this.writer.copy(who, ask);
    const { topic, stripped: _s, shape: _h, regenerated: _r, limit_applied, ...shown } = copy;
    if (ask.persist === false || !copy.caption) return { ...shown, limit_applied, post_id: null };
    const post = await this.db.posts.create({
      data: {
        ...(await this.jobs.base(who.org, copy.platform, topic)), post_type: among(POST_TYPES, ask.post_type) ?? "post", content: copy.caption, hashtags: copy.hashtags, cta: copy.cta, variations: [copy.variation2, copy.variation3].filter((v): v is string => v !== null), pillar_id: copy.pillar_id,
        prompt_id: copy.prompt_id, prompt_version: copy.prompt_version, lineage: lineage(copy, null, await this.jobs.version(who.org)),
      },
    });
    return { ...shown, limit_applied, post_id: post.id };
  }

  async create(who: Who, input: PostInput) {
    const caption = input.caption?.trim() ?? "";
    if (!caption) throw refuse("MISSING_CAPTION", "Write the text of the post.");
    const image = await this.files(who.org, this.wanted(input) ?? []);
    const platform = among(PLATFORMS, input.platform) ?? "instagram";
    const post = await this.db.posts.create({
      data: {
        id: cuid(), organization_id: who.org, platform, integration_id: await this.channels.cardFor(who.org, platform, input.integration_id), post_type: among(POST_TYPES, input.post_type) ?? "post", content: cut(caption, 5000), topic: cut(input.topic?.trim() ?? "", 250) || null,
        cta: cut(input.cta?.trim() ?? "", 255) || null, hashtags: cleanHashtags(input.hashtags), ...(image.length ? { image } : {}),
      },
    });
    return { status: "ok", post_id: post.id };
  }

  /** What is live cannot be changed here; everything else can, so that a failed post can be mended and sent again. */
  async update(who: Who, id: string, input: PostInput) {
    const post = await this.own(who.org, id);
    if (post.state === "PUBLISHED") throw refuse("POST_LOCKED", "This post is live already and cannot be changed here.", { post_status: post.state });
    const data: Prisma.postsUncheckedUpdateManyInput = {};
    const platform = among(PLATFORMS, input.platform);
    if (platform || input.integration_id) {
      const target = platform ?? post.platform ?? "instagram";
      Object.assign(data, { platform: target, integration_id: await this.channels.cardFor(who.org, target, input.integration_id ?? post.integration_id) });
    }
    const type = among(POST_TYPES, input.post_type);
    if (type) data.post_type = type;
    if (input.caption !== undefined) data.content = cut(input.caption?.trim() ?? "", 5000);
    if (input.cta !== undefined) data.cta = cut(input.cta?.trim() ?? "", 255) || null;
    if (input.topic !== undefined) data.topic = cut(input.topic?.trim() ?? "", 250) || null;
    if (input.hashtags !== undefined) data.hashtags = cleanHashtags(input.hashtags);
    if (input.variations !== undefined) data.variations = (input.variations ?? []).map((v) => cut(v, 5000));
    const wanted = this.wanted(input);
    if (wanted) data.image = await this.files(who.org, wanted);
    if (!Object.keys(data).length) throw refuse("NOTHING_TO_UPDATE", "There is nothing to change.");
    const { count } = await this.db.posts.updateMany({ where: { id: post.id, state: { not: "PUBLISHED" } }, data });
    if (!count) throw refuse("POST_LOCKED", "This post is live already and cannot be changed here.", { post_status: "PUBLISHED" });
    return { status: "ok", post_id: post.id };
  }

  async remove(who: Who, id: string) {
    const post = await this.own(who.org, id);
    await this.db.posts.update({ where: { id: post.id }, data: { deleted_at: new Date() } });
    return { status: "ok", post_id: post.id };
  }

  async schedule(who: Who, id: string, at: Date) {
    const post = await this.own(who.org, id);
    if (post.state === "PUBLISHED") throw refuse("POST_LOCKED", "This post is live already and cannot be changed here.", { post_status: post.state });
    const integration_id = await this.sendable(who.org, post, post.platform ?? (await this.platformOfCard(post)));
    await this.db.posts.updateMany({ where: { id: post.id, state: { not: "PUBLISHED" } }, data: { integration_id, state: "QUEUE", published_at: at, error: null } });
    return { status: "ok", post_id: post.id, scheduled_at: at.toISOString() };
  }

  /** Goes out now, to the channel it was written for or to the one that was picked. */
  async publish(who: Who, id: string, target?: string | null) {
    const post = await this.own(who.org, id);
    if (post.state === "PUBLISHED") throw refuse("POST_LOCKED", "This post is live already and cannot be changed here.", { post_status: post.state });
    const own = post.platform ?? (await this.platformOfCard(post));
    const platform = among(PUBLISHABLE, target) ?? own;
    if (!(PUBLISHABLE as readonly string[]).includes(platform)) throw refuse("UNSUPPORTED_PLATFORM", `Posts cannot be published to ${title(platform)} from here yet.`, { platform });
    const integration_id = await this.sendable(who.org, post, platform);
    const { count } = await this.db.posts.updateMany({ where: { id: post.id, state: post.state }, data: { platform, integration_id, state: "QUEUE", published_at: new Date(), error: null } });
    if (count) await this.publisher.publish(post.id).catch(() => undefined);
    const now = await this.own(who.org, post.id);
    if (now.state === "ERROR") throw refuse("PUBLISH_FAILED", now.error ?? "The network did not accept the post.", { post_id: post.id, error: now.error });
    if (now.state !== "PUBLISHED") throw refuse("PUBLISH_BUSY", "This post is being published already.", { post_id: post.id });
    return { status: "ok", post_id: post.id, external_post_id: now.release_id, url: now.release_url };
  }

  /* ── Checks ─────────────────────────────────────────────────────────── */

  private async sendable(org: string, post: posts, platform: string): Promise<string> {
    const card = await this.channels.cardFor(org, platform, post.integration_id);
    if (!card) throw refuse("MISSING_EXTERNAL_CREDS", `Connect ${title(platform)} in Integrations first. The draft is kept.`, { post_id: post.id, platform });
    if (NEEDS_MEDIA.includes(platform) && !(Array.isArray(post.image) && post.image.length)) throw refuse("REQUIRES_MEDIA", `${title(platform)} needs a picture or a video. Add one first.`, { post_id: post.id, platform });
    return card;
  }

  private async own(org: string, id: string): Promise<posts> {
    const post = await this.db.posts.findFirst({ where: { id, organization_id: org } });
    if (!post) throw refuse("POST_NOT_FOUND", "This post no longer exists.");
    return post;
  }

  /** Posts of the older composer only know their account. */
  private async platformOfCard(post: posts): Promise<string> {
    const card = post.integration_id && (await this.db.integrations.findFirst({ where: { id: post.integration_id, organization_id: post.organization_id }, select: { identifier: true } }));
    return card ? (platformOf(card.identifier) ?? card.identifier) : "instagram";
  }

  /** Null when nothing was said about files; an empty list takes them away. */
  private wanted(input: PostInput): string[] | null {
    if (input.media_ids) return input.media_ids;
    return input.media_id === undefined ? null : input.media_id?.trim() ? [input.media_id.trim()] : [];
  }

  /** Files are named by their id in the library, never by an address. */
  private async files(org: string, ids: string[]) {
    const rows = new Map((await this.db.media.findMany({ where: { id: { in: ids }, organization_id: org, ext: { in: [...PICTURE, ...VIDEO] } } })).map((m) => [m.id, m]));
    if (ids.some((id) => !rows.has(id))) throw refuse("MEDIA_NOT_FOUND", "This file is not in your media library.");
    return ids.map((id) => { const m = rows.get(id)!; return { id, url: this.media.url(m), ...(VIDEO.includes(m.ext ?? "") ? { path: m.path, is_video: true } : {}) }; });
  }
}
