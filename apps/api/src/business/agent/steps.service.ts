import { Injectable, Logger } from "@nestjs/common";
import type { agent_actions, Prisma } from "@prisma/client";
import { AiQuotaError } from "../../ai/failures";
import { Db } from "../../common/db";
import { ApiError, clean, cut } from "../../common/http";
import { TOOLS } from "../../shared/tools";
import { ActionRegistry, subjectOf } from "../actions/registry";
import { type Bag, bag, dig, said } from "../automations/graph/values";
import type { Actor } from "../support";
import { isSecret } from "../tools/secrets";
import { AgentCatalog, type AgentTool } from "./catalog.service";

/** Wait this long for a yes. What was right an hour ago may not be right any more. */
const PATIENCE = 3_600_000;
const MOST = 10;
/** The server stopped in the middle; nobody will finish it. */
const STUCK = 15 * 60_000;
const RESULT = /\{\{\s*steps\.(\d+)\.([\w.]+)\s*\}\}/g;
const RESULT_IN = /\{\{\s*steps\.\d+\./;
const ONLY_RESULT = /^\s*\{\{\s*steps\.(\d+)\.([\w.]+)\s*\}\}\s*$/;

// `type` and not `interface`: these are kept as JSON.
export type Step = { n: number; tool: string; label: [string, string]; risk: string; input: Bag; /** Held for a yes whatever the workspace decided. */ ask?: boolean };
export type Done = { tool: string; label: [string, string]; status: "executed" | "failed" | "refused" | "skipped"; about: string | null; text: string | null; /** What it can be found by later. */ ids?: Bag; href: string | null; reason?: string; detail?: string; quota?: boolean };
export type Card = { id: string; kind: string; risk: string; status: string; steps: { tool: string; label: [string, string]; risk: string; input: Bag }[]; results: Done[]; expires_at: Date | null };
export type ClientStep = { tool: string; action: string; input: Bag };

const PAGES: Record<string, string> = {
  marketing: "/marketing", ops: "/operations-hub", omni: "/inbox", sales: "/sales", support: "/support", finance: "/finance", website: "/website", catalog: "/products", orders: "/sales#orders", warehouse: "/warehouse", hr: "/hr",
  time: "/time", legal: "/legal-advisor", collections: "/finance#collections", reputation: "/reputation-intelligence", gbp: "/google-scoring", callcenter: "/call-center", bi: "/operations-hub", usage: "/usage", automations: "/smart-automations", memory: "/ai-agent",
};
/** What an answer is known by, and what of it is worth reading; the first that is there. */
const NAMES = ["summary", "lead_number", "invoice_number", "ticket_number", "order_number", "name", "title", "task_title", "subject"];
const TEXTS = ["answer", "executive_summary", "reply", "caption", "proposal_text", "suggested_reply", "response", "invoice_text", "document", "analysis", "content", "text"];
const LINKS = /^(https:\/\/|\/)[^\s]+$/;

/** Collects what the model wants to do in one turn, asks where it has to, and does the rest. */
@Injectable()
export class AgentSteps {
  private readonly log = new Logger("agent");

  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly catalog: AgentCatalog) {}

  /** Checked while the model can still put it right, before anybody is asked. */
  add(steps: Step[], tool: AgentTool, given: unknown, ask = false): { step: number } {
    if (steps.length >= MOST) throw new Error("Too many changes at once.");
    let input = bag(clean(bag(given)));
    const secret = Object.keys(input).find((k) => isSecret(tool.id, k));
    if (secret) throw new Error(`Leave out ${secret}: a key does not belong in a conversation. The connected app is used.`);
    const from = JSON.stringify(input).matchAll(RESULT);
    for (const [, at] of from) {
      const earlier = steps.find((s) => s.n === Number(at));
      if (!earlier) throw new Error(`There is no step ${at} before this one.`);
      if (tool.risk === "critical" || earlier.risk === "critical") throw new Error("This has to be confirmed by itself, so it cannot use the result of another step or give one. Look the value up first.");
    }
    const check = (i: Bag) => tool.input.safeParse({ ...i, ...TOOLS[tool.id].force });
    // Models like to send every field, also those they have nothing for.
    const said = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== null));
    if (!check(input).success && check(said).success) input = said;
    const { success, error } = check(input);
    // What an earlier step will give is not known yet.
    const wrong = success ? [] : error.issues.filter((i) => !JSON.stringify(input[String(i.path[0])] ?? null).includes("{{"));
    const empty = tool.needs.filter((k) => input[k] === undefined || input[k] === null || input[k] === "");
    if (wrong.length || empty.length) throw new Error(`${[...empty.map((k) => `${k} is needed`), ...wrong.map((i) => `${i.path.join(".") || "input"}: ${i.message}`)].join("; ")}. The input is: ${this.catalog.help(tool)}`);
    steps.push({ n: steps.length + 1, tool: tool.id, label: tool.label, risk: tool.risk, input, ...(ask ? { ask } : {}) });
    return { step: steps.length };
  }

  /** Only looks something up, so it is done at once. */
  look(me: Actor, tool: AgentTool, input: unknown): Promise<unknown> {
    const given = bag(clean(bag(input)));
    if (RESULT_IN.test(JSON.stringify(given))) throw new Error("Nothing was done yet, so there is no result to use here.");
    const [engine, name] = (TOOLS[tool.id].action ?? "").split(":");
    return this.registry.run({ organizationId: me.org.id, me, via: "agent" }, engine, name, { ...given, ...TOOLS[tool.id].force });
  }

  /** Several changes wait together as one plan. What cannot be undone always waits by itself, so nobody says yes to it by the way. */
  async settle(me: Actor, threadId: string, steps: Step[], planFirst: boolean): Promise<string[]> {
    const cards: string[] = [];
    for (const s of steps.filter((x) => x.risk === "critical")) cards.push((await this.hold(me, threadId, "action", [s])).id);
    const rest = steps.filter((s) => s.risk !== "critical");
    if (rest.length > 1 || (rest.length && planFirst)) cards.push((await this.hold(me, threadId, "plan", rest)).id);
    else if (rest.length) {
      const [step] = rest;
      if (step.ask || (step.risk === "risky" && (await this.asksFirst(me.org.id)))) cards.push((await this.hold(me, threadId, "action", rest)).id);
      else {
        const { result } = await this.act(me, step, step.input);
        cards.push((await this.keep(me, threadId, "action", rest, { status: result.status, results: [result] })).id);
      }
    }
    return cards;
  }

  /** A yes or a no, once. What is done is what was kept here, not what the screen sends. */
  async decide(me: Actor, threadId: string, id: string, accept: boolean): Promise<void> {
    const mine = { id, thread_id: threadId, organization_id: me.org.id, user_id: me.user.id };
    const { count } = await this.db.agent_actions.updateMany({ where: { ...mine, status: "pending", OR: [{ expires_at: null }, { expires_at: { gt: new Date() } }] }, data: { status: accept ? "running" : "rejected" } });
    if (!count) {
      const row = await this.db.agent_actions.findFirst({ where: mine });
      if (!row) throw new ApiError(404, "Not found.");
      throw new ApiError(422, row.status === "pending" ? "This waited too long. Ask for it again." : "This was already decided.", { reason_code: row.status === "pending" ? "EXPIRED" : "ALREADY_DECIDED" });
    }
    if (!accept) return;
    const row = await this.db.agent_actions.findUniqueOrThrow({ where: { id } });
    const results = await this.follow(me, row.steps as unknown as Step[]);
    const good = results.filter((r) => r.status === "executed").length;
    await this.db.agent_actions.update({ where: { id }, data: { status: good === results.length ? "executed" : good ? "partial" : "failed", results: results as unknown as Prisma.InputJsonArray } });
  }

  async cards(threadId: string): Promise<Card[]> {
    return (await this.db.agent_actions.findMany({ where: { thread_id: threadId }, orderBy: { created_at: "asc" } })).map((r) => this.card(r));
  }

  /** On unless an admin of the workspace switched it off. */
  async asksFirst(organizationId: string): Promise<boolean> {
    const row = await this.db.workspace_modules.findUnique({ where: { organization_id_module: { organization_id: organizationId, module: "agent" } }, select: { settings: true } });
    return bag(row?.settings).confirm_risky !== false;
  }

  async setAsksFirst(organizationId: string, on: boolean): Promise<void> {
    const where = { organization_id_module: { organization_id: organizationId, module: "agent" } };
    const row = await this.db.workspace_modules.findUnique({ where, select: { settings: true } });
    const settings = { ...bag(row?.settings), confirm_risky: on } as Prisma.InputJsonObject;
    await this.db.workspace_modules.upsert({ where, update: { settings }, create: { organization_id: organizationId, module: "agent", settings } });
  }

  /** What the browser should do now. */
  forBrowser = (tool: AgentTool, input: unknown): ClientStep => {
    const { success, data, error } = tool.input.safeParse(bag(input));
    if (!success) throw new Error(`${error.issues[0].path.join(".")}: ${error.issues[0].message}`);
    return { tool: tool.id, action: tool.id.replace("client.", ""), input: data as Bag };
  };

  /** Runs a plan in its order. A step that needs what a failed one should have given is left out. */
  private async follow(me: Actor, steps: Step[]): Promise<Done[]> {
    const given = new Map<number, unknown>();
    const results: Done[] = [];
    for (const step of steps) {
      const needs = [...JSON.stringify(step.input).matchAll(RESULT)].map((m) => Number(m[1]));
      if (needs.some((n) => !given.has(n))) {
        results.push({ ...this.blank(step), status: "skipped", reason: "earlier_step", detail: "It needed the result of a step that did not work." });
        continue;
      }
      const { result, data } = await this.act(me, step, fill(step.input, given) as Bag);
      results.push(result);
      if (result.status === "executed") given.set(step.n, data);
      if (result.quota) break;
    }
    return results;
  }

  /** The rights, the section and the input are all checked again here. One that fails does not stop the others. */
  private async act(me: Actor, step: Step, input: Bag): Promise<{ result: Done; data: unknown }> {
    const tool = this.catalog.get(step.tool);
    const [engine, name] = (TOOLS[step.tool]?.action ?? "").split(":");
    if (!tool || tool.client) return { result: { ...this.blank(step), status: "refused", reason: "unknown_tool" }, data: null };
    try {
      const data = await this.registry.run({ organizationId: me.org.id, me, via: "agent" }, engine, name, { ...input, ...TOOLS[step.tool].force });
      return { result: { ...this.blank(step), ...shown(data), ids: this.found(step.tool, data) }, data };
    } catch (e) {
      const answer = e instanceof ApiError ? (e.getResponse() as { message?: string; reason_code?: string; errors?: Record<string, string[]> }) : null;
      if (!answer) this.log.error(`${step.tool}: ${(e as Error).message}`);
      const refused = e instanceof ApiError && e.getStatus() === 403;
      return { result: { ...this.blank(step), status: refused ? "refused" : "failed", reason: answer?.reason_code ?? "failed", detail: cut(Object.values(answer?.errors ?? {})[0]?.[0] ?? answer?.message ?? "Something went wrong. Please try again.", 500), ...(e instanceof AiQuotaError ? { quota: true } : {}) }, data: null };
    }
  }

  private found = (id: string, data: unknown): Bag =>
    Object.fromEntries((TOOLS[id].gives ?? "").split(",").map((g) => g.trim()).filter((g) => /(id|number)$/.test(g)).map((g) => [g, dig(data, g)] as const).filter(([, v]) => typeof v === "string" || typeof v === "number"));

  private blank = (step: Step): Done => ({ tool: step.tool, label: step.label, status: "executed", about: null, text: null, href: PAGES[step.tool.split(".")[0]] ?? "/integrations#apps" });

  private hold = (me: Actor, threadId: string, kind: "action" | "plan", steps: Step[]): Promise<agent_actions> => this.keep(me, threadId, kind, steps, { status: "pending", expires_at: new Date(Date.now() + PATIENCE) });

  private keep(me: Actor, threadId: string, kind: string, steps: Step[], data: { status: string; expires_at?: Date; results?: Done[] }): Promise<agent_actions> {
    const risk = ["critical", "risky"].find((r) => steps.some((s) => s.risk === r)) ?? "safe";
    return this.db.agent_actions.create({ data: { organization_id: me.org.id, user_id: me.user.id, thread_id: threadId, kind, risk, steps: steps as unknown as Prisma.InputJsonArray, status: data.status, expires_at: data.expires_at, results: data.results as unknown as Prisma.InputJsonArray | undefined } });
  }

  private card = (r: agent_actions): Card => ({
    id: r.id, kind: r.kind, risk: r.risk, status: r.status === "pending" && r.expires_at && r.expires_at < new Date() ? "expired" : r.status === "running" && r.updated_at.getTime() < Date.now() - STUCK ? "failed" : r.status, expires_at: r.expires_at, results: (r.results ?? []) as unknown as Done[],
    steps: (r.steps as unknown as Step[]).map(({ tool, label, risk, input }) => ({ tool, label, risk, input })),
  });
}

/** Puts what earlier steps gave in the places marked {{steps.1.id}}. Any other mark belongs to the text itself. */
function fill(value: unknown, given: Map<number, unknown>): unknown {
  if (Array.isArray(value)) return value.map((v) => fill(v, given));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, given)]));
  if (typeof value !== "string") return value;
  const only = ONLY_RESULT.exec(value);
  if (only) return dig(given.get(Number(only[1])), only[2]);
  return value.replace(RESULT, (_, n: string, path: string) => said(dig(given.get(Number(n)), path)));
}

/** Of what an action answered, what a person wants to see. */
function shown(data: unknown): Pick<Done, "about" | "text"> {
  const all = [bag(data), ...Object.values(bag(data)).map(bag)];
  const first = (names: string[], most: number) => {
    for (const name of names) for (const one of all) {
      const v = one[name];
      if ((typeof v === "string" && v.trim() && !LINKS.test(v)) || typeof v === "number") return cut(String(v), most);
    }
    return null;
  };
  const text = first(TEXTS, 4000);
  const about = first(NAMES, 200) ?? subjectOf(data).label;
  return { about: about === text ? null : about, text };
}
