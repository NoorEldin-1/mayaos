import type { Db } from "../common/db";
import { env } from "../integrations/meta/graph";

export const PAID = ["STANDARD", "PRO", "TEAM", "ULTIMATE"] as const;
export type Plan = (typeof PAID)[number];
export type Period = "MONTHLY" | "YEARLY";

export interface PlanDetails {
  amount_monthly: number;
  amount_yearly: number;
  channels: number;
  posts_per_month: number;
  team_members: number;
  ai_images: number;
  webhooks: boolean;
  analytics: boolean;
  /** Offered to new customers. */
  visible: boolean;
  stripe_monthly: string | null;
  stripe_yearly: string | null;
  /** AI allowance, budgets of sections and the like. Customers do not see these numbers. */
  limits: Record<string, unknown> | null;
  /** The sections it includes. Null means all of them. */
  modules: string[] | null;
  /** Only plans the platform admin added have a name of their own. */
  name: string | null;
}

/** Until the platform admin changes a plan. Limits are shown on the plans screen; -1 is unlimited. Amounts are in major units. */
const PLANS: Record<Plan, Omit<PlanDetails, "visible" | "stripe_monthly" | "stripe_yearly" | "limits" | "modules" | "name">> = {
  STANDARD: { amount_monthly: 19, amount_yearly: 190, channels: 5, posts_per_month: 400, team_members: 0, ai_images: 100, webhooks: false, analytics: false },
  PRO: { amount_monthly: 49, amount_yearly: 490, channels: 15, posts_per_month: 2000, team_members: 3, ai_images: 500, webhooks: true, analytics: true },
  TEAM: { amount_monthly: 99, amount_yearly: 990, channels: 30, posts_per_month: 5000, team_members: 10, ai_images: 1000, webhooks: true, analytics: true },
  ULTIMATE: { amount_monthly: 199, amount_yearly: 1990, channels: 100, posts_per_month: -1, team_members: -1, ai_images: -1, webhooks: true, analytics: true },
};

/** One of the four plans the program knows. The platform admin can add others. */
export const isPlan = (value: unknown): value is Plan => PAID.includes(value as Plan);
/** Where a section only knows the four plans, an added one is treated like the smallest until its limits say more. */
export const knownTier = (tier: string): Plan | "FREE" => (isPlan(tier) ? tier : tier === "FREE" ? "FREE" : "STANDARD");
export const PLAN_KEY = /^[A-Z][A-Z0-9_]{1,29}$/;

/** What the admin page says, then the server's settings (PAYMOB_PRO_MONTHLY, STRIPE_PRO_MONTHLY), then the list above. */
export async function loadPlans(db: Pick<Db, "billing_plans">): Promise<Record<string, PlanDetails>> {
  const rows = await db.billing_plans.findMany({ where: { key: { not: "FREE" } }, orderBy: { amount_monthly: "asc" } });
  const added = rows.map((r) => r.key).filter((key) => !isPlan(key));
  return Object.fromEntries([...PAID, ...added].map((plan) => {
    const row = rows.find((r) => r.key === plan);
    if (row) {
      const { key: _k, created_at: _c, updated_at: _u, ...details } = row;
      return [plan, { ...details, limits: details.limits as Record<string, unknown> | null, modules: details.modules as string[] | null, amount_monthly: Number(row.amount_monthly), amount_yearly: Number(row.amount_yearly), stripe_monthly: row.stripe_monthly || env(`STRIPE_${plan}_MONTHLY`) || null, stripe_yearly: row.stripe_yearly || env(`STRIPE_${plan}_YEARLY`) || null }];
    }
    return [plan, {
      ...PLANS[plan as Plan], visible: true, limits: null, modules: null, name: null, amount_monthly: Number(env(`PAYMOB_${plan}_MONTHLY`)) || PLANS[plan as Plan].amount_monthly, amount_yearly: Number(env(`PAYMOB_${plan}_YEARLY`)) || PLANS[plan as Plan].amount_yearly,
      stripe_monthly: env(`STRIPE_${plan}_MONTHLY`) || null, stripe_yearly: env(`STRIPE_${plan}_YEARLY`) || null,
    }];
  })) as Record<string, PlanDetails>;
}

export const centsOf = (plan: PlanDetails, period: Period): number => Math.round((period === "YEARLY" ? plan.amount_yearly : plan.amount_monthly) * 100);
export const stripePrice = (plan: PlanDetails, period: Period): string => (period === "YEARLY" ? plan.stripe_yearly : plan.stripe_monthly) ?? "";

export function publicPlans(plans: Record<string, PlanDetails>) {
  return Object.fromEntries(Object.keys(plans).filter((plan) => plans[plan].visible).map((plan) => {
    const { visible: _v, stripe_monthly: _m, stripe_yearly: _y, limits: _l, ...shown } = plans[plan];
    return [plan, shown];
  }));
}
