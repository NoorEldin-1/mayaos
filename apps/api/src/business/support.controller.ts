import { Body, Controller, Delete, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { support_tickets } from "@prisma/client";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { MinRole } from "../auth/context";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, cut, found, parse } from "../common/http";
import { Cache } from "../common/redis";
import { ticketHtml } from "../mail/mail.service";
import { ChannelSender } from "../messaging/sender.service";
import { OutboundService } from "../messaging/outbound.service";
import { current } from "../messaging/threads";
import { DONE_TICKETS, SUPPORT_CHANNELS } from "../shared/support";
import { SupportAssist } from "./desk/assist.service";
import { SupportWork } from "./desk/work.service";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { SupportService } from "./support.service";
import { Actor, addDays, FACTS, LANGUAGE, Me } from "./support";

const DONE = DONE_TICKETS;

@Controller("api/support")
export class SupportController {
  constructor(
    private readonly db: Db, private readonly records: RecordsService, private readonly support: SupportService, private readonly outbound: OutboundService,
    private readonly sender: ChannelSender, private readonly ai: AiService, private readonly cache: Cache, private readonly events: Events, private readonly work: SupportWork, private readonly assist: SupportAssist,
  ) {}

  @Get("summary")
  async summary(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [open, late, unassigned, solved, answered, tagged] = await Promise.all([
      this.db.support_tickets.count({ where: { ...own, status: { notIn: DONE } } }),
      this.db.support_tickets.count({ where: { ...own, status: { notIn: DONE }, first_reply_at: null, due_at: { lt: new Date() } } }),
      this.db.support_tickets.count({ where: { ...own, status: { notIn: DONE }, assignee_id: null } }),
      this.db.support_tickets.count({ where: { ...own, solved_at: { gte: addDays(new Date(), -30) } } }),
      this.db.support_tickets.findMany({ where: { ...own, first_reply_at: { not: null }, created_at: { gte: addDays(new Date(), -30) } }, select: { created_at: true, first_reply_at: true } }),
      this.db.support_tickets.findMany({ where: { ...own, NOT: { tags: { equals: [] } } }, orderBy: { created_at: "desc" }, take: 1000, select: { tags: true } }),
    ]);
    const wait = answered.reduce((s, t) => s + (t.first_reply_at!.getTime() - t.created_at.getTime()), 0);
    return { open, late, unassigned, solved_30_days: solved, first_reply_minutes: answered.length ? Math.round(wait / answered.length / 60_000) : null, tags: [...new Set(tagged.flatMap((t) => t.tags as string[]))].sort() };
  }

  @Get("dashboard")
  dashboard(@Me() me: Actor) {
    return this.work.dashboard(me.org.id, 30);
  }

  @Get("settings")
  settings(@Me() me: Actor) {
    return this.work.settings(me.org.id);
  }

