import { Controller, Get, Param, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { organizations } from "@prisma/client";
import { AiSpine } from "../../ai/spine.service";
import { Ability, Org } from "../../auth/context";
import { Db } from "../../common/db";
import { DAY, isoDay, momentIn, settingsOf, zonedDay } from "../../business/support";
import { cut, invalid } from "../../common/http";
import { LOGO_BYTES, MediaService } from "../../media/media.service";
import { BrandService } from "./brand.service";
import { Channels } from "./channels.service";
import { libraryOf } from "./plan";
import { ContentPlans, complete } from "./plans.service";
import { ContentWriter } from "./writer.service";
import { ContentJobs } from "./jobs.service";
import { LIMITS, NEEDS_MEDIA, platformOf } from "./platforms";

@Controller("api/marketing")
export class ContentController {
  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly brand: BrandService, private readonly channels: Channels, private readonly jobs: ContentJobs, private readonly media: MediaService, private readonly plans: ContentPlans, private readonly writer: ContentWriter) {}

  /** Everything the writing screen needs to open. */
  @Get("compose")
  async compose(@Org() org: organizations) {
    const [ready, brand, accounts, recent, jobs, library] = await Promise.all([
      this.ai.ready(), this.brand.of(org.id), this.channels.shown(org.id),
      this.db.posts.findMany({ where: { organization_id: org.id, state: "PUBLISHED" }, orderBy: { published_at: { sort: "desc", nulls: "last" } }, take: 4, select: { id: true, topic: true, content: true, platform: true, post_type: true, published_at: true, release_url: true, metric: { select: { reach: true, classification: true } }, integration: { select: { identifier: true } } } }),
      this.jobs.recent(org.id), this.db.workspace_prompts.findFirst({ where: { organization_id: org.id, is_active: true }, select: { version: true, content_pillars: true } }),
    ]);
    const pillars = (Array.isArray(library?.content_pillars) ? library.content_pillars : []).flatMap((p) => (p && typeof p === "object" && !Array.isArray(p) && (p.id || p.name) ? [{ id: String(p.id ?? p.name), name: String(p.name ?? p.id) }] : []));
    return { ai_ready: ready, library_version: library?.version ?? null, pillars, brand, accounts, connected: [...new Set(accounts.map((a) => a.platform))], limits: LIMITS, needs_media: NEEDS_MEDIA, recent, jobs };
  }

  /** The planning screen: the plans, what comes in the next thirty days, and what the brand's library holds. */
  @Get("planning")
  async planning(@Org() org: organizations) {
    const { timezone } = await settingsOf(this.db, org.id);
    const today = momentIn(isoDay(zonedDay(new Date(), timezone)), "00:00", timezone);
    const own = { organization_id: org.id };
    const [plans, persona, brand, connected, ready, states, types, week, soon] = await Promise.all([
      this.plans.list(org.id), this.writer.persona(org.id), this.brand.of(org.id), this.channels.list(org.id), this.ai.ready(),
      this.db.posts.groupBy({ by: ["state"], where: { ...own, deleted_at: null }, _count: true }), this.db.posts.groupBy({ by: ["post_type"], where: { ...own, deleted_at: null }, _count: true }),
      this.db.posts.count({ where: { ...own, state: "PUBLISHED", published_at: { gte: new Date(Date.now() - 7 * DAY) } } }),
      this.db.posts.findMany({
        where: { ...own, published_at: { gte: today, lt: new Date(today.getTime() + 30 * DAY) } }, orderBy: [{ published_at: "asc" }, { id: "asc" }], take: 300,
        select: { id: true, topic: true, content: true, image: true, platform: true, post_type: true, state: true, published_at: true, plan_id: true, integration: { select: { identifier: true } }, metric: { select: { reach: true } } },
      }),
    ]);
    const count = (state: string): number => states.find((s) => s.state === state)?._count ?? 0;
    return {
      timezone, today: isoDay(zonedDay(new Date(), timezone)), plans, connected, brand, ai_ready: ready, has_library: Object.keys(persona).length > 0, library: libraryOf(persona), published_week: week, pipeline: { draft: count("DRAFT"), queue: count("QUEUE"), published: count("PUBLISHED"), error: count("ERROR") },
      types: types.map((t) => ({ type: t.post_type ?? "post", count: t._count })), soon: soon.map(({ content, image, integration, ...p }) => ({ ...p, title: p.topic || cut(content ?? "", 120), platform: p.platform ?? platformOf(integration?.identifier ?? ""), ready: complete({ content, image }) })),
    };
  }

  @Get("jobs/:id")
  job(@Param("id") id: string, @Org() org: organizations) {
    return this.jobs.status(org.id, id);
  }

  @Ability("media:write")
  @Post("logo")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: LOGO_BYTES, files: 1 } }))
  async logo(@UploadedFile() file: Express.Multer.File | undefined, @Org() org: organizations) {
    if (!file) throw invalid({ file: "The file field is required." });
    return { brand: await this.brand.save(org.id, { logo_path: this.media.url(await this.media.storeLogo(org.id, file.buffer)) }) };
  }
}
