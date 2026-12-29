import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { Cache } from "../common/redis";
import { MailService } from "../mail/mail.service";
import { OutboundService } from "../messaging/outbound.service";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { SupportService } from "./support.service";
import { Actor, addDays, FACTS, LANGUAGE, Me, settingsOf } from "./support";

const DONE = ["solved", "closed"];

@Controller("api/support")
export class SupportController {
  constructor(
    private readonly db: Db, private readonly records: RecordsService, private readonly support: SupportService, private readonly outbound: OutboundService,
    private readonly mail: MailService, private readonly ai: AiService, private readonly cache: Cache, private readonly events: Events,
  ) {}

  @Get("summary")
  async summary(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [open, late, unassigned, solved, answered] = await Promise.all([
      this.db.support_tickets.count({ where: { ...own, status: { notIn: DONE } } }),
      this.db.support_tickets.count({ where: { ...own, status: { notIn: DONE }, first_reply_at: null, due_at: { lt: new Date() } } }),
      this.db.support_tickets.count({ where: { ...own, status: { notIn: DONE }, assignee_id: null } }),
      this.db.support_tickets.count({ where: { ...own, solved_at: { gte: addDays(new Date(), -30) } } }),
      this.db.support_tickets.findMany({ where: { ...own, first_reply_at: { not: null }, created_at: { gte: addDays(new Date(), -30) } }, select: { created_at: true, first_reply_at: true } }),
    ]);
    const wait = answered.reduce((s, t) => s + (t.first_reply_at!.getTime() - t.created_at.getTime()), 0);
    return { open, late, unassigned, solved_30_days: solved, first_reply_minutes: answered.length ? Math.round(wait / answered.length / 60_000) : null };
  }

  @Post("tickets")
  async create(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(
      z.object({
        subject: z.string().min(1).max(255), body: z.string().max(5000).nullish(), priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
        contact_name: z.string().max(255).nullish(), contact_email: z.email("The email field must be a valid email address.").nullish(), contact_id: z.string().nullish(), conversation_id: z.string().nullish(),
      }),
      body,
    );
    let channel = "manual";
    if (data.contact_id) {
      const contact = await this.records.own(resource("contacts"), data.contact_id, me);
      data.contact_name ??= contact.name;
      data.contact_email ??= contact.email;
      data.conversation_id ??= contact.conversation_id;
    }
    if (data.conversation_id) {
      const conversation = found(await this.db.conversations.findFirst({ where: { id: data.conversation_id, organization_id: me.org.id } }), "Conversation not found.");
      if (await this.db.support_tickets.count({ where: { organization_id: me.org.id, conversation_id: conversation.id, status: { notIn: DONE } } })) throw new ApiError(422, "This conversation already has an open ticket.");
      data.contact_name ??= conversation.contact_name;
      channel = conversation.channel;
    }
    return this.support.open(me.org, { ...data, channel }, me.user.id);
  }

  @Get("tickets/:id")
  async show(@Param("id") id: string, @Me() me: Actor) {
    const ticket = await this.records.own(resource("tickets"), id, me);
    const [messages, conversation] = await Promise.all([
      this.db.support_messages.findMany({ where: { ticket_id: id, organization_id: me.org.id }, orderBy: { created_at: "asc" } }),
      ticket.conversation_id ? this.db.messages.findMany({ where: { conversation_id: ticket.conversation_id, organization_id: me.org.id }, orderBy: { created_at: "desc" }, take: 20, select: { id: true, direction: true, body: true, type: true, created_at: true } }) : [],
    ]);
    return { ticket, messages, conversation: conversation.reverse(), email_ready: this.mail.ready };
  }

  /** Answers where the customer wrote: the inbox, else by email. `delivered` says what really happened. */
  @Post("tickets/:id/reply")
  @HttpCode(200)
  async reply(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ body: z.string().min(1).max(4000), note: z.boolean().default(false) }), body);
    const ticket = await this.records.own(resource("tickets"), id, me);
    let delivered: "inbox" | "email" | "none" = "none";
    if (!data.note) {
      const conversation = ticket.conversation_id && (await this.db.conversations.findFirst({ where: { id: ticket.conversation_id, organization_id: me.org.id } }));
      if (conversation) {
        const message = await this.outbound.deliver(conversation, { body: data.body }, me.user.id);
        if (message.status === "failed") throw new ApiError(502, message.error ?? "Send failed.");
        delivered = "inbox";
      } else if (ticket.contact_email && this.mail.ready) {
        await this.mail.ticketReply(ticket.contact_email, me.org.name, ticket.number, ticket.subject, data.body).catch(() => {
          throw new ApiError(502, "The email could not be sent.");
        });
        delivered = "email";
      }
    }
    const message = await this.db.support_messages.create({ data: { organization_id: me.org.id, ticket_id: id, author: data.note ? "note" : "team", user_id: me.user.id, body: data.body } });
    if (!data.note) await this.db.support_tickets.update({ where: { id }, data: { first_reply_at: ticket.first_reply_at ?? new Date(), ...(ticket.status === "open" ? { status: "pending" } : {}) } });
    await this.events.record(me.org.id, me.user.id, data.note ? "noted" : "replied", "tickets", id, `#${ticket.number}`);
    return { message, delivered };
  }

  @Post("tickets/:id/suggest")
  @HttpCode(200)
  async suggest(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { language } = parse(z.object({ language: z.enum(["ar", "en"]).default("ar") }), body);
    const { ticket, messages, conversation } = await this.show(id, me);
    await limitAi(this.cache, me.user.id);
    const settings = await settingsOf(this.db, me.org.id);
    const reply = await this.ai.text(
      `You write the next reply of a support agent. Be warm, short and specific. If the articles do not answer the question, say that a colleague will check; do not guess. ${FACTS} Answer in the language the customer used; if unclear, in ${LANGUAGE[language]}. Return only the reply.`,
      JSON.stringify({ business: me.org.name, about: settings.about, articles: await this.support.knowledge(me.org.id), ticket: { subject: ticket.subject, customer: ticket.contact_name }, messages: messages.map((m) => ({ from: m.author, text: m.body })), conversation: conversation.map((m) => ({ from: m.direction === "in" ? "customer" : "team", text: m.body })) }),
    );
    return { reply };
  }
}
