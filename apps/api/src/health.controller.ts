import { Controller, Get, Res } from "@nestjs/common";
import type { Response } from "express";
import { Public } from "./auth/context";
import { Db } from "./common/db";
import { randomString } from "./common/crypto";
import { Cache } from "./common/redis";
import { StatusService, within } from "./platform/status.service";
import { PublishQueue } from "./posts/publish.queue";

const PATIENCE_MS = 3000;

/** For monitors and for the servers themselves. */
@Controller("api/health")
export class HealthController {
  constructor(private readonly db: Db, private readonly cache: Cache, private readonly queue: PublishQueue, private readonly status: StatusService) {}

  /**
   * 503 when a part this service cannot work without is down. A worker that stands still is told, and it is no reason
   * to restart the API: the worker is another service, and it starts after this one.
   */
  @Public()
  @Get()
  async check(@Res({ passthrough: true }) res: Response) {
    const [database, cache, queue] = await Promise.all([
      this.probe(() => this.db.$queryRaw`SELECT 1`),
      this.probe(async () => {
        const key = `health:${randomString(8)}`;
        await this.cache.put(key, 1, 5);
        if ((await this.cache.get<number>(key)) !== 1) throw new Error("The cache forgot what it was told.");
      }),
      this.probe(() => this.queue.queue.getJobCounts("waiting")),
    ]);
    const beat = await within(PATIENCE_MS, this.status.beat()).catch(() => null);
    const up = [database, cache, queue].every((s) => s === "ok");
    const worker = { status: beat === null ? "unknown" : beat.alive ? "ok" : "fail", last_beat: beat?.at ?? null };
    res.setHeader("Cache-Control", "no-store");
    if (!up) res.status(503);
    return { status: up && worker.status !== "fail" ? "ok" : "degraded", time: new Date().toISOString(), checks: { database: { status: database }, cache: { status: cache }, queue: { status: queue }, worker } };
  }

  /** Why it failed stays in our log: this address is open to everybody. */
  private probe(work: () => Promise<unknown>): Promise<"ok" | "fail"> {
    return within(PATIENCE_MS, work()).then(() => "ok" as const, (e: Error) => {
      this.status.log.error(`health: ${e.message}`);
      return "fail" as const;
    });
  }
}
