import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { AiQuotaError } from "../ai/failures";
import { costOf, providerOfName } from "../ai/models";
import { aiMeter, aiPolicy, aiScope, AiCall } from "../common/ai-scope";
import { Db } from "../common/db";
import { Events } from "./events";
import { functionOfFeature } from "./modules";
import { monthOf } from "./support";

export { costOf };

/** The registry of the platform first, then the list of the server. */
async function priceOf(call: AiCall): Promise<number | null> {
  const row = await aiPolicy.price(call.model);
  const listed = call.images && row?.image != null ? call.images * row.image
    : row?.input != null && row.output != null && !call.images ? ((call.input ?? 0) * row.input + (call.output ?? 0) * row.output) / 1_000_000
    : (call.cost ?? costOf(call));
  return listed === null ? null : listed * (row?.multiplier ?? 1) * (call.source === "batch" ? 0.5 : 1);
}

export const monthStart = (now = new Date()): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Counts every AI call, and knows the limits a workspace set for itself. */
@Injectable()
export class UsageMeter implements OnModuleInit {
  private readonly log = new Logger("usage");

  constructor(private readonly db: Db, private readonly events: Events) {}

  onModuleInit(): void {
    // The answer is already here and paid for: a failed count must not lose it.
    aiMeter.record = (call) => this.record(call).catch((e: Error) => this.log.error(e.message));
  }

  async ownLimits(organizationId: string, userId: string | null): Promise<void> {
    const settings = await this.limits(organizationId);
    if (!settings) return;
    const { calls, cost } = await this.used(organizationId);
    if (settings.ai_monthly_limit !== null && calls >= settings.ai_monthly_limit) throw new AiQuotaError("own_limit_reached", "This workspace reached its monthly AI limit. An admin can raise it on the Usage page.");
    if (settings.ai_monthly_budget !== null && cost >= Number(settings.ai_monthly_budget)) throw new AiQuotaError("own_budget_reached", "This workspace spent its monthly AI budget. An admin can raise it on the Usage page.");
    if (settings.ai_person_limit !== null && userId && (await this.used(organizationId, userId)).calls >= settings.ai_person_limit) throw new AiQuotaError("own_person_limit_reached", "You reached your monthly AI limit. An admin can raise it on the Usage page.");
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
    const scope = call.by ?? aiScope.getStore();
    // Visitors count too, when the caller says that it was a visitor.
    if (!scope || (!scope.organizationId && !call.by)) return;
    const cost = await priceOf(call);
    // Unknown prices would let the limits be passed without anybody noticing.
    if (cost === null) this.log.warn(`No price is known for the model ${call.model}: add it on the admin page.`);
    await this.db.ai_usage.create({
      data: {
        organization_id: scope.organizationId, user_id: scope.userId, feature: scope.feature, model: call.model, input_tokens: call.input ?? 0, output_tokens: call.output ?? 0, images: call.images ?? 0, cost,
        function_name: call.fn ?? functionOfFeature(scope.feature), skill: call.skill, provider: (call.provider ?? providerOfName(call.model) ?? "").replace("cloudflare_run", "cloudflare") || null, source: call.source ?? "api", requested_model: call.requested_model,
      },
    });
    if (scope.organizationId) await this.warn(scope.organizationId);
  }
}
