import { Injectable } from "@nestjs/common";
import type { conversations, Prisma, support_sessions, support_settings, support_sla_policies, support_tickets } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ticketHtml } from "../../mail/mail.service";
import { explain } from "../../messaging/failures";
import { canonical, hasAddress, type Outgoing } from "../../messaging/messaging";
import { OutboundService } from "../../messaging/outbound.service";
import { ChannelSender } from "../../messaging/sender.service";
import { current } from "../../messaging/threads";
import { Events } from "../events";
import { blockedBy } from "../hub/content-filter";
import { Governance } from "../hub/governance";
import { hubOf } from "../hub/settings";

export type DeskSettings = support_settings;
export type Policies = Record<string, support_sla_policies | undefined>;
/** Where the customer of a ticket can be written to. */
export interface Reach { channel: string; conversation: conversations | null; to: string }
export interface Said { sent: boolean; reason: string | null; reason_human: string | null; channel: string | null }

/** The same as the defaults of the table. */
const DEFAULTS: Omit<DeskSettings, "organization_id" | "created_at" | "updated_at"> = {
  is_enabled: true, response_mode: "auto", enabled_channels: null, max_auto_replies_per_conversation: 5, kb_confidence_threshold: 0.75, confidence_auto: 0.85, confidence_min: 0.65, escalate_on_negative_sentiment: true, escalate_on_critical_priority: true,
  auto_close_resolved_hours: 48, csat_enabled: true, csat_threshold: 3, max_clarify_attempts: 1, ai_instructions: null,
};
export async function deskOf(db: Pick<Db, "support_settings">, organizationId: string): Promise<DeskSettings> {
  return (await db.support_settings.findUnique({ where: { organization_id: organizationId } })) ?? { ...DEFAULTS, organization_id: organizationId, created_at: new Date(), updated_at: new Date() };
}
export async function policiesOf(db: Pick<Db, "support_sla_policies">, organizationId: string): Promise<Policies> {
  return Object.fromEntries((await db.support_sla_policies.findMany({ where: { organization_id: organizationId } })).map((p) => [p.priority, p]));
}
export const deskNotes = (s: DeskSettings): { tone: string; addendum: string } => {
  const notes = (s.ai_instructions ?? {}) as { reply_tone?: string; system_addendum?: string };
  return { tone: notes.reply_tone || "professional", addendum: notes.system_addendum?.trim() ?? "" };
};
/** A channel nobody chose is answered by a person. */
export const answersOn = (s: DeskSettings, channel: string): boolean => !Array.isArray(s.enabled_channels) || (s.enabled_channels as string[]).includes(canonical(channel));
export const LIVE_SESSION = ["active", "waiting_human", "escalated"];
/** The number of a phone is an address only here. */
const BY_PHONE = ["whatsapp", "sms"];
export const nobody = (reason: string, channel: string | null = null): Said => ({ sent: false, reason, reason_human: explain(reason, null, channel ?? undefined), channel });

/** What every part of support shares: reaching the customer, telling the team, and writing down why. */
@Injectable()
export class SupportDesk {
  constructor(private readonly db: Db, private readonly outbound: OutboundService, private readonly sender: ChannelSender, private readonly governance: Governance, private readonly events: Events) {}

  async log(ticket: Pick<support_tickets, "id" | "organization_id" | "session_id"> | null, session: Pick<support_sessions, "id" | "organization_id"> | null, action: string, details: object = {}): Promise<void> {
    const organization_id = ticket?.organization_id ?? session?.organization_id;
    if (organization_id) await this.db.support_action_log.create({ data: { organization_id, ticket_id: ticket?.id, session_id: session?.id ?? ticket?.session_id, action, details: details as Prisma.InputJsonObject } });
  }

  /** One of the last things the customer wrote with letters in it decides: a photo or a "5" says nothing about their language. */
  async arabic(conversationId: string | null, otherwise = ""): Promise<boolean> {
    const rows = conversationId ? await this.db.messages.findMany({ where: { conversation_id: conversationId, direction: "in", body: { not: null } }, orderBy: [{ created_at: "desc" }, { id: "desc" }], take: 5, select: { body: true } }) : [];
    const words = rows.map((r) => r.body!).find((t) => /\p{L}/u.test(t)) ?? otherwise;
    return /\p{Script=Arabic}/u.test(words);
  }

