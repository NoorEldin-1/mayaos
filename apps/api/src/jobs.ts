import type { INestApplicationContext } from "@nestjs/common";
import type { Job } from "bullmq";
import { StrategyService } from "./ai/strategy.service";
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
import { SystemLog } from "./platform/system-log.service";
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
import type { VerifyJob } from "./posts/publish.queue";

/**
 * What runs by the clock: when, and for how many seconds at most one round keeps the next one out.
 * The clock is UTC. What follows the day of a workspace runs hourly and asks for its time itself.
 */
export const TIMETABLE: Record<string, readonly [cron: string, lock: number]> = {
  "refresh-tokens": ["0 0 * * *", 3600],
  "refresh-apps": ["10 * * * *", 1800],
  "check-connections": ["20 */6 * * *", 3600],
  "zoho-pull": ["25 * * * *", 3500],
  "zoho-push": ["*/2 * * * *", 1800],
  "post-metrics": ["15 0 * * *", 10_800],
  "legal-retry": ["0 3 * * *", 1800],
  "prune-sessions": ["0 3 * * *", 600],
  "page-metrics": ["30 3 * * *", 10_800],
  "ads-results": ["40 * * * *", 1800],
  "ads-optimize": ["0 4 * * *", 3600],
  "ads-learn": ["30 4 * * *", 3600],
  "engagement-numbers": ["50 * * * *", 3500],
  "engagement-poll": ["*/5 * * * *", 900],
  "engagement-weekly": ["0 3 * * 0", 3600],
  "meta-grants": ["15 4 * * *", 3600],
  "strategy-weekly": ["0 8 * * 1", 3600],
  "licenses-daily": ["15 2 * * *", 3600],
  "license-keys": ["30 2 * * *", 600],
  "usage-alerts": ["55 * * * *", 3500],
  "automation-tick": ["0 * * * *", 1800],
  "flow-tick": ["*/5 * * * *", 280],
  "automation-rules": ["*/15 * * * *", 890],
  reminders: ["20 * * * *", 3500],
  "warehouse-tick": ["*/30 * * * *", 1800],
  "email-tick": ["* * * * *", 600],
  "status-check": ["*/5 * * * *", 240],
  "mail-poll": ["*/2 * * * *", 600],
  "intakes-expire": ["10,40 * * * *", 900],
  "gmail-watch": ["30 3 * * *", 900],
  "inbox-prune": ["45 3 * * *", 3600],
  "meeting-sweep": ["*/5 * * * *", 1800],
  "google-meet": ["5 * * * *", 3500],
  "support-sla": ["*/15 * * * *", 890],
  "support-close": ["25 * * * *", 1800],
  "rim-round": ["35 * * * *", 3500],
  "calendar-sweep": ["*/15 * * * *", 1800],
  "time-reminders": ["*/5 * * * *", 600],
  "calendar-weekly": ["5 * * * *", 3500],
  "log-prune": ["50 3 * * *", 900],
};

/** Keeping a job must outlive the look for lost ones by far, or a job that still runs is taken for lost and started again. */
export const WORKER = { concurrency: 4, lockDuration: 120_000, stalledInterval: 30_000, maxStalledCount: 1 } as const;

