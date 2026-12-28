import { Body, Controller, Get, HttpCode, Logger, Param, ParseIntPipe, Patch, Post, Query, Res } from "@nestjs/common";
import type { conversations, integrations, messages, organizations, Prisma, users } from "@prisma/client";
import type { Response } from "express";
import { z } from "zod";
import { Org, User } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { IntegrationsService, MESSAGING } from "../integrations/integrations.service";
import type { Json } from "../integrations/meta/graph";
import { Registry } from "../integrations/registry";
import { appUrl } from "../mail/mail.service";
import { InboundService, preview } from "./inbound.service";
import { CHANNELS, isMessaging, LABELS, Outgoing, SendResult } from "./messaging";
import { WhatsAppProvider } from "./whatsapp.provider";

const DAY = 86_400_000;
const FALLBACK_NAMES: Record<string, string> = { instagram: "Instagram user", messenger: "Messenger user" };
const text = z.string().max(4096);
/** Anything else a customer sends could run as a page on our own address, so it is only downloaded. */
const INLINE = /^(image\/(jpeg|png|gif|webp)|video\/|audio\/)/;

@Controller("api/inbox")
export class InboxController {
  private readonly log = new Logger("inbox");

  constructor(private readonly db: Db, private readonly registry: Registry, private readonly store: IntegrationsService, private readonly inbound: InboundService) {}

  @Get("accounts")
  async accounts(@Org() org: organizations) {
    const cards = await this.cards(org.id);
    const ids = cards.map((c) => c.id);
    const [total, unread] = await Promise.all(
      [{}, { unread_count: { gt: 0 } }].map((where) => this.db.conversations.groupBy({ by: ["integration_id"], where: { integration_id: { in: ids }, ...where }, _count: { _all: true } })),
    );
    const count = (rows: typeof total, id: string) => rows.find((r) => r.integration_id === id)?._count._all ?? 0;
    return {
      accounts: cards.map((c) => ({ id: c.id, name: c.name, channel: CHANNELS[c.identifier], disabled: c.disabled, total: count(total, c.id), unread: count(unread, c.id) })),
      labels: LABELS,
    };
  }

  /** Asked every second, so it only counts; the pull limits itself and nobody waits for it. */
  @Get("state")
  async state(@Org() org: organizations, @Query("conversation_id") conversationId?: string) {
    const cards = await this.cards(org.id);
    void this.inbound.pull(cards);
    const [digest, last] = await Promise.all([
      this.db.conversations.aggregate({ where: { integration_id: { in: cards.map((c) => c.id) } }, _max: { last_message_at: true }, _count: { _all: true }, _sum: { unread_count: true } }),
      conversationId ? this.db.messages.findFirst({ where: { conversation_id: conversationId, organization_id: org.id }, orderBy: [{ created_at: "desc" }, { id: "desc" }], select: { id: true } }) : null,
    ]);
    return { latest: digest._max.last_message_at, total: digest._count._all, unread: digest._sum.unread_count ?? 0, conversation_last_message_id: last?.id ?? null };
  }

  @Get("conversations")
  async index(@Org() org: organizations, @Query() query: Record<string, unknown>) {
    const cards = await this.cards(org.id);
    const { account, search } = query;
    const labels = [query["labels[]"] ?? query.labels ?? []].flat().filter((l) => (LABELS as readonly unknown[]).includes(l)) as string[];
    const and: Prisma.conversationsWhereInput[] = [];
    if (typeof account === "string" && account) and.push({ integration_id: account });
    if (typeof search === "string" && search) {
      const match = { contains: search, mode: "insensitive" as const };
      and.push({ OR: [{ contact_name: match }, { contact_id: match }, { last_message_preview: match }] });
    }
    if (labels.length) and.push({ OR: labels.map((l) => ({ labels: { array_contains: [l] } })) });
    const rows = await this.db.conversations.findMany({
      where: { organization_id: org.id, integration_id: { in: cards.map((c) => c.id) }, AND: and },
      orderBy: { last_message_at: { sort: "desc", nulls: "last" } },
      take: 200,
    });
    return { conversations: rows.map((c) => conversationPayload(c, cards.find((i) => i.id === c.integration_id))) };
  }

  @Get("conversations/:id/messages")
  async messages(@Param("id") id: string, @Org() org: organizations) {
    const conversation = await this.own(id, org.id);
    const rows = await this.db.messages.findMany({ where: { conversation_id: id }, orderBy: [{ created_at: "asc" }, { id: "asc" }] });
    if (conversation.unread_count > 0) await this.db.conversations.update({ where: { id }, data: { unread_count: 0 } });
    return { conversation: conversationPayload({ ...conversation, unread_count: 0 }, await this.card(conversation)), messages: rows.map(messagePayload) };
  }

