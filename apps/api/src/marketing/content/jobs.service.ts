import { Injectable } from "@nestjs/common";
import type { marketing_jobs, Prisma } from "@prisma/client";
import { AiQuotaError } from "../../ai/failures";
import { refuse } from "../../business/actions/registry";
import { Events } from "../../business/events";
import { cuid } from "../../common/crypto";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { PublishQueue } from "../../posts/publish.queue";
import { Channels } from "./channels.service";
import { type Ask, ContentWriter, lineage, type Picture, type Slide, type Who } from "./writer.service";

export type JobKind = "image" | "carousel" | "batch";
type Item = { platform: string; topic: string; pillar_id: string | null; post_id?: string; ok?: boolean };
type Input = Ask & { style?: string | null; slide_count?: number | null; lighting?: string | null; color_palette?: string | null; composition?: string | null; post_id?: string | null; content_type?: string };
const MAX_ITEMS = 100;

/** Pictures take longer than a page may wait. The request writes the work down, the worker does it, and the screen asks how far it is. */
@Injectable()
export class ContentJobs {
  constructor(private readonly db: Db, private readonly writer: ContentWriter, private readonly channels: Channels, private readonly queue: PublishQueue, private readonly events: Events) {}

  /** `now` is for an automation: its next step needs the picture itself, and nobody is waiting at a screen. */
  async image(who: Who, input: Input, now = false) {
    const topic = this.topic(input);
    if (input.post_id) await this.editable(who.org, input.post_id);
    return this.start(who, "image", { ...input, topic }, 1, true, [], now);
  }

  async carousel(who: Who, input: Input, now = false) {
    return this.start(who, "carousel", { ...input, topic: this.topic(input) }, 1, true, [], now);
  }

  /** A list of topics, or one theme that is split into several. */
  async batch(who: Who, input: Input & { items?: unknown[] | null; count?: number | null; with_images?: boolean | null }) {
    const fallback = this.writer.platform(input.platform ?? (await this.channels.list(who.org))[0]);
    let raw: unknown[] = input.items ?? [];
    if (raw.length > MAX_ITEMS) throw refuse("TOO_MANY_ITEMS", "A batch can have 100 posts at most.", { max: MAX_ITEMS });
    if (!raw.length && input.topic?.trim()) raw = await this.writer.topics(who, input.topic.trim(), input.count ?? 7);
    const items = raw.flatMap((r): Item[] => {
      const row = (r && typeof r === "object" ? r : { topic: r }) as { platform?: unknown; topic?: unknown; pillar_id?: unknown };
      const topic = typeof row.topic === "string" || typeof row.topic === "number" ? cut(String(row.topic).trim(), 1000) : "";
      return topic ? [{ topic, platform: this.writer.platform(typeof row.platform === "string" ? row.platform : fallback), pillar_id: typeof row.pillar_id === "string" ? row.pillar_id : null }] : [];
    });
    if (!items.length) throw refuse("NO_ITEMS", "Write at least one topic.");
    const content_type = input.content_type === "carousels" ? "carousels" : "posts";
    return this.start(who, "batch", { style: input.style, slide_count: input.slide_count, goal: input.goal, content_type }, items.length, input.with_images === true || content_type === "carousels", items);
  }

  async status(org: string, id: string) {
    const job = await this.db.marketing_jobs.findFirst({ where: { id, organization_id: org } });
    if (!job) throw refuse("not_found", "This record no longer exists.");
    const posts = await this.db.posts.findMany({ where: { organization_id: org, ...(job.post_id ? { id: job.post_id } : { job_id: job.id }) }, orderBy: [{ created_at: "asc" }, { id: "asc" }], take: MAX_ITEMS });
    const { input: _i, items: _t, ...shown } = job;
    return { ...shown, posts: posts.map(({ settings: _s, ...p }) => p) };
  }

  recent(org: string) {
    return this.db.marketing_jobs.findMany({ where: { organization_id: org, kind: { in: ["image", "carousel", "batch"] } }, orderBy: { created_at: "desc" }, take: 5, omit: { input: true, items: true } });
  }

  /* ── In the worker ──────────────────────────────────────────────────── */

  async run(id: string): Promise<void> {
    const job = await this.db.marketing_jobs.findUnique({ where: { id } });
    if (job?.status !== "processing") return;
    const who: Who = { org: job.organization_id, user: job.user_id };
    try {
      if (job.kind === "image") await this.runImage(job, who);
      else if (job.kind === "carousel") await this.runCarousel(job, who);
      else await this.runBatch(job, who);
    } catch (e) {
      const quota = e instanceof AiQuotaError || (e as { getStatus?: () => number }).getStatus?.() === 403;
      // What was made before the money ran out stays.
      await this.close(job, "failed", quota ? "quota_reached" : ((e as { getResponse?: () => { reason_code?: string } }).getResponse?.().reason_code ?? cut((e as Error).message, 300)));
    }
  }

