import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { aiMeter, aiScope, AiCall } from "../common/ai-scope";
import { Db } from "../common/db";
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

  constructor(private readonly db: Db) {}

  onModuleInit(): void {
    aiMeter.check = () => this.check();
    // The answer is already here and paid for: a failed count must not lose it.
    aiMeter.record = (call) => this.record(call).catch((e: Error) => this.log.error(e.message));
  }

  private async check(): Promise<void> {
    const organizationId = aiScope.getStore()?.organizationId;
    if (!organizationId) return;
    const settings = await this.db.business_settings.findUnique({ where: { organization_id: organizationId }, select: { ai_monthly_limit: true } });
    if (settings?.ai_monthly_limit === null || settings?.ai_monthly_limit === undefined) return;
    const used = await this.db.ai_usage.count({ where: { organization_id: organizationId, created_at: { gte: monthStart() } } });
    if (used >= settings.ai_monthly_limit) throw new ApiError(429, "This workspace reached its monthly AI limit. An admin can raise it on the Usage page.");
  }

  private async record(call: AiCall): Promise<void> {
    const scope = aiScope.getStore();
    if (!scope?.organizationId) return;
    await this.db.ai_usage.create({
      data: {
        organization_id: scope.organizationId, user_id: scope.userId, feature: scope.feature, model: call.model,
        input_tokens: call.input ?? 0, output_tokens: call.output ?? 0, images: call.images ?? 0, cost: costOf(call),
      },
    });
  }
}
