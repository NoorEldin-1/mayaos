import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { ActionRegistry, defineAction } from "../actions/registry";
import { flag, id, whole, words } from "../catalog/core";
import { HubAnalyzer } from "./analyze.service";
import { HubDecisions } from "./decisions.service";
import { HubReports } from "./reports.service";
import { HubSettingsService } from "./settings.service";

const text = words(20_000);

@Injectable()
export class HubActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly analyzer: HubAnalyzer, private readonly decisions: HubDecisions, private readonly settings: HubSettingsService, private readonly reports: HubReports) {}

  onModuleInit(): void {
    const base = { engine: "OperationsHub", module: "operations-hub" } as const;
    const read = { ...base, role: "USER", risk: "safe", via: ["http", "agent", "api"], reads: true } as const;
    // Only a person decides: an agent that approves its own suggestions would make the approval worthless.
    const manage = { ...base, role: "MANAGER", risk: "risky", via: ["http"] } as const;
    const message = { conversation_id: id.nullish(), channel: words(40), content: text, contact_id: words(320), correlation_id: words(64) };
    const { analyzer, decisions, settings, reports } = this;
    this.registry.register([
      // Messages come in through the queue. From outside, anybody with a login could make the hub answer customers.
      defineAction({
        ...base, name: "analyze_message", role: "MANAGER", risk: "risky", via: ["job"], reads: true, input: z.object({ ...message, message_id: id.nullish(), dry_run: flag, manual_override: flag, direction: words(20) }),
        run: (ctx, i) => analyzer.run({ organizationId: ctx.organizationId, userId: ctx.me?.user.id, conversationId: i.conversation_id, messageId: i.message_id, channel: i.channel, content: i.content, contactId: i.contact_id, correlationId: i.correlation_id ?? undefined, dryRun: i.dry_run ?? false, manualOverride: i.manual_override ?? false, outbound: i.direction === "outbound" }),
      }),
      defineAction({
        ...manage, name: "analyze_chunk", via: ["http", "job"], input: z.object({ ...message, chunk_key: words(200), last_user_input: text, user_input_history: z.array(z.unknown()).max(200).nullish() }),
        run: (ctx, i) => analyzer.chunk({ organizationId: ctx.organizationId, userId: ctx.me?.user.id, conversationId: i.conversation_id, channel: i.channel, content: i.content, correlationId: i.correlation_id ?? undefined, chunkKey: i.chunk_key, lastInput: i.last_user_input, history: i.user_input_history }),
      }),
      defineAction({ ...read, name: "classify_contact", input: z.object({ contact_name: words(200), content: text }), run: (ctx, input) => analyzer.classifyContact(ctx.organizationId, ctx.me?.user.id ?? null, input) }),
      defineAction({ ...manage, name: "backfill_tags", input: z.object({ limit: whole.nullish() }), run: (ctx, { limit }) => analyzer.backfill(ctx.organizationId, ctx.me?.user.id ?? null, limit ?? 25) }),
      defineAction({ ...manage, name: "decide", input: z.object({ intake_id: id.nullish(), decision: words(20), decision_token: words(200), note: words(1000) }), run: (ctx, input) => decisions.decide(ctx, input) }),
      defineAction({ ...manage, name: "revert_decision", input: z.object({ intake_id: id.nullish(), note: words(1000) }), run: (ctx, input) => decisions.revert(ctx, input) }),
      defineAction({ ...manage, name: "retry_action", role: "USER", input: z.object({ intake_id: id.nullish(), force: flag, include_pending: flag, action_indices: z.array(whole.min(0)).max(50).nullish() }), run: (ctx, input) => decisions.retry(ctx, input) }),
      defineAction({
        ...manage, name: "save_settings", role: "ADMIN", risk: "critical", input: z.object({ settings: z.record(z.string(), z.unknown()).nullish(), i_understand_inbound_will_queue: z.unknown().optional() }),
        run: (ctx, input) => settings.save(ctx, input.settings ?? {}, input.i_understand_inbound_will_queue === true),
      }),
      defineAction({ ...read, name: "get_dashboard", input: z.object({ as_of: words(40) }), run: (ctx, { as_of }) => reports.dashboard(ctx.organizationId, as_of) }),
      defineAction({ ...read, name: "get_analytics", input: z.object({ window: words(10), bucket: words(10), series: z.array(z.string().max(40)).max(10).nullish() }), run: (ctx, input) => reports.analytics(ctx.organizationId, input) }),
    ]);
  }
}
