import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { cut } from "../../common/http";
import { CHECK_TYPES, laidOut } from "../../shared/flows";
import { type ActionContext, refuse } from "../actions/registry";
import { type ShownTool, Toolbox } from "../tools/tools.service";
import { checkGraph } from "./graph/shape";
import { bag, isBag, said } from "./graph/values";

const anything = z.looseObject({});
const AGAIN = "\n\nReply with ONLY the JSON object described above: no prose, no code fences.";
/** Enough to fill a step well; a post alone has more than twenty. */
const SHOWN_FIELDS = 12;

const signature = (tool: ShownTool): string => {
  // A key is for a person to paste, not for the AI to make up.
  const fields = tool.fields.filter((f) => f.type !== "secret").sort((a, b) => Number(b.needed) - Number(a.needed)).slice(0, SHOWN_FIELDS);
  return fields.map((f) => `${f.name}${f.needed ? "*" : ""}${f.options ? ` (${f.options.slice(0, 8).join("|")})` : ""}`).join(", ") || "none";
};

/** Draws an automation from a sentence, and fills one step from another. Nothing is saved: a person looks at it first. */
@Injectable()
export class FlowAi {
  constructor(private readonly ai: AiSpine, private readonly tools: Toolbox) {}

  async build(ctx: ActionContext, prompt: string | null | undefined) {
    const wish = prompt?.trim();
    if (!wish) throw refuse("MISSING_PROMPT", "Describe what the automation should do.");
    const tools = await this.offered(ctx);
    const answer = await this.ask(ctx, "build", builder(tools), wish, 1500);
    // With the check of a drawing made by hand: a tool the AI invented is left out.
    const mine = new Set(tools.map((t) => t.id));
    const checked = checkGraph(isBag(answer.graph) ? answer.graph : answer, (id) => mine.has(id));
    if ("reason_code" in checked) throw refuse(checked.reason_code, "The AI drew something that cannot run. Try to say it in other words.");
    if (!checked.steps.length) throw refuse("EMPTY_GRAPH", "The AI found no steps for this. Try to say it in other words.");
    return { status: "ok", graph: laidOut(checked.graph) };
  }

  async configure(ctx: ActionContext, input: { tool?: string | null; hint?: string | null; upstream_outputs?: unknown[] | null }) {
    const tool = (await this.offered(ctx)).find((t) => t.id === input.tool);
    if (!tool) throw refuse("TOOL_NOT_FOUND", "This step is not available.");
    const hint = input.hint?.trim();
    if (!hint) throw refuse("MISSING_HINT", "Describe what this step should do.");
    const tokens = (input.upstream_outputs ?? []).map((o) => said(isBag(o) ? o.token : o)).filter(Boolean).slice(0, 100).map((t) => cut(t, 200));
    const answer = await this.ask(
      ctx, "configure",
      `You configure ONE step of an automation. Return STRICT JSON ONLY: {"inputs":{<exact parameter name>:<value>}}\n\nThe step runs "${tool.id}" (${tool.label[0]}).\nIts parameters (use these EXACT names; include only those you can fill from the description):\n  ${signature(tool)}\n\nA value may be one of these tokens, to take it from an earlier step:\n  ${tokens.join(", ") || "(none)"}\n\nDo NOT invent parameter names.`,
      hint, 400,
    );
    const known = new Set(tool.fields.filter((f) => f.type !== "secret").map((f) => f.name));
    return { status: "ok", inputs: Object.fromEntries(Object.entries(bag(answer.inputs)).filter(([k, v]) => known.has(k) && v !== null && typeof v !== "object" && said(v) !== "").map(([k, v]) => [k, said(v)])) };
  }

  private offered(ctx: ActionContext): Promise<ShownTool[]> {
    return this.tools.listFor(ctx.organizationId, ctx.me?.role ?? "USER");
  }

  /** One more try when the answer was not JSON. A refusal over money goes straight to whoever asked. */
  private async ask(ctx: ActionContext, skill: string, system: string, user: string, maxTokens: number): Promise<Record<string, unknown>> {
    const meta: AiCallMeta = { organizationId: ctx.organizationId, userId: ctx.me?.user.id ?? null, fn: "ai-automations", module: "automations", skill };
    const options = { temperature: 0.1, maxTokens };
    const words = cut(user, 4000);
    const answer = (await this.ai.json(meta, system, words, anything, options)) ?? (await this.ai.json({ ...meta, skill: `${skill}_retry` }, system + AGAIN, words, anything, options));
    if (!answer) throw refuse("AI_FAILED", "The AI did not answer. Please try again.");
    return answer;
  }
}

const builder = (tools: ShownTool[]): string => `You design automations for a business platform as a JSON graph. Return STRICT JSON ONLY:
{"graph":{"nodes":[{"key":"<slug>","type":"trigger|action|router","tool":"<tool id, action nodes only>","inputs":{"<param>":"<value>"}}],"edges":[{"source":"<key>","target":"<key>","sourceHandle":"<branch id, router edges only>","condition":{"type":"${CHECK_TYPES.join("|")}","value":"<v>"}}]}}

RULES:
- EXACTLY ONE trigger node: key "trigger", type "trigger", no tool.
- The "tool" of every action node MUST be one of the AVAILABLE TOOLS. Never invent an id.
- Fill inputs with the EXACT parameter names shown for that tool (* = required). Leave out what you do not know.
- To pass a value from an earlier node use "{{nodes.<key>.<output>}}". Use "{{trigger.<field>}}" for what started it.
- Wire every node back to the trigger. NO cycles. At most 40 nodes.
- Use a router node (no tool) only when the flow must branch, with a condition on each of its edges.

AVAILABLE TOOLS:
${tools.map((t) => `- ${t.id}: ${t.label[0]}. params: ${signature(t)}${t.gives.length ? `. outputs: ${t.gives.join(", ")}` : ""}`).join("\n") || "(none)"}

EXAMPLE:
"when a lead comes in create a follow-up task" → {"graph":{"nodes":[{"key":"trigger","type":"trigger"},{"key":"task","type":"action","tool":"ops.create_task","inputs":{"task_title":"Follow up with {{trigger.name}}","task_priority":"high"}}],"edges":[{"source":"trigger","target":"task"}]}}`;
