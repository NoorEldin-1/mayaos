import { HttpException, Injectable, Logger } from "@nestjs/common";
import { type automation_runs, type automations, Prisma } from "@prisma/client";
import type { Role } from "../../auth/context";
import { aiScope } from "../../common/ai-scope";
import { Db } from "../../common/db";
import { eachOf } from "../../common/each";
import { cut, parse } from "../../common/http";
import type { FlowGraph, FlowNode, NodeResult } from "../../shared/flows";
import { PublishQueue } from "../../posts/publish.queue";
import { ActionRegistry, refuse } from "../actions/registry";
import { AutomationsService, type Step, stepInput } from "../automations.service";
import { type EventData, Events, flowScope, type StartedBy } from "../events";
import { type Actor, hasRole, settingsOf } from "../support";
import { opened } from "../tools/secrets";
import { type ReadyTool, type ToolField, Toolbox } from "../tools/tools.service";
import { begin, carryOn, type Done, type Hands, type State, WAIT } from "./graph/executor";
import { isDue } from "./graph/schedule";
import { bag, type Bag, isBag, isNumeric, said } from "./graph/values";

const FAILURES_IN_A_ROW = 3;
/** One action rarely takes this long; a run that says nothing for longer lost its worker. */
const SILENT = 30 * 60_000;
const NAMES = ["campaign_id", "lead_number", "lead_id", "deal_id", "invoice_number", "invoice_id", "ticket_id", "task_id", "conversation_id", "post_id", "id"];
/** Somebody stopped the run or deleted the automation. */
class Stopped extends Error {}

/** Runs the drawn automations, in the worker. */
@Injectable()
export class FlowRuns {
  private readonly log = new Logger("flows");

  constructor(
    private readonly db: Db, private readonly events: Events, private readonly queue: PublishQueue, private readonly registry: ActionRegistry, private readonly tools: Toolbox, private readonly steps: AutomationsService,
  ) {}

  start(flow: automations, by: StartedBy, userId: string | null, data: object = {}) {
    return this.events.start(flow, { ...(by === "replay" || flow.kind !== "graph" ? {} : bag(flow.config)), ...data }, { by, userId });
  }

  /** Every five minutes: what is due by the clock, and what was lost on the way. */
  async sweep(now = new Date()): Promise<number> {
    let started = 0;
    const flows = await this.db.automations.findMany({ where: { trigger: "schedule", active: true, kind: "graph" } });
    const open = new Map<string, boolean>();
    for (const { organization_id: org } of flows) if (!open.has(org)) open.set(org, await this.registry.enabled(org, "automations"));
    await eachOf(flows.filter((f) => open.get(f.organization_id)), this.log, (f) => f.id, async (flow) => {
      const { timezone } = await settingsOf(this.db, flow.organization_id);
      if (!isDue(flow.config, flow.last_run_at, now, timezone)) return;
      // Whoever moves the clock starts it, so two sweeps never start the same one.
      const { count } = await this.db.automations.updateMany({ where: { id: flow.id, active: true, last_run_at: flow.last_run_at }, data: { last_run_at: now } });
      if (!count) return;
      await this.start(flow, "schedule", null);
      started++;
    });
    const lost = await this.db.automation_runs.findMany({ where: { status: "running", state: { not: Prisma.DbNull }, updated_at: { lt: new Date(now.getTime() - SILENT) } }, select: { id: true }, take: 200 });
    for (const { id } of lost) await this.queue.slow.add("automation-run", { id }, { attempts: 1 });
    return started;
  }

  /** A run of either kind. */
  async execute(id: string): Promise<void> {
    const found = await this.db.automation_runs.findUnique({ where: { id } });
    if (found && !(await this.registry.working(found.organization_id))) {
      await this.db.automation_runs.updateMany({ where: { id, status: { in: ["queued", "waiting"] } }, data: { status: "failed", error: "An active subscription is required.", finished_at: new Date() } });
      return;
    }
    const flow = found && (await this.db.automations.findUnique({ where: { id: found.automation_id } }));
    if (!found || flow?.kind !== "graph") return this.steps.execute(id);
    // Taking the run and starting it are one step, so it never runs twice.
    const { count } = await this.db.automation_runs.updateMany({
      where: { id, OR: [{ status: "queued" }, { status: "waiting", resume_at: { lte: new Date(Date.now() + 1000) } }, { status: "running", state: { not: Prisma.DbNull }, updated_at: { lt: new Date(Date.now() - SILENT) } }] }, data: { status: "running", resume_at: null },
    });
    if (count) await this.work(found, flow);
  }

