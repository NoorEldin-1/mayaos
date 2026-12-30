import { Injectable, OnModuleInit } from "@nestjs/common";
import type { organizations, Prisma } from "@prisma/client";
import { functionOfFeature, functionPrefix, ModuleKey, moduleOfFunction } from "../business/modules";
import { monthStart, UsageMeter } from "../business/usage.service";
import { aiMeter, aiScope } from "../common/ai-scope";
import { Db } from "../common/db";
import { ApiError } from "../common/http";
import { env } from "../integrations/meta/graph";
import { tierOf } from "../licensing/config";
import { Licenses } from "../licensing/licenses.service";
import { PlatformService } from "../platform/platform.service";
import { AiQuotaError } from "./failures";

export interface Spender {
  organizationId: string | null;
  userId?: string | null;
  /** "ai-sales": the section whose budget it counts against. */
  fn?: string | null;
}
/** What a plan allows. Anything left out is not limited. */
export interface PlanLimits {
  ai_monthly_usd?: number | null;
  ai_daily_usd?: number | null;
  ai_rate_limit_per_min?: number | null;
  feature_quotas?: Record<string, number>;
  feature_counts?: Record<string, number>;
  overage_prices?: Record<string, number>;
  tokens_month?: number | null;
  images_month?: number | null;
}
type Status = "ok" | "warning" | "exhausted";
type Limited = Pick<organizations, "id" | "subscription_tier" | "ai_cap" | "ai_bonus" | "ai_daily_cap" | "ai_rate_limit"> & { trial_ends_at?: Date | null };

export const ALERT_LEVELS = [80, 95, 100] as const;
const WARN_AT = 80;
const cap = (name: string, otherwise: number): number => (process.env[name] ? Number(process.env[name]) || 0 : otherwise);
const dayStart = (): Date => new Date(new Date().toISOString().slice(0, 10));
const positive = (value: unknown): number | null => (Number(value) > 0 ? Number(value) : null);
const tenth = (n: number): number => Math.round(n * 10) / 10;
const statusOf = (percent: number | null): Status => (percent === null || percent < WARN_AT ? "ok" : percent < 100 ? "warning" : "exhausted");

/** Asked before every AI call. A limit stops the next call; the one under way is allowed to finish. */
@Injectable()
export class QuotaService implements OnModuleInit {
  constructor(private readonly db: Db, private readonly platform: PlatformService, private readonly meter: UsageMeter, private readonly licenses: Licenses) {}

  onModuleInit(): void {
    aiMeter.check = () => {
      const scope = aiScope.getStore();
      return this.assertCanSpend({ organizationId: scope?.organizationId ?? null, userId: scope?.userId, fn: scope ? functionOfFeature(scope.feature) : null });
    };
  }

  async assertCanSpend({ organizationId, userId, fn }: Spender): Promise<void> {
    const s = await this.platform.settings();
    if (!s.ai_enabled || env("AI_ENABLED") === "false") throw new AiQuotaError("ai_disabled", "The AI is switched off for now. Please try again later.", 503);
    if (s.ai_emergency_stop) throw new AiQuotaError("ai_stopped", "The AI is stopped for a moment by the platform. Please try again shortly.", 503);
    const day = { created_at: { gte: dayStart() } };
    const globalCap = s.ai_global_daily_usd ?? cap("AI_GLOBAL_DAILY_USD_CAP", 50);
    if (globalCap > 0 && (await this.spent(day)) >= globalCap) throw new AiQuotaError("global_cap_reached", "The AI budget of the platform for today is used up. Please try again later.");

    const org = organizationId ? await this.db.organizations.findFirst({ where: { id: organizationId } }) : null;
    if (organizationId) await this.workspace(organizationId, org);
    else {
      const publicCap = cap("AI_PUBLIC_DAILY_USD_CAP", 2);
      if (publicCap > 0 && (await this.spent({ ...day, organization_id: null })) >= publicCap) throw new AiQuotaError("public_cap_reached", "The free AI budget for today is used up. Sign in, or try again tomorrow.");
    }

    const module = moduleOfFunction(fn);
    if (module && (await this.moduleExceeded(module, org))) throw new AiQuotaError("module_budget_reached", "The AI budget of this section for this month is used up.");
    if (userId) {
      const person = await this.db.users.findUnique({ where: { id: userId }, select: { ai_monthly_cap: true } });
      const limit = positive(person?.ai_monthly_cap);
      if (limit !== null && (await this.spent({ user_id: userId, created_at: { gte: monthStart() } })) >= limit) throw new AiQuotaError("user_budget_reached", "You used all of your AI budget for this month.");
    }
    // Last, what the workspace decided for itself on its Usage page.
    if (organizationId) await this.meter.ownLimits(organizationId, userId ?? null);
  }