  /** The worker stopped in the middle and will not come back to it. */
  async lost(id: string, reason: string): Promise<void> {
    await this.db.marketing_jobs.updateMany({ where: { id, status: "processing" }, data: { status: "failed", error: cut(reason, 300), completed_at: new Date() } });
  }

  private async runImage(job: marketing_jobs, who: Who): Promise<void> {
    const input = job.input as Input;
    const made = await this.writer.picture(who, input);
    if (!made.picture) return this.close(job, "failed", made.ai_error);
    const version = await this.version(who.org);
    const image = [made.picture] as Prisma.InputJsonValue;
    const target = input.post_id && (await this.db.posts.findFirst({ where: { id: input.post_id, organization_id: who.org, state: { not: "PUBLISHED" } } }));
    if (target) {
      const kept = (target.lineage ?? {}) as Prisma.InputJsonObject;
      // Somebody may have published it meanwhile: a live post keeps the picture it went out with.
      await this.db.posts.updateMany({ where: { id: target.id, state: { not: "PUBLISHED" } }, data: { image, lineage: { ...kept, ...lineage(null, made, version) }, ...(target.prompt_id ? {} : { prompt_id: made.prompt_id, prompt_version: made.prompt_version }) } });
      return this.close(job, "completed", null, target.id, 1);
    }
    const post = await this.db.posts.create({
      data: {
        ...(await this.base(who.org, made.platform, made.topic, job.id)), post_type: "image", image, prompt_id: made.prompt_id, prompt_version: made.prompt_version, pillar_id: input.pillar_id ?? null, lineage: lineage(null, made, version),
      },
    });
    await this.close(job, "completed", null, post.id, 1);
  }

  private async runCarousel(job: marketing_jobs, who: Who): Promise<void> {
    const { id, slides, error } = await this.carouselPost(job, who, job.input as Input);
    await this.close(job, slides ? "completed" : "failed", slides ? null : (error ?? "empty_response"), id, slides ? 1 : 0);
  }

  private async runBatch(job: marketing_jobs, who: Who): Promise<void> {
    const input = job.input as Input;
    const items = job.items as unknown as Item[];
    for (const item of items) {
      // Done before the worker was started again: it was paid for once.
      if (item.ok !== undefined) continue;
      try {
        if (input.content_type === "carousels") {
          const made = await this.carouselPost(job, who, { ...input, ...item });
          Object.assign(item, { ok: made.slides > 0, ...(made.id ? { post_id: made.id } : {}) });
        } else Object.assign(item, await this.onePost(job, who, { ...input, ...item }));
      } catch (e) {
        // One topic the brand forbids does not stop the others; no more money does.
        if ((e as { getResponse?: () => { reason_code?: string } }).getResponse?.().reason_code !== "FORBIDDEN_TERM") throw e;
        item.ok = false;
      }
      await this.db.marketing_jobs.update({ where: { id: job.id }, data: { items: items as unknown as Prisma.InputJsonValue, produced: items.filter((i) => i.ok).length, failed: items.filter((i) => i.ok === false).length } });
    }
    const failed = items.filter((i) => i.ok === false).length;
    await this.close(job, !failed ? "completed" : failed === items.length ? "failed" : "partial", failed === items.length ? "empty_response" : null);
  }

  private async onePost(job: marketing_jobs, who: Who, ask: Ask): Promise<{ ok: boolean; post_id?: string }> {
    const copy = await this.writer.copy(who, ask);
    const made = job.with_images ? await this.writer.picture(who, ask) : null;
    if (!copy.caption && !made?.picture) return { ok: false };
    const post = await this.db.posts.create({
      data: {
        ...(await this.base(who.org, copy.platform, copy.topic, job.id)), post_type: job.with_images ? "image" : "post", content: copy.caption, hashtags: copy.hashtags, cta: copy.cta, variations: [copy.variation2, copy.variation3].filter((v): v is string => v !== null),
        ...(made?.picture ? { image: [made.picture] as Prisma.InputJsonValue } : {}), pillar_id: ask.pillar_id ?? null, prompt_id: copy.prompt_id, prompt_version: copy.prompt_version, lineage: lineage(copy, made, await this.version(who.org)),
      },
    });
    return { post_id: post.id, ok: Boolean(copy.caption) && (!job.with_images || Boolean(made?.picture)) };
  }

