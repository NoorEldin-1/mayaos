import { Injectable } from "@nestjs/common";
import { type automation_runs, type automations, Prisma } from "@prisma/client";
import { decryptString, encryptString, randomString } from "../../common/crypto";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { appUrl } from "../../mail/mail.service";
import { FLOW_EVENTS, FLOW_TEMPLATES, type FlowGraph, FREQUENCIES, TRIGGER_TYPES } from "../../shared/flows";
import { type ActionContext, refuse } from "../actions/registry";
import type { Step } from "../automations.service";
import { TRIGGERS } from "../events";
import { hasRole, settingsOf } from "../support";
import { hidden, hiddenIn, sealed } from "../tools/secrets";
import { Toolbox } from "../tools/tools.service";
import { cleanSchedule } from "./graph/schedule";
import { checkGraph, fromSteps, type Snapshot, snapshot } from "./graph/shape";
import { bag, isBag, said } from "./graph/values";
import { drawn } from "./legacy";
import { FlowRuns, noRun } from "./runs.service";

type TriggerType = (typeof TRIGGER_TYPES)[number];
export interface FlowInput {
  name?: string | null;
  description?: string | null;
  trigger_type?: string | null;
  trigger_config?: unknown;
  graph?: unknown;
  steps?: unknown;
  enabled?: boolean | null;
  is_test_mode?: boolean | null;
  webhook_require_signature?: boolean | null;
}

const WHY = {
  INVALID_GRAPH: "This drawing cannot be read.", GRAPH_TOO_LARGE: "An automation can have 50 steps and 100 lines at most.", CYCLE_DETECTED: "The steps go around in a circle. Remove one of the lines.",
};
const typeOf = (trigger: string): TriggerType => (trigger === "schedule" ? "scheduled" : trigger === "manual" || trigger === "webhook" ? trigger : "event");

/** The drawn automations: what the list and the canvas do. */
@Injectable()
export class Flows {
  constructor(private readonly db: Db, private readonly tools: Toolbox, private readonly runs: FlowRuns) {}

  /** Everything the canvas offers this person. */
  async board(ctx: ActionContext) {
    const [tools, { timezone }] = await Promise.all([this.tools.listFor(ctx.organizationId, ctx.me?.role ?? "USER"), settingsOf(this.db, ctx.organizationId)]);
    return { tools, events: FLOW_EVENTS, templates: FLOW_TEMPLATES, frequencies: FREQUENCIES, timezone };
  }

  async list(ctx: ActionContext) {
    const rows = await this.db.automations.findMany({ where: { organization_id: ctx.organizationId }, orderBy: [{ created_at: "desc" }, { id: "desc" }] });
    return { status: "ok", flows: rows.map((f) => this.summary(f, ctx)), count: rows.length };
  }

  async get(ctx: ActionContext, id: string | null | undefined) {
    return { status: "ok", flow: await this.detail(await this.one(ctx.organizationId, id), ctx) };
  }

  async create(ctx: ActionContext, input: FlowInput) {
    const name = input.name?.trim();
    if (!name) throw refuse("MISSING_NAME", "Give the automation a name.");
    const drawing = this.drawing(input);
    const { trigger, config } = await this.start(ctx.organizationId, input, "manual");
    const flow = await this.db.automations.create({
      data: {
        organization_id: ctx.organizationId, kind: "graph", name: cut(name, 200), description: input.description ? cut(input.description, 500) : null, trigger, config, ...drawing, active: input.enabled === true, is_test_mode: input.is_test_mode === true, created_by: ctx.me?.user.id, webhook_require_signature: input.webhook_require_signature === true, ...this.keys(trigger),
      },
    });
    return { status: "ok", flow_id: flow.id, flow: await this.detail(flow, ctx) };
  }

