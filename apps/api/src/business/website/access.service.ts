import { Injectable } from "@nestjs/common";
import { QuotaService } from "../../ai/quota.service";
import { Db } from "../../common/db";
import { ApiError } from "../../common/http";
import { PlatformService } from "../../platform/platform.service";
import { monthStart } from "../usage.service";

export const PILLARS = ["builder", "hosting", "analytics"] as const;
export type Pillar = (typeof PILLARS)[number];
/** Null or missing means: what the platform says. */
export type OwnSwitches = Partial<Record<Pillar, boolean | null>> & { monthly_usd_cap?: number | null };

/** The three parts of the website section: the platform opens each of them for everybody, and can close one for a single workspace. */
@Injectable()
export class SiteAccess {
  constructor(private readonly db: Db, private readonly platform: PlatformService, private readonly quota: QuotaService) {}

  async of(org: string): Promise<Record<Pillar, boolean>> {
    const [all, row] = await Promise.all([this.platform.settings(), this.row(org)]);
    const own = (row?.settings ?? {}) as OwnSwitches;
    return Object.fromEntries(PILLARS.map((p) => [p, all[`website_${p}`] && row?.enabled !== false && own[p] !== false])) as Record<Pillar, boolean>;
  }

  async open(org: string, pillar: Pillar): Promise<void> {
    if (!(await this.of(org))[pillar]) throw new ApiError(404, "Not found.");
  }

  /** The month of the builder has a limit of its own, for one workspace and for all of them together. */
  async exceeded(org: string): Promise<"tenant_budget" | "global_budget" | null> {
    const spent = (organization_id?: string): Promise<number> => this.quota.spent({ function_name: { startsWith: "ai-website-" }, organization_id, created_at: { gte: monthStart() } });
    const own = ((await this.row(org))?.settings as OwnSwitches | null)?.monthly_usd_cap ?? 0;
    if (own > 0 && (await spent(org)) >= own) return "tenant_budget";
    const all = (await this.platform.settings()).website_monthly_usd ?? 0;
    return all > 0 && (await spent()) >= all ? "global_budget" : null;
  }

  async afford(org: string): Promise<void> {
    const reason = await this.exceeded(org);
    if (reason) throw new ApiError(402, reason === "tenant_budget" ? "This workspace used the AI budget of its websites for this month. Ask an admin to raise it, or try again next month." : "The AI budget of websites on the platform is used up for this month. Please try again later.", { reason_code: "WEBSITE_BUDGET_REACHED" });
  }

  private row = (org: string) => this.db.workspace_modules.findUnique({ where: { organization_id_module: { organization_id: org, module: "website" } } });
}
