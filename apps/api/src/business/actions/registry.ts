import { Injectable } from "@nestjs/common";
import { z } from "zod";
import type { Role } from "../../auth/context";
import { ApiError, parse } from "../../common/http";
import { closed } from "../../licensing/closed";
import { LICENSING } from "../../licensing/config";
import { Licenses } from "../../licensing/licenses.service";
import { Events } from "../events";
import { type Actor, hasRole } from "../support";

export type Via = "http" | "agent" | "flow" | "api" | "job";

export interface ActionContext {
  organizationId: string;
  /** Null when a job or a customer's message started it. */
  me: Actor | null;
  via: Via;
}

export interface Action<I extends z.ZodType = z.ZodType> {
  /** Same engine and name as the reference, e.g. "Sales" and "create_lead". */
  engine: string;
  name: string;
  /** Section that must be switched on for the workspace. */
  module: string;
  role: Role;
  risk: "safe" | "risky" | "critical";
  via: readonly Via[];
  /** Only looks things up, so it leaves no line in the activity log. */
  reads?: boolean | ((input: z.output<I>) => boolean);
  /** Changes something, and writes its own line in the log. */
  logged?: true;
  input: I;
  run(ctx: ActionContext, input: z.output<I>): Promise<unknown>;
}

// The registry holds actions of every shape; each one checks its own input before it runs.
export const defineAction = <I extends z.ZodType>(action: Action<I>): Action => action as unknown as Action;
/** What the agent may do, an automation may do too: a person drew it and switched it on. Only one that draws, starts or removes automations could never be stopped again. */
export const forFlow = (a: Pick<Action, "via" | "module">): boolean => a.via.includes("flow") || (a.via.includes("agent") && a.module !== "automations");
export const keyOf = (a: Pick<Action, "engine" | "name">): string => `${a.engine}:${a.name}`;

const STATUS: Record<string, number> = { not_found: 404, permission_denied: 403, module_disabled: 403, subscription_required: 402 };

/** A refusal the screens, the agent and the automations can all tell apart by its code. */
export const refuse = (code: string, message: string, extra: Record<string, unknown> = {}): ApiError => new ApiError(STATUS[code.toLowerCase()] ?? 422, message, { reason_code: code, ...extra });

/** Everything the system can do, by name. Screens, the agent, automations and the public API all come through here. */
@Injectable()
export class ActionRegistry {
  private readonly actions = new Map<string, Action>();

  constructor(private readonly events: Events, private readonly licenses: Licenses) {}

  register(actions: readonly Action[]): void {
    for (const action of actions) {
      const key = keyOf(action);
      if (this.actions.has(key)) throw new Error(`The action ${key} is registered twice.`);
      this.actions.set(key, action);
    }
  }

  get(engine: string, name: string): Action | undefined {
    return this.actions.get(`${engine}:${name}`);
  }

  keys(): string[] {
    return [...this.actions.keys()];
  }

  /** The order of the checks is fixed: nobody learns about a section they may not use. */
  async run(ctx: ActionContext, engine: string, name: string, input: unknown): Promise<unknown> {
    const action = this.get(engine, name);
    if (!action) throw refuse("UNKNOWN_ACTION", "Unknown action.");
    // The owner of the platform looks after every section, so their agent reaches those that are off too.
    const everywhere = ctx.via === "agent" && ctx.me?.user.isSuperAdmin;
    if (!everywhere) {
      if (LICENSING.enforced() && !(await this.working(ctx.organizationId))) throw refuse("subscription_required", "An active subscription is required.");
      const verdict = await this.licenses.verdict(ctx.organizationId, action.module);
      // What a smaller plan lost can still be looked at for a while.
      if (verdict !== "allowed" && !(verdict === "overflow_read_only" && action.reads === true)) throw closed(action.module, verdict);
    }
    if (!(ctx.via === "flow" ? forFlow(action) : action.via.includes(ctx.via))) throw refuse("UNKNOWN_ACTION", "Unknown action.");
    if (ctx.me && !hasRole(ctx.me.role, action.role)) throw refuse("permission_denied", "Insufficient permissions.");
    const said = parse(action.input, input);
    const result = await action.run(ctx, said);
    if (!action.logged && !(typeof action.reads === "function" ? action.reads(said) : action.reads)) {
      const { id, label } = subjectOf(result);
      await this.events.record(ctx.organizationId, ctx.me?.user.id ?? null, action.name, action.module, id, label);
    }
    return result;
  }

  /** Sections are open until a workspace or the platform switches one off, the plan does not have it, or the subscription ended. */
  async enabled(organizationId: string, module: string): Promise<boolean> {
    return (await this.licenses.verdict(organizationId, module)) === "allowed" && this.working(organizationId);
  }

  /** Nothing works by itself in a workspace that is suspended or whose time ran out. */
  async working(organizationId: string): Promise<boolean> {
    return this.licenses.working(organizationId);
  }
}

/** The record an action answers with, by itself or one level down: { id } or { product: { id, name } }. */
export function subjectOf(result: unknown): { id: string | null; label: string | null } {
  type Named = { id?: unknown; name?: unknown; orderNumber?: unknown } | null | undefined;
  const all = [result, ...(result && typeof result === "object" ? Object.values(result) : [])] as Named[];
  const row = all.find((r) => typeof r?.id === "string");
  const label = row?.name ?? row?.orderNumber;
  return { id: (row?.id as string) ?? null, label: typeof label === "string" ? label : null };
}
