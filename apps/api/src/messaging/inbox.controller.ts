import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query, Res } from "@nestjs/common";
import type { conversations, integrations, messages, organizations, Prisma, users } from "@prisma/client";
import type { Response } from "express";
import { z } from "zod";
import { MinRole, Org, User } from "../auth/context";
import { CustomersService } from "../business/crm/customers.service";
import { PartyService } from "../business/crm/party.service";
import { Events } from "../business/events";
import { type Actor, hasRole, Me } from "../business/support";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse } from "../common/http";
import { IntegrationsService } from "../integrations/integrations.service";
import type { Json } from "../integrations/meta/graph";
import { Registry } from "../integrations/registry";
import { appUrl } from "../mail/mail.service";
import { telegramFile } from "./drivers/services";
import { keptFile, type StoredFile } from "./files";
import { InboxRepair } from "./identity.service";
import { InboundService } from "./inbound.service";
import { InboxAi } from "./inbox-ai.service";
import { Mailboxes } from "./mailbox.service";
import { canonical, CHANNELS, hasAddress, hasCard, isMessaging, LABELS, noCard, WINDOWED } from "./messaging";
import { OutboundService } from "./outbound.service";
import { current } from "./threads";
import { templatePayload, WhatsAppProvider } from "./whatsapp.provider";

const DAY = 86_400_000;
const FALLBACK_NAMES: Record<string, string> = { instagram: "Instagram user", messenger: "Messenger user" };
const text = z.string().max(4096);
/** Anything else a customer sends could run as a page on our own address, so it is only downloaded. */
const INLINE = /^(image\/(jpeg|png|gif|webp)|video\/|audio\/)/;

@Controller("api/inbox")
export class InboxController {
  constructor(
    private readonly db: Db, private readonly registry: Registry, private readonly store: IntegrationsService, private readonly inbound: InboundService, private readonly outbound: OutboundService, private readonly agent: InboxAi,
    private readonly mailboxes: Mailboxes, private readonly repairs: InboxRepair, private readonly customers: CustomersService, private readonly party: PartyService, private readonly events: Events,
  ) {}

  @Get("accounts")
  async accounts(@Org() org: organizations) {
    const cards = await this.cards(org.id);
    const [total, unread] = await Promise.all(
      [{}, { unread_count: { gt: 0 } }].map((where) => this.db.conversations.groupBy({ by: ["integration_id"], where: { AND: [shown(org.id, cards), where] }, _count: { _all: true } })),
    );
    const count = (rows: typeof total, id: string) => rows.find((r) => r.integration_id === id)?._count._all ?? 0;
    const row = (id: string, name: string | null, channel: string, disabled: boolean) => ({ id, name, channel, disabled, total: count(total, id), unread: count(unread, id) });
    // Videos are published through the same kind of account, which belongs here only once somebody commented.
    const connected = cards.filter((c) => c.identifier !== "tiktok" || count(total, c.id)).map((c) => row(c.id, c.name, CHANNELS[c.identifier], c.disabled));
    const byHand = total.filter((r) => !hasCard(r.integration_id)).map((r) => row(r.integration_id, null, r.integration_id.slice(noCard(org.id, "").length), false));
    return { accounts: [...connected, ...byHand], labels: LABELS };
  }

  /** Asked every second, so it only counts; the pull limits itself and nobody waits for it. */
  @Get("state")
  async state(@Org() org: organizations, @Query("conversation_id") conversationId?: string) {
    const cards = await this.cards(org.id);
    void this.inbound.pull(cards);
    const [digest, last, open] = await Promise.all([
      this.db.conversations.aggregate({ where: shown(org.id, cards), _max: { last_message_at: true }, _count: { _all: true }, _sum: { unread_count: true } }),
      conversationId ? this.db.messages.findFirst({ where: { conversation_id: conversationId, organization_id: org.id }, orderBy: [{ created_at: "desc" }, { id: "desc" }], select: { id: true } }) : null,
      conversationId ? this.db.conversations.findFirst({ where: { id: conversationId, organization_id: org.id }, select: { ai_draft: true, ai_handover: true, ai_paused: true, status: true, assigned_to: true } }) : null,
    ]);
    return {
      latest: digest._max.last_message_at, total: digest._count._all, unread: digest._sum.unread_count ?? 0, conversation_last_message_id: last?.id ?? null,
      conversation_ai: open && [open.ai_paused, open.ai_handover, open.ai_draft, open.status, open.assigned_to].join("|"),
    };
  }

