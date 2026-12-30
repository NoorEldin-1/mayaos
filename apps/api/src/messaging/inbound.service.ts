import { Injectable, Logger } from "@nestjs/common";
import { type conversations, type integrations, type messages, Prisma } from "@prisma/client";
import { scoreIn } from "../business/desk/rules";
import { Events } from "../business/events";
import { Db } from "../common/db";
import { cut } from "../common/http";
import { Cache } from "../common/redis";
import { IntegrationsService } from "../integrations/integrations.service";
import type { Json } from "../integrations/meta/graph";
import { Registry } from "../integrations/registry";
import { MAX_BYTES } from "../media/media.service";
import { PublishQueue } from "../posts/publish.queue";
import { Engagement } from "./engagement.service";
import { providerReason } from "./failures";
import { forgetFile, keepFile, type StoredFile } from "./files";
import { CHANNELS, type ContactProfile, isMessaging } from "./messaging";
import { standing } from "./threads";
import { WhatsAppProvider } from "./whatsapp.provider";

const DAY = 86_400_000;
const PULL_SECONDS = 15;
const PULL_PAUSE_SECONDS = 300;
/** A receipt only moves a message forward. */
const BEFORE: Record<string, string[]> = { delivered: ["sent"], read: ["sent", "delivered"], failed: ["sent"] };
const NOBODY: ContactProfile = { name: null, avatar: null, username: null };

export interface Content {
  type: string;
  body: string | null;
  attachments: StoredFile[] | null;
}
/** One message of a customer, whichever network brought it. */
export interface Arrival {
  contactId: string;
  name?: string | null;
  username?: string | null;
  /** Instagram gives a person another id on a comment than in a message, and only the second one can be written to. */
  source?: "igsid" | "comment";
  id?: string | null;
  content: Content;
  at?: unknown;
  /** What only some channels know: the subject and the thread of an email, the post of a comment. */
  meta?: Json;
  /** Kept on the conversation. */
  about?: Prisma.InputJsonObject;
  /** Brought in when an account was connected: old news, so nothing is started by it. */
  quiet?: boolean;
}

/** Brings what customers write on every channel into the inbox. Running anything here twice changes nothing. */
@Injectable()
export class InboundService {
  private readonly log = new Logger("inbound");

