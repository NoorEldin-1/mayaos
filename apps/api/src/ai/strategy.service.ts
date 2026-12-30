import { Injectable, Logger } from "@nestjs/common";
import type { marketing_strategies, Prisma, strategy_runs } from "@prisma/client";
import { aiScope } from "../common/ai-scope";
import { cuid } from "../common/crypto";
import { Db } from "../common/db";
import { eachOf } from "../common/each";
import { Cache } from "../common/redis";
import { Licenses } from "../licensing/licenses.service";
import { BrandService } from "../marketing/content/brand.service";
import { withLogo } from "../marketing/content/overlay";
import { MediaService } from "../media/media.service";
import { PublishQueue } from "../posts/publish.queue";
import { NotificationService } from "../workspace/notifications";
import { AiService, VIDEO_SECONDS, VIDEO_TIERS } from "./ai.service";

/** These cannot publish text alone. */
export const NEEDS_MEDIA = ["tiktok", "instagram", "youtube"];
const VIDEO_FIRST = ["youtube", "tiktok", "instagram"];
const IMAGE_FIRST = ["tiktok", "instagram"];
const DAY = 86_400_000;

export interface DraftMediaJob {
  postId: string;
  prompt: string;
  /** Autopilot posts that need media are scheduled once they have it. */
  schedule: boolean;
  video?: { seconds: number; quality: string };
}
type RunType = "plan" | "review";
interface Draft {
  id: string;
  channel: string;
  content: string;
  prompt: string;
}

/** Everything here runs in the worker, except starting a run. */
@Injectable()
export class StrategyService {
  constructor(
    private readonly db: Db,
    private readonly ai: AiService,
    private readonly media: MediaService,
    private readonly queue: PublishQueue,
    private readonly notifications: NotificationService,
    private readonly brand: BrandService,
    private readonly cache: Cache,
    private readonly licenses: Licenses,
  ) {}

  async start(type: RunType, strategy: marketing_strategies, userId: string | null): Promise<strategy_runs> {
    const run = await this.db.strategy_runs.create({ data: { organization_id: strategy.organization_id, marketing_strategy_id: strategy.id, user_id: userId, type } });
    // A plan creates posts, so it is never repeated on its own.
    await this.queue.queue.add(`strategy-${type}`, { id: run.id }, { attempts: type === "plan" ? 1 : 2 });
    return run;
  }

  /** Each strategy once a week, whoever asks twice: a plan costs money and makes posts. */
  async startWeekly(now = new Date()): Promise<void> {
    if (!this.ai.isEnabled()) return;
    const rows = await this.db.marketing_strategies.findMany({ where: { status: "active" } });
    const open = new Set(await this.licenses.opened(rows, "marketing"));
    await eachOf(rows.filter((s) => open.has(s.organization_id) && list(s.channels).length), new Logger("strategy"), (s) => s.id, async (strategy) => {
      if (!(await this.cache.add(`strategy-weekly:${strategy.id}:${now.toISOString().slice(0, 10)}`, 1, 3 * 86_400))) return;
      await this.start("review", strategy, null);
      await this.start("plan", strategy, null);
    });
  }

  async execute(runId: string): Promise<void> {
    const run = await this.db.strategy_runs.findUnique({ where: { id: runId } });
    if (run?.status !== "processing") return;
    const strategy = await this.db.marketing_strategies.findUnique({ where: { id: run.marketing_strategy_id } });
    if (!strategy) throw new Error("Strategy not found.");
    const done = await aiScope.run({ organizationId: run.organization_id, userId: run.user_id, feature: "content" }, () => (run.type === "plan" ? this.plan(strategy, run.id) : this.review(strategy, run.id)));
    await this.tell(run, run.type === "plan" ? "strategy_plan_ready" : "strategy_review_ready", done.summary!);
  }

  async runFailed(runId: string, reason: string): Promise<void> {
    const run = await this.db.strategy_runs.update({ where: { id: runId }, data: { status: "failed", error: reason } });
    if (run.type === "plan") await this.tell(run, "strategy_plan_failed", "Content plan generation failed. Please try again.");
  }