  @Get("conversations")
  async index(@Org() org: organizations, @User() user: users, @Query() query: Record<string, unknown>) {
    const cards = await this.cards(org.id);
    const { account, search, status, assignee, sentiment, channel } = query;
    const labels = [query["labels[]"] ?? query.labels ?? []].flat().filter((l) => (LABELS as readonly unknown[]).includes(l)) as string[];
    const and: Prisma.conversationsWhereInput[] = [shown(org.id, cards)];
    if (typeof account === "string" && account) and.push({ integration_id: account });
    if (typeof search === "string" && search) {
      const match = { contains: search, mode: "insensitive" as const };
      and.push({ OR: [{ contact_name: match }, { contact_id: match }, { contact_username: match }, { last_message_preview: match }] });
    }
    if (labels.length) and.push({ OR: labels.map((l) => ({ labels: { array_contains: [l] } })) });
    if (status === "open" || status === "resolved") and.push({ status });
    if (typeof assignee === "string" && assignee) and.push({ assigned_to: assignee === "me" ? user.id : assignee === "none" ? null : assignee });
    if (typeof sentiment === "string" && sentiment) and.push({ insights: { path: ["sentiment"], equals: sentiment } });
    if (typeof channel === "string" && channel) and.push({ channel });
    const rows = await this.db.conversations.findMany({ where: { AND: and }, orderBy: { last_message_at: { sort: "desc", nulls: "last" } }, take: 200 });
    return { conversations: rows.map((c) => conversationPayload(c, cards.find((i) => i.id === c.integration_id))) };
  }

  @Get("conversations/:id/messages")
  async messages(@Param("id") id: string, @Org() org: organizations) {
    const conversation = await this.own(id, org.id);
    const rows = await this.db.messages.findMany({ where: { conversation_id: conversation.id }, orderBy: [{ created_at: "asc" }, { id: "asc" }] });
    // In the order they were written: a message that was fetched late belongs before the answer to it.
    rows.sort((a, b) => written(a) - written(b));
    if (conversation.unread_count > 0) await this.db.conversations.update({ where: { id: conversation.id }, data: { unread_count: 0 } });
    return { conversation: conversationPayload({ ...conversation, unread_count: 0 }, await this.card(conversation)), messages: rows.map(messagePayload) };
  }

  @Post("conversations/:id/messages")
  async send(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations, @User() user: users, @Res() res: Response) {
    const data = parse(
      z.object({ body: text.nullish(), attachments: z.array(z.object({ url: z.string().max(2048), kind: z.string().max(32).nullish(), name: z.string().max(200).nullish(), mime: z.string().max(100).nullish(), size: z.number().nullish() })).max(10).nullish() }),
      body,
    );
    if (!data.body && !data.attachments?.length) throw new ApiError(422, "Nothing to send.");
    const message = await this.outbound.deliver(await this.own(id, org.id), data, user.id);
    if (message.status !== "failed") await this.agent.personReplied(message.conversation_id);
    res.status(message.status === "failed" ? 502 : 201).json({ message: messagePayload(message) });
  }

