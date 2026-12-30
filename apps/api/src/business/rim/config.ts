import type { Plan } from "../../billing/plans";

/** Every number of the module. A workspace can have its own, see RimSettings. */
export const RIM = {
  bootstrapDays: 30,
  drift: { alertAt: 0.5, crisisAt: 0.65, perSide: 40, least: 3, pauseDays: 14, improvement: 0.15 },
  recovery: { angry: 3, delinquent: 70, prior: 0.05, sentimentWeight: 0.3, signalWeight: 0.4, ofMonth: 0.2, ofLifetime: 0.02, leastOffer: 10, validHours: 48, leastSpent: 100, cooldownDays: 30 },
  // Three complaints are looked at and never enough: see `worth` in the hunt.
  hunt: { freshDays: 3, least: 5, immediateAbove: 10, windowHours: 4, cooldownHours: 24 },
  gap: { weights: { desire: 0.4, prevalence: 0.3, feasibility: 0.2, fit: 0.1 }, feasibility: 0.5, days: 90, stars: 4, least: 3, taskAt: 0.75 },
  pricing: { competitors: 5, keepDays: 90 },
  predict: { least: 15, sure: 0.75, leadHours: 72 },
  discovery: { days: 7, relevance: 0.5 },
  learning: { most: 0.3, least: -0.2, months: 6, samples: 5 },
  governance: { hour: 10, day: 50, waiting: 20, sameTypeDay: 3 },
  /** Days until it is worth asking what came of it. */
  after: { trigger_recovery: 30, hunt_competitor_vulnerability: 14, monitor_pricing: 30, predict_strike: 30, detect_semantic_drift: 14 },
} as const;

/** What a customer has to be asked about first. Each one keeps its records in a table of its own. */
export const SKILLS = ["trigger_recovery", "hunt_competitor_vulnerability", "monitor_pricing", "predict_strike"] as const;
export type Skill = (typeof SKILLS)[number];
export const LEARNERS = [...SKILLS, "analyze_feature_gap", "detect_semantic_drift", "competitor_auto_discovery"] as const;
export type Learner = (typeof LEARNERS)[number];
export const OUTCOMES = ["success", "partial", "failed", "paradox_confirmed", "tenant_rejected", "not_evaluated"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** The drift that calls for a word: below 0.20 aligned, 0.35 normal, 0.50 watch, 0.65 warning, and above that a crisis. */
export const driftLevel = (drift: number): string => (drift < 0.2 ? "aligned" : drift < 0.35 ? "normal" : drift < 0.5 ? "watch" : drift < 0.65 ? "warning" : "crisis");

export interface Features {
  shield: boolean;
  sword_vulnerability: boolean;
  sword_feature_gap: boolean;
  sword_pricing: boolean;
  sword_predict: boolean;
  /** Null means no limit, here and below. */
  auto_competitors: number | null;
  manual_competitors: number | null;
  recovery_per_month: number | null;
  max_offer_value: number;
  campaigns_per_month: number | null;
  max_campaign_budget: number | null;
  feature_gap_competitors: number;
  drift_hours: number;
}
const NOTHING: Features = {
  shield: false, sword_vulnerability: false, sword_feature_gap: false, sword_pricing: false, sword_predict: false, auto_competitors: 0, manual_competitors: 0, recovery_per_month: 0, max_offer_value: 0, campaigns_per_month: 0, max_campaign_budget: 0,
  feature_gap_competitors: 0, drift_hours: 168,
};
const MIDDLE: Features = {
  ...NOTHING, shield: true, sword_vulnerability: true, sword_feature_gap: true, auto_competitors: 5, manual_competitors: 5, recovery_per_month: 25, max_offer_value: 200, campaigns_per_month: 3, max_campaign_budget: 500, feature_gap_competitors: 3, drift_hours: 24,
};
/** Until the platform admin writes something else on the plan, under "rim". */
export const PLAN_RIM: Record<Plan | "FREE", Features> = {
  FREE: NOTHING,
  STANDARD: { ...NOTHING, shield: true, recovery_per_month: 5, max_offer_value: 50 },
  PRO: MIDDLE,
  TEAM: MIDDLE,
  ULTIMATE: {
    shield: true, sword_vulnerability: true, sword_feature_gap: true, sword_pricing: true, sword_predict: true, auto_competitors: 10, manual_competitors: null, recovery_per_month: null, max_offer_value: 1000, campaigns_per_month: null, max_campaign_budget: null,
    feature_gap_competitors: 10, drift_hours: 6,
  },
};

export const OFFERS = ["discount", "free_month", "upgrade", "refund", "gift"] as const;
export const TROUBLES = ["outage", "bug", "pricing_outrage", "customer_service_fail", "security_incident", "feature_missing", "other"] as const;
export const ANSWERS = ["switch_campaign", "social_post", "sales_outreach", "combo"] as const;
export const GAP_KINDS = ["reporting", "collaboration", "integrations", "ui", "other"] as const;
export const GAP_ACTIONS = ["build", "partial_build", "partner", "ignore"] as const;
export const GAP_STATUSES = ["detected", "in_roadmap", "built", "dismissed"] as const;
export const PRICE_CHANGES = ["price_increase", "price_decrease", "tier_added", "tier_removed", "promotion_started", "promotion_ended", "feature_repositioning", "strategy_shift", "none"] as const;
export const PRICE_ACTIONS = ["no_action", "social_post", "sales_talking_points", "pricing_campaign", "value_add_bonus"] as const;
export const COMPETITION = ["direct", "indirect", "aspirational"] as const;
export const SIZES = ["similar", "larger", "smaller"] as const;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "Apex" is in "Apex is down", and not in "apexes". */
export const names = (text: string, name: string): boolean => name.trim() !== "" && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name.trim())}(?![\\p{L}\\p{N}])`, "iu").test(text);