  @Post("conversations/:id/messages")
  async send(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations, @User() user: users, @Res() res: Response) {
    const data = parse(
      z.object({ body: text.nullish(), attachments: z.array(z.object({ url: z.string().max(2048), kind: z.string().max(32).nullish() })).max(10).nullish() }),
      body,
    );
    if (!data.body && !data.attachments?.length) throw new ApiError(422, "Nothing to send.");
    const message = await this.deliver(await this.own(id, org.id), data, user.id);
    res.status(message.status === "failed" ? 502 : 201).json({ message: messagePayload(message) });
  }

  @Post("compose")
  @HttpCode(200)
  async compose(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const data = parse(z.object({ conversation_ids: z.array(z.string()).min(1).max(200), body: text.min(1) }), body);
    const results: { conversation_id: string; status: string; error: string | null }[] = [];
    for (const id of new Set(data.conversation_ids)) {
      const conversation = await this.db.conversations.findFirst({ where: { id, organization_id: org.id } });
      const { status, error } = conversation ? await this.deliver(conversation, { body: data.body }, user.id) : { status: "failed", error: "Not found." };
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
    if (card && !card.disabled) {
      const provider = this.registry.get(card.identifier);
      // Cosmetic: a failure must not disturb writing.
      if (isMessaging(provider)) await provider.sendTyping?.(this.store.open(card), conversation, typing).catch(() => undefined);
    }
    return { ok: true };
  }

  @Patch("conversations/:id/labels")
  async labels(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations) {
    const { labels } = parse(z.object({ labels: z.array(z.enum(LABELS)) }), body);
    await this.own(id, org.id);
    const conversation = await this.db.conversations.update({ where: { id }, data: { labels: [...new Set(labels)] } });
    return { conversation: conversationPayload(conversation, await this.card(conversation)) };
  }

  @Get("media/:id/:index")
  async media(@Param("id") id: string, @Param("index", ParseIntPipe) index: number, @Org() org: organizations, @Res() res: Response) {
    const message = found(await this.db.messages.findFirst({ where: { id, organization_id: org.id }, include: { conversation: true } }));
    const mediaId = ((message.attachments ?? []) as Json[])[index]?.id;
    const card = await this.card(message.conversation);
    const provider = this.registry.get("whatsapp");
    if (!mediaId || card?.identifier !== "whatsapp" || !(provider instanceof WhatsAppProvider)) throw new ApiError(404, "Not found.");
    const file = found(await provider.media(this.store.open(card), String(mediaId)).catch(() => null), "Media unavailable.");
    res.set({ "Content-Type": file.type, "Cache-Control": "private, max-age=3600", ...(INLINE.test(file.type) ? {} : { "Content-Disposition": "attachment" }) });
    res.send(file.body);
  }

  private async deliver(conversation: conversations, message: Outgoing, userId: string): Promise<messages> {
    const card = await this.card(conversation);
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
        conversation_id: conversation.id, organization_id: conversation.organization_id, direction: "out", provider_message_id: result.id, sender_user_id: userId,
        type: files ? (files[0].kind ?? "file") : "text", body: message.body ?? null, attachments: files ? (files as Prisma.InputJsonArray) : undefined,
        status: result.error ? "failed" : "sent", error: result.error, sent_at: now,
      },
    });
    if (!result.error) await this.db.conversations.update({ where: { id: conversation.id }, data: { last_message_at: now, last_message_preview: preview(message.body ?? "Attachment") } });
    return row;
  }

  private cards(organizationId: string): Promise<integrations[]> {
    return this.db.integrations.findMany({ where: { organization_id: organizationId, identifier: { in: MESSAGING } }, orderBy: { created_at: "asc" } });
  }

  private card(conversation: conversations): Promise<integrations | null> {
    return this.db.integrations.findFirst({ where: { id: conversation.integration_id } });
  }

  private async own(id: string, organizationId: string): Promise<conversations> {
    return found(await this.db.conversations.findFirst({ where: { id, organization_id: organizationId } }), "Conversation not found.");
  }
}

function conversationPayload(c: conversations, card?: integrations | null) {
  return {
    id: c.id,
    integration_id: c.integration_id,
    account_name: card?.name ?? null,
    channel: c.channel,
    contact_id: c.contact_id,
    contact_name: c.contact_name || (c.channel === "whatsapp" ? c.contact_id : (FALLBACK_NAMES[c.channel] ?? "Unknown")),
    contact_avatar: c.contact_avatar,
    labels: c.labels ?? [],
    unread_count: c.unread_count,
    last_message_at: c.last_message_at,
    last_message_preview: c.last_message_preview,
    window_open: !!c.window_expires_at && c.window_expires_at > new Date(),
    // The networks do not tell when a customer was last seen: this is when they last wrote.
    last_inbound_at: c.window_expires_at && new Date(c.window_expires_at.getTime() - DAY),
  };
}

function messagePayload(m: messages) {
  const files = ((m.attachments ?? []) as Json[]).map((a, i) => (!a.url && a.id ? { ...a, url: appUrl(`/api/inbox/media/${m.id}/${i}`) } : a));
  return { id: m.id, direction: m.direction, type: m.type, body: m.body, attachments: files.length ? files : null, status: m.status, error: m.error, created_at: m.sent_at ?? m.created_at };
}
