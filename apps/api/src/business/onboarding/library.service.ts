import { Injectable, Logger } from "@nestjs/common";
import type { generation_job_parts, generation_jobs, Prisma } from "@prisma/client";
import { classify, humanReason } from "../../ai/failures";
import { AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { cut, found } from "../../common/http";
import { PublishQueue } from "../../posts/publish.queue";
import { refuse } from "../actions/registry";
import { assemble, pillarNames } from "./assemble";
import { callFor, PARTS, readPart, WAVES } from "./parts";
import { WorkspacePrompts } from "./prompts.service";
import type { Answers } from "./selector";
import { type BusinessAnswers, channelsOf, contextOf, governanceOf, type PartKey } from "./templates";

const TYPE = "prompt_library";
/** Trying again changes nothing about these. */
const POINTLESS = new Set(["quota_exhausted", "ai_not_configured", "client_error"]);
/** Refusals of our own that pass after a minute; every other one of ours stays until somebody changes something. */
const WAIT = new Set(["rate_limited", "rate_limit_reached"]);
const RETRIES = 1;
const RATE_LIMIT_WAIT = 60_000;
/** A run without any sign of life for this long lost its worker. */
const STALE = 20 * 60_000;
const OPEN = ["running", "assembling"];

export const answersOf = (row: { scene1: Prisma.JsonValue; scene2: Prisma.JsonValue; scene3_answers: Prisma.JsonValue; answers: Prisma.JsonValue } | null): BusinessAnswers => ({
  scene1: (row?.scene1 ?? {}) as Answers, scene2: (row?.scene2 ?? {}) as Answers, scene3: (row?.scene3_answers ?? {}) as Answers, later: (row?.answers ?? {}) as Answers,
});

/**
 * Writes the library of a workspace part by part, on the queue. The rows of the parts say how far it is:
 * the last part of a wave starts the next one, and the last of all puts the library together.
 */
@Injectable()
export class PromptLibrary {
  private readonly log = new Logger("prompt-library");

  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly queue: PublishQueue) {}

  /**
   * The library is written after the third step, and the rules of approval come after that one. So at the end the part
   * that speaks about them is written once more, and the others are taken over as they are.
   */
  async refreshRules(organizationId: string): Promise<void> {
    const [before, onboarding] = await Promise.all([this.latest(organizationId), this.db.workspace_onboarding.findUnique({ where: { organization_id: organizationId } })]);
    if (!before || before.status === "failed" || !Object.keys(governanceOf(answersOf(onboarding).later)).length) return;
    const ready = await this.db.generation_job_parts.findMany({ where: { job_id: before.id, status: "completed", part: { not: "a3" } } });
    await this.start(organizationId, before.generated_by, ready);
  }

  /** Only one run of a workspace counts: a new one closes those before it. */
  async start(organizationId: string, generatedBy: string, ready: generation_job_parts[] = []): Promise<generation_jobs> {
    const job = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${organizationId} FOR UPDATE`;
      const onboarding = await tx.workspace_onboarding.findUnique({ where: { organization_id: organizationId } });
      if (!Object.keys(answersOf(onboarding).scene1).length) throw refuse("no_answers", "Complete the wizard before generating prompts.");
      await tx.generation_jobs.updateMany({
        where: { organization_id: organizationId, type: TYPE, status: { in: OPEN } }, data: { status: "failed", error_message: "A newer run took the place of this one.", completed_at: new Date() },
      });
      await tx.workspace_onboarding.update({ where: { organization_id: organizationId }, data: { generation_status: "running", generation_error: null } });
      return tx.generation_jobs.create({
        data: { organization_id: organizationId, type: TYPE, status: "running", generated_by: generatedBy, started_at: new Date(), parts: { create: PARTS.map((p) => { const same = ready.find((r) => r.part === p.key); return { organization_id: organizationId, part: p.key, ...(same ? { status: "completed", payload: same.payload as Prisma.InputJsonValue, completed_at: new Date() } : {}) }; }) } },
      });
    });
    await this.advance(job.id);
    return job;
  }

  /** One part: one call to the AI. A part that is already written costs nothing when it is asked for again. */
  async runPart(jobId: string, key: PartKey): Promise<void> {
    const row = await this.db.generation_job_parts.findUnique({ where: { job_id_part: { job_id: jobId, part: key } }, include: { job: true } });
    const part = PARTS.find((p) => p.key === key);
    if (!row || !part || row.job.status !== "running") return;
    if (row.status !== "completed") {
      await this.db.generation_job_parts.update({ where: { id: row.id }, data: { status: "running", attempt: { increment: 1 }, started_at: new Date(), error_message: null, error_code: null } });
      try {
        const [onboarding, b1] = await Promise.all([
          this.db.workspace_onboarding.findUnique({ where: { organization_id: row.organization_id } }), this.db.generation_job_parts.findUnique({ where: { job_id_part: { job_id: jobId, part: "b1" } } }),
        ]);
        const { skill, messages, options } = callFor(part, contextOf(answersOf(onboarding), pillarNames(b1?.payload)), jobId);
        const result = await this.ai.chat({ organizationId: row.organization_id, userId: null, fn: "ai-onboarding", module: "onboarding", skill }, messages, options);
        const payload = readPart(part, result) as Prisma.InputJsonObject;
        await this.db.generation_job_parts.update({ where: { id: row.id }, data: { status: "completed", payload, completed_at: new Date() } });
      } catch (e) {
        await this.partFailed(row, (e as Error).message, classify(e));
      }
    }
    await this.advance(jobId);
  }

  /** The queue gave up on it: the worker died or was too slow. */
  async lost(jobId: string, key: PartKey, reason: string): Promise<void> {
    const row = await this.db.generation_job_parts.findUnique({ where: { job_id_part: { job_id: jobId, part: key } } });
    if (!row || row.status !== "running") return;
    await this.partFailed(row, reason, "provider_down");
    await this.advance(jobId);
  }

  private async partFailed(row: generation_job_parts, message: string, code: string): Promise<void> {
    this.log.warn(`${row.job_id}: part ${row.part} failed (${code}): ${message}`);
    await this.db.generation_job_parts.update({ where: { id: row.id }, data: { status: "failed", error_message: cut(message, 2000), error_code: code, completed_at: new Date() } });
  }

  /** Called after every part. Under a lock, so that of two parts that end together only one starts what comes next. */
  async advance(jobId: string, delay = 0): Promise<void> {
    const next = await this.db.$transaction(async (tx): Promise<PartKey[] | "assemble" | null> => {
      const [job] = await tx.$queryRaw<{ status: string }[]>`SELECT "status" FROM "generation_jobs" WHERE "id" = ${jobId} FOR UPDATE`;
      if (job?.status !== "running") return null;
      const parts = new Map((await tx.generation_job_parts.findMany({ where: { job_id: jobId }, select: { part: true, status: true } })).map((p) => [p.part, p.status]));
      for (const wave of WAVES) {
        const keys = PARTS.filter((p) => p.wave === wave).map((p) => p.key);
        const waiting = keys.filter((k) => parts.get(k) === "pending");
        if (waiting.length) {
          await tx.generation_job_parts.updateMany({ where: { job_id: jobId, part: { in: waiting } }, data: { status: "running", started_at: new Date() } });
          return waiting;
        }
        if (keys.some((k) => parts.get(k) === "running")) return null;
      }
      await tx.generation_jobs.update({ where: { id: jobId }, data: { status: "assembling" } });
      return "assemble";
    });
    if (next === "assemble") await this.queue.slow.add("prompt-assemble", { jobId });
    else if (next) await this.queue.slow.addBulk(next.map((part) => ({ name: "prompt-part", data: { jobId, part }, opts: { delay } })));
  }

  /** Decides what a missing part costs: another try, the whole run, or only its own fields. */
  async assemble(jobId: string): Promise<void> {
    const job = await this.db.generation_jobs.findUnique({ where: { id: jobId }, include: { parts: true } });
    if (job?.status !== "assembling") return;
    const missing = PARTS.filter((p) => p.required).map((p) => job.parts.find((r) => r.part === p.key)).filter((r): r is generation_job_parts => r !== undefined && r.status !== "completed");
    if (missing.length) {
      if (job.retry_pass < RETRIES && missing.some((m) => WAIT.has(m.error_code ?? "") || !(POINTLESS.has(m.error_code ?? "") || refused(m)))) {
        await this.db.$transaction([
          this.db.generation_job_parts.updateMany({ where: { id: { in: missing.map((m) => m.id) } }, data: { status: "pending" } }),
          this.db.generation_jobs.updateMany({ where: { id: jobId, status: "assembling" }, data: { status: "running", retry_pass: { increment: 1 } } }),
        ]);
        return this.advance(jobId, missing.some((m) => WAIT.has(m.error_code ?? "")) ? RATE_LIMIT_WAIT : 0);
      }
      const causes = [...new Set(missing.map((m) => m.error_code))];
      return this.fail(job, `Required prompt part(s) failed: ${missing.map((m) => m.part).join(", ")}${causes.length === 1 ? ` — ${refused(missing[0]) ? missing[0].error_message : humanReason(causes[0])}` : ""}`);
    }
    try {
      const onboarding = await this.db.workspace_onboarding.findUnique({ where: { organization_id: job.organization_id } });
      const parts = Object.fromEntries(job.parts.filter((p) => p.status === "completed").map((p) => [p.part, p.payload]));
      const library = assemble(parts, channelsOf(answersOf(onboarding).scene2), (text) => this.log.warn(`${jobId}: ${text}`));
      // What the owner wrote by hand is not the AI's to throw away.
      await this.prompts.write(job.organization_id, (current) => ({ ...library, agent_instructions: current?.agent_instructions ?? library.agent_instructions }), job.generated_by, async (tx, row) => {
        const { count } = await tx.generation_jobs.updateMany({
          where: { id: jobId, status: "assembling" },
          data: { status: "completed", result: { prompts_id: row.id, version: row.version }, error_message: null, completed_at: new Date(), duration_ms: Date.now() - (job.started_at ?? job.created_at).getTime() },
        });
        if (!count) throw new Superseded();
        await tx.workspace_onboarding.update({ where: { organization_id: job.organization_id }, data: { generation_status: "completed", generation_error: null, prompt_version: row.version } });
      });
    } catch (e) {
      if (!(e instanceof Superseded)) await this.fail(job, (e as Error).message);
    }
  }

  async assembleFailed(jobId: string, reason: string): Promise<void> {
    const job = await this.db.generation_jobs.findUnique({ where: { id: jobId } });
    if (job) await this.fail(job, reason);
  }

  private async fail(job: generation_jobs, message: string): Promise<void> {
    const error = cut(message, 2000);
    const { count } = await this.db.generation_jobs.updateMany({ where: { id: job.id, status: { in: OPEN } }, data: { status: "failed", error_message: error, completed_at: new Date() } });
    if (!count) return;
    this.log.warn(`${job.id}: ${error}`);
    await this.db.workspace_onboarding.updateMany({ where: { organization_id: job.organization_id }, data: { generation_status: "failed", generation_error: error } });
  }

  async latest(organizationId: string): Promise<generation_jobs | null> {
    const job = await this.db.generation_jobs.findFirst({ where: { organization_id: organizationId, type: TYPE }, orderBy: { created_at: "desc" }, include: { parts: true } });
    return job && this.awake(job);
  }

  async status(organizationId: string, jobId: string) {
    const row = found(await this.db.generation_jobs.findFirst({ where: { id: jobId, organization_id: organizationId, type: TYPE }, include: { parts: true } }));
    const job = await this.awake(row);
    const parts = PARTS.flatMap((p) => row.parts.filter((r) => r.part === p.key).map((r) => ({ part: r.part, status: r.status })));
    const done = parts.filter((p) => p.status === "completed").length;
    return {
      status: job.status, ready: job.status === "completed", version: (job.result as { version?: number } | null)?.version ?? null, error: job.error_message,
      parts_total: parts.length, parts_completed: done, progress_pct: parts.length ? Math.round((100 * done) / parts.length) : null, parts,
    };
  }

  /** Without this a run whose worker was stopped would say "running" for ever. */
  private async awake(job: generation_jobs & { parts: generation_job_parts[] }): Promise<generation_jobs> {
    const signs = [job.updated_at, ...job.parts.flatMap((p) => [p.started_at, p.completed_at])].map((d) => d?.getTime() ?? 0);
    if (!OPEN.includes(job.status) || Math.max(...signs) > Date.now() - STALE) return job;
    await this.fail(job, "The run stopped before it was finished. Start it again.");
    return found(await this.db.generation_jobs.findUnique({ where: { id: job.id } }));
  }
}

class Superseded extends Error {}

/** Our own budget or switch said no, in words made for the person who reads them. */
const refused = (part: generation_job_parts): boolean => OURS.test(part.error_code ?? "");
const OURS = /^(ai_disabled|ai_stopped|tenant_ai_disabled|rate_limit_reached|plan_allowance_reached|.+_(cap|budget)_reached)$/;