  constructor(private readonly db: Db, private readonly registry: Registry, private readonly store: IntegrationsService, private readonly cache: Cache, private readonly events: Events, private readonly queue: PublishQueue, private readonly engagement: Engagement) {}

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
    if (card.disabled || !card.access_token || !this.registry.has(card.identifier)) return;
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
        await this.receive(card, { contactId: m.contactId, id: m.id, content: withFiles(m.text, m.attachments), at: m.at, ...(card.identifier === "instagram_dm" ? { source: "igsid" } : {}) });
      }
    } catch (e) {
      // A dead token would otherwise be tried, and logged, every few seconds.
      await this.cache.put(key, 1, PULL_PAUSE_SECONDS);
      throw e;
    }
  }

  private async whatsapp(payload: Json): Promise<void> {
    for (const entry of list(payload.entry)) {
      for (const { field, value = {} } of list(entry.changes)) {
        if (field === "message_template_status_update") await this.engagement.template(String(entry.id ?? ""), value);
        if (field !== "messages") continue;
        const phone = value.metadata?.phone_number_id;
        const card = await this.resolve("whatsapp", phone);
        if (!card) continue;
        for (const message of list(value.messages)) {
          const from = String(message.from ?? "");
          const name = list(value.contacts).find((c) => String(c.wa_id) === from)?.profile?.name ?? null;
          await this.receive(card, { contactId: from, name, id: message.id, content: whatsappContent(message), at: message.timestamp, about: { phone_number_id: String(phone) } });
        }
        for (const s of list(value.statuses)) await this.receipt(s.id, s.status, whatsappFailure(s));
      }
    }
  }

  private async meta(payload: Json, identifier: string): Promise<void> {
    for (const entry of list(payload.entry)) {
      const accountId = String(entry.id ?? "");
      await this.engagement.capture(identifier === "messenger" ? "facebook" : "instagram", accountId, list(entry.changes));
      const changed = list(entry.changes).filter((c) => identifier === "instagram_dm" && ["messages", "comments"].includes(c.field));
      const events = [...list(entry.messaging), ...changed.filter((c) => c.field === "messages").map((c) => (c.value ?? {}) as Json)];
      const comments = changed.filter((c) => c.field === "comments").map((c) => (c.value ?? {}) as Json);
      if (!events.length && !comments.length) continue;
      const card = await this.resolve(identifier, accountId);
      if (!card) continue;
      for (const event of events) await this.metaEvent(card, accountId, event);
      const ours = [accountId, card.provider_identifier, ...altIds(card)];
      for (const c of comments) {
        const from = String(c.from?.id ?? "");
        // An empty comment, or what we wrote ourselves.
        if (!from || !c.id || !c.text || ours.includes(from) || (card.username && c.from?.username === card.username)) continue;
        await this.receive(card, {
          contactId: from, name: c.from?.username ?? null, username: c.from?.username ?? null, source: "comment", id: c.id, content: { type: "text", body: String(c.text), attachments: null }, at: entry.time,
          meta: { source: "comment", comment_id: String(c.id), ...(c.media?.id ? { media_id: String(c.media.id) } : {}) },
        });
      }
    }
  }

  private async metaEvent(card: integrations, accountId: string, event: Json): Promise<void> {
    // An echo is a copy of what we sent, which is stored already.
    if (event.message?.is_echo) return;
    for (const mid of (event.delivery?.mids as string[] | undefined) ?? []) await this.receipt(mid, "delivered");
    const sender = String(event.sender?.id ?? "");
    if (event.read?.mid) await this.receipt(event.read.mid, "read");
    else if (event.read?.watermark && sender) await this.readUntil(card, sender, moment(event.read.watermark));
    if (!event.message) return;
    const contactId = sender === accountId ? String(event.recipient?.id ?? "") : sender;
    await this.receive(card, { contactId, id: event.message.mid, content: metaContent(event.message), at: event.timestamp, ...(card.identifier === "instagram_dm" ? { source: "igsid" } : {}) });
  }

  /** The account a call is about. Connected twice, the newest one gets it. Instagram can name another id than the one its login returned. */
  async resolve(identifier: string | string[], accountId: string | null | undefined): Promise<integrations | null> {
    if (!accountId) return null;
    const cards = await this.db.integrations.findMany({ where: { identifier: { in: [identifier].flat() }, disabled: false }, orderBy: { created_at: "desc" } });
    const id = String(accountId);
    const card = cards.find((c) => c.provider_identifier === id) ?? cards.find((c) => altIds(c).includes(id));
    if (!card) this.log.warn(`No ${[identifier].flat().join(" or ")} card for account ${id}.`);
    return card ?? null;
  }

  /** The one place that puts a customer's message in the inbox. Null when it was there already. */
  async receive(card: integrations, arrival: Arrival): Promise<messages | null> {
    if (!arrival.contactId) return null;
    // A message that was cleared away stays away when the network brings it again.
    if (arrival.id && (await this.db.messages.count({ where: { organization_id: card.organization_id, provider_message_id: arrival.id, direction: "in", deleted_at: undefined } }))) return null;
    const since = Date.now() - 1000;
    const conversation = await this.conversation(card, arrival);
    const message = await this.save(card, conversation, arrival);
    if (message && !arrival.quiet && conversation.created_at && conversation.created_at.getTime() >= since && (await this.db.messages.count({ where: { conversation_id: conversation.id } })) === 1) {
      await this.events.emit(conversation.organization_id, "conversation.created", { conversation_id: conversation.id, name: conversation.contact_name, channel: conversation.channel, contact_id: conversation.contact_id, text: message.body });
    }
    return message;
  }

  private async conversation(card: integrations, arrival: Arrival): Promise<conversations> {
    const { contactId, name, source } = arrival;
    const known = await standing(this.db, card, contactId);
    if (known) {
      const data: Prisma.conversationsUpdateInput = {};
      if (name && (!known.contact_name || known.contact_name === known.contact_id)) data.contact_name = cut(name, 200);
      if (source && !known.contact_id_source && known.contact_id === contactId) data.contact_id_source = source;
      if (arrival.username && known.contact_username !== arrival.username) data.contact_username = arrival.username;
      if (avatarExpired(known.contact_avatar)) data.contact_avatar = (await this.profile(card, contactId)).avatar;
      return Object.keys(data).length ? this.db.conversations.update({ where: { id: known.id }, data }) : known;
    }
    // Names come with the message on most channels; Meta has to be asked.
    const profile = name || source === "comment" ? NOBODY : await this.profile(card, contactId);
    const username = arrival.username ?? profile.username ?? null;
    const create = {
      organization_id: card.organization_id, integration_id: card.id, channel: CHANNELS[card.identifier], contact_id: contactId, contact_name: (name && cut(name, 200)) || profile.name, contact_avatar: profile.avatar,
      contact_username: username, contact_id_source: source ?? null, meta: arrival.about ?? {},
    };
    if (!username) return this.open(this.db, create);
    // A comment and a message of one person can arrive together, and each would open its own conversation.
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${card.id}:${username}`}))`;
      const linked = (await tx.conversations.findUnique({ where: { integration_id_contact_id: { integration_id: card.id, contact_id: contactId } } })) ?? (await tx.conversations.findFirst({
        where: { integration_id: card.id, merged_into_id: null, OR: [{ contact_username: username }, { contact_username: null, contact_name: username }] }, orderBy: { created_at: "asc" },
      }));
      if (!linked) return this.open(tx, create);
      // The id of a message can be written to, so it takes the place of the id of a comment. Never the other way round.
      const better = source === "igsid" && linked.contact_id_source === "comment" && linked.contact_id !== contactId;
      return tx.conversations.update({
        where: { id: linked.id },
        data: { contact_username: username, ...(better ? { contact_id: contactId, contact_id_source: "igsid", contact_avatar: linked.contact_avatar ?? profile.avatar } : {}) },
      });
    });
  }

  private open(db: Prisma.TransactionClient, create: Prisma.conversationsUncheckedCreateInput): Promise<conversations> {
    return db.conversations.upsert({ where: { integration_id_contact_id: { integration_id: create.integration_id, contact_id: create.contact_id } }, update: {}, create });
  }

  private async profile(card: integrations, contactId: string): Promise<ContactProfile> {
    try {
      if (!this.registry.has(card.identifier)) return NOBODY;
      const provider = this.registry.get(card.identifier);
      if (isMessaging(provider) && provider.contactProfile) return await provider.contactProfile(this.store.open(card), contactId);
    } catch (e) {
      this.log.warn(`Contact profile failed: ${(e as Error).message}`);
    }
    return NOBODY;
  }

  private async save(card: integrations, conversation: conversations, { id, content, at: timestamp, meta, source, quiet }: Arrival): Promise<messages | null> {
    const at = moment(timestamp);
    // A message that was pulled late must not hide a newer one in the list.
    const newest = !conversation.last_message_at || conversation.last_message_at <= at;
    const comment = source === "comment";
    let message: messages;
    try {
      [message] = await this.db.$transaction([
        this.db.messages.create({
          data: {
            conversation_id: conversation.id, organization_id: conversation.organization_id, direction: "in", provider_message_id: id ?? null, dedupe_key: id ? `${card.id}:${id}` : null,
            type: content.type, body: content.body && cut(content.body, 100_000), attachments: content.attachments ? (content.attachments as unknown as Prisma.InputJsonArray) : undefined, status: "received", sent_at: at, meta: meta as Prisma.InputJsonObject | undefined,
          },
        }),
        this.db.conversations.update({
          where: { id: conversation.id },
          data: {
            ...(newest ? { last_message_at: at, last_message_preview: preview((meta?.subject as string) || content.body || title(content.type)) } : {}),
            ...(quiet ? {} : { unread_count: { increment: 1 } }),
            // Whoever writes again has something to say, also when the matter was closed.
            status: "open",
            // It answered an older message.
            ai_draft: null,
            // Meta allows free replies for a day after the customer writes. A comment does not start that day.
            ...(comment ? {} : { window_expires_at: new Date(Math.max(at.getTime() + DAY, conversation.window_expires_at?.getTime() ?? 0)) }),
          },
        }),
      ]);
    } catch (e) {
      // Two calls brought the same message at the same moment.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return null;
      throw e;
    }
    if (content.attachments?.some((a) => a.id && !a.file) && card.identifier === "whatsapp") await this.queue.queue.add("inbox-files", { messageId: message.id }, { attempts: 3, backoff: { type: "exponential", delay: 15_000 } });
    // A message found long after it was written gets no automatic answer, and a comment is public.
    if (!quiet && !comment && Date.now() - at.getTime() < DAY / 24) {
      await this.events.emit(conversation.organization_id, "message.received", { conversation_id: conversation.id, name: conversation.contact_name, text: content.body, channel: conversation.channel });
      // A workspace that never set the agent up costs nothing at all. One that switched it off gets a line in its log.
      const hub = await this.db.operations_hub_settings.findUnique({ where: { organization_id: conversation.organization_id }, select: { reply_debounce_seconds: true } });
      // A digit may answer the question of support, which asks also where the agent is off.
      if (hub || scoreIn(content.body) !== null) await this.queue.queue.add("inbox-agent", { conversationId: conversation.id, messageId: message.id }, { attempts: 1, delay: (hub?.reply_debounce_seconds ?? 0) * 1000 });
    }
    return message;
  }

  private async receipt(messageId: string | undefined, status: string, error?: string | null): Promise<void> {
    if (!messageId || !Object.hasOwn(BEFORE, status)) return;
    await this.db.messages.updateMany({
      where: { provider_message_id: String(messageId), direction: "out", status: { in: BEFORE[status] } },
      data: { status, ...(status === "failed" ? { error: error ?? "Delivery failed.", error_code: "send_error" } : {}) },
    });
  }

  /** Messenger says "read everything until then" instead of naming messages. */
  private async readUntil(card: integrations, contactId: string, until: Date): Promise<void> {
    await this.db.messages.updateMany({ where: { conversation: { integration_id: card.id, contact_id: contactId }, direction: "out", status: { in: BEFORE.read }, sent_at: { lte: until } }, data: { status: "read" } });
  }

  /** WhatsApp gives its files away for a few minutes only, so a copy is kept. A file that cannot be read leaves its message as it is. */
  async keepFiles(messageId: string): Promise<void> {
    const message = await this.db.messages.findFirst({ where: { id: messageId }, include: { conversation: true } });
    const files = (message?.attachments ?? []) as unknown as StoredFile[];
    const card = message && (await this.db.integrations.findFirst({ where: { id: message.conversation.integration_id, identifier: "whatsapp", disabled: false } }));
    const provider = this.registry.get("whatsapp");
    if (!card || !(provider instanceof WhatsAppProvider) || !files.some((f) => f.id && !f.file)) return;
    const kept: string[] = [];
    let missed = 0;
    const copies = await Promise.all(files.map(async (f) => {
      if (!f.id || f.file) return f;
      const got = await provider.media(this.store.open(card), String(f.id)).catch(() => null);
      if (!got) missed++;
      if (!got || got.body.length > MAX_BYTES) return f;
      const file = await keepFile(got.body);
      kept.push(file);
      return { ...f, file, mime: got.type, size: got.body.length };
    }));
    // The message may have been cleared away meanwhile.
    const { count } = kept.length ? await this.db.messages.updateMany({ where: { id: messageId, deleted_at: null }, data: { attachments: copies as unknown as Prisma.InputJsonArray } }) : { count: 1 };
    if (!count) await Promise.all(kept.map(forgetFile));
    // Asked again later by the queue.
    if (missed) throw new Error(`${missed} files of message ${messageId} could not be read.`);
  }
}

