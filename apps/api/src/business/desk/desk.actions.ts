import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { SUPPORT_CHANNELS } from "../../shared/support";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { flag, id, whole, words } from "../catalog/core";
import { SupportAssist } from "./assist.service";
import { SupportWork } from "./work.service";

const message = words(5000);
const share = z.coerce.number().min(0).max(1).nullish();
const about = { ticket_id: id.nullish() };
const channel = z.enum([...SUPPORT_CHANNELS, "phone"] as [string, ...string[]]).nullish();
/** Checked by the work itself, which names the field and its limits. */
const loose = z.record(z.string(), z.unknown()).nullish();

@Injectable()
export class SupportActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly work: SupportWork, private readonly assist: SupportAssist) {}

  onModuleInit(): void {
    const base = { engine: "SupportEngine", module: "support", role: "USER" } as const;
    const write = { ...base, risk: "safe", via: ["http", "agent", "flow", "api"] } as const;
    const send = { ...base, risk: "risky", via: ["http", "agent", "api"] } as const;
    const read = { ...base, risk: "safe", via: ["http", "agent", "api"], reads: true } as const;
    const rules = { ...base, role: "ADMIN", risk: "risky", via: ["http"] } as const;
    const { work, assist } = this;
    const user = (ctx: ActionContext) => ctx.me?.user.id ?? null;
    this.registry.register([
      // Whoever writes here speaks for a customer, so no screen may call it.
      defineAction({ ...base, name: "process_message", risk: "risky", via: ["flow", "job"], input: z.object({ conversation_id: id.nullish(), ticket_id: id.nullish(), message_content: message, channel: words(40), contact_name: words(255), contact_email: words(320), contact_phone: words(40), intake_id: id.nullish() }), run: (ctx, input) => work.receive(ctx, input) }),
      defineAction({ ...write, name: "create_ticket", input: z.object({ customer_name: words(255), customer_phone: words(40), customer_email: words(320), subject: words(255), priority: words(20), category: words(100), channel, assigned_to: id.nullish(), message }), run: (ctx, input) => work.create(ctx, input) }),
      defineAction({ ...write, name: "create_ticket_direct", input: z.object({ message_content: message, channel, customer_name: words(255), customer_email: words(320), customer_phone: words(40) }), run: (ctx, input) => work.intake(ctx, input) }),
      defineAction({ ...write, name: "update_ticket", input: z.object({ ...about, subject: words(255), priority: words(20), category: words(100), channel: words(40), ticket_status: words(20), assigned_to: id.nullish() }), run: (ctx, input) => work.update(ctx, input) }),
      defineAction({ ...write, name: "delete_ticket", risk: "critical", via: ["http", "agent", "api"], input: z.object(about), run: (ctx, input) => work.remove(ctx, input.ticket_id) }),
      defineAction({ ...send, name: "send_reply", input: z.object({ ...about, message, approved: flag, attachments: z.array(z.object({ url: words(2048), name: words(200), mime: words(100), size: z.number().nullish() })).max(5).nullish() }), run: (ctx, input) => work.reply(ctx, input) }),
      defineAction({ ...send, name: "process_follow_up", input: z.object({ ...about, message_content: message, sender_name: words(255) }), run: (ctx, input) => work.followUp(ctx, input) }),
      defineAction({ ...send, name: "resolve_session", role: "MANAGER", input: z.object({ ...about, session_id: id.nullish(), satisfaction_score: whole.nullish(), resolution_note: words(2000) }), run: (ctx, input) => work.resolve(ctx, input) }),
      defineAction({ ...write, name: "csat_followup", input: z.object({ ...about, session_id: id.nullish(), satisfaction_score: whole.nullish(), threshold: whole.min(1).max(5).nullish() }), run: (ctx, input) => work.rated(ctx, input) }),
      defineAction({ ...read, name: "get_dashboard", input: z.object({ days: whole.min(1).max(365).nullish() }), run: (ctx, input) => work.dashboard(ctx.organizationId, input.days ?? 30) }),
      defineAction({ ...rules, name: "save_settings", input: z.object({ settings: loose, i_understand_support_will_pause: flag }), run: (ctx, input) => work.saveSettings(ctx, input.settings ?? {}, input.i_understand_support_will_pause === true) }),
      defineAction({ ...rules, name: "save_sla_policy", input: z.object({ policy: loose }), run: (ctx, input) => work.savePolicy(ctx, input.policy ?? {}) }),
      defineAction({ ...read, name: "check_sla", input: z.object({ include_details: flag }), run: (ctx, input) => work.breaches(ctx.organizationId, input.include_details === true) }),
      defineAction({ ...read, name: "predict_sla_risk", input: z.object({ threshold_pct: share }), run: (ctx, input) => work.risks(ctx.organizationId, input.threshold_pct ?? undefined) }),
      defineAction({ ...read, name: "triage_score", input: z.object({ ...about, contact_id: id.nullish(), classification: z.object({ sentiment: words(20), priority: words(20) }).nullish() }), run: (ctx, input) => work.score(ctx.organizationId, input) }),
      defineAction({ ...read, name: "detect_duplicate", input: z.object({ ...about, contact_id: id.nullish(), message_content: message, similarity_threshold: share }), run: async (ctx, input) => {
        const known = input.ticket_id ? await work.ticket(ctx.organizationId, input.ticket_id).catch(() => null) : null;
        return assist.duplicate(ctx.organizationId, { contact_id: input.contact_id, ticket_id: known?.id, message: input.message_content ?? "", threshold: input.similarity_threshold }, user(ctx));
      } }),
      defineAction({ ...read, name: "suggest_agent_reply", input: z.object({ ...about, tone: words(40) }), run: async (ctx, input) => assist.suggest(await work.ticket(ctx.organizationId, input.ticket_id), user(ctx), input.tone) }),
      defineAction({ ...write, name: "summarize_for_handoff", input: z.object({ ...about, assignee_id: id.nullish() }), run: (ctx, input) => work.handoff(ctx, input) }),
      defineAction({ ...read, name: "auto_clarify", via: ["http", "agent", "flow", "api"], input: z.object({ message_content: message, ai_confidence: share, classification: z.object({ ai_confidence: share }).nullish(), attempt: whole.min(0).nullish(), confidence_min: share, max_clarify_attempts: whole.min(0).max(5).nullish() }), run: (ctx, input) =>
        assist.clarify(ctx.organizationId, { message: input.message_content ?? "", confidence: input.classification?.ai_confidence ?? input.ai_confidence, attempt: input.attempt, confidence_min: input.confidence_min, max_attempts: input.max_clarify_attempts }, user(ctx)) }),
      defineAction({ ...write, name: "capture_knowledge_gap", input: z.object({ question: message, message_content: message, category: words(100) }), run: async (ctx, input) => {
        const question = input.question ?? input.message_content;
        if (!question) throw refuse("empty_question", "Write the question first.");
        return assist.gap(ctx.organizationId, question, input.category ?? null, user(ctx));
      } }),
    ]);
  }
}
