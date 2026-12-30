import { Injectable } from "@nestjs/common";
import { z } from "zod";
import type { Role } from "../../auth/context";
import { Db } from "../../common/db";
import { clean } from "../../common/http";
import { PlatformService } from "../../platform/platform.service";
import { TOOLS } from "../../shared/tools";
import { type Action, ActionRegistry } from "../actions/registry";
import { bag } from "../automations/graph/values";
import { MODULES } from "../modules";
import { type Actor, hasRole } from "../support";
import { isSecret } from "../tools/secrets";
import { Toolbox } from "../tools/tools.service";
import { HINTS } from "./hints";
import { signatureOf } from "./signature";

export interface AgentTool {
  id: string;
  label: [en: string, ar: string];
  /** Null for what belongs to no section. */
  module: string | null;
  risk: Action["risk"];
  input: z.ZodType;
  needs: readonly string[];
  gives: string;
  /** Looks something up and changes nothing, so it needs nobody's yes. */
  looks(input: unknown): boolean;
  /** The browser of the person does it. */
  client?: true;
}

/** The pages of this app; an address the model made up, or one outside, is not opened. */
const path = z.string().max(200).regex(/^\/(?![/\\])[\w\-/]*(\?[\w\-=&%]*)?(#[\w\-/]*)?$/, "Give a page of this app, such as /finance.");
const CLIENT: Record<string, { module: string | null; role: Role; input: z.ZodType; needs?: string[] }> = {
  "client.start_meeting_recording": { module: "operations-hub", role: "MANAGER", input: z.object({ mode: z.enum(["mic", "screen"]).nullish() }) },
  "client.stop_meeting_recording": { module: "operations-hub", role: "MANAGER", input: z.object({}) },
  "client.navigate": { module: null, role: "USER", input: z.object({ path }) },
};
const AREAS: Record<string, string> = { ...Object.fromEntries(MODULES.map(([key, name]) => [key, name])), integrations: "Integrations & connectors" };

/** What the agent can do for one person. A tool that is not in here does not exist for it, whatever it was told. */
@Injectable()
export class AgentCatalog {
  constructor(private readonly toolbox: Toolbox, private readonly db: Db, private readonly platform: PlatformService, private readonly registry: ActionRegistry) {}

  /** Open for this workspace and for the platform. */
  async isOpen(organizationId: string): Promise<boolean> {
    const [everywhere, here] = await Promise.all([this.platform.settings(), this.registry.enabled(organizationId, "agent")]);
    return everywhere.agent_enabled && here;
  }

  /** Every tool of the agent that exists here, for whom it may be. */
  get(id: string): (AgentTool & { role: Role }) | null {
    if (!Object.hasOwn(TOOLS, id)) return null;
    const { label, needs = [], gives = "", risk: care = "safe" } = TOOLS[id];
    if (Object.hasOwn(CLIENT, id)) return { id, label, needs, gives, risk: "safe", looks: () => false, client: true, ...CLIENT[id] };
    const tool = this.toolbox.get(id);
    const action = tool && this.toolbox.action(tool);
    if (!tool || !action?.via.includes("agent")) return null;
    const risk = action.risk === "critical" ? "critical" : care;
    const looks = (input: unknown): boolean => {
      if (typeof action.reads !== "function") return action.reads === true;
      const said = action.input.safeParse({ ...bag(clean(bag(input))), ...TOOLS[id].force });
      return said.success && action.reads(said.data);
    };
    return { id, label, needs, gives, module: tool.module, role: tool.role, risk, input: action.input, looks };
  }

  async listFor(me: Actor): Promise<AgentTool[]> {
    const off = new Set(me.user.isSuperAdmin ? [] : (await this.db.workspace_modules.findMany({ where: { organization_id: me.org.id, enabled: false }, select: { module: true } })).map((m) => m.module));
    return Object.keys(TOOLS).map((id) => this.get(id)).filter((t) => t !== null).filter((t) => hasRole(me.role, t.role) && !(t.module && off.has(t.module)));
  }

  /** How one tool is called, in full. */
  help = (tool: AgentTool): string => signatureOf(tool.input, this.about(tool), true);

  /** One line for each tool. */
  prompt(tools: readonly AgentTool[]): string {
    return tools.map((t) => {
      const kind = t.client ? "screen" : t.looks({}) ? "read" : t.risk;
      return `- ${t.id} (${kind}): ${t.label[0]}.${HINTS[t.id] ? ` ${HINTS[t.id]}.` : ""} Input: ${signatureOf(t.input, this.about(t))}${t.gives ? `. Gives: ${t.gives}` : ""}`;
    }).join("\n");
  }

  /** The whole system in one sentence, so that "what can you do?" has an answer. */
  overview(tools: readonly AgentTool[]): string {
    const counts = new Map<string, number>();
    for (const t of tools) if (!t.client) counts.set(t.module ?? "integrations", (counts.get(t.module ?? "integrations") ?? 0) + 1);
    if (!counts.size) return "";
    const areas = [...counts].sort((a, b) => b[1] - a[1]).map(([key, n]) => `${AREAS[key] ?? key} (${n})`);
    return `SYSTEM YOU OPERATE. You work in this whole workspace. The sections and how many things you can do in each: ${areas.join(", ")}. When they ask what you can do, or how the business is, name the sections in their language and offer to look up the numbers. Never claim a section that is not here.`;
  }

  /** A key does not belong in a conversation: the connected app is used. */
  private about = (t: AgentTool) => ({ needs: t.needs, skip: (name: string) => isSecret(t.id, name) || Object.hasOwn(TOOLS[t.id].force ?? {}, name) });
}
