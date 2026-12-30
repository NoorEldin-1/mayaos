import { randomUUID } from "crypto";
import { Injectable } from "@nestjs/common";
import type { conversations, integrations, messages } from "@prisma/client";
import { z } from "zod";
import { type AiCallMeta, aiError, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { IntegrationsService } from "../../integrations/integrations.service";
import type { Json } from "../../integrations/meta/graph";
import { Registry } from "../../integrations/registry";
import { freshToken, GOOGLE, MICROSOFT } from "../../messaging/drivers/mailbox";
import { forgetFile, type StoredFile } from "../../messaging/files";
import { preview } from "../../messaging/inbound.service";
import { InboxAi } from "../../messaging/inbox-ai.service";
import { CHANNELS, isMessaging, noCard, type Outgoing, type Warning } from "../../messaging/messaging";
import { OutboundService } from "../../messaging/outbound.service";
import { ChannelSender } from "../../messaging/sender.service";
import { current, standing } from "../../messaging/threads";
import { templatePayload, WhatsAppProvider } from "../../messaging/whatsapp.provider";
import { type ActionContext, refuse } from "../actions/registry";
import { phoneKey } from "../crm/contact-key";
import { Events } from "../events";
import { DAY } from "../support";
import { Governance } from "./governance";
import { agentMode } from "./settings";

export const BY_HAND = ["whatsapp", "email", "web", "instagram", "sms"] as const;
export const DIRECT = ["sms", "telegram", "instagram", "messenger"] as const;
/** Long enough to read the numbers, short enough that a forgotten tab cannot do it. */
const TOKEN_SECONDS = 300;
const KEPT_DAYS = 30;

type Text = string | null | undefined;
interface Template { name?: Text; language?: Text; values?: string[] | null; components?: { type?: Text; parameters?: { text?: Text }[] | null }[] | null }
interface File { url?: Text; name?: Text; filename?: Text; mime?: Text; mime_type?: Text; type?: Text; size?: number | null }

const said = (value: Text): string => (value ?? "").trim();
const wrong = (message: string): Error => refuse("VALIDATION", message);

/** What the team does in the inbox, under the names the screens, the agent and the automations use. */
@Injectable()
export class OmniService {
  constructor(
    private readonly db: Db, private readonly cache: Cache, private readonly store: IntegrationsService, private readonly registry: Registry, private readonly sender: ChannelSender, private readonly outbound: OutboundService,
    private readonly inbox: InboxAi, private readonly ai: AiSpine, private readonly governance: Governance, private readonly events: Events,
  ) {}

  /** Somebody who came another way, written down by hand. Nothing is sent. */
  async create(ctx: ActionContext, input: { contact_name?: Text; channel?: Text; content?: Text }) {
    const name = cut(said(input.contact_name), 200);
    if (!name) throw wrong("Contact name is required.");
    const channel = (BY_HAND as readonly Text[]).includes(input.channel) ? input.channel! : "web";
    const [now, content] = [new Date(), said(input.content)];
    const c = await this.db.conversations.create({
      data: {
        organization_id: ctx.organizationId, integration_id: noCard(ctx.organizationId, channel), channel, contact_id: `manual:${randomUUID()}`, contact_name: name, last_message_at: now, last_message_preview: content ? preview(content) : null,
        ...(content ? { messages: { create: { organization_id: ctx.organizationId, direction: "in", type: "text", body: content, status: "received", sent_at: now } } } : {}),
      },
    });
    await this.events.emit(c.organization_id, "conversation.created", { conversation_id: c.id, name: c.contact_name, channel: c.channel, contact_id: c.contact_id, text: content || null });
    return { conversation_id: c.id, contact: c.contact_name, channel: c.channel, conversation_status: c.status };
  }

  async send(ctx: ActionContext, input: { conversation_id?: Text; content?: Text; attachments?: File[] | null; template?: string | Template | null }) {
    const c = await this.one(ctx, input.conversation_id);
    const content = said(input.content);
    const attachments = (input.attachments ?? []).filter((a) => said(a.url)).map((a) => {
      const mime = said(a.mime) || said(a.mime_type);
      return { url: said(a.url), kind: a.type === "image" || mime.startsWith("image/") ? "image" : "file", name: cut(said(a.name) || said(a.filename) || "attachment", 190), ...(mime ? { mime } : {}), ...(a.size ? { size: a.size } : {}) };
    });
    if (!content && !attachments.length) throw wrong("Message content is required.");
    const template = c.channel === "whatsapp" && input.template ? readTemplate(input.template, content) : null;
    const body = template ? await this.filled(await this.card(ctx.organizationId, "whatsapp", c.integration_id), template, content) : content;
    return this.deliver(ctx, c, { body, ...(attachments.length ? { attachments } : {}), ...(template ? { template } : {}) });
  }

  /** A new email, not an answer: it goes out from the connected mailbox when there is one. */
  async email(ctx: ActionContext, input: { to?: Text; subject?: Text; body?: Text; content?: Text }) {
    const to = said(input.to).toLowerCase();
    const [subject, body] = [cut(said(input.subject), 500), said(input.body) || said(input.content)];
    if (!z.email().safeParse(to).success) throw wrong("A valid recipient email is required.");
    if (!body) throw wrong("Message body is required.");
    const c = await this.start(ctx.organizationId, await this.sender.emailChannel(ctx.organizationId), to, to);
    return this.deliver(ctx, c, { body, subject: subject || "(no subject)" }, true);
  }

  /** WhatsApp lets a business write first with an approved template only. */
  async whatsapp(ctx: ActionContext, input: { to?: Text; contact_name?: Text; template?: Text; language?: Text; body?: Text; content?: Text; values?: string[] | null; account_id?: Text }) {
    const to = phoneKey(input.to) ?? "";
    if (to.length < 8 || to.length > 15) throw wrong("A valid phone number is required.");
    const text = said(input.body) || said(input.content);
    const template = { name: said(input.template) || "hello_world", language: said(input.language) || "en_US", values: input.values?.length ? input.values.map(oneLine) : text ? [oneLine(text)] : [] };
    const card = await this.card(ctx.organizationId, "whatsapp", input.account_id);
    const c = await this.start(ctx.organizationId, "whatsapp", to, said(input.contact_name) || to, card);
    return this.deliver(ctx, c, { body: await this.filled(card, template, text || `[template: ${template.name}]`), template });
  }

  async direct(ctx: ActionContext, input: { channel?: Text; to?: Text; body?: Text; content?: Text }) {
    const channel = said(input.channel);
    if (!(DIRECT as readonly string[]).includes(channel)) throw wrong(`Choose a channel: ${DIRECT.join(", ")}.`);
    const to = channel === "sms" ? (phoneKey(input.to) ?? "") : said(input.to);
    if (!to) throw wrong("A recipient is required.");
    const body = said(input.body) || said(input.content);
    if (!body) throw wrong("Message content is required.");
    return this.deliver(ctx, await this.start(ctx.organizationId, channel, cut(to, 200), cut(to, 200)), { body });
  }

  /** The templates that Meta approved, which are the only ones that go out. */
  async templates(ctx: ActionContext, accountId: Text) {
    const card = await this.card(ctx.organizationId, "whatsapp", accountId);
    if (!card?.access_token) return { templates: [], reason: "not_connected" };
    const provider = this.registry.get("whatsapp") as WhatsAppProvider;
    let rows = await provider.templates(this.store.open(card)).catch(() => [] as Json[]);
    if (!rows.length) {
      const known = (card.additional_settings ?? {}) as Json;
      const waba = await provider.owner(this.store.open(card)).catch(() => null);
      if (waba && waba !== String(known.waba_id ?? "")) {
        rows = await provider.templates(await this.store.save(card.id, { additional_settings: { ...known, waba_id: waba } as never })).catch(() => []);
      }
    }
    return {
      templates: rows.map(templatePayload).filter((t) => t.status === "APPROVED").map((t) => ({ name: t.name, language: t.language || "en_US", category: t.category, body: t.body, body_variables: t.variables, sendable: t.sendable })),
    };
  }

  /** Why a channel may not deliver although it looks connected. Asked at most every two minutes. */
  readiness(ctx: ActionContext) {
    return this.cache.remember(`readiness:${ctx.organizationId}`, 120, async () => {
      const cards = await this.db.integrations.findMany({ where: { organization_id: ctx.organizationId, identifier: { in: Object.keys(CHANNELS).filter((i) => i !== "tiktok") }, disabled: false }, orderBy: { created_at: "asc" } });
      // A check that fails itself gives no warning: a false alarm is worse than none.
      return { channels: await Promise.all(cards.map(async (card) => ({ provider: CHANNELS[card.identifier], account_id: card.id, name: card.name, warning: await this.warning(card).catch(() => null) }))) };
    });
  }

  private async warning(card: integrations): Promise<Warning | null> {
    const open = this.store.open(card);
    if (card.identifier === "gmail" || card.identifier === "outlook") return (await freshToken(this.store, open, card.identifier === "gmail" ? GOOGLE : MICROSOFT)) ? null : "token_expired";
    const provider = this.registry.has(card.identifier) ? this.registry.get(card.identifier) : null;
    return provider && isMessaging(provider) && provider.check ? provider.check(open) : null;
  }

  /** An answer for a person to read and correct. Nothing is sent. */
  async draft(ctx: ActionContext, id: Text) {
    const c = await this.one(ctx, id);
    const meta: AiCallMeta = { organizationId: ctx.organizationId, userId: ctx.me?.user.id, fn: "ai-operations-hub", module: "operations", skill: "draft_reply" };
    const { system, user } = await this.inbox.toSuggest(c);
    const text = await this.ai.text(meta, system, user, { temperature: 0.5, maxTokens: 500 });
    return { draft: cut(text ?? "", 2000), ai_failure: !text, ai_error: aiError(meta, !text) };
  }

  async status(ctx: ActionContext, id: Text, status: "open" | "resolved") {
    const c = await this.one(ctx, id);
    await this.db.conversations.update({ where: { id: c.id }, data: { status } });
    return { conversation_id: c.id, conversation_status: status };
  }

  /** The agent in one conversation. Switched on again, it also forgets that it had passed the customer on. */
  async agentHere(ctx: ActionContext, id: Text, on: boolean) {
    const c = await this.one(ctx, id);
    await this.db.conversations.update({ where: { id: c.id }, data: on ? { ai_paused: false, ai_quiet_until: null, ai_handover: null } : { ai_paused: true, ai_draft: null } });
    return { conversation_id: c.id, ai_enabled: on };
  }

  /** The agent of the whole workspace. Off and on again, it goes on the way it was set. */
  async agentEverywhere(ctx: ActionContext, on: boolean) {
    const own = { organization_id: ctx.organizationId };
    const s = await this.db.operations_hub_settings.upsert({ where: own, create: { ...own, is_enabled: on }, update: { is_enabled: on } });
    return { auto_reply_enabled: on, mode: agentMode(s) };
  }

  /**
   * Empties the inbox in two steps: the first only counts and gives a key that works once, for the person who asked.
   * What is cleared is hidden at once and removed for good after 30 days.
   */
  async reset(ctx: ActionContext, input: { confirm?: boolean | null; confirmation_token?: Text }) {
    const own = { organization_id: ctx.organizationId };
    const user = ctx.me!.user.id;
    const key = (token: string) => `inbox-reset:${ctx.organizationId}:${token}`;
    if (!input.confirm) {
      const [conversations, messages, intake] = await Promise.all([this.db.conversations.count({ where: own }), this.db.messages.count({ where: own }), this.db.operations_intake.count({ where: own })]);
      const token = randomUUID();
      await this.cache.put(key(token), user, TOKEN_SECONDS);
      return { status: "confirmation_required", confirmation_token: token, expires_at: new Date(Date.now() + TOKEN_SECONDS * 1000), scope: { conversations, messages, intake }, mode: "soft" };
    }
    const token = said(input.confirmation_token);
    if (!token || (await this.cache.take<string>(key(token))) !== user) throw refuse("confirmation_invalid", "This confirmation is no longer valid. Start again.");
    const org = ctx.organizationId;
    // The address is changed too, so the same customer starts a new conversation when they write again.
    const [messages, intake, conversations] = await this.db.$transaction([
      this.db.$executeRaw`UPDATE messages SET deleted_at = now() WHERE organization_id = ${org} AND deleted_at IS NULL`,
      this.db.$executeRaw`UPDATE operations_intake SET deleted_at = now() WHERE organization_id = ${org} AND deleted_at IS NULL`,
      this.db.$executeRaw`UPDATE conversations SET deleted_at = now(), contact_id = 'deleted:' || id || ':' || contact_id WHERE organization_id = ${org} AND deleted_at IS NULL`,
    ]);
    await this.governance.log({ organizationId: org }, "allowed", "destructive_admin_action", { payload: { what: "reset_omni_conversations", conversations, messages, intake, actor: user } });
    return { status: "reset_complete", mode: "soft", deleted: { messages, intake, conversations }, recoverable_until: new Date(Date.now() + KEPT_DAYS * DAY) };
  }

  /** The other half of a reset. Files go first: without their message nobody would find them again. */
  async prune(): Promise<void> {
    const gone = { deleted_at: { lt: new Date(Date.now() - KEPT_DAYS * DAY) } };
    for (;;) {
      const rows = await this.db.messages.findMany({ where: gone, select: { id: true, attachments: true }, take: 500 });
      if (!rows.length) break;
      const files = rows.flatMap((r) => ((r.attachments ?? []) as unknown as StoredFile[]).map((a) => a.file)).filter((f): f is string => Boolean(f));
      await Promise.all(files.map(forgetFile));
      await this.db.messages.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    }
    await this.db.operations_intake.deleteMany({ where: gone });
    await this.db.conversations.deleteMany({ where: gone });
  }

  private async one(ctx: ActionContext, id: Text): Promise<conversations> {
    const c = id ? await this.db.conversations.findFirst({ where: { id, organization_id: ctx.organizationId } }) : null;
    if (!c) throw refuse("NOT_FOUND", "Conversation not found.");
    return current(this.db, c);
  }

  /** The named account, or the first that is connected for this channel. */
  private card(organizationId: string, channel: string, id?: Text): Promise<integrations | null> {
    const identifier = { in: Object.keys(CHANNELS).filter((i) => CHANNELS[i] === channel) };
    return this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier, disabled: false, ...(id && !id.startsWith("none:") ? { id } : {}) }, orderBy: { created_at: "asc" } });
  }

  /** The conversation with this person, or a new one. An answer of theirs lands in the same one. */
  private async start(organizationId: string, channel: string, contactId: string, name: string, chosen?: integrations | null): Promise<conversations> {
    const card = chosen === undefined ? await this.card(organizationId, channel) : chosen;
    const known = card && (await standing(this.db, card, contactId));
    if (known) return known;
    const own = { integration_id: card?.id ?? noCard(organizationId, channel), contact_id: contactId };
    return current(this.db, await this.db.conversations.upsert({ where: { integration_id_contact_id: own }, update: {}, create: { ...own, organization_id: organizationId, channel, contact_name: cut(name, 200) } }));
  }

  /** The text of the template as the customer will see it, or what was typed when it cannot be read. */
  private async filled(card: integrations | null, template: { name: string; language: string; values: string[] }, otherwise: string): Promise<string> {
    if (!card?.access_token) return otherwise;
    const rows = await (this.registry.get("whatsapp") as WhatsAppProvider).templates(this.store.open(card)).catch(() => [] as Json[]);
    const body = rows.map(templatePayload).find((t) => t.name === template.name && t.language === template.language)?.body;
    return body ? body.replace(/\{\{\s*(\d+)\s*\}\}/g, (all, n: string) => template.values[Number(n) - 1] ?? all) : otherwise;
  }

  private async deliver(ctx: ActionContext, c: conversations, message: Outgoing, apart = false) {
    const m: messages = await this.outbound.deliver(c, message, ctx.me?.user.id ?? null, false, apart);
    if (m.status !== "failed" && ctx.me) await this.inbox.personReplied(m.conversation_id);
    return { message_id: m.id, conversation_id: m.conversation_id, content: m.body, direction: "outbound", delivery: m.status === "failed" ? `blocked:${m.error_code}` : "sent", reason: m.error, sent_at: m.sent_at };
  }
}

/** Meta refuses line breaks inside a blank. */
const oneLine = (value: string): string => value.replace(/\s+/g, " ").trim();

/** Only a name: the text goes into its one blank. Written out, its own values count. */
function readTemplate(t: string | Template, content: string): { name: string; language: string; values: string[] } {
  if (typeof t === "string") return { name: t.trim(), language: "en_US", values: content ? [oneLine(content)] : [] };
  const inside = t.components?.find((p) => p.type?.toLowerCase() === "body")?.parameters?.map((p) => p.text ?? "") ?? [];
  return { name: said(t.name) || "hello_world", language: said(t.language) || "en_US", values: (t.values ?? inside).map(oneLine) };
}