  /** The only way to write first, or after the 24 hours of WhatsApp are over. */
  @Post("conversations/:id/template")
  async template(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations, @User() user: users, @Res() res: Response) {
    const data = parse(z.object({ name: z.string().max(512), language: z.string().max(20), values: z.array(z.string().max(500)).max(20).default([]) }), body);
    const conversation = await this.own(id, org.id);
    const card = await this.card(conversation);
    const provider = this.registry.get("whatsapp");
    if (conversation.channel !== "whatsapp" || !card || card.disabled || !(provider instanceof WhatsAppProvider)) throw new ApiError(422, "Templates work in connected WhatsApp conversations only.");
    const rows = await provider.templates(this.store.open(card)).catch((e: Error) => { throw new ApiError(422, e.message); });
    const template = rows.map(templatePayload).find((t) => t.name === data.name && t.language === data.language);
    if (!template || template.status !== "APPROVED" || !template.sendable) throw new ApiError(422, "This template cannot be sent from here.");
    const values = data.values.map((v) => v.replace(/\s+/g, " ").trim());
    if (values.length !== template.variables || values.some((v) => !v)) throw new ApiError(422, "Fill in every blank of the template.");
    const text = template.body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => values[Number(n) - 1] ?? "");
    const message = await this.outbound.deliver(conversation, { body: text, template: { name: template.name, language: template.language, values } }, user.id);
    if (message.status !== "failed") await this.agent.personReplied(conversation.id);
    res.status(message.status === "failed" ? 502 : 201).json({ message: messagePayload(message) });
  }

  @Post("compose")
  @HttpCode(200)
  async compose(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const data = parse(z.object({ conversation_ids: z.array(z.string()).min(1).max(200), body: text.min(1) }), body);
    const results: { conversation_id: string; status: string; error: string | null }[] = [];
    for (const id of new Set(data.conversation_ids)) {
      const conversation = await this.db.conversations.findFirst({ where: { id, organization_id: org.id } });
      const { status, error } = conversation ? await this.outbound.deliver(await current(this.db, conversation), { body: data.body }, user.id) : { status: "failed", error: "Not found." };
      results.push({ conversation_id: id, status, error });
    }
    return { results };
  }

  @Post("conversations/:id/typing")
  @HttpCode(200)
  async typing(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations) {
    const { typing } = parse(z.object({ typing: z.boolean() }), body);
    const conversation = await this.own(id, org.id);
    const card = await this.card(conversation);
    if (card && !card.disabled && this.registry.has(card.identifier)) {
      const provider = this.registry.get(card.identifier);
      // Cosmetic: a failure must not disturb writing.
      if (isMessaging(provider)) await provider.sendTyping?.(this.store.open(card), conversation, typing).catch(() => undefined);
    }
    return { ok: true };
  }

  @Patch("conversations/:id/labels")
  async labels(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations) {
    const { labels } = parse(z.object({ labels: z.array(z.enum(LABELS)) }), body);
    const { id: own } = await this.own(id, org.id);
    const conversation = await this.db.conversations.update({ where: { id: own }, data: { labels: [...new Set(labels)] } });
    return { conversation: conversationPayload(conversation, await this.card(conversation)) };
  }

  /** Gives the conversation to somebody of the team, or to nobody. */
  @Patch("conversations/:id/assign")
  async assign(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { user_id } = parse(z.object({ user_id: z.string().max(64).nullable() }), body);
    const { id: own } = await this.own(id, me.org.id);
    if (user_id && !(await this.db.user_organizations.count({ where: { organization_id: me.org.id, user_id, disabled: false, user: { deleted_at: null } } }))) throw invalid({ user_id: "Choose somebody of the team." });
    const conversation = await this.db.conversations.update({ where: { id: own }, data: { assigned_to: user_id } });
    const payload = conversationPayload(conversation, await this.card(conversation));
    if (user_id && user_id !== me.user.id) await this.events.tell(me.org.id, user_id, "inbox_assigned", `${me.user.name} gave you the conversation with ${payload.contact_name}.`, `/inbox?conversation=${own}`);
    return { conversation: payload };
  }

  /** Who the customer is in the other sections. Amounts of invoices are for admins, as in Finance. */
  @Get("conversations/:id/person")
  async person(@Param("id") id: string, @Me() me: Actor) {
    const conversation = await this.own(id, me.org.id);
    const own = { organization_id: me.org.id };
    const [linked, here] = await Promise.all([
      this.db.crm_contacts.findFirst({ where: { ...own, OR: [{ conversation_id: conversation.id }, { merged_conversations: { array_contains: [conversation.id] } }] }, select: { id: true } }),
      this.db.support_tickets.findMany({ where: { ...own, conversation_id: conversation.id }, orderBy: { created_at: "desc" }, take: 50, select: { id: true, number: true, subject: true, status: true, priority: true, created_at: true } }),
    ]);
    const contact = linked ?? (await this.party.ofChannel(me.org.id, conversation.contact_id, conversation.channel));
    if (!contact) return { customer: null, leads: [], orders: [], deals: [], quotes: [], invoices: null, tickets: here, conversations: [] };
    const all = await this.customers.detail(me.org.id, contact.id, hasRole(me.role, "ADMIN"));
    return { ...all, tickets: [...all.tickets, ...here.filter((t) => !all.tickets.some((x) => x.id === t.id))] };
  }

  /** Names that are missing and customers who are here twice. Tells what it would do unless it is told to do it. */
  @MinRole("ADMIN")
  @Post("repair")
  @HttpCode(200)
  repair(@Body() body: unknown, @Org() org: organizations) {
    const { dry_run } = parse(z.object({ dry_run: z.boolean().default(true) }), body ?? {});
    return this.repairs.run(org.id, dry_run);
  }

  /** An email as it was designed. It can be large, so it is read when somebody opens it. */
  @Get("messages/:id/html")
  async html(@Param("id") id: string, @Org() org: organizations) {
    const message = found(await this.db.messages.findFirst({ where: { id, organization_id: org.id }, select: { meta: true } }));
    return { html: String((message.meta as Json | null)?.html ?? "") };
  }

  @Get("media/:id/:index")
  async media(@Param("id") id: string, @Param("index", ParseIntPipe) index: number, @Org() org: organizations, @Res() res: Response) {
    const message = found(await this.db.messages.findFirst({ where: { id, organization_id: org.id }, include: { conversation: true } }));
    const wanted = ((message.attachments ?? []) as unknown as StoredFile[])[index];
    if (!wanted?.id && !wanted?.file) throw new ApiError(404, "Not found.");
    const file = found(await this.bytes(message, wanted).catch(() => null), "Media unavailable.");
    res.set({ "Content-Type": file.type, "Cache-Control": "private, max-age=3600", ...(INLINE.test(file.type) ? {} : { "Content-Disposition": "attachment" }) });
    res.send(file.body);
  }

  /** Our own copy when there is one, otherwise the network is asked. */
  private async bytes(message: messages & { conversation: conversations }, file: StoredFile): Promise<{ body: Buffer; type: string } | null> {
    const type = file.mime ?? "application/octet-stream";
    const kept = file.file ? await keptFile(file.file) : null;
    if (kept) return { body: kept, type };
    const card = file.id ? await this.card(message.conversation) : null;
    if (!card) return null;
    if (card.identifier === "whatsapp") return (this.registry.get("whatsapp") as WhatsAppProvider).media(this.store.open(card), String(file.id));
    if (card.identifier === "telegram") {
      const body = await telegramFile(this.store.open(card).access_token, String(file.id));
      // Telegram names no type for photos and voice notes.
      return body && { body, type: file.mime ?? ({ image: "image/jpeg", audio: "audio/ogg", video: "video/mp4" }[file.kind] ?? type) };
    }
    return message.provider_message_id && ["gmail", "outlook"].includes(card.identifier) ? this.mailboxes.file(card, message.provider_message_id, file) : null;
  }

  private cards(organizationId: string): Promise<integrations[]> {
    return this.db.integrations.findMany({ where: { organization_id: organizationId, identifier: { in: Object.keys(CHANNELS) } }, orderBy: { created_at: "asc" } });
  }

  private async card(conversation: conversations): Promise<integrations | null> {
    return hasCard(conversation.integration_id) ? this.db.integrations.findFirst({ where: { id: conversation.integration_id } }) : null;
  }

  private async own(id: string, organizationId: string): Promise<conversations> {
    return current(this.db, found(await this.db.conversations.findFirst({ where: { id, organization_id: organizationId } }), "Conversation not found."));
  }
}

