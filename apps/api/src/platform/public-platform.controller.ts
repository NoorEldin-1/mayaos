import { Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import { Public } from "../auth/context";
import { loadPlans, publicPlans } from "../billing/plans";
import { today } from "../business/support";
import { Db } from "../common/db";
import { PlatformService } from "./platform.service";
import { StatusService } from "./status.service";

/** What the public site and every signed-in screen may know about the platform. */
@Controller("api")
export class PublicPlatformController {
  constructor(private readonly db: Db, private readonly platform: PlatformService, private readonly status: StatusService) {}

  @Public()
  @Get("public/status")
  state() {
    return this.status.report();
  }

  @Public()
  @Get("public/stories")
  async stories() {
    return { stories: await this.db.customer_stories.findMany({ where: { published: true, consent: true }, orderBy: { created_at: "asc" }, take: 60, omit: { consent: true, published: true, created_at: true, updated_at: true } }) };
  }

  @Public()
  @Get("public/plans")
  async plans() {
    return { plans: publicPlans(await loadPlans(this.db)) };
  }

  /** The strip on top of the app. */
  @Get("notice")
  async notice() {
    const [settings, announcements] = await Promise.all([
      this.platform.settings(),
      this.db.announcements.findMany({ where: { active: true, OR: [{ ends_on: null }, { ends_on: { gte: today() } }] }, orderBy: { created_at: "desc" }, take: 3, select: { id: true, title: true, title_ar: true, description: true, description_ar: true, color: true } }),
    ]);
    return { maintenance: settings.maintenance ? { message: settings.maintenance_message } : null, support_email: settings.support_email, announcements };
  }

  /** Ready prompts for the screens where people write to the AI. */
  @Get("prompts")
  async prompts(@Query("feature") feature?: string, @Query("language") language?: string) {
    const rows = await this.db.platform_prompts.findMany({
      where: { kind: "starter", active: true, feature: { in: ["all", String(feature ?? "content")] }, ...(language === "ar" || language === "en" ? { OR: [{ language: null }, { language }] } : {}) },
      orderBy: [{ uses: "desc" }, { created_at: "asc" }], take: 30, select: { id: true, title: true, body: true },
    });
    return { prompts: rows };
  }

  @Post("prompts/:id/used")
  @HttpCode(200)
  async used(@Param("id") id: string) {
    await this.db.platform_prompts.updateMany({ where: { id, kind: "starter" }, data: { uses: { increment: 1 } } });
    return { ok: true };
  }
}