  @Post("tickets")
  async create(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(
      z.object({
        subject: z.string().min(1).max(255), body: z.string().max(5000).nullish(), priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
        contact_name: z.string().max(255).nullish(), contact_email: z.email("The email field must be a valid email address.").nullish(), contact_id: z.string().nullish(), conversation_id: z.string().nullish(),
        contact_phone: z.string().max(40).nullish(), category: z.string().max(100).nullish(), channel: z.enum([...SUPPORT_CHANNELS, "phone"]).nullish(), assignee_id: z.string().max(64).nullish(),
      }),
      body,
    );
    let channel = data.channel ?? "manual";
    if (data.assignee_id && !(await this.db.user_organizations.count({ where: { organization_id: me.org.id, user_id: data.assignee_id, disabled: false } }))) throw new ApiError(422, "Choose somebody of this workspace.");
    if (data.contact_id) {
      const contact = await this.records.own(resource("contacts"), data.contact_id, me);
      data.contact_name ??= contact.name;
      data.contact_email ??= contact.email;
      data.contact_phone ??= contact.phone;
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
    return { ticket, messages, conversation: conversation.reverse(), email_ready: await this.sender.emailReady(me.org.id), ...(await this.work.beside(ticket as support_tickets)) };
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
        const message = await this.outbound.deliver(await current(this.db, conversation), { body: data.body }, me.user.id);
        if (message.status === "failed") throw new ApiError(502, message.error ?? "Send failed.");
        delivered = "inbox";
      } else if (ticket.contact_email && (await this.sender.emailReady(me.org.id))) {
        const outcome = await this.sender.send(
          me.org.id, await this.sender.emailChannel(me.org.id), ticket.contact_email,
          { subject: `[#${ticket.number}] ${ticket.subject}`, body: data.body, html: ticketHtml(me.org.name, ticket.number, data.body) }, { reply: true, byPerson: true },
        );
        if (!outcome.sent) throw new ApiError(502, outcome.error!);
        delivered = "email";
      }
    }
    const message = await this.db.support_messages.create({ data: { organization_id: me.org.id, ticket_id: id, author: data.note ? "note" : "team", user_id: me.user.id, sender_name: me.user.name, body: data.body, delivery_status: delivered === "none" ? null : "sent" } });
    if (!data.note) await this.db.support_tickets.update({ where: { id }, data: { first_reply_at: ticket.first_reply_at ?? new Date(), ...(ticket.status === "open" ? { status: "in_progress" } : {}) } });
    await this.events.record(me.org.id, me.user.id, data.note ? "noted" : "replied", "tickets", id, `#${ticket.number}`);
    return { message, delivered };
  }

  /** The same person wrote twice: one ticket keeps all the messages. */
  @Post("tickets/:id/merge")
  @HttpCode(200)
  async merge(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { from } = parse(z.object({ from: z.string().max(64) }), body);
    if (from === id) throw new ApiError(422, "Choose two different tickets.");
    const own = { organization_id: me.org.id };
    const [into, other] = [await this.records.own(resource("tickets"), id, me), await this.records.own(resource("tickets"), from, me)];
    if (into.merged_into) throw new ApiError(422, "This ticket was already merged.");
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.support_tickets.updateMany({ where: { ...own, id: from, merged_into: null }, data: { merged_into: id, status: "closed", solved_at: null, conversation_id: null } });
      if (!count) throw new ApiError(422, "This ticket was already merged.");
      await tx.support_messages.updateMany({ where: { ...own, ticket_id: from }, data: { ticket_id: id } });
      await tx.calls.updateMany({ where: { ...own, ticket_id: from }, data: { ticket_id: id } });
      await tx.support_messages.create({ data: { ...own, ticket_id: id, author: "note", user_id: me.user.id, body: `← #${other.number} ${other.subject}` } });
      await tx.support_tickets.update({ where: { id }, data: { conversation_id: into.conversation_id ?? other.conversation_id, contact_id: into.contact_id ?? other.contact_id, contact_name: into.contact_name ?? other.contact_name, contact_email: into.contact_email ?? other.contact_email } });
    });
    await this.events.record(me.org.id, me.user.id, "merged", "tickets", id, `#${into.number}`);
    return this.records.get("tickets", id, me);
  }

  /** A page where the customer says how it went. */
  @Post("tickets/:id/ask-rating")
  @HttpCode(200)
  async askRating(@Param("id") id: string, @Me() me: Actor) {
    const ticket = await this.records.own(resource("tickets"), id, me);
    if (!DONE.includes(ticket.status) || ticket.merged_into) throw new ApiError(422, "Solve the ticket first.");
    await this.db.support_tickets.updateMany({ where: { id, rate_slug: null }, data: { rate_slug: randomString(20) } });
    return this.records.get("tickets", id, me);
  }

  /** The last 30 days of each person, from real tickets. */
  @MinRole("ADMIN")
  @Get("team")
  async team(@Me() me: Actor) {
    const rows = await this.db.support_tickets.findMany({ where: { organization_id: me.org.id, merged_into: null, created_at: { gte: addDays(new Date(), -30) } }, take: 10_000 });
    const users = await this.db.users.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.assignee_id ?? []))] }, deleted_at: undefined }, select: { id: true, name: true } });
    const numbers = (list: typeof rows) => {
      const answered = list.filter((t) => t.first_reply_at);
      const rated = list.filter((t) => t.rating !== null);
      const average = (n: number[]) => (n.length ? n.reduce((s, x) => s + x, 0) / n.length : null);
      const wait = average(answered.map((t) => (t.first_reply_at!.getTime() - t.created_at.getTime()) / 60_000));
      const stars = average(rated.map((t) => t.rating!));
      return {
        tickets: list.length, solved: list.filter((t) => DONE.includes(t.status)).length, first_reply_minutes: wait === null ? null : Math.round(wait),
        on_time: answered.length ? Math.round((answered.filter((t) => !t.due_at || t.first_reply_at! <= t.due_at).length / answered.length) * 100) : null, rating: stars === null ? null : Math.round(stars * 10) / 10, rated: rated.length,
      };
    };
    const tags = new Map<string, number>();
    for (const t of rows) for (const tag of t.tags as string[]) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    return {
      all: numbers(rows),
      people: users.map((u) => ({ name: u.name, ...numbers(rows.filter((r) => r.assignee_id === u.id)) })).sort((a, b) => b.solved - a.solved),
      tags: [...tags].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 12),
      comments: rows.filter((t) => t.rated_at && t.rating_note).sort((a, b) => +b.rated_at! - +a.rated_at!).slice(0, 10).map((t) => ({ id: t.id, number: t.number, rating: t.rating, note: t.rating_note })),
    };
  }

  /** What visitors looked for on the help page and did not find. */
  @Get("gaps")
  async gaps(@Me() me: Actor) {
    return { gaps: await this.db.support_searches.findMany({ where: { organization_id: me.org.id }, orderBy: [{ count: "desc" }, { updated_at: "desc" }], take: 20, select: { id: true, query: true, count: true } }) };
  }

  @Delete("gaps/:id")
  async closeGap(@Param("id") id: string, @Me() me: Actor) {
    if (!(await this.db.support_searches.deleteMany({ where: { id, organization_id: me.org.id } })).count) throw new ApiError(404, "Not found.");
    return { message: "Deleted." };
  }

  /** A first version of an article from a ticket that was answered. A person reads it before it is saved. */
  @Post("tickets/:id/article")
  @HttpCode(200)
  async article(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { language } = parse(z.object({ language: z.enum(["ar", "en"]).default("ar") }), body);
    const { ticket, messages, conversation } = await this.show(id, me);
    if (!messages.some((m) => m.author === "team") && !conversation.some((m) => m.direction === "out")) throw new ApiError(422, "Answer the customer first; the article is written from your answer.");
    await limitAi(this.cache, me.user.id);
    const answer = await this.ai.json(
      `You turn an answered support ticket into a help article for every customer. Take the answer from the team's messages only. Leave out names, phone numbers, order numbers and anything about this one customer. ${FACTS} Write in ${LANGUAGE[language]}. Respond ONLY as JSON: {"title":"the question as a customer would ask it","body":"the answer"}`,
      JSON.stringify({ subject: ticket.subject, messages: [...conversation.map((m) => ({ from: m.direction === "in" ? "customer" : "team", text: m.body })), ...messages.map((m) => ({ from: m.author, text: m.body }))] }),
    );
    return { title: cut(String(answer.title || ticket.subject), 255), body: cut(String(answer.body ?? ""), 20_000) };
  }

  @Post("tickets/:id/suggest")
  @HttpCode(200)
  async suggest(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { tone } = parse(z.object({ tone: z.string().max(40).nullish() }), body);
    const ticket = await this.records.own(resource("tickets"), id, me);
    await limitAi(this.cache, me.user.id);
    const { suggested_reply, ai_failure, ai_error, ...rest } = await this.assist.suggest(ticket as support_tickets, me.user.id, tone);
    if (ai_failure || !suggested_reply) throw new ApiError(502, "The AI did not answer. Try again.", { ai_error });
    return { reply: suggested_reply, ...rest };
  }
}