/** Everything the worker knows how to do. */
export function workOf(app: INestApplicationContext) {
  const publisher = app.get(Publisher);
  const strategy = app.get(StrategyService);
  const cache = app.get(Cache);

  const jobs: Record<string, (job: Job) => Promise<unknown>> = {
    "publish-due": () => publisher.publishDue(),
    "verify-post": (job) => publisher.verify(job.data as VerifyJob),
    "prune-sessions": () => app.get(Db).sessions.deleteMany({ where: { expires_at: { lt: new Date() } } }),
    "refresh-insights": (job) => app.get(PageInsightsService).backgroundRefresh(job.data.integrationId, job.data.days),
    "refresh-tokens": () => app.get(UpkeepService).refreshTokens(),
    "refresh-apps": () => app.get(ConnectionHealth).renew(),
    "check-connections": () => app.get(ConnectionHealth).sweep(),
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
    "ads-results": (job) => app.get(AdCare).results(job.data?.id),
    "ads-optimize": () => app.get(AdCare).optimize(),
    "ads-learn": () => app.get(AdCare).learn(),
    "engagement-numbers": () => app.get(PostStats).hourly(),
    "engagement-poll": () => app.get(PostStats).poll(),
    // What is usual comes first: the lessons are drawn from posts judged against it.
    "engagement-weekly": async () => {
      await app.get(PostScores).averages();
      await app.get(PostScores).evolve();
    },
    "strategy-plan": (job) => strategy.execute(job.data.id),
    "strategy-review": (job) => strategy.execute(job.data.id),
    "strategy-weekly": () => strategy.startWeekly(),
    "meta-grants": () => app.get(MetaGrantCheck).runAll(),
    "automation-run": (job) => app.get(FlowRuns).execute(job.data.id),
    "automation-tick": () => app.get(AutomationsService).tick(),
    "flow-tick": () => app.get(FlowRuns).sweep(),
    "automation-rules": () => app.get(AutomationRules).sweep(),
    "automation-rule-message": (job) => app.get(AutomationRules).message(job.data.organizationId, job.data.data),
    "inbox-agent": (job) => app.get(InboxAi).answer(job.data.conversationId, job.data.messageId),
    "inbox-files": (job) => app.get(InboundService).keepFiles(job.data.messageId),
    "inbox-prune": () => app.get(OmniService).prune(),
    "intakes-expire": () => app.get(HubDecisions).expire(),
    "mail-poll": () => app.get(Mailboxes).poll(),
    "mail-read": (job) => app.get(Mailboxes).read(job.data.cardId),
    "gmail-watch": () => app.get(Mailboxes).watch(),
    "email-tick": () => app.get(EmailCampaigns).tick(),
    "status-check": () => app.get(StatusService).check(),
    "meeting-read": (job) => app.get(MeetingsService).read(job.data.id),
    "meeting-sweep": () => app.get(MeetingsService).sweep(),
    "google-meet": (job) => app.get(GoogleMeet).sync(job.data?.organizationId),
    "ticket-assigned": (job) => app.get(TicketTriage).reachAssignee(job.data.id),
    "support-sla": () => app.get(TicketTriage).watch(),
    "support-close": () => app.get(TicketTriage).closeSolved(),
    "knowledge-index": (job) => app.get(KnowledgeService).index(job.data.type, job.data.id),
    "legal-source": (job) => app.get(LegalLibrary).process(job.data.id),
    "legal-retry": async (job) => {
      await (job.data?.source ? app.get(LegalLibrary).retry(job.data.source) : app.get(LegalLibrary).daily());
    },
    "rim-round": () => app.get(RimRounds).hourly(),
    "prompt-part": (job) => app.get(PromptLibrary).runPart(job.data.jobId, job.data.part),
    "prompt-assemble": (job) => app.get(PromptLibrary).assemble(job.data.jobId),
    // One round may be slower than the time to the next.
    "warehouse-tick": async () => {
      await app.get(WarehouseAutopilot).tick();
      await app.get(WarehouseAi).tick();
    },
    "calendar-sync": (job) => app.get(CalendarSync).sync(job.data.id, job.data.initial),
    "calendar-sweep": () => app.get(CalendarSync).sweep(),
    "time-reminders": () => app.get(CalendarReminders).tick(),
    "calendar-weekly": () => app.get(CalendarReview).weekly(),
    "log-prune": () => app.get(SystemLog).prune(),
    "licenses-daily": () => app.get(LicenseSweeps).daily(),
    "license-keys": () => (LICENSING.keys() ? app.get(LicenseKeys).expire() : Promise.resolve(0)),
    "usage-alerts": async () => {
      await app.get(LicenseSweeps).usage();
      await app.get(LicenseSweeps).unprofitable();
    },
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

  /** A round of the clock never meets itself, not even with two workers. What is about one thing only keeps out the same thing. */
  const run = async (job: Pick<Job, "name" | "data">): Promise<unknown> => {
    const work = Object.hasOwn(jobs, job.name) ? jobs[job.name] : null;
    if (!work) return null;
    if (!Object.hasOwn(TIMETABLE, job.name)) return work(job as Job);
    const about = job.data?.id ?? job.data?.source ?? job.data?.organizationId ?? "all";
    return cache.withLock(`job:${job.name}:${about}`, TIMETABLE[job.name][1], () => work(job as Job));
  };
  return { jobs, givenUp, run };
}
