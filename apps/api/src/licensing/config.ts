import type { organizations } from "@prisma/client";

const count = (name: string, otherwise: number): number => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) && n >= 0 ? Math.floor(n) : otherwise;
};

/** Read on every use, so that a test or a restart changes them. */
export const LICENSING = {
  /** Until this is on, nobody is stopped: no trial, no lock, no reminders. */
  enforced: (): boolean => process.env.BILLING_ENFORCE === "true",
  trialDays: (): number => count("BILLING_TRIAL_DAYS", 14),
  graceDays: (): number => count("BILLING_GRACE_DAYS", 7),
  /** What a workspace may do while it tries. */
  trialPlan: (): string => process.env.BILLING_TRIAL_PLAN || "TEAM",
  /** Until this is on, every plan has every section. */
  plansDecide: (): boolean => process.env.LICENSING_PLAN_DRIVES_FEATURES === "true",
  overflowDays: (): number => count("LICENSING_OVERFLOW_DAYS", 30),
  keys: (): boolean => process.env.LICENSING_KEYS_ENABLED === "true",
  keyPrefix: (): string => (process.env.LICENSING_KEY_PREFIX || "MAYA").toUpperCase().replace(/[^A-Z0-9]/g, "") || "MAYA",
  keyTriesPerMinute: (): number => count("LICENSING_ACTIVATION_THROTTLE", 10),
};
export const REMINDER_DAYS = [14, 7, 1] as const;

type Tried = Pick<organizations, "subscription_tier"> & { trial_ends_at?: Date | null };
export const onTrial = (org: Tried, now = new Date()): boolean => LICENSING.enforced() && org.subscription_tier === "FREE" && Boolean(org.trial_ends_at && org.trial_ends_at > now);
/** The plan that counts today: during the trial it is a paid one. */
export const tierOf = (org: Tried): string => (onTrial(org) ? LICENSING.trialPlan() : org.subscription_tier);
/** Given to a new workspace. Those that were here before billing was switched on keep working without an end. */
export const trialStart = (): { trial_ends_at?: Date } => (LICENSING.enforced() ? { trial_ends_at: new Date(Date.now() + LICENSING.trialDays() * 86_400_000) } : {});
