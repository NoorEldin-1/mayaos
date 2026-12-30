import { Body, Controller, Get, Param, Put, Query } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { parse } from "../common/http";
import { HubReports } from "./hub/reports.service";
import { OperationsService } from "./operations.service";
import { METRICS } from "./measures";
import { Actor, addDays, DAY, isoDay, MAX_MONEY, Me, monthOf, settingsOf, today } from "./support";
import { monthStart } from "./usage.service";

@Controller("api")
export class OperationsController {
  constructor(private readonly db: Db, private readonly operations: OperationsService, private readonly hub: HubReports) {}

  @Get("operations")
  async overview(@Me() me: Actor) {
    const [overview, activity, worker_online] = await Promise.all([this.operations.overview(me), this.operations.activity(me), this.operations.workerOnline()]);
    return { ...overview, activity, worker_online };
  }

  @Get("operations/waiting/:key")
  async waiting(@Param("key") key: string, @Me() me: Actor) {
    return { rows: await this.operations.waiting(me, key) };
  }

  /** What the AI wants to do, what was decided, and the settings of the hub. */
  @Get("operations/hub")
  hubPage(@Me() me: Actor) {
    return this.hub.page(me);
  }

  @Get("operations/week")
  async week(@Me() me: Actor) {
    const [metrics, { currency }] = await Promise.all([this.operations.week(me), settingsOf(this.db, me.org.id)]);
    return { currency, metrics };
  }

  @Get("operations/goals")
  async goals(@Me() me: Actor, @Query("month") asked?: string) {
    const month = /^2[01]\d\d-(0[1-9]|1[0-2])$/.test(String(asked)) ? String(asked) : monthOf(new Date());
    return { ...(await this.operations.goals(me, month)), currency: (await settingsOf(this.db, me.org.id)).currency };
  }

  /** An empty target takes the goal away. */
  @MinRole("ADMIN")
  @Put("operations/goals")
  async setGoal(@Body() body: unknown, @Me() me: Actor) {
    const { month, metric, target } = parse(z.object({ month: z.string().regex(/^2[01]\d\d-(0[1-9]|1[0-2])$/, "Choose a month."), metric: z.enum(METRICS), target: z.coerce.number().positive("Write a number above zero.").max(MAX_MONEY).nullable() }), body);
    const own = { organization_id: me.org.id, month, metric };
    if (target === null) await this.db.business_goals.deleteMany({ where: own });
    else await this.db.business_goals.upsert({ where: { organization_id_month_metric: own }, create: { ...own, target }, update: { target } });
    return this.operations.goals(me, month);
  }

  /** The same requests as the page, line by line, for a spreadsheet. */
  @MinRole("ADMIN")
  @Get("usage/rows")
  async usageRows(@Me() me: Actor, @Query("days") daysParam?: string) {
    const days = [7, 30, 90].includes(Number(daysParam)) ? Number(daysParam) : 30;
    const rows = await this.db.ai_usage.findMany({ where: { organization_id: me.org.id, created_at: { gte: addDays(today(), 1 - days) } }, orderBy: { created_at: "asc" } });
    const users = await this.db.users.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.user_id ?? []))] }, deleted_at: undefined }, select: { id: true, name: true } });
    const lines = new Map<string, { day: string; person: string; section: string; model: string; requests: number; input_tokens: number; output_tokens: number; images: number; cost_usd: number }>();
    for (const r of rows) {
      const head = { day: isoDay(r.created_at), person: users.find((u) => u.id === r.user_id)?.name ?? "", section: r.feature, model: r.model };
      const key = JSON.stringify([head, r.user_id]);
      const line = lines.get(key) ?? { ...head, requests: 0, input_tokens: 0, output_tokens: 0, images: 0, cost_usd: 0 };
      lines.set(key, { ...line, requests: line.requests + 1, input_tokens: line.input_tokens + r.input_tokens, output_tokens: line.output_tokens + r.output_tokens, images: line.images + r.images, cost_usd: Number((line.cost_usd + Number(r.cost ?? 0)).toFixed(6)) });
    }
    return { rows: [...lines.values()] };
  }

  @MinRole("ADMIN")
  @Get("usage")
  async usage(@Me() me: Actor, @Query("days") daysParam?: string) {
    const days = [7, 30, 90].includes(Number(daysParam)) ? Number(daysParam) : 30;
    const own = { organization_id: me.org.id };
    const from = addDays(today(), 1 - days);
    const [rows, month, settings, posts, messages, media, members, channels] = await Promise.all([
      this.db.ai_usage.findMany({ where: { ...own, created_at: { gte: from } }, select: { feature: true, model: true, user_id: true, input_tokens: true, output_tokens: true, images: true, cost: true, created_at: true } }),
      this.db.ai_usage.aggregate({ where: { ...own, created_at: { gte: monthStart() } }, _count: { _all: true }, _sum: { cost: true } }),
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
    const monthCost = Number(month._sum.cost ?? 0);
    const now = new Date();
    // At least a day, so that the first hour of a month does not foretell thousands.
    const pace = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate() / Math.max(1, (now.getTime() - monthStart(now).getTime()) / DAY);
    return {
      days, calls: rows.length, tokens: rows.reduce((s, r) => s + r.input_tokens + r.output_tokens, 0), images: rows.reduce((s, r) => s + r.images, 0),
      cost: rows.reduce((s, r) => s + Number(r.cost ?? 0), 0), unpriced: rows.filter((r) => r.cost === null).length,
      month_calls: month._count._all, monthly_limit: settings.ai_monthly_limit, month_cost: monthCost, monthly_budget: settings.ai_monthly_budget === null ? null : Number(settings.ai_monthly_budget), person_limit: settings.ai_person_limit,
      forecast: { calls: Math.round(month._count._all * pace), cost: monthCost * pace },
      by_feature: by((r) => r.feature), by_model: by((r) => r.model || "-"), by_person: by((r) => users.find((u) => u.id === r.user_id)?.name ?? "-"),
      daily: Array.from({ length: days }, (_, i) => isoDay(addDays(from, i))).map((day) => ({ day, calls: daily.find((d) => d.name === day)?.calls ?? 0, cost: daily.find((d) => d.name === day)?.cost ?? 0 })),
      workspace: { posts, messages, files: media._count._all, storage: media._sum.size ?? 0, members, channels, plan: me.org.subscription_tier },
    };
  }
}