const list = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : []);
const altIds = (card: integrations): string[] => (((card.additional_settings as Json | null)?.alt_ids ?? []) as unknown[]).map(String);
const title = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

export const preview = (text: string): string => (text.length > 200 ? `${text.slice(0, 200).trimEnd()}...` : text);

/** Some send seconds, some milliseconds, and emails a date in words. A clock that is far ahead is not believed. */
function moment(timestamp: unknown): Date {
  const value = Number(timestamp);
  const at = value ? (value > 100_000_000_000 ? value : value * 1000) : typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  return new Date(Number.isFinite(at) && at < Date.now() + 5 * 60_000 ? at : Date.now());
}

/** Meta photo links carry their expiry as hex seconds in `oe`. */
function avatarExpired(url: string | null): boolean {
  const oe = url && URL.canParse(url) ? new URL(url).searchParams.get("oe") : null;
  return !!oe && /^[0-9a-f]+$/i.test(oe) && Number.parseInt(oe, 16) < Date.now() / 1000 + 3600;
}

const whatsappFailure = ({ status, errors }: Json): string | null => {
  const e = list(errors)[0];
  return status === "failed" && e ? providerReason("whatsapp", e.code ? String(e.code) : null, String(e.error_data?.details ?? e.message ?? e.title ?? "")) : null;
};