  private async work(run: automation_runs, flow: automations): Promise<void> {
    const org = run.organization_id;
    // A run that waited goes on with the drawing it started with, even if it was changed since.
    const graph = (run.graph ?? flow.graph) as FlowGraph | null;
    const me = await this.owner(org, run.user_id ?? flow.created_by);
    const fail = (error: string) => this.finish(run, flow, "failed", {}, error);
    if (!graph) return fail("This automation has no steps.");
    if (!me) return fail("The person this automation works for is not in the workspace any more. Open it and save it again.");
    if (!(await this.registry.enabled(org, "automations"))) return fail("The automations section is switched off.");

    const state = (run.state as unknown as State | null) ?? begin(graph, run.data as Bag);
    const { timezone } = await settingsOf(this.db, org);
    if (!run.graph) await this.db.automation_runs.updateMany({ where: { id: run.id }, data: { graph: graph as unknown as Prisma.InputJsonObject } });
    const hands: Hands = {
      timezone,
      perform: (node, inputs, context) => this.perform(node, inputs, bag(context.vars) as EventData, { me, flow, before: () => this.keep(run.id, state) }),
    };
    try {
      const outcome = await flowScope.run(run.id, () => aiScope.run({ organizationId: org, userId: me.user.id, feature: "automations" }, () => carryOn(graph, state, hands)));
      if (outcome === "waiting") return await this.wait(run.id, state);
      await this.finish(run, flow, outcome, state.results, state.error);
    } catch (e) {
      if (e instanceof Stopped) return;
      this.log.error(`${run.id}: ${(e as Error).stack}`);
      await this.finish(run, flow, "failed", state.results, "The automation stopped because of an error on our side.");
    }
  }

  /** The person whose permissions a run has, as they are now and not as they were when it was drawn. */
  private async owner(org: string, userId: string | null): Promise<Actor | null> {
    const member = userId ? await this.db.user_organizations.findFirst({ where: { organization_id: org, user_id: userId, disabled: false, user: { deleted_at: null } }, include: { user: true, organization: true } }) : null;
    return member && { org: member.organization, user: member.user, role: member.role as Role };
  }

  private async perform(node: FlowNode, given: Bag, vars: EventData, { me, flow, before }: { me: Actor; flow: automations; before: () => Promise<void> }): Promise<Done> {
    const tool = this.tools.get(node.tool ?? "");
    if (!tool) return { status: "failed", reason: "unknown_tool", detail: "This step is not available any more." };
    if (!hasRole(me.role, tool.role)) return { status: "refused", reason: "permission_denied", detail: `${me.user.name} may not do this any more.` };
    const inputs = { ...shaped(tool.fields, opened(tool.id, given)), ...tool.force };
    const reads = this.reads(tool, inputs);
    const [summary] = tool.label;
    // Looking changes nothing, so a trial shows real data as far as it can.
    if (flow.is_test_mode && !reads) return { status: "simulated", summary, detail: "Test mode: nothing was done." };
    try {
      if (tool.id === WAIT) {
        const { minutes } = parse(stepInput, { type: "wait", ...inputs }) as Extract<Step, { type: "wait" }>;
        return { status: "waiting", summary: `${summary} · ${minutes}`, until: Date.now() + minutes * 60_000 };
      }
      if (!reads) await before();
      if (tool.id.startsWith("step.")) {
        const known = { ...vars };
        const detail = await this.steps.perform(parse(stepInput, { type: tool.id.slice(5), ...(tool.id === "step.post" ? { publish: false, use_image: false } : tool.id === "step.task" ? { due_days: 1 } : {}), ...inputs }), flow, vars, true);
        const made = Object.fromEntries(Object.entries(vars).filter(([k, v]) => known[k] !== v));
        return { status: "executed", summary, detail: cut(detail, 1000), data: { ...made, result: detail } };
      }
      const { engine, name } = this.tools.action(tool)!;
      const answer = JSON.parse(JSON.stringify((await this.registry.run({ organizationId: me.org.id, me, via: "flow" }, engine, name, inputs)) ?? {})) as unknown;
      const data = isBag(answer) ? answer : { value: answer };
      const subject = NAMES.map((n) => data[n]).find((v) => (typeof v === "string" && v) || typeof v === "number");
      return { status: reads ? "read" : "executed", summary: subject ? `${summary} · ${said(subject)}` : summary, detail: said(data.delivery).startsWith("blocked") ? cut(said(data.reason) || said(data.delivery), 300) : null, data };
    } catch (e) {
      if (e instanceof Stopped) throw e;
      if (!(e instanceof HttpException)) {
        this.log.warn(`${flow.id} ${tool.id}: ${(e as Error).message}`);
        return { status: "failed", reason: "execution_failed", detail: tool.id.startsWith("step.") ? cut((e as Error).message, 300) : "This step could not be done." };
      }
      const { message, reason_code } = e.getResponse() as { message?: string; reason_code?: string };
      return { status: ["permission_denied", "module_disabled"].includes(reason_code ?? "") ? "refused" : "failed", reason: reason_code ?? "validation_failed", detail: cut(message ?? e.message, 300) };
    }
  }

