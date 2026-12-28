import { Controller, Get, Header, Param, Query } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { Ability, Org } from "../auth/context";
import { Db } from "../common/db";
import { found, pick } from "../common/http";
import { PublishQueue } from "../posts/publish.queue";
import { PageInsightsService } from "./page-insights.service";

@Ability("analytics:read")
@Controller(["api/page-insights", "api/v1/page-insights"])
export class PageInsightsController {
  constructor(private readonly db: Db, private readonly insights: PageInsightsService, private readonly queue: PublishQueue) {}

  @Get("accounts")
  async accounts(@Org() org: organizations) {
    return { accounts: await this.insights.accounts(org.id) };
  }

  @Get(":integration")
  @Header("Cache-Control", "no-store")
  async show(@Param("integration") id: string, @Org() org: organizations, @Query("days") daysParam?: string, @Query("force") forceParam?: string) {
    const row = found(await this.db.integrations.findFirst({ where: { id, organization_id: org.id } }));
    const days = Math.max(7, Math.min(Number.parseInt(daysParam ?? "30", 10) || 7, 90));
    const force = ["1", "true"].includes(forceParam ?? "");
    const defer = !force && (await this.insights.canDefer(row));
    const result = await this.insights.read(row, days, { force, defer });
    if (defer && (await this.insights.beginRefresh(row))) await this.queue.queue.add("refresh-insights", { integrationId: row.id, days });
    return {
      integration: pick(row, ["id", "name", "identifier", "username", "profile_picture"]),
      days,
      fetched_at: new Date().toISOString(),
      refreshing: defer && (await this.insights.isRefreshing(row)),
      ...result,
    };
  }
}