const written = (m: messages): number => (m.sent_at ?? m.created_at)?.getTime() ?? 0;

/** What the inbox lists: the conversations of the connected accounts, and those that need none. */
const shown = (organizationId: string, cards: integrations[]): Prisma.conversationsWhereInput => ({
  organization_id: organizationId, merged_into_id: null, OR: [{ integration_id: { in: cards.map((c) => c.id) } }, { integration_id: { startsWith: noCard(organizationId, "") } }],
});

function conversationPayload(c: conversations, card?: integrations | null) {
  const windowed = WINDOWED.includes(c.channel);
  return {
    id: c.id,
    integration_id: c.integration_id,
    account_name: card?.name ?? null,
    channel: canonical(c.channel),
    contact_id: hasAddress(c.contact_id) ? c.contact_id : null,
    contact_name: c.contact_name || (c.channel in FALLBACK_NAMES ? FALLBACK_NAMES[c.channel] : c.contact_id),
    contact_avatar: c.contact_avatar,
    contact_username: c.contact_username,
    contact_id_source: c.contact_id_source,
    status: c.status,
    assigned_to: c.assigned_to,
    labels: c.labels ?? [],
    unread_count: c.unread_count,
    last_message_at: c.last_message_at,
    last_message_preview: c.last_message_preview,
    ai_paused: c.ai_paused,
    ai_quiet: !!c.ai_quiet_until && c.ai_quiet_until > new Date(),
    ai_handover: c.ai_handover,
    ai_draft: c.ai_draft,
    insights: c.insights,
    /** Only Meta closes a conversation after a day. */
    windowed,
    window_open: !windowed || (!!c.window_expires_at && c.window_expires_at > new Date()),
    // The networks do not tell when a customer was last seen: this is when they last wrote.
    last_inbound_at: c.window_expires_at && new Date(c.window_expires_at.getTime() - DAY),
  };
}

/** The browser gets an address on our own server for every file, never the ids and the names it is kept under. */
export function messagePayload(m: messages) {
  const files = ((m.attachments ?? []) as unknown as StoredFile[]).map((a, i) => ({
    kind: a.kind, url: a.id || a.file ? appUrl(`/api/inbox/media/${m.id}/${i}`) : (a.url ?? null), ...(a.name ? { name: a.name } : {}), ...(a.mime ? { mime: a.mime } : {}), ...(a.size ? { size: a.size } : {}),
  }));
  const { subject = null, html = null, from = null, to = null, source = null } = (m.meta ?? {}) as Json;
  return {
    id: m.id, conversation_id: m.conversation_id, direction: m.direction, type: m.type, body: m.body, attachments: files.length ? files : null, status: m.status, error: m.error, error_code: m.error_code, by_ai: m.by_ai, sender_user_id: m.sender_user_id,
    created_at: m.sent_at ?? m.created_at, subject, has_html: Boolean(html), from, to, source,
  };
}