  private reads(tool: ReadyTool, inputs: Bag): boolean {
    if (typeof tool.reads !== "function") return tool.reads === true;
    const read = this.tools.action(tool)!.input.safeParse(inputs);
    return read.success && tool.reads(read.data);
  }

  /** Before anything is done, so that a run whose worker died neither starts again nor does the same thing twice. */
  private async keep(id: string, state: State): Promise<void> {
    const { count } = await this.db.automation_runs.updateMany({ where: { id, status: "running" }, data: { state: state as unknown as Prisma.InputJsonObject, results: state.results as unknown as Prisma.InputJsonObject } });
    if (!count) throw new Stopped();
  }

  private async wait(id: string, state: State): Promise<void> {
    const until = Math.min(...Object.values(state.waiting));
    const { count } = await this.db.automation_runs.updateMany({
      where: { id, status: "running" }, data: { status: "waiting", resume_at: new Date(until), state: state as unknown as Prisma.InputJsonObject, results: state.results as unknown as Prisma.InputJsonObject, log: linesOf(state.results) },
    });
    if (count) await this.queue.slow.add("automation-run", { id }, { attempts: 1, delay: Math.max(0, until - Date.now()) });
  }

  private async finish(run: automation_runs, flow: automations, status: "success" | "partial" | "failed" | "simulated", results: State["results"], error: string | null): Promise<void> {
    const now = new Date();
    const { count } = await this.db.automation_runs.updateMany({
      where: { id: run.id, status: "running" }, data: { status, error: error && cut(error, 500), results: results as unknown as Prisma.InputJsonObject, state: Prisma.DbNull, log: linesOf(results), finished_at: now },
    });
    if (!count) return;
    const failed = status === "failed";
    const after = await this.db.automations.update({ where: { id: flow.id }, data: { runs: { increment: 1 }, last_run_at: now, ...(failed ? { consecutive_failures: { increment: 1 } } : { success_count: { increment: 1 }, consecutive_failures: 0 }) } });
    if (!failed) return;
    const paused = after.active && after.consecutive_failures >= FAILURES_IN_A_ROW;
    if (paused) await this.db.automations.update({ where: { id: flow.id }, data: { active: false } });
    const what = paused ? `The automation "${flow.name}" was switched off after ${after.consecutive_failures} failures in a row` : `The automation "${flow.name}" failed`;
    await this.events.tellAdmins(run.organization_id, "automation_flow_failed", `${what}: ${cut(error ?? "A step failed.", 300)}`, "/smart-automations");
  }
}

/** The lines the list of runs shows, the same for both kinds. */
const linesOf = (results: Record<string, NodeResult>): Prisma.InputJsonArray =>
  Object.entries(results).filter(([, r]) => r.tool || r.type === "filter").map(([key, r]) => ({ key, type: r.tool ?? r.type ?? "", ok: !["failed", "refused"].includes(r.status), detail: r.detail ?? r.summary ?? r.reason ?? "", ...(["skipped", "filtered"].includes(r.status) ? { stopped: true } : {}) }));

/** What was typed in a box or taken from another step, in the shape the action asks for. An empty box is not sent. */
export function shaped(fields: ToolField[], given: Bag): Bag {
  const out: Bag = {};
  for (const [name, value] of Object.entries(given)) {
    const field = fields.find((f) => f.name === name);
    const v = typeof value === "string" ? value.trim() : value;
    if (v === "" || v === null || v === undefined || name === "__proto__") continue;
    out[name] = field ? cast(field, v) : v;
  }
  return out;
}

function cast({ type, options }: ToolField, v: unknown): unknown {
  if (type === "number") return typeof v === "string" && isNumeric(v) ? Number(v) : v;
  if (type === "flag") return typeof v === "string" && /^(true|false|1|0|yes|no)$/i.test(v) ? /^(true|1|yes)$/i.test(v) : v;
  if (type === "list" || type === "object") {
    if (typeof v !== "string") return type === "list" && !Array.isArray(v) ? [v] : v;
    try {
      const read = JSON.parse(v) as unknown;
      if (typeof read === "object" && read !== null) return type === "list" && !Array.isArray(read) ? [read] : read;
    } catch {
      // Written as words between commas.
    }
    return type === "list" ? v.split(/[,،\n]/).map((p) => p.trim()).filter(Boolean) : v;
  }
  if (typeof v === "string") return options?.find((o) => o.toLowerCase() === v.toLowerCase()) ?? v;
  return said(v);
}

/** For whoever asks for a run that is not there. */
export const noRun = () => refuse("RUN_NOT_FOUND", "This run no longer exists.");
