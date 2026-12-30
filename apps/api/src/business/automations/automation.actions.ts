import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { ActionRegistry, defineAction } from "../actions/registry";
import { flag, id, whole, words } from "../catalog/core";
import { FlowAi } from "./flow-ai.service";
import { type FlowInput, Flows } from "./flows.service";
import { AutomationRules, eventOf } from "./rules.service";

/** The screens say flow_id, the agent says id. */
const which = { flow_id: id.nullish(), id: id.nullish() };
const flow = {
  name: words(500), description: words(5000), trigger_type: words(40), trigger_config: z.unknown().optional(), graph: z.unknown().optional(), steps: z.unknown().optional(), enabled: flag, is_test_mode: flag, webhook_require_signature: flag,
};
const ruleId = { automation_id: id.nullish(), id: id.nullish() };
const rule = { name: words(500), description: words(5000), trigger_type: words(40), trigger_config: z.unknown().optional(), conditions: z.unknown().optional(), action_type: words(40), action_config: z.unknown().optional(), enabled: flag, is_test_mode: flag };
const event = { content: words(20_000), contact_name: words(255), recipient: words(320), channel: words(40), amount: z.coerce.number().nullish(), days_overdue: z.coerce.number().nullish() };

@Injectable()
export class AutomationActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly flows: Flows, private readonly ai: FlowAi, private readonly rules: AutomationRules) {}

  onModuleInit(): void {
    const base = { engine: "Automations", module: "automations" } as const;
    const read = { ...base, role: "USER", risk: "safe", via: ["http", "agent", "flow", "api"], reads: true } as const;
    // Not "flow": see forFlow in the registry.
    const write = { ...base, role: "ADMIN", risk: "safe", via: ["http", "agent", "api"] } as const;
    const { flows, ai, rules } = this;
    this.registry.register([
      defineAction({ ...read, name: "list_flows", input: z.object({}), run: (ctx) => flows.list(ctx) }),
      defineAction({ ...read, name: "get_flow", role: "ADMIN", input: z.object(which), run: (ctx, input) => flows.get(ctx, input.flow_id ?? input.id) }),
      defineAction({ ...read, name: "get_run", role: "ADMIN", via: ["http", "api"], input: z.object({ run_id: id.nullish() }), run: (ctx, input) => flows.getRun(ctx, input.run_id) }),
      defineAction({ ...read, name: "get_board", role: "ADMIN", via: ["http"], input: z.object({}), run: (ctx) => flows.board(ctx) }),
      defineAction({ ...write, name: "create_flow", input: z.object(flow), run: (ctx, input) => flows.create(ctx, input as FlowInput) }),
      defineAction({ ...write, name: "update_flow", input: z.object({ ...which, ...flow }), run: (ctx, { flow_id, id: other, ...input }) => flows.update(ctx, flow_id ?? other, input as FlowInput) }),
      defineAction({ ...write, name: "toggle_flow", risk: "risky", input: z.object({ ...which, enabled: flag }), run: (ctx, input) => flows.toggle(ctx, input.flow_id ?? input.id, input.enabled) }),
      defineAction({ ...write, name: "delete_flow", risk: "critical", input: z.object(which), run: (ctx, input) => flows.remove(ctx, input.flow_id ?? input.id) }),
      defineAction({ ...write, name: "run_flow", risk: "risky", input: z.object(which), run: (ctx, input) => flows.run(ctx, input.flow_id ?? input.id) }),
      defineAction({ ...write, name: "replay_run", risk: "risky", input: z.object({ run_id: id.nullish() }), run: (ctx, input) => flows.replay(ctx, input.run_id) }),
      defineAction({ ...write, name: "ai_build_flow", reads: true, input: z.object({ prompt: words(4000) }), run: (ctx, input) => ai.build(ctx, input.prompt) }),
      defineAction({ ...write, name: "ai_configure_node", reads: true, input: z.object({ tool: words(80), hint: words(4000), upstream_outputs: z.array(z.unknown()).max(200).nullish() }), run: (ctx, input) => ai.configure(ctx, input) }),

      defineAction({ ...read, name: "list_rules", input: z.object({}), run: (ctx) => rules.list(ctx.organizationId) }),
      defineAction({ ...read, name: "get_rule", input: z.object(ruleId), run: (ctx, input) => rules.get(ctx.organizationId, input.automation_id ?? input.id) }),
      defineAction({ ...read, name: "get_dashboard", input: z.object({}), run: (ctx) => rules.dashboard(ctx.organizationId) }),
      defineAction({ ...read, name: "get_activity_log", input: z.object({ limit: whole.nullish(), status: words(40) }), run: async (ctx, input) => ({ status: "ok", log: await rules.activity(ctx.organizationId, input) }) }),
      defineAction({ ...write, name: "create_rule", input: z.object(rule), run: (ctx, input) => rules.create(ctx, input) }),
      defineAction({ ...write, name: "update_rule", input: z.object({ ...ruleId, ...rule }), run: (ctx, { automation_id, id: other, ...input }) => rules.update(ctx, automation_id ?? other, input) }),
      defineAction({ ...write, name: "toggle_rule", risk: "risky", input: z.object({ ...ruleId, enabled: flag }), run: (ctx, input) => rules.toggle(ctx, input.automation_id ?? input.id, input.enabled) }),
      defineAction({ ...write, name: "delete_rule", risk: "critical", input: z.object(ruleId), run: (ctx, input) => rules.remove(ctx, input.automation_id ?? input.id) }),
      defineAction({ ...write, name: "seed_default_rules", input: z.object({}), run: (ctx) => rules.seed(ctx) }),
      defineAction({ ...write, name: "execute_automation", risk: "risky", input: z.object({ ...ruleId, ...event, dry_run: flag }), run: (ctx, { automation_id, id: other, dry_run, ...input }) => rules.execute(ctx, automation_id ?? other, eventOf(input), dry_run === true) }),
      defineAction({ ...write, name: "test_run", reads: true, input: z.object({ ...ruleId, ...event }), run: (ctx, { automation_id, id: other, ...input }) => rules.test(ctx.organizationId, automation_id ?? other, eventOf(input)) }),
      defineAction({ ...write, name: "run_scheduled_check", via: ["job"], reads: true, input: z.object({}), run: (ctx) => rules.sweep(ctx.organizationId) }),
    ]);
  }
}