  private async workspace(id: string, org: organizations | null): Promise<void> {
    if (!org) return;
    if (org.suspended_at) throw new ApiError(403, "This workspace is suspended. Contact support.");
    if (await this.licenses.blockReason(org)) throw new AiQuotaError("subscription_required", "An active subscription is required.", 402);
    if (!org.ai_enabled) throw new AiQuotaError("tenant_ai_disabled", "The AI is switched off for this workspace.");
    const plan = await this.planLimits(org);
    const rate = await this.rateLimit(org, plan);
    if (rate !== null && (await this.db.ai_usage.count({ where: { organization_id: id, created_at: { gte: new Date(Date.now() - 60_000) } } })) >= rate) {
      throw new AiQuotaError("rate_limit_reached", "Too many AI requests in one minute. Wait a moment and try again.");
    }
    if (await this.isExhausted(org)) throw new AiQuotaError("plan_allowance_reached", "This workspace used all the AI its plan allows this month. Contact support to raise it.");
    const tenantCap = cap("AI_TENANT_DAILY_USD_CAP", 10);
    const planCap = org.ai_daily_cap !== null ? Number(org.ai_daily_cap) : (plan.ai_daily_usd ?? 0);
    if (tenantCap <= 0 && planCap <= 0) return;
    const spent = await this.spent({ organization_id: id, created_at: { gte: dayStart() } });
    if (tenantCap > 0 && spent >= tenantCap) throw new AiQuotaError("tenant_cap_reached", "This workspace reached its AI limit for today. Try again tomorrow.");
    if (planCap > 0 && spent >= planCap) throw new AiQuotaError("plan_cap_reached", "The AI budget of your plan for today is used up. Try again tomorrow.");
  }

  async spent(where: Prisma.ai_usageWhereInput): Promise<number> {
    return Number((await this.db.ai_usage.aggregate({ where, _sum: { cost: true } }))._sum.cost ?? 0);
  }

  /** What the plan says, and over it what was written for this workspace alone. */
  async planLimits(org: Pick<organizations, "id" | "subscription_tier"> & { trial_ends_at?: Date | null }): Promise<PlanLimits> {
    const [plan, own] = await Promise.all([
      this.db.billing_plans.findUnique({ where: { key: tierOf(org) }, select: { limits: true } }), this.db.licenses.findUnique({ where: { organization_id: org.id }, select: { limits_override: true } }),
    ]);
    return { ...(plan?.limits as object | null), ...(own?.limits_override as object | null) } as PlanLimits;
  }

  /** The workspace, then its plan, then the platform. A 0 written on the way means no limit at all. */
  async rateLimit(org: Limited, plan?: PlanLimits): Promise<number | null> {
    const own = org.ai_rate_limit ?? (plan ?? (await this.planLimits(org))).ai_rate_limit_per_min;
    if (own !== null && own !== undefined) return positive(own);
    return positive((await this.platform.settings()).ai_rate_limit_per_min ?? cap("AI_RATE_LIMIT_PER_MIN", 0));
  }

  /* ── The month of a workspace ───────────────────────────────────────── */

  unlimited(organizationId: string): Promise<boolean> {
    return this.licenses.unlimited(organizationId);
  }

  /** What the services may cost this month, in dollars. Null means no limit, 0 means no AI at all. */
  async allowance(org: Limited): Promise<number | null> {
    const base = org.ai_cap !== null ? Number(org.ai_cap) : ((await this.planLimits(org)).ai_monthly_usd ?? null);
    if (base === null || (await this.unlimited(org.id))) return null;
    return base + Number(org.ai_bonus ?? 0);
  }

  consumed(organizationId: string): Promise<number> {
    return this.spent({ organization_id: organizationId, created_at: { gte: monthStart() } });
  }

  async isExhausted(org: Limited): Promise<boolean> {
    const allowance = await this.allowance(org);
    return allowance !== null && (await this.consumed(org.id)) >= allowance;
  }

  /** Can pass 100. Null when there is no limit. */
  async rawPercent(org: Limited): Promise<number | null> {
    const allowance = await this.allowance(org);
    if (allowance === null) return null;
    return allowance <= 0 ? 100 : tenth(((await this.consumed(org.id)) / allowance) * 100);
  }

