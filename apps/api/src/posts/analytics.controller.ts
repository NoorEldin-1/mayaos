import { Controller, Get, Param, Query } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { Ability, Org } from "../auth/context";
import { Db } from "../common/db";
import { found, pageOf, paginated, pick } from "../common/http";

@Controller("api")
export class AnalyticsController {
  constructor(private readonly db: Db) {}

  @Ability("analytics:read")
  @Get(["analytics/overview", "v1/analytics/overview"])
  async overview(@Org() org: organizations, @Query("days") daysParam?: string) {
    const days = Math.min(Math.max(Number.parseInt(daysParam ?? "30", 10) || 0, 0), 3650);
    const from = new Date(Date.now() - days * 86_400_000);
    const [states, daily_published] = await Promise.all([
      this.states({ organization_id: org.id }),
      this.db.$queryRaw<{ date: string; count: number }[]>`
        SELECT to_char(published_at, 'YYYY-MM-DD') AS date, COUNT(*)::int AS count FROM posts
        WHERE organization_id = ${org.id} AND state = 'PUBLISHED' AND deleted_at IS NULL AND published_at >= ${from}
        GROUP BY 1 ORDER BY 1`,
    ]);
    const total = Object.values(states).reduce((sum, n) => sum + n, 0);
    return { totals: { total, published: states.PUBLISHED ?? 0, errors: states.ERROR ?? 0, queued: states.QUEUE ?? 0 }, daily_published };
  }

  @Ability("analytics:read")
  @Get(["analytics/channel/:id", "v1/analytics/channel/:id"])
  async channel(@Param("id") id: string, @Org() org: organizations) {
    const row = found(await this.db.integrations.findFirst({ where: { id, organization_id: org.id } }));
    return { integration: pick(row, ["id", "name", "identifier", "username"]), post_stats: await this.states({ integration_id: id }) };
  }

  @Get("analytics/errors")
  async errors(@Org() org: organizations, @Query("page") pageParam?: string) {
    const page = pageOf(pageParam);
    const where = { organization_id: org.id };
    const [rows, total] = await Promise.all([
      this.db.errors.findMany({ where, orderBy: { created_at: "desc" }, skip: (page - 1) * 50, take: 50 }),
      this.db.errors.count({ where }),
    ]);
    return paginated(rows, page, 50, total);
  }

  private async states(where: { organization_id?: string; integration_id?: string }): Promise<Record<string, number>> {
    const rows = await this.db.posts.groupBy({ by: ["state"], where, _count: { _all: true } });
    return Object.fromEntries(rows.map((r) => [r.state, r._count._all]));
  }
}