  async update(ctx: ActionContext, id: string | null | undefined, input: FlowInput) {
    const flow = await this.one(ctx.organizationId, id);
    const redraws = input.graph !== undefined || input.steps !== undefined;
    const restarts = input.trigger_type !== undefined || input.trigger_config !== undefined;
    const listed = flow.kind !== "graph";
    const data: Prisma.automationsUpdateInput = {};
    if (input.name?.trim()) data.name = cut(input.name.trim(), 200);
    if (input.description !== undefined) data.description = input.description === null ? null : cut(input.description, 500);
    // A list that is changed on the canvas is a drawing from then on.
    if (redraws || (listed && (restarts || input.is_test_mode !== undefined))) Object.assign(data, this.drawing(redraws ? input : { graph: this.graphOf(flow) }, this.graphOf(flow)), { kind: "graph", created_by: ctx.me?.user.id ?? flow.created_by });
    let { trigger } = flow;
    if (restarts || (listed && data.kind)) {
      const start = await this.start(ctx.organizationId, restarts ? input : { trigger_type: typeOf(flow.trigger), trigger_config: this.configOf(flow) }, typeOf(flow.trigger));
      ({ trigger } = start);
      Object.assign(data, start);
    }
    if (input.is_test_mode !== undefined && input.is_test_mode !== null) data.is_test_mode = input.is_test_mode;
    if (input.webhook_require_signature !== undefined && input.webhook_require_signature !== null) data.webhook_require_signature = input.webhook_require_signature;
    const saved = await this.db.automations.update({ where: { id: flow.id }, data: { ...data, ...this.keys(trigger, flow) } });
    return { status: "ok", flow_id: flow.id, flow: await this.detail(saved, ctx) };
  }

  async toggle(ctx: ActionContext, id: string | null | undefined, enabled?: boolean | null) {
    const flow = await this.one(ctx.organizationId, id);
    const active = enabled ?? !flow.active;
    // Switched on again after it failed: it gets its three chances anew. What still waits belongs to an automation that is on.
    await this.db.automations.update({ where: { id: flow.id }, data: { active, ...(active ? { consecutive_failures: 0 } : {}) } });
    if (!active) await this.db.automation_runs.updateMany({ where: { automation_id: flow.id, status: "waiting" }, data: { status: "cancelled", resume_at: null, finished_at: new Date() } });
    return { status: "ok", flow_id: flow.id, enabled: active };
  }

  async remove(ctx: ActionContext, id: string | null | undefined) {
    const flow = await this.one(ctx.organizationId, id);
    await this.db.$transaction([this.db.automation_runs.deleteMany({ where: { automation_id: flow.id } }), this.db.automations.delete({ where: { id: flow.id } })]);
    return { status: "ok", deleted: true };
  }

  /** The answer comes before the work is done: a loop with pictures takes longer than a page may wait. */
  async run(ctx: ActionContext, id: string | null | undefined) {
    const flow = await this.one(ctx.organizationId, id);
    if (flow.kind === "graph" ? !flow.graph : !(flow.steps as unknown[]).length) throw refuse("NO_STEPS", "Add at least one step first.");
    return { status: "ok", flow_id: flow.id, run: this.shownRun(await this.runs.start(flow, "manual", ctx.me?.user.id ?? null)) };
  }

  /** The same event again, with the automation as it is now. */
  async replay(ctx: ActionContext, runId: string | null | undefined) {
    const run = await this.ownRun(ctx.organizationId, runId);
    const flow = await this.one(ctx.organizationId, run.automation_id);
    return { status: "ok", flow_id: flow.id, run: this.shownRun(await this.runs.start(flow, "replay", ctx.me?.user.id ?? null, run.data as object)) };
  }

  async getRun(ctx: ActionContext, runId: string | null | undefined) {
    return { status: "ok", run: this.shownRun(await this.ownRun(ctx.organizationId, runId)) };
  }

  /* ── Pieces ─────────────────────────────────────────────────────────── */

  private async one(org: string, id: string | null | undefined): Promise<automations> {
    const flow = id ? await this.db.automations.findFirst({ where: { id, organization_id: org } }) : null;
    if (!flow) throw refuse("FLOW_NOT_FOUND", "This automation no longer exists.");
    return flow;
  }

  private async ownRun(org: string, id: string | null | undefined): Promise<automation_runs> {
    const run = id ? await this.db.automation_runs.findFirst({ where: { id, organization_id: org } }) : null;
    if (!run) throw noRun();
    return run;
  }

