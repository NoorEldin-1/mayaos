import { randomUUID } from "crypto";
import { Injectable } from "@nestjs/common";
import type { conversations, messages, Prisma } from "@prisma/client";
import { Db } from "../common/db";
import type { Json } from "../integrations/meta/graph";
import { explain } from "./failures";
import { preview } from "./inbound.service";
import type { Outgoing } from "./messaging";
import { ChannelSender, type Outcome } from "./sender.service";
import { fold } from "./threads";

const DAY = 86_400_000;
/** Meta takes a private answer to a comment for this long. */
const COMMENT_DAYS = 7;

/** Answers a customer in a conversation and keeps the message there. */
@Injectable()
export class OutboundService {
  constructor(private readonly db: Db, private readonly sender: ChannelSender) {}

  /** `userId` is null when no person wrote it. A failure is kept on the message, not thrown. `apart`: a new email, not an answer in the last thread. */
  async deliver(conversation: conversations, message: Outgoing, userId: string | null, byAi = false, apart = false): Promise<messages> {
    return (await this.put(conversation, message, userId, byAi, apart))!;
  }

  /** What the AI writes by itself. The same key goes out once: null means the customer already has it. `asked`: we write first, so the night counts. */
  once(conversation: conversations, message: Outgoing, key: string, asked = false): Promise<messages | null> {
    return this.put(conversation, message, null, true, false, key, asked);
  }

  private async put(conversation: conversations, message: Outgoing, userId: string | null, byAi: boolean, apart: boolean, key?: string, asked = false): Promise<messages | null> {
    const id = randomUUID();
    const comment = await this.commentToAnswer(conversation);
    const whole: Outgoing = { ...(apart ? {} : await this.sender.threading(conversation)), ...message, ...(comment ? { comment_id: comment } : {}) };
    const outcome: Outcome = comment === null
      ? { sent: false, id: null, recipient: null, reason: "ig_not_messageable", error: explain("ig_not_messageable") }
      : await this.sender.send(conversation.organization_id, conversation.channel, conversation.contact_id, whole, { reply: !asked, ignoreThrottle: asked, byPerson: userId !== null, conversation, messageId: id, key });
    if (outcome.reason === "duplicate") return null;
    const now = new Date();
    const files = message.attachments?.length ? message.attachments : null;
    const row = await this.db.messages.create({
      data: {
        id, conversation_id: conversation.id, organization_id: conversation.organization_id, direction: "out", provider_message_id: outcome.id, sender_user_id: userId, by_ai: byAi,
        type: files ? (files[0].kind ?? "file") : message.template ? "template" : "text", body: message.body ?? null, attachments: files ? (files as Prisma.InputJsonArray) : undefined,
        status: outcome.sent ? "sent" : "failed", error: outcome.error, error_code: outcome.reason, sent_at: now, meta: whole.subject ? { subject: whole.subject } : undefined,
      },
    });
    await this.db.conversations.update({
      where: { id: conversation.id },
      data: {
        ...(outcome.sent ? { last_message_at: now, last_message_preview: preview(message.body ?? "Attachment") } : conversation.last_message_at ? {} : { last_message_at: now }),
        ...(userId ? { status: "open" } : {}),
      },
    });
    return comment && outcome.recipient ? this.nowReachable(conversation, outcome.recipient, row) : row;
  }

  /**
   * Instagram gives the writer of a comment an id that takes no messages. Undefined: they can be written to as usual.
   * Null: only their comment could be answered, and that is no longer possible.
   */
  private async commentToAnswer(c: conversations): Promise<string | null | undefined> {
    if (c.channel !== "instagram" || c.contact_id_source === "igsid") return undefined;
    const said = await this.db.messages.findMany({ where: { conversation_id: c.id, direction: "in" }, orderBy: [{ created_at: "desc" }, { id: "desc" }], take: 20, select: { meta: true, sent_at: true, created_at: true } });
    const about = said.map((m) => ({ ...((m.meta ?? {}) as Json), at: (m.sent_at ?? m.created_at)?.getTime() ?? 0 }) as Json);
    // A direct message shows that the id can be written to.
    if (about.some((m) => m.source !== "comment") || (!about.length && c.contact_id_source !== "comment")) return undefined;
    return (about.find((m) => m.comment_id && m.at > Date.now() - COMMENT_DAYS * DAY)?.comment_id as string | undefined) ?? null;
  }

  /** The answer to a comment is the one moment when Meta tells the real id of the person: from now on it is a normal conversation. */
  private async nowReachable(c: conversations, contactId: string, message: messages): Promise<messages> {
    return this.db.$transaction(async (tx) => {
      const data = { contact_id_source: "igsid", window_expires_at: new Date(Date.now() + DAY) };
      const known = await tx.conversations.findUnique({ where: { integration_id_contact_id: { integration_id: c.integration_id, contact_id: contactId } } });
      if (!known || known.id === c.id) {
        await tx.conversations.update({ where: { id: c.id }, data: { ...data, contact_id: contactId } });
        return message;
      }
      await fold(tx, await tx.conversations.findUniqueOrThrow({ where: { id: c.id } }), known);
      await tx.conversations.update({ where: { id: known.id }, data });
      return { ...message, conversation_id: known.id };
    });
  }
}