  /** All a customer learns: a share, never dollars or tokens. */
  async customerView(org: Limited): Promise<{ percent_used: number | null; status: Status; unlimited: boolean }> {
    const raw = await this.rawPercent(org);
    return { percent_used: raw === null ? null : Math.min(100, Math.round(raw)), status: statusOf(raw), unlimited: raw === null };
  }

  /** "This will take about 4% of your month." */
  async percentForCost(org: Limited, cost: number): Promise<number | null> {
    const allowance = await this.allowance(org);
    return allowance ? Math.max(0, Math.round((cost / allowance) * 100)) : null;
  }

  /** At the pace of the month so far. */
  async forecast(org: Limited, now = new Date()): Promise<{ projected_usd: number; projected_percent: number | null; projected_exhaust_day: number | null; status: "on_track" | "will_exceed" }> {
    const [allowance, consumed] = [await this.allowance(org), await this.consumed(org.id)];
    const today = now.getUTCDate();
    const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const projected = Math.round((consumed / today) * days * 10_000) / 10_000;
    const percent = allowance ? Math.round((projected / allowance) * 100) : null;
    const last = allowance && consumed > 0 ? Math.ceil(allowance / (consumed / today)) : null;
    return { projected_usd: projected, projected_percent: percent, projected_exhaust_day: last !== null && last <= days ? Math.max(today, last) : null, status: percent !== null && percent >= 100 ? "will_exceed" : "on_track" };
  }

  /** What the services cost, at the price customers pay. Only the platform admin sees it. */
  async billedValue(cost: number): Promise<number> {
    const markup = (await this.platform.settings()).ai_markup;
    return Math.round(cost * (markup > 0 ? markup : 1) * 10_000) / 10_000;
  }

  /* ── The month of a section ─────────────────────────────────────────── */

  moduleSpent(module: string, organizationId?: string): Promise<number> {
    const prefix = functionPrefix(module);
    return prefix ? this.spent({ function_name: { startsWith: prefix }, organization_id: organizationId, created_at: { gte: monthStart() } }) : Promise.resolve(0);
  }

  /** What was written for this workspace, then what its plan says. */
  async moduleCap(module: string, org: Limited): Promise<number | null> {
    const row = await this.db.workspace_modules.findUnique({ where: { organization_id_module: { organization_id: org.id, module } }, select: { settings: true } });
    return positive((row?.settings as { monthly_usd_cap?: number } | null)?.monthly_usd_cap) ?? positive((await this.planLimits(org)).feature_quotas?.[module]);
  }

  async moduleExceeded(module: ModuleKey, org: Limited | null): Promise<"tenant_budget" | "global_budget" | null> {
    const own = org && (await this.moduleCap(module, org));
    if (org && own && (await this.moduleSpent(module, org.id)) >= own) return "tenant_budget";
    const all = positive((await this.platform.settings()).module_caps[module]);
    return all !== null && (await this.moduleSpent(module)) >= all ? "global_budget" : null;
  }

  /** Null percent means the section has no budget of its own. */
  async moduleView(module: string, org: Limited): Promise<{ percent_used: number | null; status: Status }> {
    const limit = await this.moduleCap(module, org);
    const raw = limit === null ? null : tenth(((await this.moduleSpent(module, org.id)) / limit) * 100);
    return { percent_used: raw === null ? null : Math.min(100, Math.round(raw)), status: statusOf(raw) };
  }

  /* ── A cheaper model near the end of the allowance ──────────────────── */

  /** Null unless the platform switched it on, named a model, and the workspace is close to its limit. */
  async economyModel(kind: "text" | "image", organizationId: string | null): Promise<string | null> {
    const s = await this.platform.settings();
    const model = kind === "text" ? s.ai_economy_text_model : s.ai_economy_image_model;
    if (!organizationId || !s.ai_auto_switch || !model) return null;
    const org = await this.db.organizations.findFirst({ where: { id: organizationId } });
    const used = org && (await this.rawPercent(org));
    return used !== null && used >= (s.ai_auto_switch_at > 0 ? s.ai_auto_switch_at : 90) ? model : null;
  }
}

/** The highest warning a share has passed. */
export const levelOf = (percent: number | null): number | null => (percent === null ? null : ([...ALERT_LEVELS].reverse().find((level) => percent >= level) ?? null));