  private async plan(strategy: marketing_strategies, runId: string): Promise<strategy_runs> {
    const channels = list(strategy.channels);
    const cards = await this.db.integrations.findMany({ where: { organization_id: strategy.organization_id, disabled: false, identifier: { in: channels } }, orderBy: { created_at: "asc" } });
    if (!cards.length) throw new Error("No connected channels match this strategy. Connect a channel and select it in the strategy first.");
    const { brand_name, brand_voice, audience, goals, pillars } = strategy;
    const connected = [...new Set(cards.map((c) => c.identifier))];
    const items = await this.ai.contentPlan({ brand_name, brand_voice, audience, goals, pillars }, connected, Math.max(1, strategy.weekly_cadence));
    const auto = strategy.autopilot === "auto";

    const drafts: Draft[] = [];
    const rows: Prisma.postsCreateManyInput[] = [];
    for (const item of items) {
      const draft = { id: cuid(), channel: item.channel, content: String(item.content ?? ""), prompt: String(item.image_prompt ?? "").trim() };
      drafts.push(draft);
      rows.push({
        id: draft.id, organization_id: strategy.organization_id, strategy_id: strategy.id, source: "agent", content: draft.content,
        integration_id: cards.find((c) => c.identifier === item.channel)!.id,
        published_at: publishTime(item.day_offset, item.time),
        state: auto && !NEEDS_MEDIA.includes(item.channel) ? "QUEUE" : "DRAFT",
      });
    }
    const summary = `Drafted ${drafts.length} post(s) across ${cards.length} channel(s). ${auto ? "Autopilot scheduled them automatically." : "Review and approve them in your calendar."}`;
    const [, run] = await this.db.$transaction([
      this.db.posts.createMany({ data: rows }),
      this.db.strategy_runs.update({ where: { id: runId }, data: { status: "done", posts_created: drafts.length, summary, data: { post_ids: drafts.map((d) => d.id), autopilot: auto } } }),
    ]);
    await this.queueMedia(strategy, drafts, auto);
    return run;
  }

  /** Videos first, then images for posts without one. A post that ends up without the media it needs stays a draft. */
  private async queueMedia(strategy: marketing_strategies, drafts: Draft[], auto: boolean): Promise<void> {
    const video = { seconds: VIDEO_SECONDS.includes(strategy.video_seconds) ? strategy.video_seconds : 8, quality: strategy.video_quality };
    const videos = byPriority(drafts, VIDEO_FIRST).slice(0, strategy.video_enabled ? strategy.video_count : 0);
    const rest = drafts.filter((d) => !videos.includes(d) && d.channel !== "youtube");
    const images = byPriority(rest, IMAGE_FIRST).slice(0, strategy.image_enabled ? (strategy.image_count ?? drafts.length) : 0);
    const job = (d: Draft, fallback: string): DraftMediaJob => ({ postId: d.id, prompt: d.prompt || described(fallback, d.content), schedule: auto && NEEDS_MEDIA.includes(d.channel) });
    for (const d of videos) await this.queue.queue.add("draft-media", { ...job(d, "A short, dynamic vertical social media video"), video }, { attempts: 2, backoff: { type: "fixed", delay: 30_000 } });
    for (const d of images) await this.queue.queue.add("draft-media", job(d, "A clean, modern, eye-catching social media graphic"), { attempts: 3, backoff: { type: "fixed", delay: 20_000 } });
  }

  async attachMedia({ postId, prompt, schedule, video }: DraftMediaJob): Promise<void> {
    const post = await this.db.posts.findFirst({ where: { id: postId } });
    if (!post) return;
    if (!hasMedia(post)) {
      const bytes = await aiScope.run({ organizationId: post.organization_id, userId: null, feature: "content" }, () =>
        video ? this.ai.video(prompt, video.seconds, VIDEO_TIERS[video.quality] ?? VIDEO_TIERS["720p"]) : this.ai.image(prompt),
      );
      const item = await this.media.store(post.organization_id, video ? "ai-video.mp4" : "ai-image.png", video ? bytes : (await withLogo(bytes, await this.brand.logo(post.organization_id))).bytes);
      await this.db.posts.update({ where: { id: postId }, data: { image: [{ id: item.id, url: this.media.url(item), ...(video ? { path: item.path, is_video: true } : {}) }] } });
    }
    // Only a post that is still a draft: someone may have changed or approved it meanwhile.
    if (schedule) await this.db.posts.updateMany({ where: { id: postId, state: "DRAFT", deleted_at: null }, data: { state: "QUEUE" } });
  }

