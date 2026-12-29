import { Body, Controller, Delete, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { agent_threads, Prisma } from "@prisma/client";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { cuid } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { Cache } from "../common/redis";
import { OperationsService } from "./operations.service";
import { RecordsService } from "./records.service";
import { RESOURCES } from "./resources";
import { Actor, FACTS, hasRole, isoDay, LANGUAGE, Me, settingsOf } from "./support";

interface Turn {
  role: "user" | "assistant";
  content: string;
  at: string;
}
interface Action {
  action: "create" | "update" | "draft_post";
  resource: string;
  id?: string;
  data: Record<string, unknown>;
}

const MAX_STEPS = 6;
const MAX_TURNS = 60;
const said = z.object({ message: z.string().min(1).max(4000), language: z.enum(["ar", "en"]).default("ar") });
const action = z.object({ action: z.enum(["create", "update", "draft_post"]), resource: z.string().catch(""), id: z.string().optional(), data: z.record(z.string(), z.unknown()) });
/** Sections the agent may write to; the rest have steps of their own. */
const WRITES = ["contacts", "deals", "activities", "tasks", "products", "expenses", "invoices", "articles", "orders"];

/** Reads the workspace with the rights of the person asking, and only ever proposes changes. */
@Controller("api/agent")
export class AgentController {
  constructor(private readonly db: Db, private readonly ai: AiService, private readonly records: RecordsService, private readonly operations: OperationsService, private readonly cache: Cache) {}

  @Get("threads")
  async index(@Me() me: Actor) {
    return { enabled: this.ai.isEnabled(), threads: await this.db.agent_threads.findMany({ where: { organization_id: me.org.id, user_id: me.user.id }, orderBy: { updated_at: "desc" }, take: 30, select: { id: true, title: true, updated_at: true } }) };
  }

  @Get("threads/:id")
  show(@Param("id") id: string, @Me() me: Actor) {
    return this.own(id, me);
  }

  @Delete("threads/:id")
  async remove(@Param("id") id: string, @Me() me: Actor) {
    await this.own(id, me);
    await this.db.agent_threads.delete({ where: { id } });
    return { message: "Deleted." };
  }

  @Post("threads")
  async start(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(said, body);
    const thread = await this.db.agent_threads.create({ data: { organization_id: me.org.id, user_id: me.user.id, title: data.message.slice(0, 80) } });
    try {
      return await this.answer(thread, data, me);
    } catch (e) {
      // Nothing was said yet, so nothing is kept.
      await this.db.agent_threads.delete({ where: { id: thread.id } });
      throw e;
    }
  }

  @Post("threads/:id/messages")
  @HttpCode(200)
  async say(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(said, body);
    const result = await this.cache.withLock(`agent:${id}`, 180, async () => this.answer(await this.own(id, me), data, me));
    if (!result) throw new ApiError(409, "Please wait for the answer.");
    return result;
  }

  /** Runs, or drops, what the agent proposed. The rights are checked again here. */
  @Post("threads/:id/decide")
  @HttpCode(200)
  async decide(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { accept, language } = parse(z.object({ accept: z.boolean(), language: z.enum(["ar", "en"]).default("ar") }), body);
    const result = await this.cache.withLock(`agent:${id}`, 60, async () => {
      const thread = await this.own(id, me);
      const pending = (thread.pending ?? []) as unknown as Action[];
      if (!pending.length) throw new ApiError(422, "There is nothing to confirm.");
      const lines: string[] = [];
      if (!accept) lines.push(language === "ar" ? "تم الإلغاء، ولم يتغير شيء." : "Cancelled. Nothing was changed.");
      else {
        for (const p of pending) {
          try {
            lines.push(`✓ ${await this.perform(p, me)}`);
          } catch (e) {
            lines.push(`✗ ${(e as Error).message}`);
          }
        }
      }
      return this.save(thread, [{ role: "assistant", content: lines.join("\n"), at: new Date().toISOString() }], []);
    });
    if (!result) throw new ApiError(409, "Please wait for the answer.");
    return result;
  }

  private async answer(thread: agent_threads, { message, language }: z.infer<typeof said>, me: Actor) {
    await limitAi(this.cache, me.user.id);
    const history = thread.messages as unknown as Turn[];
    if (history.length >= MAX_TURNS) throw new ApiError(422, "This conversation is long. Start a new one.");
    const settings = await settingsOf(this.db, me.org.id);
    const messages: object[] = [
      {
        role: "system",
        content:
          `You are the operations assistant inside the workspace "${me.org.name.replace(/["\n]/g, " ")}". Today is ${isoDay(new Date())}. Currency: ${settings.currency}. The person is ${me.user.name.replace(/\n/g, " ")} (${me.role}). ` +
          `Look things up with the tools before answering about data, and look up the id of a record before linking or updating it. To change anything call propose_action: the person confirms it on screen, so never say that it is done. You cannot delete, send messages or publish. ${FACTS} Be brief. Answer in the language of the person; if unclear, in ${LANGUAGE[language]}.`,
      },
      ...history.slice(-20).map(({ role, content }) => ({ role, content })),
      { role: "user", content: message },
    ];
    const pending: Action[] = [];
    let reply = "";
    for (let i = 0; i < MAX_STEPS; i++) {
      const answer = await this.ai.withTools(messages, this.tools(me));
      const calls = Array.isArray(answer.tool_calls) ? answer.tool_calls.slice(0, 8) : [];
      reply = String(answer.content ?? "");
      if (!calls.length) break;
      messages.push({ role: "assistant", content: answer.content ?? null, tool_calls: calls });
      for (const call of calls) {
        const result = await this.useTool(String(call.function?.name), String(call.function?.arguments ?? "{}"), me, pending).catch((e: Error) => ({ error: e.message }));
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 12_000) });
      }
    }
    const now = new Date().toISOString();
    const fallback = pending.length ? (language === "ar" ? "راجع التغييرات المقترحة وأكدها." : "Review the proposed changes and confirm them.") : language === "ar" ? "لم أصل إلى إجابة. جرّب سؤالًا أبسط." : "I could not reach an answer. Try a simpler question.";
    return this.save(thread, [{ role: "user", content: message, at: now }, { role: "assistant", content: reply || fallback, at: now }], pending);
  }

  private async useTool(name: string, raw: string, me: Actor, pending: Action[]): Promise<unknown> {
    const args = JSON.parse(raw) as Record<string, unknown>;
    if (name === "overview") return this.operations.overview(me);
    if (name === "find_records") {
      const { data, total } = await this.records.list(String(args.resource), me, { q: args.query, ...(args.filters as object) });
      return { total, rows: data.slice(0, 20).map(brief) };
    }
    if (name === "describe_record") return z.toJSONSchema(RESOURCES[this.writable(String(args.resource), me)].schema, { io: "input", unrepresentable: "any" });
    if (name === "list_people") {
      const rows = await this.db.user_organizations.findMany({ where: { organization_id: me.org.id, disabled: false, user: { deleted_at: null } }, include: { user: { select: { id: true, name: true } } } });
      return rows.map((r) => r.user);
    }
    if (name === "list_channels") return this.db.integrations.findMany({ where: { organization_id: me.org.id, disabled: false }, select: { id: true, name: true, identifier: true } });
    if (name === "propose_action") {
      const p = parse(action, args);
      if (pending.length >= 10) throw new Error("Too many changes at once.");
      if (p.action !== "draft_post") {
        const { schema } = RESOURCES[this.writable(p.resource, me)];
        // Checked now, so the model can correct itself before anyone is asked.
        parse(p.action === "update" ? schema.partial() : schema, p.data);
        if (p.action === "update") await this.records.get(p.resource, p.id ?? "", me);
      } else if (!p.data.content) throw new Error("The post needs content.");
      pending.push(p);
      return { status: "waiting for the person to confirm" };
    }
    throw new Error("Unknown tool.");
  }

  private async perform(p: Action, me: Actor): Promise<string> {
    if (p.action === "draft_post") {
      const channel = p.data.integration_id ? await this.db.integrations.findFirst({ where: { id: String(p.data.integration_id), organization_id: me.org.id } }) : null;
      await this.db.posts.create({ data: { id: cuid(), organization_id: me.org.id, integration_id: channel?.id, content: String(p.data.content).slice(0, 10_000), source: "agent", state: "DRAFT", published_at: new Date(Date.now() + 86_400_000) } });
      return "post";
    }
    const name = this.writable(p.resource, me);
    const row = p.action === "create" ? await this.records.create(name, p.data, me) : await this.records.update(name, p.id ?? "", p.data, me);
    const label = row[RESOURCES[name].label];
    return `${name}: ${typeof label === "number" ? `#${label}` : String(label ?? "").slice(0, 100)}`;
  }

  private writable(name: string, me: Actor): string {
    if (!WRITES.includes(name)) throw new Error("This section cannot be changed from here.");
    if (!hasRole(me.role, RESOURCES[name].write)) throw new Error("This person is not allowed to change that.");
    return name;
  }

  private tools(me: Actor): object[] {
    const readable = Object.keys(RESOURCES).filter((k) => hasRole(me.role, RESOURCES[k].read));
    const writable = WRITES.filter((k) => hasRole(me.role, RESOURCES[k].write));
    const tool = (name: string, description: string, properties: object, required: string[] = []) => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
    const what = { type: "string", enum: writable };
    return [
      tool("overview", "What needs attention now across the workspace, with counts.", {}),
      tool("find_records", "Search one section. Returns up to 20 rows and the total.", { resource: { type: "string", enum: readable }, query: { type: "string" }, filters: { type: "object", description: "Exact values, for example {\"status\":\"open\"} or {\"stage\":\"won\"}" } }, ["resource"]),
      tool("describe_record", "The fields a section accepts. Call it before proposing a change.", { resource: what }, ["resource"]),
      tool("list_people", "Team members with their ids, for assigning.", {}),
      tool("list_channels", "Connected social channels with their ids.", {}),
      tool("propose_action", "Propose a change for the person to confirm. draft_post takes data {content, integration_id?}.", { action: { type: "string", enum: ["create", "update", "draft_post"] }, resource: what, id: { type: "string" }, data: { type: "object" } }, ["action", "data"]),
    ];
  }

  private async save(thread: agent_threads, turns: Turn[], pending: Action[]) {
    const messages = [...(thread.messages as unknown as Turn[]), ...turns];
    return this.db.agent_threads.update({ where: { id: thread.id }, data: { messages: messages as unknown as Prisma.InputJsonArray, pending: pending as unknown as Prisma.InputJsonArray } });
  }

  private async own(id: string, me: Actor): Promise<agent_threads> {
    return found(await this.db.agent_threads.findFirst({ where: { id, organization_id: me.org.id, user_id: me.user.id } }));
  }
}

/** Long texts would fill the model's memory. */
const brief = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== null && !["organization_id", "updated_at", "transcript", "assessment", "review"].includes(k)).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 300) : v]));
