import { randomUUID } from "crypto";
import { Injectable } from "@nestjs/common";
import type { conversations, messages, Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { preview } from "./inbound.service";
import type { Outgoing } from "./messaging";
import { ChannelSender } from "./sender.service";

/** Answers a customer in a conversation and keeps the message there. */
@Injectable()
export class OutboundService {
  constructor(private readonly db: Db, private readonly sender: ChannelSender) {}

  /** `userId` is null when no person wrote it. A failure is kept on the message, not thrown. */
  async deliver(conversation: conversations, message: Outgoing, userId: string | null, byAi = false): Promise<messages> {
    const id = randomUUID();
    const outcome = await this.sender.send(
      conversation.organization_id, conversation.channel, conversation.contact_id, { ...(await this.sender.threading(conversation)), ...message }, { reply: true, byPerson: userId !== null, conversation, messageId: id },
    );
    const now = new Date();
    const files = message.attachments?.length ? message.attachments : null;
    const row = await this.db.messages.create({
      data: {
        id, conversation_id: conversation.id, organization_id: conversation.organization_id, direction: "out", provider_message_id: outcome.id, sender_user_id: userId, by_ai: byAi,
        type: files ? (files[0].kind ?? "file") : message.template ? "template" : "text", body: message.body ?? null, attachments: files ? (files as Prisma.InputJsonArray) : undefined,
        status: outcome.sent ? "sent" : "failed", error: outcome.error, error_code: outcome.reason, sent_at: now,
      },
    });
    if (outcome.sent) await this.db.conversations.update({ where: { id: conversation.id }, data: { last_message_at: now, last_message_preview: preview(message.body ?? "Attachment") } });
    return row;
  }
}
