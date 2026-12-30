import { Injectable } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { QuotaService } from "../ai/quota.service";
import { monthStart } from "../business/usage.service";
import { Db } from "../common/db";
import { Licenses } from "./licenses.service";

/** What is counted for each section, and how many of it make one unit above the plan. */
export const METERS: Record<string, { unit: string; per: number }> = {
  omnichannel: { unit: "contacts", per: 1000 }, "operations-hub": { unit: "meetings", per: 1 }, marketing: { unit: "images", per: 1 }, support: { unit: "tickets", per: 1 },
};
export const METER_KEYS = Object.keys(METERS) as [string, ...string[]];
type Org = Pick<organizations, "id" | "subscription_tier" | "trial_ends_at">;

/** Counts the month. It never stops anybody: what is above the plan is only shown, and priced for the platform. */
@Injectable()
export class SectionMeters {
  constructor(private readonly db: Db, private readonly quota: QuotaService, private readonly licenses: Licenses) {}

  async used(organizationId: string, meter: string): Promise<number> {
    const own = { organization_id: organizationId };
    const created_at = { gte: monthStart() };
    switch (meter) {
      case "omnichannel": {
        // Somebody who wrote on two channels is one person when their card is known.
        const [row] = await this.db.$queryRaw<{ n: number }[]>`SELECT COUNT(DISTINCT c.contact_id)::int AS n FROM conversations c WHERE c.organization_id = ${organizationId} AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.created_at >= ${monthStart()})`;
        return row.n;
      }
      case "operations-hub":
        return this.db.meetings.count({ where: { ...own, created_at, OR: [{ external_id: { startsWith: "mic-" } }, { external_id: { startsWith: "recorded-" } }] } });
      case "marketing":
        return this.db.ai_usage.count({ where: { ...own, created_at, function_name: { startsWith: "ai-marketing" }, images: { gt: 0 } } });
      case "support":
        return this.db.support_tickets.count({ where: { ...own, created_at } });
      default:
        return 0;
    }
  }

  /** Pieces of about 2000 tokens the hub read. Only shown. */
  async chunks(organizationId: string): Promise<number> {
    const { _sum } = await this.db.ai_usage.aggregate({ where: { organization_id: organizationId, created_at: { gte: monthStart() }, function_name: { startsWith: "ai-operations-hub" } }, _sum: { input_tokens: true, output_tokens: true } });
    return Math.ceil(((_sum.input_tokens ?? 0) + (_sum.output_tokens ?? 0)) / 2000);
  }

  /** What was written for this workspace, then its plan. Null means no limit. */
  async limit(org: Org, meter: string): Promise<number | null> {
    if (await this.licenses.unlimited(org.id)) return null;
    const row = await this.db.workspace_modules.findUnique({ where: { organization_id_module: { organization_id: org.id, module: meter } }, select: { settings: true } });
    const own = Math.floor(Number((row?.settings as { count_cap?: number } | null)?.count_cap ?? 0));
    if (own > 0) return own;
    const planned = (await this.quota.planLimits(org)).feature_counts?.[meter];
    return planned === undefined || planned === null ? null : Math.max(0, Math.floor(Number(planned)));
  }

  async view(org: Org, meter: string) {
    const { unit, per } = METERS[meter];
    const [used, limit] = await Promise.all([this.used(org.id, meter), this.limit(org, meter)]);
    const share = limit ? used / limit : null;
    return {
      module: meter, used, limit, unit, unlimited: limit === null, percent_used: share === null ? null : Math.min(100, Math.round(share * 100)),
      status: share === null || share < 0.8 ? "ok" : share < 1 ? "warning" : "exhausted", overage_units: limit === null || used <= limit ? 0 : Math.ceil((used - limit) / per), overage_per: per,
    };
  }

  all(org: Org) {
    return Promise.all(METER_KEYS.map((meter) => this.view(org, meter)));
  }

  /** Dollars above the plan, for the platform admin. */
  async overage(org: Org, meter: string): Promise<number> {
    const price = Number((await this.quota.planLimits(org)).overage_prices?.[meter] ?? 0);
    return price > 0 ? Math.round((await this.view(org, meter)).overage_units * price * 100) / 100 : 0;
  }
}
