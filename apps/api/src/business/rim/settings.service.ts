import { Injectable } from "@nestjs/common";
import type { rim_config } from "@prisma/client";
import { QuotaService } from "../../ai/quota.service";
import { knownTier } from "../../billing/plans";
import { Db } from "../../common/db";
import { tierOf } from "../../licensing/config";
import { refuse } from "../actions/registry";
import { addDays } from "../support";
import { monthStart } from "../usage.service";
import { type Features, PLAN_RIM, RIM } from "./config";

type Own = Partial<Features> & { alert_at?: number; crisis_at?: number };
const NOT_IN_PLAN = "This is not part of your plan. Upgrade to use it.";

/** What a workspace may do here, and how much of it is gone this month. */
@Injectable()
export class RimSettings {
  constructor(private readonly db: Db, private readonly quota: QuotaService) {}

  /** The first 30 days are counted from here. */
  async config(org: string): Promise<rim_config> {
    const where = { organization_id: org };
    const row = await this.db.rim_config.findUnique({ where });
    if (row) return row;
    await this.db.rim_config.createMany({ data: [where], skipDuplicates: true });
    return this.db.rim_config.findUniqueOrThrow({ where });
  }

  private own = async (org: string): Promise<Own> => ((await this.config(org)).overrides ?? {}) as Own;

  /** What the workspace was given comes before the plan, and that before the usual. */
  async features(org: string): Promise<Features> {
    const workspace = await this.db.organizations.findUniqueOrThrow({ where: { id: org }, select: { id: true, subscription_tier: true, trial_ends_at: true } });
    const own = await this.own(org);
    if (await this.quota.unlimited(org)) return { ...PLAN_RIM.ULTIMATE, ...own };
    const plan = (await this.quota.planLimits(workspace)) as { rim?: Partial<Features> };
    return { ...PLAN_RIM[knownTier(tierOf(workspace))], ...plan.rim, ...own };
  }

  async driftLimits(org: string): Promise<{ alertAt: number; crisisAt: number }> {
    const own = await this.own(org);
    return { alertAt: own.alert_at ?? RIM.drift.alertAt, crisisAt: own.crisis_at ?? RIM.drift.crisisAt };
  }

  async bootstrapping(org: string): Promise<boolean> {
    return (await this.config(org)).activated_at > addDays(new Date(), -RIM.bootstrapDays);
  }

  async paused(org: string): Promise<Date | null> {
    const until = (await this.config(org)).offensive_paused_until;
    return until && until > new Date() ? until : null;
  }

  async pause(org: string, days: number): Promise<void> {
    await this.config(org);
    await this.db.rim_config.update({ where: { organization_id: org }, data: { offensive_paused_until: addDays(new Date(), days) } });
  }

  async needs(org: string, feature: "sword_vulnerability" | "sword_feature_gap" | "sword_pricing" | "sword_predict", code: string): Promise<Features> {
    const features = await this.features(org);
    if (!features[feature]) throw refuse(code, NOT_IN_PLAN);
    return features;
  }

  /** Null: an offer may be made. */
  async recoveryBlock(org: string): Promise<"shield_not_in_plan" | "monthly_recovery_limit" | null> {
    const { shield, recovery_per_month: most } = await this.features(org);
    if (!shield) return "shield_not_in_plan";
    return most !== null && (await this.recoveries(org)) >= most ? "monthly_recovery_limit" : null;
  }

  async campaignBlock(org: string): Promise<"monthly_campaign_limit" | null> {
    const { campaigns_per_month: most } = await this.features(org);
    return most !== null && (await this.campaigns(org)) >= most ? "monthly_campaign_limit" : null;
  }

  recoveries(org: string): Promise<number> {
    return this.db.rim_recovery_candidates.count({ where: { organization_id: org, status: { in: ["sending", "sent", "approved"] }, executed_at: { gte: monthStart() } } });
  }

  campaigns(org: string): Promise<number> {
    return this.db.rim_competitor_events.count({ where: { organization_id: org, status: { in: ["executing", "completed"] }, executed_at: { gte: monthStart() } } });
  }

  /** The most one offer may cost. Half of it while the workspace is new here. */
  async mostOffer(org: string): Promise<number> {
    return (await this.features(org)).max_offer_value * ((await this.bootstrapping(org)) ? 0.5 : 1);
  }
}

export const overLimit = (reason: string) =>
  refuse("QUOTA_EXCEEDED", reason.endsWith("not_in_plan") ? NOT_IN_PLAN : reason === "monthly_recovery_limit" ? "Your plan's offers for this month are used up." : "Your plan's campaigns for this month are used up.", { reason });
