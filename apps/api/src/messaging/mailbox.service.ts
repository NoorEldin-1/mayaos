import { Injectable, Logger } from "@nestjs/common";
import type { integrations, Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { Cache } from "../common/redis";
import { IntegrationsService } from "../integrations/integrations.service";
import { env, getAs, type Json, postJson } from "../integrations/meta/graph";
import { settingsOfCard } from "./drivers/driver";
import { freshToken, GOOGLE, MICROSOFT } from "./drivers/mailbox";
import type { StoredFile } from "./files";
import { InboundService } from "./inbound.service";
import { gmailMail, type Mail, outlookMail } from "./mail-parser";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const OUTLOOK = "https://graph.microsoft.com/v1.0/me";
/** A new mailbox starts with its latest emails, so the inbox is not empty until somebody writes. */
const FIRST = 50;
const EACH_TIME = 25;
const OUTLOOK_FIELDS = "id,conversationId,subject,from,toRecipients,receivedDateTime,body,bodyPreview,internetMessageId";

/** Reads the connected mailboxes of the workspaces into the inbox. */
@Injectable()
export class Mailboxes {
  private readonly log = new Logger("mailbox");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly store: IntegrationsService, private readonly inbound: InboundService) {}

  /** One mailbox that does not answer never stops the others. */
  async poll(): Promise<void> {
    const cards = await this.db.integrations.findMany({ where: { identifier: { in: ["gmail", "outlook"] }, disabled: false }, orderBy: { created_at: "asc" } });
    for (let i = 0; i < cards.length; i += 5) await Promise.all(cards.slice(i, i + 5).map((c) => this.read(c.id).catch((e: Error) => this.log.warn(`${c.identifier} ${c.id}: ${e.message}`))));
  }

  /** Brings what is new. How many emails came in. */
  async read(cardId: string): Promise<number> {
    return (await this.cache.withLock(`mailbox:${cardId}`, 300, async () => {
      const card = await this.db.integrations.findFirst({ where: { id: cardId, identifier: { in: ["gmail", "outlook"] }, disabled: false } });
      if (!card) return 0;
      const token = await freshToken(this.store, this.store.open(card), card.identifier === "gmail" ? GOOGLE : MICROSOFT);
      if (!token) return 0;
      const first = !settingsOfCard(card).backfilled_at;
      const ids = card.identifier === "gmail" ? await gmailIds(token, first) : await outlookIds(token, first);
      const known = await this.db.messages.findMany({ where: { organization_id: card.organization_id, provider_message_id: { in: ids }, deleted_at: undefined }, select: { provider_message_id: true } });
      const have = new Set(known.map((m) => m.provider_message_id));
      let count = 0;
      // The lists start with the newest; a conversation is read from its beginning.
      for (const id of ids.filter((x) => !have.has(x)).reverse()) {
        const mail = await one(card, token, id);
        if (mail && (await this.land(card, mail, first))) count++;
      }
      if (first) await this.remember(card, { backfilled_at: new Date().toISOString() });
      return count;
    })) ?? 0;
  }

  /** An email in the inbox. What our own address sent is not a customer writing. */
  async land(card: integrations, mail: Mail, quiet = false): Promise<boolean> {
    const own = [card.username, card.provider_identifier, settingsOfCard(card).from_address].filter(Boolean).map((a) => String(a).toLowerCase());
    if (!mail.fromAddress.includes("@") || own.includes(mail.fromAddress)) return false;
    return Boolean(await this.inbound.receive(card, {
      contactId: mail.fromAddress, name: mail.fromName ?? mail.fromAddress, id: mail.id || null, at: mail.date, quiet, meta: mail.meta,
      content: { type: "text", body: mail.text || null, attachments: mail.files.length ? mail.files : null },
    }));
  }

  /** Google tells about new mail for seven days at most, so this is asked again every day. */
  async watch(): Promise<void> {
    const topicName = env("GMAIL_PUBSUB_TOPIC");
    if (!topicName) return;
    for (const card of await this.db.integrations.findMany({ where: { identifier: "gmail", disabled: false } })) {
      try {
        const token = await freshToken(this.store, this.store.open(card), GOOGLE);
        if (!token) continue;
        const res = await postJson(token, `${GMAIL}/watch`, { topicName, labelIds: ["INBOX"] });
        if (!res.ok) throw new Error(res.json.error?.message ?? `HTTP ${res.status}`);
      } catch (e) {
        this.log.warn(`Gmail ${card.id} is only read every two minutes: ${(e as Error).message}`);
      }
    }
  }

  /** The attachment of an email, from the mailbox it is in. */
  async file(card: integrations, messageId: string, file: StoredFile): Promise<{ body: Buffer; type: string } | null> {
    const token = await freshToken(this.store, this.store.open(card), card.identifier === "gmail" ? GOOGLE : MICROSOFT);
    if (!token || !file.id) return null;
    const [message, id] = [messageId, file.id].map(encodeURIComponent);
    const res = await getAs(token, `${card.identifier === "gmail" ? GMAIL : OUTLOOK}/messages/${message}/attachments/${id}`);
    const data = card.identifier === "gmail" ? res.json.data : res.json.contentBytes;
    return res.ok && data ? { body: Buffer.from(String(data), card.identifier === "gmail" ? "base64url" : "base64"), type: file.mime ?? "application/octet-stream" } : null;
  }

  private async remember(card: integrations, more: Json): Promise<void> {
    const now = await this.db.integrations.findFirst({ where: { id: card.id } });
    if (now) await this.store.save(card.id, { additional_settings: { ...settingsOfCard(now), ...more } as Prisma.InputJsonObject });
  }
}

async function one(card: integrations, token: string, id: string): Promise<Mail | null> {
  const gmail = card.identifier === "gmail";
  const res = await getAs(token, `${gmail ? GMAIL : OUTLOOK}/messages/${encodeURIComponent(id)}`, gmail ? { format: "full" } : { $select: OUTLOOK_FIELDS, $expand: "attachments($select=id,name,contentType,size,isInline)" });
  return res.ok ? (gmail ? gmailMail : outlookMail)(res.json) : null;
}

async function gmailIds(token: string, first: boolean): Promise<string[]> {
  const res = await getAs(token, `${GMAIL}/messages`, { labelIds: "INBOX", maxResults: first ? FIRST : EACH_TIME, ...(first ? {} : { q: "newer_than:1d" }) });
  return idsOf(res.ok, res.json.messages, res.json);
}

async function outlookIds(token: string, first: boolean): Promise<string[]> {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const res = await getAs(token, `${OUTLOOK}/mailFolders/inbox/messages`, { $select: "id", $top: first ? FIRST : EACH_TIME, $orderby: "receivedDateTime desc", ...(first ? {} : { $filter: `receivedDateTime ge ${since}` }) });
  return idsOf(res.ok, res.json.value, res.json);
}

/** A refusal must not look like an empty mailbox: the first reading would then never be made. */
function idsOf(ok: boolean, rows: unknown, json: Json): string[] {
  if (!ok) throw new Error(json.error?.message ?? "The mailbox could not be read.");
  return ((rows ?? []) as Json[]).map((m) => String(m.id ?? "")).filter(Boolean);
}
