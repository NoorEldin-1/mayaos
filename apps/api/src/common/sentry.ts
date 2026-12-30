import { randomBytes } from "crypto";
import type { Request } from "express";

/** Who and where an error or a slow request belongs to. No names or addresses of people: only their numbers. */
export interface About {
  correlation_id?: string;
  method?: string;
  path?: string;
  job?: string;
  user_id?: string | null;
  role?: string | null;
  organization?: { id: string; subscription_tier?: string | null; suspended_at?: Date | null } | null;
}

const share = (raw: string | undefined, otherwise: number): number => {
  const n = raw === undefined || raw === "" ? otherwise : Number(raw);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : otherwise;
};
/** Asked all day long and never interesting: they would eat the monthly allowance. */
const NOISE = /^\/(up|health|metrics|favicon\.ico|robots\.txt|api\/(health|rum|website\/track)|website\/track)$|^\/(storage|_next)\/|\.(css|js|map|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|txt)$/i;
const PER_MINUTE = 60;
let [minute, sent] = [0, 0];

function target(): { url: string; key: string } | null {
  try {
    const dsn = new URL(process.env.SENTRY_DSN ?? "");
    const parts = dsn.pathname.split("/");
    const project = parts.pop();
    return dsn.username && project ? { url: `${dsn.protocol}//${dsn.host}${parts.join("/")}/api/${project}/envelope/`, key: dsn.username } : null;
  } catch {
    return null;
  }
}

/** The lines of a trace the way Sentry reads them: the last call at the end. */
const frames = (stack: string): object[] =>
  [...stack.matchAll(/^\s+at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/gm)].slice(0, 50).reverse()
    .map(([, fn, filename, lineno, colno]) => ({ function: fn ?? "?", filename, lineno: Number(lineno), colno: Number(colno), in_app: !/node_modules|node:/.test(filename) }));

function send(type: "event" | "transaction", payload: object, about: About): void {
  const to = target();
  if (!to) return;
  const now = Math.floor(Date.now() / 60_000);
  if (now !== minute) [minute, sent] = [now, 0];
  // One broken page must not use up the whole month.
  if (++sent > PER_MINUTE) return;
  const event_id = randomBytes(16).toString("hex");
  const org = about.organization;
  const tags = { tenant_id: org?.id ?? "none", tenant_scope: org ? "tenant" : "none", app_role: about.job ? "worker" : "api", user_role: about.role ?? undefined, correlation_id: about.correlation_id, job: about.job };
  const body = [
    { event_id, sent_at: new Date().toISOString() }, { type },
    {
      event_id, timestamp: Date.now() / 1000, platform: "node", environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || "production", release: process.env.SENTRY_RELEASE || undefined, tags,
      user: about.user_id ? { id: about.user_id } : undefined, request: about.path ? { method: about.method, url: about.path } : undefined, transaction: about.job ?? `${about.method} ${about.path}`, ...payload,
      contexts: { ...(payload as { contexts?: object }).contexts, ...(org ? { tenant: { id: org.id, plan: org.subscription_tier, status: org.suspended_at ? "suspended" : "active" } } : {}) },
    },
  ].map((part) => JSON.stringify(part)).join("\n");
  void fetch(to.url, { method: "POST", body: Buffer.from(body), signal: AbortSignal.timeout(5000), headers: { "Content-Type": "application/x-sentry-envelope", "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=mayaos/1.0, sentry_key=${to.key}` } }).catch(() => undefined);
}

/** Tells Sentry about an error nobody expected. Does nothing without SENTRY_DSN, and never throws or waits. */
export function reportError(error: unknown, about: About): void {
  if (Math.random() >= share(process.env.SENTRY_SAMPLE_RATE, 1)) return;
  const e = error instanceof Error ? error : new Error(String(error));
  send("event", { level: "error", exception: { values: [{ type: e.name, value: e.message.slice(0, 1000), stacktrace: { frames: frames(e.stack ?? "") } }] } }, about);
}

/** How long a request took, for one of twenty of them. */
export function reportRequest(started: number, status: number, about: About): void {
  if (NOISE.test(about.path ?? "") || Math.random() >= share(process.env.SENTRY_TRACES_SAMPLE_RATE, 0.05)) return;
  send("transaction", { type: "transaction", start_timestamp: started / 1000, spans: [], contexts: { trace: { trace_id: randomBytes(16).toString("hex"), span_id: randomBytes(8).toString("hex"), op: "http.server", status: status < 400 ? "ok" : status < 500 ? "invalid_argument" : "internal_error" } } }, about);
}

export const aboutRequest = (req: Request, path: string, correlation_id?: string): About => ({ correlation_id, method: req.method, path, user_id: req.ctx?.user?.id, role: req.ctx?.role, organization: req.ctx?.organization });
