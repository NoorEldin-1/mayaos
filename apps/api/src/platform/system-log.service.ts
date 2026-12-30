import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { randomUUID } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { Db } from "../common/db";
import { cut } from "../common/http";
import { aboutRequest, reportRequest } from "../common/sentry";
import { CORRELATION, correlationOf, safePath, type SystemEvent, systemLog } from "../common/system-log";

/** Beacons of visitors, files, and the log that reads itself. */
const SKIP = /^\/(api\/(health|rum|admin\/activity|website\/track|public\/site)|website\/track|storage|w)(\/|$)/;
/** So that a robot trying addresses cannot fill the table. */
const PER_MINUTE = 600;
const days = (): number => Math.max(1, Number(process.env.LOG_RETENTION_DAYS) || 30);

/** What the platform admin sees under "Activity". Failing to write it never breaks what is being written down. */
@Injectable()
export class SystemLog implements OnModuleInit {
  private readonly log = new Logger("system-log");
  private minute = 0;
  private written = 0;

  constructor(private readonly db: Db) {}

  onModuleInit(): void {
    systemLog.write = (event) => void this.keep(event);
  }

  async keep(event: SystemEvent): Promise<void> {
    const now = Math.floor(Date.now() / 60_000);
    if (now !== this.minute) [this.minute, this.written] = [now, 0];
    if (++this.written > PER_MINUTE) return;
    await this.db.system_events.create({ data: { ...event, summary: cut(event.summary, 255), path: event.path && cut(event.path, 500) } }).catch((e: Error) => this.log.warn(e.message));
  }

  /** Writes down each request that changes something or is refused. Who sent it is known only when it ends. */
  follow = (req: Request, res: Response, next: NextFunction): void => {
    const [started, id] = [Date.now(), correlationOf(req.get(CORRELATION)) ?? randomUUID()];
    // The one who asked can name it when something goes wrong, and every line about it carries it.
    res.setHeader(CORRELATION, id);
    const path = safePath(req.originalUrl);
    res.on("finish", () => {
      reportRequest(started, res.statusCode, aboutRequest(req, path, id));
      const reading = ["GET", "HEAD", "OPTIONS"].includes(req.method);
      if ((reading && res.statusCode < 400) || SKIP.test(path)) return;
      const { user, organization, session } = req.ctx ?? {};
      systemLog.write({
        type: "request", correlation_id: id, summary: `${req.method} ${cut(path, 180)} → ${res.statusCode}`, method: req.method, path, status: res.statusCode, duration_ms: Date.now() - started,
        user_id: user?.id ?? null, organization_id: organization?.id ?? null, ip: req.ip, ...(session?.impersonator_id ? { meta: { impersonator_id: session.impersonator_id } } : {}),
      });
    });
    next();
  };

  async prune(now = Date.now()): Promise<number> {
    return (await this.db.system_events.deleteMany({ where: { created_at: { lt: new Date(now - days() * 86_400_000) } } })).count;
  }
}
