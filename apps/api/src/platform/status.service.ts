import { Injectable, Logger } from "@nestjs/common";
import { addDays, isoDay, today } from "../business/support";
import { Db } from "../common/db";
import { Cache } from "../common/redis";
import { appUrl } from "../mail/mail.service";

export const PARTS = ["site", "api", "database", "queue"] as const;
export type Part = (typeof PARTS)[number];
const HEARTBEAT = "status:checked";
/** Checks run every five minutes; three missed in a row mean the background work stands still. */
const STILL_MS = 16 * 60_000;
const DAYS = 90;

export const within = <T>(ms: number, work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("No answer in time.")), ms); })]).finally(() => clearTimeout(timer));
};

/** Looks at the parts of the platform from the outside and keeps one count for each day. */
@Injectable()
export class StatusService {
  readonly log = new Logger("status");

  constructor(private readonly db: Db, private readonly cache: Cache) {}

  /** Runs in the worker, which is another machine for the site and the API. */
  async check(): Promise<void> {
    const open = async (path: string) => {
      const res = await fetch(appUrl(path), { signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "MayaOS-status" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    };
    const work: Record<Part, () => Promise<unknown>> = { site: () => open("/login"), api: () => open("/api/health"), database: () => within(5000, this.db.$queryRaw`SELECT 1`), queue: () => within(5000, this.cache.redis.ping()) };
    for (const part of PARTS) {
      const ok = await work[part]().then(() => true, (e: Error) => {
        this.log.error(`${part}: ${e.message}`);
        return false;
      });
      const key = { part, day: today() };
      await this.db.status_days.upsert({ where: { part_day: key }, create: { ...key, checks: 1, failures: ok ? 0 : 1 }, update: { checks: { increment: 1 }, ...(ok ? {} : { failures: { increment: 1 } }) } });
      await this.cache.put(`status:${part}`, { ok, at: Date.now() }, 3600);
    }
    await this.cache.put(HEARTBEAT, Date.now(), 86_400);
    await this.db.status_days.deleteMany({ where: { day: { lt: addDays(today(), -DAYS - 10) } } });
  }

  /** The last sign of life of the worker, or null when it never gave one. */
  async beat(): Promise<{ at: string; alive: boolean } | null> {
    const at = await this.cache.get<number>(HEARTBEAT);
    return at ? { at: new Date(at).toISOString(), alive: Date.now() - at < STILL_MS } : null;
  }

  async report() {
    const [database, queue] = await Promise.all([within(3000, this.db.$queryRaw`SELECT 1`).then(() => true, () => false), within(3000, this.cache.redis.ping()).then(() => true, () => false)]);
    // Without the database there is nothing more to tell, and that is the news.
    if (!database || !queue) return { ok: false, parts: [{ part: "site", ok: true, days: [], uptime: null }, { part: "api", ok: true, days: [], uptime: null }, { part: "database", ok: database, days: [], uptime: null }, { part: "queue", ok: queue, days: [], uptime: null }], background: null, checked_at: null, incidents: [] };
    const from = addDays(today(), 1 - DAYS);
    const [rows, incidents, checked, site, api] = await Promise.all([
      this.db.status_days.findMany({ where: { day: { gte: from } }, orderBy: { day: "asc" } }),
      this.db.status_incidents.findMany({ where: { OR: [{ state: { not: "resolved" } }, { started_at: { gte: from } }] }, orderBy: { started_at: "desc" }, take: 30, select: { id: true, title: true, title_ar: true, body: true, body_ar: true, state: true, started_at: true, resolved_at: true } }),
      this.cache.get<number>(HEARTBEAT), this.cache.get<{ ok: boolean }>("status:site"), this.cache.get<{ ok: boolean }>("status:api"),
    ]);
    const now: Record<Part, boolean> = { site: site?.ok ?? true, api: api?.ok ?? true, database, queue };
    const parts = PARTS.map((part) => {
      const mine = rows.filter((r) => r.part === part);
      const [checks, failures] = [mine.reduce((s, r) => s + r.checks, 0), mine.reduce((s, r) => s + r.failures, 0)];
      return { part, ok: now[part], uptime: checks ? Math.floor(((checks - failures) / checks) * 10_000) / 100 : null, days: mine.map((r) => ({ day: isoDay(r.day), checks: r.checks, failures: r.failures })) };
    });
    const background = checked ? Date.now() - checked < STILL_MS : null;
    return { ok: parts.every((p) => p.ok) && background !== false && !incidents.some((i) => i.state !== "resolved"), parts, background, checked_at: checked ? new Date(checked).toISOString() : null, incidents };
  }
}
