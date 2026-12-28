import { env } from "../integrations/meta/graph";

export const PAID = ["STANDARD", "PRO", "TEAM", "ULTIMATE"] as const;
export type Plan = (typeof PAID)[number];
export type Period = "MONTHLY" | "YEARLY";

/** Limits shown on the plans screen; -1 is unlimited. Amounts are in major units and used by Paymob only. */
const PLANS = {
  STANDARD: { amount_monthly: 19, amount_yearly: 190, channels: 5, posts_per_month: 400, team_members: 0, ai_images: 100, webhooks: false, analytics: false },
  PRO: { amount_monthly: 49, amount_yearly: 490, channels: 15, posts_per_month: 2000, team_members: 3, ai_images: 500, webhooks: true, analytics: true },
  TEAM: { amount_monthly: 99, amount_yearly: 990, channels: 30, posts_per_month: 5000, team_members: 10, ai_images: 1000, webhooks: true, analytics: true },
  ULTIMATE: { amount_monthly: 199, amount_yearly: 1990, channels: 100, posts_per_month: -1, team_members: -1, ai_images: -1, webhooks: true, analytics: true },
};

export const isPlan = (value: unknown): value is Plan => PAID.includes(value as Plan);

/** Stripe charges by price id, for example STRIPE_PRO_MONTHLY. */
export const stripePrice = (plan: Plan, period: Period): string => env(`STRIPE_${plan}_${period}`);

/** In cents; can be changed with, for example, PAYMOB_PRO_MONTHLY. */
export function paymobCents(plan: Plan, period: Period): number {
  const amount = Number(env(`PAYMOB_${plan}_${period}`)) || PLANS[plan][period === "YEARLY" ? "amount_yearly" : "amount_monthly"];
  return Math.round(amount * 100);
}

export function publicPlans() {
  return Object.fromEntries(PAID.map((plan) => [plan, { ...PLANS[plan], amount_monthly: paymobCents(plan, "MONTHLY") / 100, amount_yearly: paymobCents(plan, "YEARLY") / 100 }]));
}
