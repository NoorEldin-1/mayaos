import type { conversations, integrations, Prisma } from "@prisma/client";
import type { Db } from "../common/db";
import { CHANNELS, EMAIL, noCard } from "./messaging";

type Reader = Pick<Db, "conversations">;

/** Where a conversation goes on: a folded one lives in the one it was folded into. */
export const current = async (db: Reader, c: conversations): Promise<conversations> => (c.merged_into_id ? ((await db.conversations.findUnique({ where: { id: c.merged_into_id } })) ?? c) : c);

/** The conversation of this person on an account: its own, the one it was folded into, or one that was started before the account was connected. */
export async function standing(db: Reader, card: Pick<integrations, "id" | "organization_id" | "identifier">, contactId: string): Promise<conversations | null> {
  const at = (integration_id: string) => db.conversations.findUnique({ where: { integration_id_contact_id: { integration_id, contact_id: contactId } } });
  const own = await at(card.id);
  if (own) return current(db, own);
  const channel = CHANNELS[card.identifier];
  for (const name of EMAIL.includes(channel) ? [channel, "email"] : [channel]) {
    const early = await at(noCard(card.organization_id, name));
    if (early) return db.conversations.update({ where: { id: early.id }, data: { integration_id: card.id, channel } });
  }
  return null;
}

/** Puts two conversations of one person together. The emptied one is kept and points to the other, so its links go on working. */
export async function fold(tx: Prisma.TransactionClient, from: conversations, into: conversations): Promise<conversations> {
  await tx.messages.updateMany({ where: { conversation_id: from.id }, data: { conversation_id: into.id } });
  // One order is put together at a time: the one they were busy with here goes on.
  const busy = await tx.chat_order_drafts.count({ where: { conversation_id: into.id, live: 1 } });
  if (busy) await tx.chat_order_drafts.updateMany({ where: { conversation_id: from.id, live: 1 }, data: { status: "cancelled", live: null } });
  await tx.chat_order_drafts.updateMany({ where: { conversation_id: from.id }, data: { conversation_id: into.id } });
  await tx.support_tickets.updateMany({ where: { conversation_id: from.id }, data: { conversation_id: into.id } });
  await tx.support_sessions.updateMany({ where: { conversation_id: from.id }, data: { conversation_id: into.id } });
  await tx.conversations.update({ where: { id: from.id }, data: { status: "merged", merged_into_id: into.id, unread_count: 0 } });
  const newer = from.last_message_at && (!into.last_message_at || from.last_message_at > into.last_message_at);
  return tx.conversations.update({
    where: { id: into.id }, data: { unread_count: { increment: from.unread_count }, ...(newer ? { last_message_at: from.last_message_at, last_message_preview: from.last_message_preview } : {}) },
  });
}
