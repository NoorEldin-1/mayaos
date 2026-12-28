import type { users } from "@prisma/client";

const DEFAULTS = {
  email: { post_published: true, post_failed: true, weekly_digest: false },
  push: { post_published: false, post_failed: true },
};
export type NotificationPrefs = typeof DEFAULTS;

export function effectivePrefs(user: Pick<users, "notification_prefs">): NotificationPrefs {
  const saved = (user.notification_prefs ?? {}) as Partial<NotificationPrefs>;
  return { email: { ...DEFAULTS.email, ...saved.email }, push: { ...DEFAULTS.push, ...saved.push } };
}
