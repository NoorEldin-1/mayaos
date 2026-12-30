import { Injectable } from "@nestjs/common";
import type { z } from "zod";
import type { Role } from "../../auth/context";
import { Db } from "../../common/db";
import { LABELS } from "../../messaging/messaging";
import { STEP_TOOLS, type Tool, TOOLS } from "../../shared/tools";
import { type Action, ActionRegistry, forFlow } from "../actions/registry";
import { hasRole } from "../support";
import { isSecret } from "./secrets";

export type ToolField = { name: string; type: "text" | "long" | "number" | "flag" | "list" | "object" | "secret"; options?: string[]; needed: boolean };
export interface ReadyTool extends Omit<Tool, "risk"> {
  id: string;
  module: string;
  role: Role;
  risk: Action["risk"];
  reads: Action["reads"];
  fields: ToolField[];
}
export type ShownTool = Pick<ReadyTool, "id" | "label" | "module" | "risk" | "fields"> & { reads: boolean; gives: string[] };

/** The things that can be done by name, as far as they exist here, with the inputs that the action itself declares. */
@Injectable()
export class Toolbox {
  private readonly ready = new Map<string, ReadyTool | null>();

  constructor(private readonly registry: ActionRegistry, private readonly db: Db) {}

  get(id: string): ReadyTool | null {
    if (!this.ready.has(id)) {
      const tool = this.read(id);
      // An unknown name comes from outside, and there is no end to those.
      if (!tool) return null;
      this.ready.set(id, tool);
    }
    return this.ready.get(id) ?? null;
  }

  action(tool: Pick<Tool, "action">): Action | undefined {
    const [engine, name] = (tool.action ?? "").split(":");
    return this.registry.get(engine, name);
  }

  /** What an automation can do: everything but the work of the browser. */
  isStep = (id: string): boolean => {
    const tool = this.get(id);
    return tool !== null && (!tool.action || forFlow(this.action(tool)!));
  };

  /** What this role may use, in the sections that are switched on. */
  async listFor(organizationId: string, role: Role): Promise<ShownTool[]> {
    const off = new Set((await this.db.workspace_modules.findMany({ where: { organization_id: organizationId, enabled: false }, select: { module: true } })).map((m) => m.module));
    return [...Object.keys(STEP_TOOLS), ...Object.keys(TOOLS)].map((id) => this.get(id)).filter((t): t is ReadyTool => t !== null && this.isStep(t.id) && hasRole(role, t.role) && !off.has(t.module)).map((t) => ({
      id: t.id, label: t.label, module: t.module, risk: t.risk, fields: t.fields, reads: t.reads === true, gives: (t.gives ?? "").split(",").map((g) => g.trim()).filter(Boolean),
    }));
  }

  private read(id: string): ReadyTool | null {
    if (Object.hasOwn(STEP_TOOLS, id)) {
      const { inputs, ...tool } = STEP_TOOLS[id];
      // Whoever may not draw an automation any more may not have its steps done either.
      return { ...tool, id, module: "automations", role: "ADMIN", risk: "risky", reads: false, fields: Object.entries(inputs).map(([name, type]) => ({ name, type, needed: Boolean(tool.needs?.includes(name)), ...(name === "label" ? { options: [...LABELS] } : {}) })) };
    }
    if (!Object.hasOwn(TOOLS, id)) return null;
    const tool = TOOLS[id];
    const action = this.action(tool);
    if (!action || !action.via.some((v) => v === "agent" || v === "flow")) return null;
    return { ...tool, id, module: action.module, role: action.role, risk: action.risk, reads: action.reads, fields: fieldsOf(action.input).filter((f) => !Object.hasOwn(tool.force ?? {}, f.name)).map((f) => ({ ...f, ...(isSecret(id, f.name) ? { type: "secret" as const } : {}), needed: f.needed || Boolean(tool.needs?.includes(f.name)) })) };
  }
}

export type Def = { type: string; innerType?: z.ZodType; in?: z.ZodType; out?: z.ZodType; shape?: Record<string, z.ZodType>; entries?: Record<string, string>; options?: z.ZodType[]; element?: z.ZodType; values?: unknown[] };
const defOf = (schema: z.ZodType): Def => schema.def as unknown as Def;

/** Goes through "may be empty", "usually this" and "changed on the way" to what is really asked for. */
export function core(schema: z.ZodType): Def {
  let def = defOf(schema);
  for (let i = 0; i < 20; i++) {
    if (def.innerType) def = defOf(def.innerType);
    else if (def.type === "pipe") def = defOf(defOf(def.in!).type === "transform" ? def.out! : def.in!);
    else if (def.type === "union") def = core(def.options!.find((o) => core(o).type !== "null") ?? def.options![0]);
    else break;
  }
  return def;
}

const KINDS: Record<string, ToolField["type"]> = { number: "number", int: "number", boolean: "flag", array: "list", object: "object", record: "object" };
const LONG = /content|message|body|text|description|notes?|prompt|caption|context|needs|reason|hint/;
export function fieldsOf(schema: z.ZodType): ToolField[] {
  const { shape } = core(schema);
  return Object.entries(shape ?? {}).map(([name, value]) => {
    const def = core(value);
    const type = KINDS[def.type] ?? (LONG.test(name) ? "long" : "text");
    return { name, type, needed: !value.safeParse(undefined).success, ...(def.type === "enum" ? { options: Object.values(def.entries!).map(String) } : {}) };
  });
}
