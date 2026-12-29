import { Injectable, Logger } from "@nestjs/common";
import type { conversations, messages, Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { IntegrationsService } from "../integrations/integrations.service";
import { Registry } from "../integrations/registry";
import { preview } from "./inbound.service";
import { isMessaging, Outgoing, SendResult } from "./messaging";

/** Sends a message to a customer and keeps it in the conversation. */
@Injectable()
export class OutboundService {
  private readonly log = new Logger("outbound");

  constructor(private readonly db: Db, private readonly registry: Registry, private readonly store: IntegrationsService) {}

  /** `userId` is null when no person wrote it. A failure is kept on the message, not thrown. */
  async deliver(conversation: conversations, message: Outgoing, userId: string | null, byAi = false): Promise<messages> {
    const card = await this.db.integrations.findFirst({ where: { id: conversation.integration_id } });
    let result: SendResult = { id: null, error: "Connection unavailable." };
    if (card && !card.disabled) {
      const provider = this.registry.get(card.identifier);
      if (isMessaging(provider)) {
        result = await provider.sendMessage(this.store.open(card), conversation, message).catch((e: Error) => {
          this.log.warn(`Send failed: ${e.message}`);
          return { id: null, error: "Send failed." };
        });
      }
    }
    const now = new Date();
    const files = message.attachments?.length ? message.attachments : null;
    const row = await this.db.messages.create({
      data: {
        conversation_id: conversation.id, organization_id: conversation.organization_id, direction: "out", provider_message_id: result.id, sender_user_id: userId, by_ai: byAi,
        type: files ? (files[0].kind ?? "file") : message.template ? "template" : "text", body: message.body ?? null, attachments: files ? (files as Prisma.InputJsonArray) : undefined,
        status: result.error ? "failed" : "sent", error: result.error, sent_at: now,
      },
    });
    if (!result.error) await this.db.conversations.update({ where: { id: conversation.id }, data: { last_message_at: now, last_message_preview: preview(message.body ?? "Attachment") } });
    return row;
  }
}
