import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Job, Worker } from "bullmq";
import { AppModule } from "./app.module";
import { Db } from "./common/db";
import { Cache } from "./common/redis";
import { Publisher } from "./posts/publisher.service";
import { PublishQueue, QUEUE, VerifyJob } from "./posts/publish.queue";

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();
  const log = new Logger("worker");
  const publisher = app.get(Publisher);
  const queue = app.get(PublishQueue).queue;

  const jobs: Record<string, (job: Job) => Promise<unknown>> = {
    "publish-due": () => publisher.publishDue(),
    "verify-post": (job) => publisher.verify(job.data as VerifyJob),
    "prune-sessions": () => app.get(Db).sessions.deleteMany({ where: { expires_at: { lt: new Date() } } }),
  };

  // Off unless switched on: two servers sharing the same data must not both publish it.
  if (process.env.PUBLISH_SCHEDULED === "true") await queue.upsertJobScheduler("publish-due", { pattern: "* * * * *" });
  else {
    await queue.removeJobScheduler("publish-due");
    log.warn("Scheduled publishing is off (PUBLISH_SCHEDULED is not \"true\").");
  }
  await queue.upsertJobScheduler("prune-sessions", { pattern: "0 3 * * *" });

  const worker = new Worker(QUEUE, async (job) => jobs[job.name]?.(job), { connection: app.get(Cache).redis.duplicate(), concurrency: 4 });
  worker.on("failed", (job, error) => log.error(`${job?.name}: ${error.message}`));
  process.once("SIGTERM", () => void worker.close());
  log.log("Worker started.");
}

void main();
