import { Injectable, Logger } from "@nestjs/common";
import type { conversations, Prisma } from "@prisma/client";
import { z } from "zod";
import { AiService } from "../ai/ai.service";
import { isOpen } from "../business/appointments.service";
import { CsatSurvey } from "../business/desk/csat.service";
import { Events } from "../business/events";
import { Governance } from "../business/hub/governance";
import { HubAnalyzer } from "../business/hub/analyze.service";
import { agentMode, channelOn, hubOf, type HubSettings } from "../business/hub/settings";
import { WorkspacePrompts } from "../business/onboarding/prompts.service";
import { settingsOf } from "../business/support";
import { SupportService } from "../business/support.service";
import { OPEN_TICKETS } from "../shared/support";
import { Db } from "../common/db";
import { cut } from "../common/http";
import { ConversationFacts, CUSTOMER_RULES } from "./facts.service";
import { LABELS } from "./messaging";
import { OutboundService } from "./outbound.service";

const DAY = 86_400_000;
/** Addresses nobody reads: two machines would answer each other for ever. */
const MACHINE = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?)[^@]*@/i;
/** How long the agent stays silent after a person of the team wrote. */
export const QUIET_HOURS = 12;

const insights = z.object({
  sentiment: z.enum(["positive", "neutral", "negative"]).catch("neutral"), summary: z.string().catch(""), wants: z.string().catch(""), next_step: z.string().catch(""), reply: z.string().catch(""),
  labels: z.array(z.string()).catch([]).transform((l) => l.filter((x) => (LABELS as readonly string[]).includes(x))),
});

/** Reads a conversation and writes for it: suggestions for the team, and answers of the AI agent when it is switched on. */
@Injectable()
export class InboxAi {
  private readonly log = new Logger("inbox-agent");

  constructor(private readonly db: Db, private readonly ai: AiService, private readonly outbound: OutboundService, private readonly support: SupportService, private readonly events: Events, private readonly facts: ConversationFacts, private readonly prompts: WorkspacePrompts, private readonly hub: HubAnalyzer, private readonly csat: CsatSurvey, private readonly governance: Governance) {}

  async suggest(conversation: conversations): Promise<string> {
    const { system, user } = await this.toSuggest(conversation);
    return cut(await this.ai.text(system, user), 2000);
  }

  /** What is asked of the AI for a suggestion. */
  async toSuggest(conversation: conversations): Promise<{ system: string; user: string }> {
    return {
      system: `You write the next reply of a team member to a customer; the person reads and corrects it before sending. If the facts do not answer the question, write a reply that asks for what is missing or says a colleague will check. ${CUSTOMER_RULES} ${this.prompts.languageMirrorRule()} Return only the text of the reply.`,
      user: JSON.stringify(await this.facts.about(conversation, await hubOf(this.db, conversation.organization_id))),
    };
  }

  async analyze(conversation: conversations, language: string) {
    const facts = await this.facts.about(conversation, null);
    const result = insights.parse(await this.ai.json(
      `You help a team understand a conversation with a customer. ${CUSTOMER_RULES} The fields "summary", "wants" and "next_step" are for the team: write them in ${language}. "reply" is for the customer. ` +
        `Respond ONLY as JSON: {"sentiment":"positive|neutral|negative","summary":"2 or 3 sentences","wants":"what the customer wants, in a few words","next_step":"what the team should do now","reply":"a reply to send","labels":["those that fit: ${LABELS.join(", ")}"]}`,
      JSON.stringify(facts),
    ));
    const saved = { ...result, at: new Date().toISOString(), last_message_id: (await this.facts.last(conversation.id))?.id ?? null };
    await this.db.conversations.update({ where: { id: conversation.id }, data: { insights: saved as Prisma.InputJsonObject } });
    return saved;
  }