  private drawing(input: FlowInput, before: FlowGraph | null = null): { graph: Prisma.InputJsonObject | typeof Prisma.DbNull; steps: Prisma.InputJsonArray } {
    const listed = (Array.isArray(input.steps) ? input.steps : []).filter(isBag).map((s) => ({ key: said(s.key), tool: said(s.tool), inputs: bag(s.inputs) }));
    // Unknown steps go first, so that the line between the others stays whole.
    const wanted = input.graph ?? (listed.length ? fromSteps(listed.filter((s) => this.tools.isStep(s.tool))) : null);
    if (wanted === null) return { graph: Prisma.DbNull, steps: [] };
    const checked = checkGraph(wanted, this.tools.isStep);
    if ("reason_code" in checked) throw refuse(checked.reason_code, WHY[checked.reason_code]);
    const graph = sealed(checked.graph, before);
    return { graph: graph as unknown as Prisma.InputJsonObject, steps: snapshot(graph) as unknown as Prisma.InputJsonArray };
  }

  private async start(org: string, input: FlowInput, usual: TriggerType): Promise<{ trigger: string; config: Prisma.InputJsonObject }> {
    const type = (TRIGGER_TYPES as readonly unknown[]).includes(input.trigger_type) ? (input.trigger_type as TriggerType) : usual;
    if (type === "scheduled") return { trigger: "schedule", config: cleanSchedule(input.trigger_config, (await settingsOf(this.db, org)).timezone) };
    const event = said(bag(input.trigger_config).event);
    // An event nobody knows would never come.
    if (type === "event") return FLOW_EVENTS.some((e) => e.key === event) && (TRIGGERS as readonly string[]).includes(event) ? { trigger: event, config: { event } } : { trigger: "manual", config: {} };
    return { trigger: type, config: {} };
  }

  /** An address nobody can guess, and a secret to sign with. Both are made once. */
  private keys(trigger: string, flow?: automations): { webhook_token?: string; webhook_secret?: string } {
    if (trigger !== "webhook") return {};
    return { ...(flow?.webhook_token ? {} : { webhook_token: `whk_${randomString(48)}` }), ...(flow?.webhook_secret ? {} : { webhook_secret: encryptString(`whsec_${randomString(48)}`) }) };
  }

  private graphOf(flow: automations): FlowGraph | null {
    return flow.kind === "graph" ? (flow.graph as FlowGraph | null) : drawn(flow.steps as unknown as Step[], bag(flow.config));
  }

  private configOf(flow: automations): object {
    if (flow.kind === "graph") return bag(flow.config);
    const { hour, weekday } = bag(flow.config);
    if (flow.trigger === "schedule") return { frequency: typeof weekday === "number" ? "weekly" : "daily", time: `${String(hour ?? 9).padStart(2, "0")}:00`, day_of_week: weekday ?? 1 };
    return typeOf(flow.trigger) === "event" ? { event: flow.trigger } : {};
  }

  private summary(f: automations, ctx: ActionContext) {
    const admin = !ctx.me || hasRole(ctx.me.role, "ADMIN");
    const hook = admin && f.trigger === "webhook" && f.webhook_token;
    return {
      id: f.id, kind: f.kind, name: f.name, description: f.description, trigger_type: typeOf(f.trigger), trigger_config: this.configOf(f), webhook_url: hook ? appUrl(`/api/webhooks/automation/${f.webhook_token}`) : null, webhook_secret: hook && f.webhook_secret ? decryptString(f.webhook_secret) : null,
      webhook_require_signature: f.webhook_require_signature, enabled: f.active, is_test_mode: f.is_test_mode, steps_count: (f.steps as unknown[]).length, runs: f.runs, success_count: f.success_count, consecutive_failures: f.consecutive_failures, last_run_at: f.last_run_at,
    };
  }

  private async detail(flow: automations, ctx: ActionContext) {
    const recent = await this.db.automation_runs.findMany({ where: { automation_id: flow.id }, orderBy: [{ created_at: "desc" }, { id: "desc" }], take: 10 });
    return { ...this.summary(flow, ctx), graph: hiddenIn(this.graphOf(flow)), steps: (flow.steps as unknown as Snapshot).map((s) => (s.inputs ? { ...s, inputs: hidden(s.tool, s.inputs) } : s)), recent_runs: recent.map((r) => this.shownRun(r)) };
  }

  private shownRun(r: automation_runs) {
    return { id: r.id, status: r.status, trigger: r.started_by, step_results: r.results ?? {}, error: r.error, ran_at: r.created_at, finished_at: r.finished_at, resume_at: r.resume_at };
  }
}
