import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Worker } from "bullmq";
import { AppModule } from "./app.module";
import { whereIn } from "./common/http";
import { Cache } from "./common/redis";
import { reportError } from "./common/sentry";
import { systemLog } from "./common/system-log";
import { TIMETABLE, WORKER, workOf } from "./jobs";
import { PublishQueue, QUEUE, SLOW_QUEUE } from "./posts/publish.queue";

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();
  const log = new Logger("worker");
  const { queue } = app.get(PublishQueue);
  const { run, givenUp } = workOf(app);

  // Off unless switched on: two servers sharing the same data must not both publish it.
  if (process.env.PUBLISH_SCHEDULED === "true") await queue.upsertJobScheduler("publish-due", { pattern: "* * * * *" });
  else {
    await queue.removeJobScheduler("publish-due");
    log.warn("Scheduled publishing is off (PUBLISH_SCHEDULED is not \"true\").");
  }
  for (const [name, [pattern]] of Object.entries(TIMETABLE)) await queue.upsertJobScheduler(name, { pattern });

  const workers = [QUEUE, SLOW_QUEUE].map((name) => new Worker(name, run, { connection: app.get(Cache).redis.duplicate(), ...WORKER }));
  for (const worker of workers) {
    worker.on("failed", (job, error) => {
      log.error(`${job?.name}: ${error.message}`);
      if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
      const organizationId = (job.data as { organizationId?: string } | null)?.organizationId;
      reportError(error, { job: job.name, organization: organizationId ? { id: organizationId } : null });
      systemLog.write({ type: "error", summary: `${job.name}: ${error.message}`, organization_id: organizationId, meta: { job: job.name, ...whereIn(error) } });
      givenUp[job.name]?.(job, error.message).catch((e: Error) => log.error(`${job.name}: ${e.message}`));
    });
  }
  process.once("SIGTERM", () => workers.forEach((w) => void w.close()));
  log.log("Worker started.");
}

void main();