  async makeImage(jobId: string): Promise<void> {
    const job = await this.db.ai_image_jobs.findUnique({ where: { id: jobId } });
    if (job?.status !== "processing") return;
    const bytes = await aiScope.run({ organizationId: job.organization_id, userId: job.user_id, feature: "content" }, () => this.ai.image(job.prompt));
    const item = await this.media.store(job.organization_id, "ai-image.png", bytes);
    await this.db.ai_image_jobs.update({ where: { id: jobId }, data: { status: "done", media_id: item.id } });
    const user = await this.db.users.findFirst({ where: { id: job.user_id } });
    if (user) await this.notifications.notify(user, job.organization_id, "image_ready", "Your AI image is ready.", this.media.url(item), { job_id: jobId, media_id: item.id });
  }

  async imageFailed(jobId: string, reason: string): Promise<void> {
    const job = await this.db.ai_image_jobs.update({ where: { id: jobId }, data: { status: "failed", error: reason } });
    const user = await this.db.users.findFirst({ where: { id: job.user_id } });
    if (user) await this.notifications.notify(user, job.organization_id, "image_failed", "AI image generation failed. Please try again.", undefined, { job_id: jobId });
  }

  private async review(strategy: marketing_strategies, runId: string): Promise<strategy_runs> {
    const posts = await this.db.posts.findMany({
      where: { organization_id: strategy.organization_id, source: "agent", state: "PUBLISHED", metric: { isNot: null } },
      include: { metric: true, integration: { select: { identifier: true } } }, orderBy: { published_at: "desc" }, take: 60,
    });
    if (!posts.length) {
      const summary = "No performance data yet. Once posts are published and metrics are collected, run a review to get insights.";
      return this.db.strategy_runs.update({ where: { id: runId }, data: { status: "done", summary, data: { recommendations: [] } } });
    }
    const rows = posts.map(({ metric, integration, published_at, content }) => ({
      channel: integration?.identifier, when: published_at?.toISOString().slice(0, 16), reach: metric!.reach, likes: metric!.likes,
      comments: metric!.comments, shares: metric!.shares, clicks: metric!.clicks, excerpt: (content ?? "").slice(0, 80),
    }));
    const insights = await this.ai.reviewPerformance({ brand: strategy.brand_name, goals: strategy.goals, pillars: strategy.pillars }, rows);
    return this.db.strategy_runs.update({ where: { id: runId }, data: { status: "done", summary: insights.summary, data: { ...insights, posts_analyzed: posts.length } } });
  }

  private async tell(run: strategy_runs, type: string, text: string): Promise<void> {
    const user = run.user_id && (await this.db.users.findFirst({ where: { id: run.user_id } }));
    if (user) await this.notifications.notify(user, run.organization_id, type, text, "/strategy", { run_id: run.id });
  }
}

export const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
export const hasMedia = (post: { image: unknown }): boolean => Array.isArray(post.image) && post.image.length > 0;

function byPriority(drafts: Draft[], first: string[]): Draft[] {
  const rank = (d: Draft) => (first.includes(d.channel) ? first.indexOf(d.channel) : first.length);
  return [...drafts].sort((a, b) => rank(a) - rank(b));
}

function described(what: string, content: string): string {
  const excerpt = content.replace(/\s+/g, " ").trim().slice(0, 180);
  return excerpt ? `${what} illustrating: ${excerpt}` : `${what} for a brand post.`;
}

function publishTime(dayOffset: unknown, time: unknown): Date {
  const days = Math.min(Math.max(Math.trunc(Number(dayOffset ?? 1)) || 0, 0), 30);
  const at = new Date(Date.now() + days * DAY);
  const [hours, minutes] = /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(time)) ? String(time).split(":").map(Number) : [10, 0];
  at.setUTCHours(hours, minutes, 0, 0);
  return at;
}
