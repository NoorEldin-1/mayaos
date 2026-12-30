import { Controller, Get, Param, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { organizations } from "@prisma/client";
import { AiSpine } from "../../ai/spine.service";
import { Ability, Org } from "../../auth/context";
import { Db } from "../../common/db";
import { invalid } from "../../common/http";
import { LOGO_BYTES, MediaService } from "../../media/media.service";
import { BrandService } from "./brand.service";
import { Channels } from "./channels.service";
import { ContentJobs } from "./jobs.service";
import { LIMITS, NEEDS_MEDIA } from "./platforms";

@Controller("api/marketing")
export class ContentController {
  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly brand: BrandService, private readonly channels: Channels, private readonly jobs: ContentJobs, private readonly media: MediaService) {}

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
