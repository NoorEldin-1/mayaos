import { Controller, Get, Query } from "@nestjs/common";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { OperationsService } from "./operations.service";
import { Actor, addDays, isoDay, Me, settingsOf, today } from "./support";
import { monthStart } from "./usage.service";

@Controller("api")
export class OperationsController {
  constructor(private readonly db: Db, private readonly operations: OperationsService) {}

  @Get("operations")
  async overview(@Me() me: Actor) {
    const [overview, activity, worker_online] = await Promise.all([this.operations.overview(me), this.operations.activity(me), this.operations.workerOnline()]);
    return { ...overview, activity, worker_online };
  }

  @MinRole("ADMIN")
  @Get("usage")
  async usage(@Me() me: Actor, @Query("days") daysParam?: string) {
    const days = [7, 30, 90].includes(Number(daysParam)) ? Number(daysParam) : 30;
    const own = { organization_id: me.org.id };
    const from = addDays(today(), 1 - days);
    const [rows, month, settings, posts, messages, media, members, channels] = await Promise.all([
      this.db.ai_usage.findMany({ where: { ...own, created_at: { gte: from } }, select: { feature: true, model: true, user_id: true, input_tokens: true, output_tokens: true, images: true, cost: true, created_at: true } }),
      this.db.ai_usage.count({ where: { ...own, created_at: { gte: monthStart() } } }),
      settingsOf(this.db, me.org.id),
      this.db.posts.count({ where: { ...own, state: "PUBLISHED", published_at: { gte: monthStart() } } }),
      this.db.messages.count({ where: { ...own, direction: "out", created_at: { gte: monthStart() } } }),
      this.db.media.aggregate({ where: own, _sum: { size: true }, _count: { _all: true } }),
      this.db.user_organizations.count({ where: { ...own, disabled: false } }),
      this.db.integrations.count({ where: { ...own, disabled: false } }),
    ]);
    const users = await this.db.users.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.user_id ?? []))] }, deleted_at: undefined }, select: { id: true, name: true } });
    const by = (key: (r: (typeof rows)[number]) => string) => {
      const groups = new Map<string, { calls: number; tokens: number; cost: number }>();
      for (const r of rows) {
        const g = groups.get(key(r)) ?? { calls: 0, tokens: 0, cost: 0 };
        groups.set(key(r), { calls: g.calls + 1, tokens: g.tokens + r.input_tokens + r.output_tokens, cost: g.cost + Number(r.cost ?? 0) });
      }
      return [...groups].map(([name, g]) => ({ name, ...g })).sort((a, b) => b.calls - a.calls);
    };
    const daily = by((r) => isoDay(r.created_at));
    return {
      days, calls: rows.length, tokens: rows.reduce((s, r) => s + r.input_tokens + r.output_tokens, 0), images: rows.reduce((s, r) => s + r.images, 0),
      cost: rows.reduce((s, r) => s + Number(r.cost ?? 0), 0), unpriced: rows.filter((r) => r.cost === null).length,
      month_calls: month, monthly_limit: settings.ai_monthly_limit,
      by_feature: by((r) => r.feature), by_model: by((r) => r.model || "-"), by_person: by((r) => users.find((u) => u.id === r.user_id)?.name ?? "-"),
      daily: Array.from({ length: days }, (_, i) => isoDay(addDays(from, i))).map((day) => ({ day, calls: daily.find((d) => d.name === day)?.calls ?? 0 })),
      workspace: { posts, messages, files: media._count._all, storage: media._sum.size ?? 0, members, channels, plan: me.org.subscription_tier },
    };
  }
}
