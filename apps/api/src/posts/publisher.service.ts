import { Injectable, Logger } from "@nestjs/common";
import type { posts } from "@prisma/client";
import { Db } from "../common/db";
import { Cache } from "../common/redis";
import { IntegrationsService } from "../integrations/integrations.service";
import type { Connection, PostData, Provider } from "../integrations/provider";
import { postMedia } from "../integrations/meta/graph";
import { Registry } from "../integrations/registry";
import { Licenses } from "../licensing/licenses.service";
import { MailService } from "../mail/mail.service";
import { fitsInstagram, IMAGE_MAX, squareJpeg } from "../marketing/content/overlay";
import { LIMITS, platformOf, withHashtags } from "../marketing/content/platforms";
import { localFile, MediaService } from "../media/media.service";
import { NotificationService } from "../workspace/notifications";
import { effectivePrefs } from "../workspace/prefs";
import { PublishQueue, VERIFY_MAX_CHECKS } from "./publish.queue";

const LOCK_SECONDS = 900;

@Injectable()
export class Publisher {
  private readonly log = new Logger("publisher");

  constructor(
    private readonly db: Db,
    private readonly cache: Cache,
    private readonly registry: Registry,
    private readonly integrations: IntegrationsService,
    private readonly notifications: NotificationService,
    private readonly mail: MailService,
    private readonly queue: PublishQueue,
    private readonly files: MediaService,
    private readonly licenses: Licenses,
  ) {}

  /** Publishes every due post. One failure never stops the others. */
  async publishDue(): Promise<number> {
    const due = await this.db.posts.findMany({ where: { state: "QUEUE", published_at: { lte: new Date() } }, orderBy: { published_at: "asc" }, select: { id: true } });
    for (const { id } of due) await this.publish(id).catch((e: Error) => this.log.warn(`Post ${id} failed: ${e.message}`));
    return due.length;
  }

  /** The lock and the QUEUE check together guarantee a post goes out once. */
  async publish(postId: string): Promise<void> {
    await this.cache.withLock(`publish-post:${postId}`, LOCK_SECONDS, () => this.publishOnce(postId));
  }

  private async publishOnce(postId: string): Promise<void> {
    const post = await this.db.posts.findUnique({ where: { id: postId }, include: { integration: true } });
    if (!post || post.state !== "QUEUE") return;
    // It waits in the queue until the workspace is open again.
    if (!(await this.licenses.working(post.organization_id))) return;
    const row = post.integration;
    if (!row) return;
    if (row.disabled || row.deleted_at) {
      await this.fail(post, row.identifier, row.name, "This account is disconnected or disabled.", { stage: "before publishing" });
      return;
    }
    let result;
    try {
      const provider = this.registry.get(row.identifier);
      const connection = await this.fresh(provider, this.integrations.open(row));
      result = await provider.publish(connection, {
        content: withHashtags(post.content, post.hashtags, LIMITS[platformOf(row.identifier) ?? ""]),
        post_id: post.id,
        media: await this.fitting(row.identifier, post),
        settings: { ...((post.settings ?? {}) as Record<string, unknown>), post_type: post.post_type },
      });
    } catch (e) {
      const error = e as Error;
      await this.fail(post, row.identifier, row.name, error.message, { trace: (error.stack ?? "").slice(0, 2000) });
      throw error;
    }
    // Outside the try: the post is live, so a later error must not mark it as failed.
    const saved = await this.db.posts.update({
      where: { id: post.id },
      data: { state: "PUBLISHED", error: null, release_id: result.id ?? undefined, release_url: result.url ?? undefined },
    });
    await this.announce(saved, row.name).catch((e: Error) => this.log.warn(`Notification failed: ${e.message}`));
    if (result.verify?.length) await this.queue.verify({ postId: post.id, publishIds: result.verify, check: 1 });
  }

