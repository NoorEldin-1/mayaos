import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Job, Worker } from "bullmq";
import { StrategyService } from "./ai/strategy.service";
import { AppModule } from "./app.module";
import { AutomationsService } from "./business/automations.service";
import { AutomationRules } from "./business/automations/rules.service";
import { FlowRuns } from "./business/automations/runs.service";
import { TicketTriage } from "./business/desk/triage.service";
import { HubDecisions } from "./business/hub/decisions.service";
import { OmniService } from "./business/hub/omni.service";
import { LegalLibrary } from "./business/legal/library.service";
import { RimRounds } from "./business/rim/rounds.service";
import { GoogleMeet } from "./business/meetings/google-meet.service";
import { MeetingsService } from "./business/meetings/meetings.service";
import { KnowledgeService } from "./business/knowledge/knowledge.service";
import { PromptLibrary } from "./business/onboarding/library.service";
import { RemindersService } from "./business/reminders.service";
import { WarehouseAi } from "./business/warehouse/warehouse-ai.service";
import { WarehouseAutopilot } from "./business/warehouse/autopilot.service";
import { Db } from "./common/db";
import { whereIn } from "./common/http";
import { SystemLog } from "./platform/system-log.service";
import { systemLog } from "./common/system-log";
import { Cache } from "./common/redis";
import { CalendarReminders } from "./business/time/reminders.service";
import { CalendarReview } from "./business/time/review.service";
import { CalendarSync } from "./business/time/sync.service";
import { PageInsightsService } from "./insights/page-insights.service";
import { UpkeepService } from "./insights/upkeep.service";
import { ConnectionHealth } from "./integrations/health.service";
import { ZohoSync } from "./business/crm/zoho.service";
import { MetaGrantCheck } from "./integrations/meta/grant-check";
import { SiteBuilder } from "./business/website/builder.service";
import { ContentJobs } from "./marketing/content/jobs.service";
import { AdCare } from "./ads/campaigns/care.service";
import { ContentPlans } from "./marketing/content/plans.service";
import { EmailCampaigns } from "./marketing/email.service";
import { PostScores } from "./marketing/engagement/scores.service";
import { PostStats } from "./marketing/engagement/stats.service";
import { InboundService } from "./messaging/inbound.service";
import { InboxAi } from "./messaging/inbox-ai.service";
import { Mailboxes } from "./messaging/mailbox.service";
import { StatusService } from "./platform/status.service";
import { LicenseKeys } from "./licensing/keys.service";
import { LicenseSweeps } from "./licensing/sweeps.service";
import { LICENSING } from "./licensing/config";
import { Publisher } from "./posts/publisher.service";
import { PublishQueue, QUEUE, SLOW_QUEUE, VerifyJob } from "./posts/publish.queue";

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();
  const log = new Logger("worker");
  const publisher = app.get(Publisher);
  const queue = app.get(PublishQueue).queue;
  const strategy = app.get(StrategyService);

  const jobs: Record<string, (job: Job) => Promise<unknown>> = {
    "publish-due": () => publisher.publishDue(),
    "verify-post": (job) => publisher.verify(job.data as VerifyJob),
    "prune-sessions": () => app.get(Db).sessions.deleteMany({ where: { expires_at: { lt: new Date() } } }),
    "refresh-insights": (job) => app.get(PageInsightsService).backgroundRefresh(job.data.integrationId, job.data.days),
    "refresh-tokens": () => app.get(UpkeepService).refreshTokens(),
    "refresh-apps": () => app.get(Cache).withLock("refresh-apps", 1800, () => app.get(ConnectionHealth).renew()),
    "check-connections": () => app.get(Cache).withLock("check-connections", 3600, () => app.get(ConnectionHealth).sweep()),
    "zoho-pull": (job) => app.get(ZohoSync).pullAll(job.data?.organizationId),
    "zoho-push": () => app.get(ZohoSync).pushAll(),
    "post-metrics": () => app.get(UpkeepService).postMetrics(),
    "page-metrics": () => app.get(UpkeepService).pageMetrics(),
    "meta-webhook": (job) => app.get(InboundService).process(job.data),
    "ai-image": (job) => strategy.makeImage(job.data.id),
    "draft-media": (job) => strategy.attachMedia(job.data),
    "marketing-content": (job) => app.get(ContentJobs).run(job.data.id),
    "marketing-plan": (job) => app.get(ContentPlans).run(job.data.id, job.data.scope),
    "site-images": (job) => app.get(SiteBuilder).paint(job.data.id, job.data.user),
    "ads-results": (job) => app.get(Cache).withLock(`ads-results:${job.data?.id ?? "all"}`, 1800, () => app.get(AdCare).results(job.data?.id)),
    "ads-optimize": () => app.get(Cache).withLock("ads-optimize", 3600, () => app.get(AdCare).optimize()),
    "ads-learn": () => app.get(Cache).withLock("ads-learn", 3600, () => app.get(AdCare).learn()),
    "engagement-numbers": () => app.get(Cache).withLock("engagement-numbers", 3500, () => app.get(PostStats).hourly()),
    "engagement-poll": () => app.get(Cache).withLock("engagement-poll", 900, () => app.get(PostStats).poll()),
    // What is usual comes first: the lessons are drawn from posts judged against it.
    "engagement-weekly": () => app.get(Cache).withLock("engagement-weekly", 3600, async () => {
      await app.get(PostScores).averages();
      await app.get(PostScores).evolve();
    }),
    "strategy-plan": (job) => strategy.execute(job.data.id),
    "strategy-review": (job) => strategy.execute(job.data.id),
    "strategy-weekly": () => strategy.startWeekly(),
    "meta-grants": () => app.get(MetaGrantCheck).runAll(),
    "automation-run": (job) => app.get(FlowRuns).execute(job.data.id),
    "automation-tick": () => app.get(AutomationsService).tick(),
    "flow-tick": () => app.get(Cache).withLock("flow-tick", 280, () => app.get(FlowRuns).sweep()),
    "automation-rules": () => app.get(Cache).withLock("automation-rules", 890, () => app.get(AutomationRules).sweep()),
    "automation-rule-message": (job) => app.get(AutomationRules).message(job.data.organizationId, job.data.data),
    "inbox-agent": (job) => app.get(InboxAi).answer(job.data.conversationId, job.data.messageId),
    "inbox-files": (job) => app.get(InboundService).keepFiles(job.data.messageId),
    "inbox-prune": () => app.get(OmniService).prune(),
    "intakes-expire": () => app.get(HubDecisions).expire(),
    "mail-poll": () => app.get(Mailboxes).poll(),
    "mail-read": (job) => app.get(Mailboxes).read(job.data.cardId),
    "gmail-watch": () => app.get(Mailboxes).watch(),
    "email-tick": () => app.get(Cache).withLock("email-tick", 600, () => app.get(EmailCampaigns).tick()),
    "status-check": () => app.get(StatusService).check(),
    "meeting-read": (job) => app.get(MeetingsService).read(job.data.id),
    "meeting-sweep": () => app.get(Cache).withLock("meeting-sweep", 1800, () => app.get(MeetingsService).sweep()),
    "google-meet": (job) => app.get(GoogleMeet).sync(job.data?.organizationId),
    "ticket-assigned": (job) => app.get(TicketTriage).reachAssignee(job.data.id),
    "support-sla": () => app.get(Cache).withLock("support-sla", 900, () => app.get(TicketTriage).watch()),
    "support-close": () => app.get(Cache).withLock("support-close", 1800, () => app.get(TicketTriage).closeSolved()),
    "knowledge-index": (job) => app.get(KnowledgeService).index(job.data.type, job.data.id),
    "legal-source": (job) => app.get(LegalLibrary).process(job.data.id),
    "legal-retry": (job) => app.get(Cache).withLock(`legal-retry:${job.data?.source ?? "daily"}`, 1800, async () => {
      await (job.data?.source ? app.get(LegalLibrary).retry(job.data.source) : app.get(LegalLibrary).daily());
    }),
    "rim-round": () => app.get(Cache).withLock("rim-round", 3500, () => app.get(RimRounds).hourly()),
    "prompt-part": (job) => app.get(PromptLibrary).runPart(job.data.jobId, job.data.part),
    "prompt-assemble": (job) => app.get(PromptLibrary).assemble(job.data.jobId),
    // One round may be slower than the time to the next.
    "warehouse-tick": () => app.get(Cache).withLock("warehouse-tick", 1800, async () => {
      await app.get(WarehouseAutopilot).tick();
      await app.get(WarehouseAi).tick();
    }),
    "calendar-sync": (job) => app.get(CalendarSync).sync(job.data.id, job.data.initial),
    "calendar-sweep": () => app.get(Cache).withLock("calendar-sweep", 1800, () => app.get(CalendarSync).sweep()),
    "time-reminders": () => app.get(Cache).withLock("time-reminders", 600, () => app.get(CalendarReminders).tick()),
    "calendar-weekly": () => app.get(Cache).withLock("calendar-weekly", 3600, () => app.get(CalendarReview).weekly()),
    "log-prune": () => app.get(SystemLog).prune(),
    "licenses-daily": () => app.get(Cache).withLock("licenses-daily", 3600, () => app.get(LicenseSweeps).daily()),
    "license-keys": () => (LICENSING.keys() ? app.get(LicenseKeys).expire() : Promise.resolve(0)),
    "usage-alerts": () => app.get(Cache).withLock("usage-alerts", 3500, async () => {
      await app.get(LicenseSweeps).usage();
      await app.get(LicenseSweeps).unprofitable();
    }),
    reminders: () => app.get(RemindersService).run(),
  };
  /** Runs once a job has used up its attempts. */
  const givenUp: Record<string, (job: Job, reason: string) => Promise<unknown>> = {
    "ai-image": (job, reason) => strategy.imageFailed(job.data.id, reason),
    "strategy-plan": (job, reason) => strategy.runFailed(job.data.id, reason),
    "strategy-review": (job, reason) => strategy.runFailed(job.data.id, reason),
    "marketing-content": (job, reason) => app.get(ContentJobs).lost(job.data.id, reason),
    "marketing-plan": (job) => app.get(ContentPlans).lost(job.data.id),
    "site-images": (job) => app.get(SiteBuilder).lost(job.data.id),
    "knowledge-index": (job) => app.get(KnowledgeService).failed(job.data.type, job.data.id),
    "legal-source": (job) => app.get(LegalLibrary).lost(job.data.id),
    "prompt-part": (job, reason) => app.get(PromptLibrary).lost(job.data.jobId, job.data.part, reason),
    "prompt-assemble": (job, reason) => app.get(PromptLibrary).assembleFailed(job.data.jobId, reason),
  };
  const timetable: Record<string, string> = {
    "refresh-tokens": "0 0 * * *",
    "refresh-apps": "10 * * * *",
    "check-connections": "20 */6 * * *",
    "zoho-pull": "25 * * * *",
    "zoho-push": "*/2 * * * *",
    "post-metrics": "15 0 * * *",
    "legal-retry": "0 3 * * *",
    "prune-sessions": "0 3 * * *",
    "page-metrics": "30 3 * * *",
    "ads-results": "40 * * * *",
    "ads-optimize": "0 4 * * *",
    "ads-learn": "30 4 * * *",
    "engagement-numbers": "50 * * * *",
    "engagement-poll": "*/5 * * * *",
    "engagement-weekly": "0 3 * * 0",
    "meta-grants": "15 4 * * *",
    "strategy-weekly": "0 8 * * 1",
    "licenses-daily": "15 2 * * *",
    "license-keys": "30 2 * * *",
    "usage-alerts": "55 * * * *",
    "automation-tick": "0 * * * *",
    "flow-tick": "*/5 * * * *",
    "automation-rules": "*/15 * * * *",
    reminders: "20 * * * *",
    "warehouse-tick": "*/30 * * * *",
    "email-tick": "* * * * *",
    "status-check": "*/5 * * * *",
    "mail-poll": "*/2 * * * *",
    "intakes-expire": "10,40 * * * *",
    "gmail-watch": "30 3 * * *",
    "inbox-prune": "45 3 * * *",
    "meeting-sweep": "*/5 * * * *",
    "google-meet": "5 * * * *",
    "support-sla": "*/15 * * * *",
    "support-close": "25 * * * *",
    "rim-round": "35 * * * *",
    "calendar-sweep": "*/15 * * * *",
    "time-reminders": "*/5 * * * *",
    "calendar-weekly": "5 * * * *",
    "log-prune": "50 3 * * *",
  };

  // Off unless switched on: two servers sharing the same data must not both publish it.
  if (process.env.PUBLISH_SCHEDULED === "true") await queue.upsertJobScheduler("publish-due", { pattern: "* * * * *" });
  else {
    await queue.removeJobScheduler("publish-due");
    log.warn("Scheduled publishing is off (PUBLISH_SCHEDULED is not \"true\").");
  }
  for (const [name, pattern] of Object.entries(timetable)) await queue.upsertJobScheduler(name, { pattern });

  const workers = [QUEUE, SLOW_QUEUE].map((name) => new Worker(name, async (job) => jobs[job.name]?.(job), { connection: app.get(Cache).redis.duplicate(), concurrency: 4 }));
  for (const worker of workers) {
    worker.on("failed", (job, error) => {
      log.error(`${job?.name}: ${error.message}`);
      if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
      systemLog.write({ type: "error", summary: `${job.name}: ${error.message}`, organization_id: (job.data as { organizationId?: string } | null)?.organizationId, meta: { job: job.name, ...whereIn(error) } });
      givenUp[job.name]?.(job, error.message).catch((e: Error) => log.error(`${job.name}: ${e.message}`));
    });
  }
  process.once("SIGTERM", () => workers.forEach((w) => void w.close()));
  log.log("Worker started.");
}

void main();
