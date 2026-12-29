import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { aiMeter, aiPolicy, aiScope, AiCall } from "../common/ai-scope";
import { Db } from "../common/db";
import { Events } from "./events";
import { monthOf } from "./support";
import { ApiError } from "../common/http";

/** US dollars per million tokens: [input, output]. AI_PRICES (JSON) adds or replaces models. */
const PRICES: Record<string, [number, number]> = {
  "gpt-4o-mini": [0.15, 0.6],
  "gpt-4o": [2.5, 10],
  "gpt-4.1-nano": [0.1, 0.4],
  "gpt-4.1-mini": [0.4, 1.6],
  "gpt-4.1": [2, 8],
  "gpt-5-nano": [0.05, 0.4],
  "gpt-5-mini": [0.25, 2],
  "gpt-5": [1.25, 10],
};

/** The registry of the platform first, then the prices above. */
async function priceOf(call: AiCall): Promise<number | null> {
  const row = await aiPolicy.price(call.model);
  if (call.images && row?.image != null) return call.images * row.image;
  if (row?.input != null && row.output != null && !call.images) return ((call.input ?? 0) * row.input + (call.output ?? 0) * row.output) / 1_000_000;
  return costOf(call);
}

/** Null when the price is not known: a made-up cost is worse than none. */
export function costOf({ model, input = 0, output = 0, images = 0 }: AiCall): number | null {
  if (images && !input && !output) return null;
  let extra: Record<string, [number, number]> = {};
  try {
    extra = JSON.parse(process.env.AI_PRICES || "{}");
  } catch {
    // A typo in the setting must not stop the AI.
  }
  const prices = { ...PRICES, ...extra };
  // Answers name the dated version: "gpt-4o-mini-2024-07-18".
  const price = prices[model] ?? prices[model.replace(/-\d{4}-\d{2}-\d{2}$/, "")];
  return price ? (input * price[0] + output * price[1]) / 1_000_000 : null;
}

export const monthStart = (now = new Date()): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Counts every AI call of a workspace and stops at its monthly limit. */
@Injectable()
export class UsageMeter implements OnModuleInit {
  private readonly log = new Logger("usage");

  constructor(private readonly db: Db, private readonly events: Events) {}

  onModuleInit(): void {
    aiMeter.check = () => this.check();
    // The answer is already here and paid for: a failed count must not lose it.
    aiMeter.record = (call) => this.record(call).catch((e: Error) => this.log.error(e.message));
  }

  private async check(): Promise<void> {
    const scope = aiScope.getStore();
    if (!scope?.organizationId) return;
    const org = await this.db.organizations.findFirst({ where: { id: scope.organizationId }, select: { suspended_at: true, ai_cap: true } });
    if (org?.suspended_at) throw new ApiError(403, "This workspace is suspended. Contact support.");
    if (org?.ai_cap != null && (await this.used(scope.organizationId)).cost >= Number(org.ai_cap)) throw new ApiError(429, "This workspace used all the AI its plan allows this month. Contact support to raise it.");
    const settings = await this.limits(scope.organizationId);
    if (!settings) return;
    const { calls, cost } = await this.used(scope.organizationId);
    if (settings.ai_monthly_limit !== null && calls >= settings.ai_monthly_limit) throw new ApiError(429, "This workspace reached its monthly AI limit. An admin can raise it on the Usage page.");
    if (settings.ai_monthly_budget !== null && cost >= Number(settings.ai_monthly_budget)) throw new ApiError(429, "This workspace spent its monthly AI budget. An admin can raise it on the Usage page.");
    if (settings.ai_person_limit !== null && scope.userId && (await this.used(scope.organizationId, scope.userId)).calls >= settings.ai_person_limit) throw new ApiError(429, "You reached your monthly AI limit. An admin can raise it on the Usage page.");
  }

  /** Null when the workspace has no limit of any kind. */
  private async limits(organizationId: string) {
    const row = await this.db.business_settings.findUnique({ where: { organization_id: organizationId }, select: { ai_monthly_limit: true, ai_monthly_budget: true, ai_person_limit: true } });
    return row && Object.values(row).some((v) => v !== null) ? row : null;
  }

  private async used(organizationId: string, userId?: string) {
    const { _count, _sum } = await this.db.ai_usage.aggregate({ where: { organization_id: organizationId, user_id: userId, created_at: { gte: monthStart() } }, _count: { _all: true }, _sum: { cost: true } });
    return { calls: _count._all, cost: Number(_sum.cost ?? 0) };
  }

  /** Tells the admins at four fifths and at the end of the month's limit or budget, once each. */
  private async warn(organizationId: string): Promise<void> {
    const settings = await this.limits(organizationId);
    if (!settings) return;
    const { calls, cost } = await this.used(organizationId);
    const share = Math.max(settings.ai_monthly_limit ? calls / settings.ai_monthly_limit : 0, Number(settings.ai_monthly_budget) ? cost / Number(settings.ai_monthly_budget) : 0);
    if (share < 0.8) return;
    const month = monthOf(new Date());
    const [near, full] = [`${month}:80`, `${month}:100`];
    const { count } = await this.db.business_settings.updateMany({
      where: { organization_id: organizationId, OR: [{ ai_alerted: null }, { ai_alerted: { notIn: share >= 1 ? [full] : [near, full] } }] }, data: { ai_alerted: share >= 1 ? full : near },
    });
    if (count) await this.events.tellAdmins(organizationId, "ai_limit", share >= 1 ? "The AI stopped: this month's limit is used up." : `AI use reached ${Math.round(share * 100)}% of this month's limit.`, "/usage");
  }

  private async record(call: AiCall): Promise<void> {
    const scope = aiScope.getStore();
    if (!scope?.organizationId) return;
    await this.db.ai_usage.create({
      data: {
        organization_id: scope.organizationId, user_id: scope.userId, feature: scope.feature, model: call.model,
        input_tokens: call.input ?? 0, output_tokens: call.output ?? 0, images: call.images ?? 0, cost: await priceOf(call),
      },
    });
    await this.warn(scope.organizationId);
  }
}
