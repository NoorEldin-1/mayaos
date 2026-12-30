import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse } from "../common/http";
import { Cache } from "../common/redis";
import { automationInput, AutomationsService, Step } from "./automations.service";
import { EventData, Events } from "./events";
import { Actor, hasRole, Me } from "./support";

type Input = z.infer<typeof automationInput>;
/** Ends that brought something. */
const DONE = ["done", "success", "partial", "simulated"];

@Controller("api/automations")
export class AutomationsController {
  constructor(private readonly db: Db, private readonly events: Events, private readonly cache: Cache, private readonly service: AutomationsService) {}

  @Get()
  async index(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [automations, counts] = await Promise.all([
      this.db.automations.findMany({ where: own, orderBy: { created_at: "desc" } }),
      this.db.automation_runs.groupBy({ by: ["automation_id", "status"], where: own, _count: { _all: true } }),
    ]);
    const count = (id: string, status: string) => counts.find((c) => c.automation_id === id && c.status === status)?._count._all ?? 0;
    return { automations: automations.map((a) => ({ ...a, webhook_token: undefined, webhook_secret: undefined, graph: undefined, created_by: undefined, steps: a.kind === "graph" ? (a.steps as unknown as { tool: string }[]).map(({ tool }) => ({ type: tool })) : hasRole(me.role, "ADMIN") ? a.steps : (a.steps as unknown as Step[]).map(({ type }) => ({ type })), waiting: count(a.id, "waiting"), done: DONE.reduce((sum, s) => sum + count(a.id, s), 0), failed: count(a.id, "failed"),
    })) };
  }

  @Get("runs")
  async runs(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [runs, automations] = await Promise.all([this.db.automation_runs.findMany({ where: own, orderBy: { created_at: "desc" }, take: 50 }), this.db.automations.findMany({ where: own, select: { id: true, name: true } })]);
    return { runs: runs.map(({ steps: _steps, vars: _vars, graph: _graph, state: _state, results: _results, ...r }) => ({ ...r, name: automations.find((a) => a.id === r.automation_id)?.name ?? null })) };
  }

  /** Shows what would happen, and does nothing. */
  @MinRole("ADMIN")
  @Post("preview")
  @HttpCode(200)
  preview(@Body() body: unknown) {
    const words = z.string().max(1000).nullish();
    const { sample, ...input } = parse(automationInput.pick({ config: true, steps: true }).extend({ sample: z.object({ name: words, text: words, title: words, phone: words, email: words, channel: words, amount: z.coerce.number().nullish() }) }), body);
    return this.service.preview(input, sample);
  }

  @MinRole("ADMIN")
  @Post()
  async create(@Body() body: unknown, @Me() me: Actor) {
    const data = await this.input(body, me);
    const row = await this.db.automations.create({ data: { ...this.columns(data), organization_id: me.org.id } });
    await this.events.record(me.org.id, me.user.id, "created", "automations", row.id, row.name);
    return row;
  }

  @MinRole("ADMIN")
  @Put(":id")
  async update(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    if ((await this.own(id, me)).kind === "graph") throw new ApiError(422, "This automation is a drawing now. Change it on the canvas.");
    const row = await this.db.automations.update({ where: { id }, data: this.columns(await this.input(body, me)) });
    if (!row.active) await this.stopWaiting(id);
    await this.events.record(me.org.id, me.user.id, "updated", "automations", id, row.name);
    return row;
  }

  @MinRole("ADMIN")
  @Post(":id/active")
  @HttpCode(200)
  async toggle(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { active } = parse(z.object({ active: z.boolean() }), body);
    const { name } = await this.own(id, me);
    // What still waits belongs to an automation that is on.
    if (!active) await this.stopWaiting(id);
    await this.events.record(me.org.id, me.user.id, active ? "turned_on" : "turned_off", "automations", id, name);
    return this.db.automations.update({ where: { id }, data: { active, ...(active ? { consecutive_failures: 0 } : {}) } });
  }

  @MinRole("ADMIN")
  @Post(":id/run")
  async run(@Param("id") id: string, @Me() me: Actor) {
    const row = await this.own(id, me);
    await limitAi(this.cache, me.user.id);
    return this.events.start(row, {}, { by: "manual", userId: me.user.id });
  }

  @MinRole("ADMIN")
  @Post("runs/:id/retry")
  async retry(@Param("id") id: string, @Me() me: Actor) {
    const run = found(await this.db.automation_runs.findFirst({ where: { id, organization_id: me.org.id, status: "failed" } }));
    return this.events.start(await this.own(run.automation_id, me), run.data as EventData, { by: "replay", userId: me.user.id });
  }

  @MinRole("ADMIN")
  @Post("runs/:id/cancel")
  @HttpCode(200)
  async cancel(@Param("id") id: string, @Me() me: Actor) {
    const { count } = await this.db.automation_runs.updateMany({ where: { id, organization_id: me.org.id, status: { in: ["waiting", "queued"] } }, data: { status: "cancelled", resume_at: null, finished_at: new Date() } });
    if (!count) throw new ApiError(422, "This run is not waiting any more.");
    return { message: "Cancelled." };
  }

  @MinRole("ADMIN")
  @Delete(":id")
  async remove(@Param("id") id: string, @Me() me: Actor) {
    const { name } = await this.own(id, me);
    await this.db.$transaction([this.db.automation_runs.deleteMany({ where: { automation_id: id } }), this.db.automations.delete({ where: { id } })]);
    await this.events.record(me.org.id, me.user.id, "deleted", "automations", id, name);
    return { message: "Deleted." };
  }

  private stopWaiting(id: string) {
    return this.db.automation_runs.updateMany({ where: { automation_id: id, status: "waiting" }, data: { status: "cancelled", resume_at: null, finished_at: new Date() } });
  }

  private async own(id: string, me: Actor) {
    return found(await this.db.automations.findFirst({ where: { id, organization_id: me.org.id } }));
  }

  private async input(body: unknown, me: Actor): Promise<Input> {
    const data = parse(automationInput, body);
    for (const s of data.steps) {
      if (s.type === "post" && !(await this.db.integrations.count({ where: { id: s.integration_id, organization_id: me.org.id } }))) throw invalid({ steps: "Choose one of your channels." });
      if (s.type === "task" && s.assignee_id && !(await this.db.user_organizations.count({ where: { organization_id: me.org.id, user_id: s.assignee_id, disabled: false } }))) throw invalid({ steps: "Choose someone from your team." });
      // Only a customer's message brings a conversation to answer in.
      if (["reply", "label"].includes(s.type) && !["message.received", "ticket.created", "lead.created"].includes(data.trigger)) throw invalid({ steps: "Replying needs a trigger that comes from a customer." });
    }
    return data;
  }

  private columns({ config, steps, ...rest }: Input) {
    return { ...rest, config: config as Prisma.InputJsonObject, steps: steps as Prisma.InputJsonArray };
  }
}