  private async carouselPost(job: marketing_jobs, who: Who, ask: Input): Promise<{ id: string | null; slides: number; error: string | null }> {
    const made = await this.writer.carousel(who, ask);
    if (!made.slides.length) return { id: null, slides: 0, error: made.ai_error };
    const post = await this.db.posts.create({
      data: {
        ...(await this.base(who.org, made.platform, made.topic, job.id)), post_type: "carousel", content: made.caption, hashtags: made.hashtags, slides: made.slides as unknown as Prisma.InputJsonValue, pillar_id: ask.pillar_id ?? null, prompt_id: made.prompt_id, prompt_version: made.prompt_version,
        lineage: lineage(null, { aspect_ratio: made.aspect_ratio, image_style: made.style }, await this.version(who.org)),
      },
    });
    await this.drawSlides(who, post.id, made);
    return { id: post.id, slides: made.slides.length, error: null };
  }

  /** Saved after each one, so that a stop in the middle keeps the pictures that were paid for. A slide without one stays as words. */
  async drawSlides(who: Who, postId: string, made: { slides: Slide[]; topic: string; look: string }): Promise<number> {
    const pictures: Picture[] = [];
    for (const slide of made.slides) {
      const picture = await this.writer.slidePicture(who, slide, made.topic, made.look);
      if (!picture) continue;
      pictures.push(picture);
      slide.image_url = picture.url;
      await this.db.posts.updateMany({ where: { id: postId, state: { not: "PUBLISHED" } }, data: { image: pictures as Prisma.InputJsonValue, slides: made.slides as unknown as Prisma.InputJsonValue } });
    }
    return pictures.length;
  }

  /* ── Small things ───────────────────────────────────────────────────── */

  async base(org: string, platform: string, topic: string, jobId: string | null = null) {
    return { id: cuid(), organization_id: org, source: "agent", platform, integration_id: await this.channels.cardFor(org, platform), topic: cut(topic, 250), job_id: jobId };
  }

  async version(org: string): Promise<number | null> {
    const version = (await this.writer.persona(org)).version;
    return typeof version === "number" ? version : null;
  }

  private topic(input: Input): string {
    const topic = input.topic?.trim() ?? "";
    if (!topic) throw refuse("MISSING_TOPIC", "Write what the post is about.");
    return topic;
  }

  private async editable(org: string, id: string): Promise<void> {
    const post = await this.db.posts.findFirst({ where: { id, organization_id: org }, select: { state: true } });
    if (!post) throw refuse("POST_NOT_FOUND", "This post no longer exists.");
    if (post.state === "PUBLISHED") throw refuse("POST_LOCKED", "This post is live already and cannot be changed here.");
  }

  private async start(who: Who, kind: JobKind, input: Input, count = 1, withImages = kind === "image", items: Item[] = [], now = false) {
    const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== null)) as Prisma.InputJsonObject;
    const job = await this.db.marketing_jobs.create({ data: { organization_id: who.org, user_id: who.user, kind, input: clean, items: items as unknown as Prisma.InputJsonValue, items_count: count, with_images: withImages } });
    if (now) return this.finished(who.org, job.id);
    // Never tried again by itself: every try costs money.
    await this.queue.slow.add("marketing-content", { id: job.id }, { attempts: 1 });
    return { status: "processing", job_id: job.id, kind, items_count: count, with_images: withImages, ...(kind === "batch" ? { content_type: input.content_type } : {}) };
  }

  private async finished(org: string, id: string) {
    await this.run(id);
    const { status, error, post_id, kind, posts } = await this.status(org, id);
    if (status === "failed") throw refuse(error === "quota_reached" ? "quota_reached" : "AI_FAILED", error === "quota_reached" ? "The AI budget of this workspace is used up." : "The AI could not make this. Please try again.", { error });
    const [post] = posts;
    const pictures = ((post?.image ?? []) as { url: string }[]).map((p) => p.url);
    return { status: "ok", job_id: id, kind, post_id, image_url: pictures[0] ?? null, image_urls: pictures, caption: post?.content || post?.topic || null };
  }

  private async close(job: marketing_jobs, status: string, error: string | null, postId: string | null = null, produced?: number): Promise<void> {
    const done = await this.db.marketing_jobs.updateMany({ where: { id: job.id, status: "processing" }, data: { status, error, completed_at: new Date(), ...(postId ? { post_id: postId } : {}), ...(produced === undefined ? {} : { produced, failed: 1 - produced }) } });
    if (!done.count || job.kind !== "batch" || !job.user_id) return;
    await this.events.tell(job.organization_id, job.user_id, status === "failed" ? "content_failed" : "content_ready", status === "failed" ? "Your batch of posts stopped before the end." : "Your batch of posts is ready.", "/marketing#content");
  }
}
