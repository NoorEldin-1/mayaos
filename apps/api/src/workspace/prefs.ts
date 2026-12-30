import type { users } from "@prisma/client";

const DEFAULTS = {
  email: { post_published: true, post_failed: true, weekly_digest: false },
  push: { post_published: false, post_failed: true },
  /** What the account page asks about, one switch for each kind of news. */
  account: { product: true, digest: true, mentions: true, signin: true, password: true, invoices: true, trial: false, ai_usage: true },
};
export type NotificationPrefs = typeof DEFAULTS;
export type AccountSwitch = keyof NotificationPrefs["account"];
export const ACCOUNT_SWITCHES = Object.keys(DEFAULTS.account) as AccountSwitch[];

/** The switch that stops each kind of notification. Kinds that are not here always arrive. */
export const SWITCH_OF: Record<string, AccountSwitch> = { weekly_digest: "digest", signin: "signin", password_changed: "password", ai_limit: "ai_usage", ai_usage_80: "ai_usage", ai_usage_95: "ai_usage", ai_usage_100: "ai_usage", ai_usage_projected: "ai_usage", invoice: "invoices", license_renewal: "invoices", engagement_comment: "mentions", engagement_reaction: "mentions", engagement_mention: "mentions" };

export function effectivePrefs(user: Pick<users, "notification_prefs">): NotificationPrefs {
  const saved = (user.notification_prefs ?? {}) as Partial<NotificationPrefs>;
  return { email: { ...DEFAULTS.email, ...saved.email }, push: { ...DEFAULTS.push, ...saved.push }, account: { ...DEFAULTS.account, ...saved.account } };
}
