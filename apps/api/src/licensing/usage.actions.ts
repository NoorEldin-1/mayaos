import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { QuotaService } from "../ai/quota.service";
import { ActionRegistry, defineAction } from "../business/actions/registry";
import { MODULES, moduleOfFunction } from "../business/modules";
import { DAY, isoDay, today } from "../business/support";
import { monthStart } from "../business/usage.service";
import { Db } from "../common/db";
import { tierOf } from "./config";

const WARN_AT = 0.8;
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const cap = (name: string, otherwise: number): number => (process.env[name] ? Number(process.env[name]) || 0 : otherwise);
const window = z.string().max(10).nullish().transform((v) => v || "month");

export const nameOfFunction = (fn: string | null): string => {
  if (!fn) return "Other";
  const key = moduleOfFunction(fn);
  return MODULES.find((m) => m[0] === key)?.[1] ?? fn.replace(/^ai-/, "").replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
};
/** "all", "day", "14d", and the month for anything else. */
const startOf = (said: string): Date | null => {
  if (said === "all") return null;
  if (said === "day") return today();
  const days = /^(\d{1,4})d$/.exec(said)?.[1];
  return days ? new Date(today().getTime() - Math.max(0, Number(days) - 1) * DAY) : monthStart();
};

/** Only counts what the other sections used. The limits themselves are kept by the quota. */
@Injectable()
export class UsageActions implements OnModuleInit {
  constructor(private readonly db: Db, private readonly quota: QuotaService, private readonly registry: ActionRegistry) {}

  onModuleInit(): void {
    // Costs are for the people who pay, as on the Usage page.
    const read = { engine: "Usage", module: "usage", role: "ADMIN", risk: "safe", via: ["http", "agent", "flow", "api"], reads: true } as const;
    this.registry.register([
      defineAction({ ...read, name: "summary", input: z.object({ period: window }), run: (ctx, input) => this.summary(ctx.organizationId, input.period) }),
      defineAction({ ...read, name: "by_function", input: z.object({ window }), run: (ctx, input) => this.byFunction(ctx.organizationId, input.window) }),
      defineAction({ ...read, name: "daily_trend", input: z.object({ days: z.coerce.number().int().min(1).max(365).nullish() }), run: (ctx, input) => this.trend(ctx.organizationId, input.days ?? 14) }),
    ]);
  }

  async functions(organizationId: string, start: Date | null) {
    const rows = await this.db.ai_usage.groupBy({ by: ["function_name"], where: { organization_id: organizationId, ...(start ? { created_at: { gte: start } } : {}) }, _count: { _all: true }, _sum: { cost: true, input_tokens: true, output_tokens: true } });
    return rows.map((r) => ({ function_name: r.function_name, label: nameOfFunction(r.function_name), tokens: (r._sum.input_tokens ?? 0) + (r._sum.output_tokens ?? 0), cost: round4(Number(r._sum.cost ?? 0)), requests: r._count._all })).sort((a, b) => b.cost - a.cost);
  }

  private async summary(organizationId: string, period: string) {
    const start = startOf(period);
    const where = { organization_id: organizationId, ...(start ? { created_at: { gte: start } } : {}) };
    const day = { created_at: { gte: today() } };
    const [org, sum, images, models, functions, spentHere, spentAll] = await Promise.all([
      this.db.organizations.findUniqueOrThrow({ where: { id: organizationId } }),
      this.db.ai_usage.aggregate({ where, _count: { _all: true }, _sum: { cost: true, input_tokens: true, output_tokens: true } }),
      this.db.ai_usage.count({ where: { ...where, images: { gt: 0 } } }),
      this.db.ai_usage.groupBy({ by: ["model"], where, _sum: { cost: true, input_tokens: true, output_tokens: true } }),
      this.functions(organizationId, start), this.quota.spent({ organization_id: organizationId, ...day }), this.quota.spent(day),
    ]);
    const tokens = (sum._sum.input_tokens ?? 0) + (sum._sum.output_tokens ?? 0);
    const limits = await this.quota.planLimits(org);
    const [most, mostImages] = [limits.tokens_month ?? null, limits.images_month ?? null];
    const share = most === null ? null : most <= 0 ? 1 : tokens / most;
    const now = new Date();
    const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    return {
      status: "ok", period, total_tokens: tokens, total_cost: round4(Number(sum._sum.cost ?? 0)), total_requests: sum._count._all, total_images: images, plan_tier: tierOf(org), limit_tokens: most, limit_images: mostImages,
      tokens_remaining: most === null ? null : Math.max(0, most - tokens), remaining_percentage: share === null ? null : Math.round(Math.max(0, 100 - share * 100) * 10) / 10,
      warning_threshold: WARN_AT, warning_threshold_reached: share !== null && share >= WARN_AT, limit_reached: share !== null && share >= 1,
      month_to_date_projection: period === "month" ? Math.round((tokens / now.getUTCDate()) * days) : null,
      spend_caps: { tenant_daily_cap_usd: cap("AI_TENANT_DAILY_USD_CAP", 10), tenant_today_spend_usd: round4(spentHere), platform_open: spentAll < (cap("AI_GLOBAL_DAILY_USD_CAP", 50) || Infinity) },
      usage_by_model: models.map((m) => ({ key: m.model, tokens: (m._sum.input_tokens ?? 0) + (m._sum.output_tokens ?? 0), cost: round4(Number(m._sum.cost ?? 0)) })).sort((a, b) => b.cost - a.cost),
      usage_by_function: functions,
    };
  }

  private async byFunction(organizationId: string, said: string) {
    const functions = await this.functions(organizationId, startOf(said));
    const total_tokens = functions.reduce((sum, f) => sum + f.tokens, 0);
    return { status: "ok", window: said, functions: functions.map((f) => ({ ...f, pct: total_tokens ? Math.round((f.tokens / total_tokens) * 100) : 0 })), total_tokens, total_cost: round4(functions.reduce((sum, f) => sum + f.cost, 0)) };
  }

  private async trend(organizationId: string, count: number) {
    const start = new Date(today().getTime() - (count - 1) * DAY);
    const rows = await this.db.$queryRaw<{ day: string; tokens: number; cost: number; requests: number }[]>`SELECT to_char(created_at, 'YYYY-MM-DD') AS day, COALESCE(SUM(input_tokens + output_tokens), 0)::float8 AS tokens, COALESCE(SUM(cost), 0)::float8 AS cost, COUNT(*)::int AS requests FROM ai_usage WHERE organization_id = ${organizationId} AND created_at >= ${start} GROUP BY 1`;
    let running = 0;
    const days = Array.from({ length: count }, (_, i) => isoDay(new Date(start.getTime() + i * DAY))).map((date) => {
      const row = rows.find((r) => r.day === date);
      const cost = round4(row?.cost ?? 0);
      running = round4(running + cost);
      return { date, cost, tokens: row?.tokens ?? 0, requests: row?.requests ?? 0, cumulative: running };
    });
    return { status: "ok", days: days.map(({ cumulative: _c, ...d }) => d), labels: days.map((d) => d.date), daily_cost: days.map((d) => d.cost), daily_tokens_m: days.map((d) => Math.round(d.tokens / 1000) / 1000), cumulative_cost: days.map((d) => d.cumulative) };
  }
}
