import { Injectable, Logger } from "@nestjs/common";
import type { conversations, integrations, Prisma } from "@prisma/client";
import { Events } from "../business/events";
import { Db } from "../common/db";
import { Cache } from "../common/redis";
import { IntegrationsService } from "../integrations/integrations.service";
import type { Json } from "../integrations/meta/graph";
import { Registry } from "../integrations/registry";
import { PublishQueue } from "../posts/publish.queue";
import { CHANNELS, isMessaging } from "./messaging";

const DAY = 86_400_000;
const PULL_SECONDS = 15;
const PULL_PAUSE_SECONDS = 300;
/** People write in several short messages: the agent waits for the last one. */
const AGENT_WAITS_MS = 6000;
/** A receipt only moves a message forward. */
const BEFORE: Record<string, string[]> = { delivered: ["sent"], read: ["sent", "delivered"], failed: ["sent"] };

interface Content {
  type: string;
  body: string | null;
  attachments: Prisma.InputJsonArray | null;
}

/** Turns Meta webhook batches into conversations and messages. Running one twice changes nothing. */
@Injectable()
export class InboundService {
  private readonly log = new Logger("inbound");

  constructor(private readonly db: Db, private readonly registry: Registry, private readonly store: IntegrationsService, private readonly cache: Cache, private readonly events: Events, private readonly queue: PublishQueue) {}

  async process(payload: Json): Promise<void> {
    if (payload.object === "whatsapp_business_account") return this.whatsapp(payload);
    if (payload.object === "page") return this.meta(payload, "messenger");
    if (payload.object === "instagram") return this.meta(payload, "instagram_dm");
  }

  /**
   * Asks the networks for messages whose webhook never came, which Meta does not always send.
   * Safe to call often: each card is asked at most once per PULL_SECONDS. Never throws.
   */
  async pull(cards: integrations[]): Promise<void> {
    await Promise.all(cards.map((card) => this.pullCard(card).catch((e: Error) => this.log.warn(`Pull failed for card ${card.id}: ${e.message}`))));
  }

  private async pullCard(card: integrations): Promise<void> {
    if (card.disabled || !card.access_token) return;
    const provider = this.registry.get(card.identifier);
    if (!isMessaging(provider) || !provider.recentMessages) return;
    const key = `inbox-pull:${card.id}`;
    if (!(await this.cache.add(key, 1, PULL_SECONDS))) return;
    try {
      // What was written before the account was connected does not belong in the inbox.
      const since = card.created_at?.getTime() ?? 0;
      const recent = (await provider.recentMessages(this.store.open(card))).filter((m) => m.at >= since);
      if (!recent.length) return;
      const known = await this.db.messages.findMany({ where: { provider_message_id: { in: recent.map((m) => m.id) } }, select: { provider_message_id: true } });
      const ids = new Set(known.map((m) => m.provider_message_id));
      for (const m of recent.filter((r) => !ids.has(r.id))) {
        await this.save(await this.conversation(card, m.contactId, null, {}), m.id, withFiles(m.text, m.attachments), m.at);
      }
    } catch (e) {
      // A dead token would otherwise be tried, and logged, every few seconds.
      await this.cache.put(key, 1, PULL_PAUSE_SECONDS);
      throw e;
    }
  }

  private async whatsapp(payload: Json): Promise<void> {
    const changes = list(payload.entry).flatMap((e) => list(e.changes)).filter((c) => c.field === "messages");
    for (const { value = {} } of changes) {
      const phone = value.metadata?.phone_number_id;
      const card = await this.resolve("whatsapp", phone);
      if (!card) continue;
      for (const message of list(value.messages)) {
        const from = String(message.from ?? "");
        const name = list(value.contacts).find((c) => String(c.wa_id) === from)?.profile?.name ?? null;
        const conversation = await this.conversation(card, from, name, { phone_number_id: String(phone) });
        await this.save(conversation, message.id, whatsappContent(message), message.timestamp);
      }
      for (const s of list(value.statuses)) await this.receipt(s.id, s.status, s.errors?.[0]?.message ?? s.errors?.[0]?.title);
    }
  }

  private async meta(payload: Json, identifier: string): Promise<void> {
    for (const entry of list(payload.entry)) {
      const accountId = String(entry.id ?? "");
      const card = await this.resolve(identifier, accountId);
      if (!card) continue;
      for (const event of list(entry.messaging)) {
        // An echo is a copy of what we sent, which is stored already.
        if (event.message?.is_echo) continue;
        for (const mid of (event.delivery?.mids as string[] | undefined) ?? []) await this.receipt(mid, "delivered");
        if (!event.message) continue;
        const sender = String(event.sender?.id ?? "");
        const contact = sender === accountId ? String(event.recipient?.id ?? "") : sender;
        const conversation = await this.conversation(card, contact, null, {});
        await this.save(conversation, event.message.mid, metaContent(event.message), event.timestamp);
      }
    }
  }

  /** Instagram webhooks can carry another id of the account than the one its login returned. */
  private async resolve(identifier: string, accountId: string | undefined): Promise<integrations | null> {
    if (!accountId) return null;
    const cards = await this.db.integrations.findMany({ where: { identifier, disabled: false }, orderBy: { created_at: "asc" } });
    const id = String(accountId);
    const card =
      cards.find((c) => c.provider_identifier === id) ??
      cards.find((c) => (((c.additional_settings as Json | null)?.alt_ids ?? []) as unknown[]).map(String).includes(id));
    if (!card) this.log.warn(`No ${identifier} card for account ${id}.`);
    return card ?? null;
  }