  /** Instagram refuses pictures that are too tall or too wide; those of the library get a white frame. A story fills the screen, so it stays as it is. */
  private async fitting(identifier: string, post: posts): Promise<PostData["media"]> {
    const media = (post.image ?? []) as PostData["media"];
    if (identifier !== "instagram" || post.post_type === "story") return media;
    return Promise.all(media.map(async (m) => {
      const [item] = postMedia({ content: null, post_id: post.id, media: [m], settings: {} });
      const bytes = item && !item.isVideo && localFile(item.url) && (await this.files.read(item.url, IMAGE_MAX));
      if (!bytes || (await fitsInstagram(bytes).catch(() => true))) return m;
      const square = await squareJpeg(bytes);
      return square ? { ...m, url: this.files.url({ path: await this.files.keep(square, "jpg") }) } : m;
    }));
  }

  /** Follows up on networks that process a post after accepting it. */
  async verify({ postId, publishIds, check }: { postId: string; publishIds: string[]; check: number }): Promise<void> {
    const post = await this.db.posts.findUnique({ where: { id: postId }, include: { integration: true } });
    if (!post?.integration || post.state !== "PUBLISHED") return;
    const provider = this.registry.get(post.integration.identifier);
    if (!provider.publishStatus) return;
    const connection = await this.fresh(provider, this.integrations.open(post.integration));
    const pending: string[] = [];
    for (const id of publishIds) {
      const status = await provider.publishStatus(connection, id).catch((e: Error) => {
        this.log.warn(`Could not verify post ${postId}: ${e.message}`);
        return { state: "processing" as const, reason: undefined };
      });
      if (status.state === "failed") {
        const message = `${provider.name} rejected the post after accepting it: ${status.reason ?? "unknown reason"}`;
        await this.fail(post, provider.identifier, post.integration.name, message, { stage: "post-publish verification", check });
        return;
      }
      if (status.state === "processing") pending.push(id);
    }
    if (pending.length && check < VERIFY_MAX_CHECKS) await this.queue.verify({ postId, publishIds: pending, check: check + 1 });
  }

  private async fresh(provider: Provider, connection: Connection): Promise<Connection> {
    return connection.token_expiration && connection.token_expiration < new Date() ? provider.refreshToken(connection) : connection;
  }

  private async fail(post: posts, platform: string, account: string, message: string, body: object): Promise<void> {
    await this.db.$transaction([
      this.db.errors.create({ data: { message, platform, organization_id: post.organization_id, post_id: post.id, body } }),
      this.db.posts.update({ where: { id: post.id }, data: { state: "ERROR", error: message.slice(0, 1000) } }),
    ]);
    const owner = await this.owner(post.organization_id);
    if (!owner) return;
    const prefs = effectivePrefs(owner);
    if (prefs.email.post_failed) this.mail.later(this.mail.postFailed(owner.email, account, post.id, message));
    if (prefs.push.post_failed) {
      await this.notifications.notify(owner, post.organization_id, "post_failed", `Post to ${account} failed: ${message.slice(0, 120)}`, `/posts/${post.id}`, { post_id: post.id, error: message });
    }
  }

  private async announce(post: posts, account: string): Promise<void> {
    const owner = await this.owner(post.organization_id);
    if (!owner) return;
    const prefs = effectivePrefs(owner);
    if (prefs.email.post_published) this.mail.later(this.mail.postPublished(owner.email, account, post.content, post.release_url));
    if (prefs.push.post_published) {
      await this.notifications.notify(owner, post.organization_id, "post_published", `Your post on ${account} was published.`, post.release_url ?? undefined, { post_id: post.id });
    }
  }

  private async owner(organizationId: string) {
    const member = await this.db.user_organizations.findFirst({
      where: { organization_id: organizationId, role: "SUPERADMIN", disabled: false, user: { deleted_at: null } },
      orderBy: { created_at: "asc" },
      include: { user: true },
    });
    return member?.user ?? null;
  }
}