  /** Runs some seconds after a customer wrote. The hub decides what may happen; here is when the agent stays out of the way, and when a person takes over. */
  async answer(conversationId: string, messageId: string): Promise<void> {
    const conversation = await this.db.conversations.findUnique({ where: { id: conversationId } });
    if (!conversation) return;
    if (await this.rated(conversation, messageId)) return;
    if (!this.listens(conversation)) return;
    const org = conversation.organization_id;
    const s = await hubOf(this.db, org);
    const message = { organizationId: org, conversationId, messageId, channel: conversation.channel };
    const last = await this.facts.last(conversationId);
    if (last?.id !== messageId) {
      if (s.is_enabled && last?.direction === "in") await this.hub.superseded(message);
      return;
    }
    if (last.direction !== "in" || (s.is_enabled && s.hours === "closed" && isOpen(await settingsOf(this.db, org)))) return;
    if (agentMode(s) === "auto" && channelOn(s, conversation.channel)) {
      const today = await this.db.messages.count({ where: { conversation_id: conversationId, by_ai: true, created_at: { gte: new Date(Date.now() - DAY) } } });
      if (today >= s.max_replies) return this.handOver(conversation, s, "The agent reached its limit of replies for one day.");
    }

    const wanted = async () => {
      const [now, newest] = [await this.db.conversations.findUnique({ where: { id: conversationId } }), await this.facts.last(conversationId)];
      return Boolean(now && this.listens(now) && newest?.id === messageId && (await hubOf(this.db, org)).is_enabled);
    };
    const result = await this.hub.run({ ...message, content: last.body }, wanted);
    const now = await this.db.conversations.findUnique({ where: { id: conversationId } });
    if (!now) return;
    if (result.status === "limit_reached") return this.handOver(now, s, "The AI could not answer.");
    if (result.status === "ai_failure") return this.handOver(now, s, "The AI could not answer.", true);
    // The customer already read something, or nothing can reach them.
    if (result.handover) return this.handOver(now, s, result.handover, true);
    if (result.undelivered) await this.handOver(now, s, "The answer of the agent could not be delivered.", true);
  }

  /** A digit after our question is a score, also while a person looks after the conversation. The hub shows that it was dealt with. */
  private async rated(c: conversations, messageId: string): Promise<boolean> {
    const message = await this.db.messages.findFirst({ where: { id: messageId, conversation_id: c.id, direction: "in" } });
    if (!message) return false;
    const s = await hubOf(this.db, c.organization_id);
    const result = await this.csat.intercept(c, message.body, s.is_enabled && s.auto_reply_enabled && !c.ai_paused);
    if (!result) return false;
    const action = { type: "csat_recorded", parameters: { score: result.score }, status: "executed", detail: `rated ${result.score} of 5 — ${result.outcome}` };
    const intake = await this.db.operations_intake.create({ data: { organization_id: c.organization_id, conversation_id: c.id, message_id: messageId, channel: c.channel, source_type: "message", intake_status: "auto_executed", executed_actions: [action] } });
    await this.governance.log({ organizationId: c.organization_id, channel: c.channel }, "allowed", "csat_recorded", { intakeId: intake.id, engine: "support" });
    return true;
  }

  /** A person answered: the agent steps back for a while. */
  async personReplied(conversationId: string): Promise<void> {
    await this.db.conversations.update({ where: { id: conversationId }, data: { ai_draft: null, ai_handover: null, ai_quiet_until: new Date(Date.now() + QUIET_HOURS * 3_600_000) } });
    await this.hub.dropDrafts(conversationId, "A person answered.");
  }

  private listens(c: conversations): boolean {
    return !c.ai_paused && !c.ai_handover && !(c.ai_quiet_until && c.ai_quiet_until > new Date()) && !MACHINE.test(c.contact_id);
  }

  private async handOver(c: conversations, s: HubSettings, reason: string, silent = false): Promise<void> {
    const { count } = await this.db.conversations.updateMany({ where: { id: c.id, ai_handover: null }, data: { ai_handover: cut(reason, 300) } });
    // The team already looks at the drafts themselves.
    if (!count || agentMode(s) !== "auto") return;
    this.log.log(`${c.id}: ${reason}`);
    if (s.handoff_message && !silent) await this.outbound.deliver(c, { body: s.handoff_message }, null, true);
    const name = c.contact_name ?? c.contact_id;
    await this.events.tellAdmins(c.organization_id, "inbox_handover", `${name} is waiting for a person: ${cut(reason, 200)}`, "/inbox");
    if (!s.open_ticket || (await this.db.support_tickets.count({ where: { organization_id: c.organization_id, conversation_id: c.id, status: { in: OPEN_TICKETS } } }))) return;
    const last = await this.facts.last(c.id);
    await this.support.open({ id: c.organization_id }, { subject: cut(last?.body || `Message from ${name}`, 200), body: last?.body ?? "", channel: c.channel, contact_name: name, conversation_id: c.id }, null, { quiet: true });
  }
}