  /** The conversation comes first: it knows where the customer is now. */
  async reach(ticket: Pick<support_tickets, "organization_id" | "conversation_id" | "channel" | "contact_phone" | "contact_email">): Promise<Reach | null> {
    const org = ticket.organization_id;
    const started = ticket.conversation_id ? await this.db.conversations.findFirst({ where: { id: ticket.conversation_id, organization_id: org } }) : null;
    const conversation = started && (await current(this.db, started));
    if (conversation && hasAddress(conversation.contact_id)) return { channel: conversation.channel, conversation, to: conversation.contact_id };
    if (BY_PHONE.includes(ticket.channel) && ticket.contact_phone) return { channel: ticket.channel, conversation: null, to: ticket.contact_phone };
    if (ticket.contact_email && (await this.sender.emailReady(org))) return { channel: await this.sender.emailChannel(org), conversation: null, to: ticket.contact_email };
    return null;
  }

  /**
   * The one way a message of support goes out. What the system writes passes the filter of the hub and goes out once for its key;
   * a person answers for their own words. `asked`: nobody wrote to us just now, so the night counts.
   */
  async say(about: { organization_id: string; number?: number; subject?: string }, at: Reach | null, message: Outgoing, how: { key?: string; userId?: string; asked?: boolean }): Promise<Said> {
    if (!at) return nobody("no_recipient");
    const { conversation, channel, to } = at;
    const organizationId = about.organization_id;
    if (!how.userId && (await this.withheld(organizationId, channel, message.body ?? ""))) return nobody("content_filter", channel);
    if (conversation) {
      const row = how.userId ? await this.outbound.deliver(conversation, message, how.userId) : await this.outbound.once(conversation, message, how.key!, how.asked);
      if (!row) return nobody("duplicate", channel);
      return row.status === "failed" ? { sent: false, reason: row.error_code ?? "send_error", reason_human: row.error ?? explain(row.error_code ?? "send_error", null, channel), channel } : { sent: true, reason: null, reason_human: null, channel };
    }
    const mail = canonical(channel) === "email" && about.number ? { subject: `[#${about.number}] ${about.subject}`, html: ticketHtml(await this.nameOf(organizationId), about.number, message.body ?? "") } : {};
    const outcome = await this.sender.send(organizationId, channel, to, { ...mail, ...message }, { reply: !how.asked, ignoreThrottle: true, byPerson: Boolean(how.userId), key: how.key });
    return outcome.sent ? { sent: true, reason: null, reason_human: null, channel } : { sent: false, reason: outcome.reason ?? "send_error", reason_human: outcome.error, channel };
  }

  /** What the AI wrote and the workspace does not want sent. */
  async withheld(organizationId: string, channel: string, text: string): Promise<boolean> {
    const match = blockedBy(text, await hubOf(this.db, organizationId));
    if (match) await this.governance.log({ organizationId, channel }, "blocked", "content_blocked", { engine: "support", code: "CONTENT_BLOCKED", human: `Support message withheld: ${match}` });
    return Boolean(match);
  }

  /** Whoever has the ticket hears about it. When nobody has it, or everybody should know, the managers do. */
  async alert(ticket: Pick<support_tickets, "id" | "organization_id" | "assignee_id">, type: string, text: string, everybody = false): Promise<void> {
    const people = new Set(ticket.assignee_id ? [ticket.assignee_id] : []);
    if (everybody || !people.size) {
      const rows = await this.db.user_organizations.findMany({ where: { organization_id: ticket.organization_id, disabled: false, role: { in: ["MANAGER", "ADMIN", "SUPERADMIN"] } }, select: { user_id: true } });
      for (const { user_id } of rows) people.add(user_id);
    }
    for (const id of people) await this.events.tell(ticket.organization_id, id, type, cut(text, 500), `/support?ticket=${ticket.id}`);
  }

  async nameOf(organizationId: string): Promise<string> {
    return (await this.db.organizations.findFirst({ where: { id: organizationId }, select: { name: true } }))?.name ?? "";
  }
}