  private async conversation(card: integrations, contactId: string, name: string | null, meta: Prisma.InputJsonObject): Promise<conversations> {
    const key = { integration_id_contact_id: { integration_id: card.id, contact_id: contactId } };
    const existing = await this.db.conversations.findUnique({ where: key });
    if (!existing) {
      const profile = name ? { name, avatar: null } : await this.profile(card, contactId);
      return this.db.conversations.upsert({
        where: key,
        update: {},
        create: {
          organization_id: card.organization_id, integration_id: card.id, channel: CHANNELS[card.identifier], contact_id: contactId,
          contact_name: profile.name, contact_avatar: profile.avatar, meta,
        },
      });
    }
    const data: Prisma.conversationsUpdateInput = {};
    if (name && !existing.contact_name) data.contact_name = name;
    if (avatarExpired(existing.contact_avatar)) data.contact_avatar = (await this.profile(card, contactId)).avatar;
    return Object.keys(data).length ? this.db.conversations.update({ where: { id: existing.id }, data }) : existing;
  }

  private async profile(card: integrations, contactId: string): Promise<{ name: string | null; avatar: string | null }> {
    try {
      const provider = this.registry.get(card.identifier);
      if (isMessaging(provider) && provider.contactProfile) return await provider.contactProfile(this.store.open(card), contactId);
    } catch (e) {
      this.log.warn(`Contact profile failed: ${(e as Error).message}`);
    }
    return { name: null, avatar: null };
  }

  private async save(conversation: conversations, messageId: string | undefined, content: Content, timestamp: unknown): Promise<void> {
    if (messageId && (await this.db.messages.count({ where: { provider_message_id: messageId } }))) return;
    const at = moment(timestamp);
    // A message that was pulled late must not hide a newer one in the list.
    const newest = !conversation.last_message_at || conversation.last_message_at <= at;
    const [message] = await this.db.$transaction([
      this.db.messages.create({
        data: {
          conversation_id: conversation.id, organization_id: conversation.organization_id, direction: "in", provider_message_id: messageId ?? null,
          type: content.type, body: content.body, attachments: content.attachments ?? undefined, status: "received", sent_at: at,
        },
      }),
      this.db.conversations.update({
        where: { id: conversation.id },
        data: {
          ...(newest ? { last_message_at: at, last_message_preview: preview(content.body ?? title(content.type)) } : {}),
          unread_count: { increment: 1 },
          // It answered an older message.
          ai_draft: null,
          // Meta allows free replies for a day after the customer writes.
          window_expires_at: new Date(at.getTime() + DAY),
        },
      }),
    ]);
    // A message found long after it was written gets no automatic answer.
    if (Date.now() - at.getTime() < DAY / 24) {
      await this.events.emit(conversation.organization_id, "message.received", { conversation_id: conversation.id, name: conversation.contact_name, text: content.body, channel: conversation.channel });
      const agent = await this.db.inbox_agents.findUnique({ where: { organization_id: conversation.organization_id }, select: { mode: true } });
      if (agent && agent.mode !== "off") await this.queue.queue.add("inbox-agent", { conversationId: conversation.id, messageId: message.id }, { attempts: 1, delay: AGENT_WAITS_MS });
    }
  }

  private async receipt(messageId: string | undefined, status: string, error?: string): Promise<void> {
    if (!messageId || !BEFORE[status]) return;
    await this.db.messages.updateMany({
      where: { provider_message_id: messageId, direction: "out", status: { in: BEFORE[status] } },
      data: { status, ...(status === "failed" ? { error: error ?? "Delivery failed." } : {}) },
    });
  }
}

const list = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : []);
const title = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

export const preview = (text: string): string => (text.length > 200 ? `${text.slice(0, 200).trimEnd()}...` : text);

/** WhatsApp sends seconds, the other two milliseconds. */
function moment(timestamp: unknown): Date {
  const value = Number(timestamp);
  if (!value) return new Date();
  return new Date(value > 100_000_000_000 ? value : value * 1000);
}

/** Meta photo links carry their expiry as hex seconds in `oe`. */
function avatarExpired(url: string | null): boolean {
  const oe = url && URL.canParse(url) ? new URL(url).searchParams.get("oe") : null;
  return !!oe && /^[0-9a-f]+$/i.test(oe) && Number.parseInt(oe, 16) < Date.now() / 1000 + 3600;
}

function whatsappContent(message: Json): Content {
  const type = String(message.type ?? "text");
  const file = (kind: string) => [{ id: message[type]?.id ?? null, mime: message[type]?.mime_type ?? null, kind }];
  if (type === "text") return { type, body: message.text?.body ?? null, attachments: null };
  if (type === "image" || type === "video") return { type, body: message[type]?.caption ?? null, attachments: file(type) };
  if (type === "audio" || type === "voice") return { type: "audio", body: null, attachments: file("audio") };
  if (type === "sticker") return { type: "image", body: null, attachments: file("image") };
  if (type === "document") return { type: "file", body: message.document?.filename ?? null, attachments: file("file") };
  return { type, body: title(type), attachments: null };
}

function metaContent(message: Json): Content {
  const attachments = list(message.attachments).map((a) => {
    const type = String(a.type ?? "file");
    return { url: (a.payload?.url as string) ?? null, kind: ["sticker", "gif"].includes(type) ? "image" : type };
  });
  return withFiles(message.text ?? null, attachments);
}

function withFiles(body: string | null, attachments: { url: string | null; kind: string }[]): Content {
  const last = attachments.at(-1)?.kind;
  const type = !last ? "text" : ["image", "video", "audio"].includes(last) ? last : "file";
  return { type, body, attachments: last ? attachments : null };
}
