import { Body, Controller, Get, Header, HttpCode, Param, Post } from "@nestjs/common";
import type { organizations, Prisma, users } from "@prisma/client";
import { z } from "zod";
import { Org, User } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { Cache } from "../common/redis";
import { publicIntegration } from "../integrations/integrations.service";
import { appUrl } from "../mail/mail.service";
import { Publisher } from "../posts/publisher.service";
import { limitAi } from "./ai.controller";
import { hasMedia, list, StrategyService } from "./strategy.service";

const count = z.coerce.number().int().min(0);
const schema = z.object({
  brand_name: z.string().max(120).nullish(),
  brand_voice: z.string().max(1000).nullish(),
  audience: z.string().max(1000).nullish(),
  goals: z.array(z.string().max(200)).nullish(),
  pillars: z.array(z.string().max(120)).nullish(),
  channels: z.array(z.string().max(50)).nullish(),
  weekly_cadence: count.min(1).max(21).nullish(),
  autopilot: z.enum(["suggest", "auto"]).nullish(),
  image_enabled: z.boolean().nullish(),
  image_count: count.nullish(),
  video_enabled: z.boolean().nullish(),
  video_count: count.nullish(),
  video_seconds: z.coerce.number().refine((v) => [4, 8, 12].includes(v)).nullish(),
  video_quality: z.enum(["720p", "pro_1024p", "pro_1080p"]).nullish(),
});
/** Columns that may be emptied; the others keep their value when nothing is sent. */
const NULLABLE = ["brand_name", "brand_voice", "audience", "image_count"];
const MEDIA_MESSAGE: Record<string, string> = {
  tiktok: "Tiktok posts require an image or video. Add media to this draft before approving.",
  instagram: "Instagram posts require an image or video. Add media to this draft before approving.",
  youtube: "YouTube posts require a video. Attach a video to this draft before approving.",
};

@Controller("api/strategy")
export class StrategyController {
  constructor(private readonly db: Db, private readonly cache: Cache, private readonly strategies: StrategyService, private readonly publisher: Publisher) {}

  @Get()
  @Header("Content-Type", "application/json")
  async show(@Org() org: organizations) {
    // Wrapped by hand: Nest sends an empty body for null, the page expects JSON.
    return (await this.db.marketing_strategies.findUnique({ where: { organization_id: org.id } })) ?? "null";
  }

  @Post()
  async save(@Body() body: unknown, @Org() org: organizations) {
    const input = parse(schema, body);
    // One picture or video per post, so together they cannot exceed the number of posts.
    const total = (input.weekly_cadence ?? 4) * (input.channels?.length ?? 0);
    if (total > 0) {
      if (input.image_count != null) input.image_count = Math.min(input.image_count, total);
      if (input.video_count != null) input.video_count = Math.max(0, Math.min(input.video_count, total - (input.image_count ?? 0)));
    }
    const data = Object.fromEntries(Object.entries(input).filter(([k, v]) => v !== undefined && (v !== null || NULLABLE.includes(k)))) as Prisma.marketing_strategiesUpdateInput;
    return this.db.marketing_strategies.upsert({ where: { organization_id: org.id }, update: data, create: { ...(data as object), organization_id: org.id } });
  }

  @Post("plan")
  @HttpCode(202)
  async plan(@Org() org: organizations, @User() user: users) {
    const strategy = await this.strategy(org.id);
    if (!list(strategy.channels).length) throw new ApiError(422, "Select at least one channel in your strategy first.");
    await limitAi(this.cache, user.id);
    return started(await this.strategies.start("plan", strategy, user.id));
  }

  @Post("review")
  @HttpCode(202)
  async review(@Org() org: organizations, @User() user: users) {
    const strategy = await this.strategy(org.id);
    await limitAi(this.cache, user.id);
    return started(await this.strategies.start("review", strategy, user.id));
  }

  @Get("insights")
  @Header("Content-Type", "application/json")
  async insights(@Org() org: organizations) {
    return (await this.db.strategy_runs.findFirst({ where: { organization_id: org.id, type: "review", status: "done" }, orderBy: { created_at: "desc" } })) ?? "null";
  }

  @Get("runs")
  runs(@Org() org: organizations) {
    return this.db.strategy_runs.findMany({ where: { organization_id: org.id }, orderBy: { created_at: "desc" }, take: 20 });
  }

  @Get("runs/:id")
  async run(@Param("id") id: string, @Org() org: organizations) {
    return found(await this.db.strategy_runs.findFirst({ where: { id, organization_id: org.id } }));
  }

  @Get("drafts")
  async drafts(@Org() org: organizations) {
    const rows = await this.db.posts.findMany({ where: { organization_id: org.id, source: "agent", state: "DRAFT" }, include: { integration: true }, orderBy: { published_at: "asc" } });
    return rows.map(shape);
  }

  /** Schedules the draft; one whose time has passed goes out now. */
  @Post("posts/:id/approve")
  @HttpCode(200)
  async approve(@Param("id") id: string, @Org() org: organizations) {
    const post = await this.draft(id, org.id);
    const message = MEDIA_MESSAGE[post.integration?.identifier ?? ""];
    if (message && !hasMedia(post)) throw new ApiError(422, message);
    const now = new Date();
    const due = !post.published_at || post.published_at <= now;
    await this.db.posts.update({ where: { id }, data: { state: "QUEUE", ...(due ? { published_at: now } : {}) } });
    if (due) {
      try {
        await this.publisher.publish(id);
      } catch (e) {
        const failed = await this.draft(id, org.id);
        throw new ApiError(422, failed.error ?? (e as Error).message, { post: shape(failed) });
      }
    }
    return shape(await this.draft(id, org.id));
  }

  @Post("posts/:id/reject")
  @HttpCode(200)
  async reject(@Param("id") id: string, @Org() org: organizations) {
    await this.draft(id, org.id);
    await this.db.posts.update({ where: { id }, data: { deleted_at: new Date() } });
    return { deleted: true };
  }

  private async strategy(organizationId: string) {
    return found(await this.db.marketing_strategies.findUnique({ where: { organization_id: organizationId } }));
  }

  private async draft(id: string, organizationId: string) {
    return found(await this.db.posts.findFirst({ where: { id, organization_id: organizationId, source: "agent" }, include: { integration: true } }));
  }
}

const started = (run: { id: string; status: string }) => ({ status: run.status, run_id: run.id, status_url: appUrl(`/api/strategy/runs/${run.id}`) });

type Draft = Prisma.postsGetPayload<{ include: { integration: true } }>;
const shape = ({ integration, ...post }: Draft) => ({ ...post, integration: integration && !integration.deleted_at ? publicIntegration(integration) : null });
