export interface SystemEvent {
  type: "request" | "mail_sent" | "error";
  summary: string;
  correlation_id?: string;
  method?: string;
  path?: string;
  status?: number;
  duration_ms?: number;
  user_id?: string | null;
  organization_id?: string | null;
  ip?: string;
  meta?: Record<string, string | number | null>;
}

/** Filled by the service that keeps the events, so the mail and the error filter need nothing injected. It never throws. */
export const systemLog: { write: (event: SystemEvent) => void } = { write: () => undefined };

const PLAIN_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** An address without its query, and without a part that opens something: the token of an invitation or of a password link. */
export const safePath = (url: string): string => url.split("?")[0].split("/").map((p) => (p.length >= 24 && !PLAIN_ID.test(p) ? "…" : p)).join("/");
/** A subject can hold a sign-in code. */
export const safeSubject = (subject: string): string => subject.replace(/\d{4,}/g, "••••");