function whatsappContent(message: Json): Content {
  const type = String(message.type ?? "text");
  const file = (kind: string) => [{ id: message[type]?.id ?? null, mime: message[type]?.mime_type ?? null, kind }];
  if (type === "text") return { type, body: message.text?.body ?? null, attachments: null };
  if (type === "image" || type === "video") return { type, body: message[type]?.caption ?? null, attachments: file(type) };
  if (type === "audio" || type === "voice") return { type: "audio", body: null, attachments: file("audio") };
  if (type === "sticker") return { type: "image", body: null, attachments: file("image") };
  if (type === "document") return { type: "file", body: message.document?.caption ?? message.document?.filename ?? null, attachments: [{ ...file("file")[0], name: message.document?.filename ?? null }] };
  return { type, body: title(type), attachments: null };
}

function metaContent(message: Json): Content {
  const attachments = list(message.attachments).map((a) => {
    const type = String(a.type ?? "file");
    return { url: (a.payload?.url as string) ?? null, kind: ["sticker", "gif"].includes(type) ? "image" : type };
  });
  return withFiles(message.text ?? null, attachments);
}

export function withFiles(body: string | null, attachments: StoredFile[]): Content {
  const last = attachments.at(-1)?.kind;
  const type = !last ? "text" : ["image", "video", "audio"].includes(last) ? last : "file";
  return { type, body, attachments: last ? attachments : null };
}
