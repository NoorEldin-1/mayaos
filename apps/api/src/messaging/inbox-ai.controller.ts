import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { MinRole } from "../auth/context";
import { Actor, LANGUAGE, Me } from "../business/support";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { Cache } from "../common/redis";
import { AGENT_CHANNELS, InboxAi } from "./inbox-ai.service";

const maybe = (max: number) => z.string().max(max).nullish();

@Controller("api/inbox")
export class InboxAiController {
  constructor(private readonly db: Db, private readonly ai: AiService, private readonly inbox: InboxAi, private readonly cache: Cache) {}

  @Get("agent")
  async agent(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [agent, articles, answered, waiting] = await Promise.all([
      this.inbox.agent(me.org.id), this.db.support_articles.count({ where: { ...own, published: true } }),
      this.db.messages.count({ where: { ...own, by_ai: true, status: { not: "failed" }, created_at: { gte: since } } }), this.db.conversations.count({ where: { ...own, ai_handover: { not: null } } }),
    ]);
    return { mode: "off", channels: null, hours: "always", tone: null, instructions: null, handoff_message: null, max_replies: 8, open_ticket: false, ...agent, articles, answered, waiting, ai: this.ai.isEnabled() };
  }

  @MinRole("ADMIN")
  @Put("agent")
  async save(@Body() body: unknown, @Me() me: Actor) {
    const { channels, ...data } = parse(
      z.object({
        mode: z.enum(["off", "draft", "auto"]), hours: z.enum(["always", "closed"]), channels: z.array(z.enum(AGENT_CHANNELS as [string, ...string[]])).max(AGENT_CHANNELS.length).nullish(),
        tone: maybe(200), instructions: maybe(3000), handoff_message: maybe(1000), max_replies: z.coerce.number().int().min(1).max(50), open_ticket: z.boolean(),
      }).partial(),
      body,
    );
    const values = { ...data, ...(channels === undefined ? {} : { channels: channels?.length ? channels : Prisma.DbNull }) };
    await this.db.inbox_agents.upsert({ where: { organization_id: me.org.id }, create: { organization_id: me.org.id, ...values }, update: values });
    return this.agent(me);
  }

  /** What it would answer. Nothing is sent. */
  @MinRole("ADMIN")
  @Post("agent/try")
  @HttpCode(200)
  async try(@Body() body: unknown, @Me() me: Actor) {
    const { text } = parse(z.object({ text: z.string("Write a message.").min(1, "Write a message.").max(1000) }), body);
    await limitAi(this.cache, me.user.id);
    return this.inbox.try(me.org.id, text);
  }

  @Post("conversations/:id/suggest")
  @HttpCode(200)
  async suggest(@Param("id") id: string, @Me() me: Actor) {
    const conversation = await this.withMessages(id, me);
    await limitAi(this.cache, me.user.id);
    return { reply: await this.inbox.suggest(conversation) };
  }

  @Post("conversations/:id/insights")
  @HttpCode(200)
  async insights(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { language } = parse(z.object({ language: z.enum(["ar", "en"]).default("ar") }), body);
    const conversation = await this.withMessages(id, me);
    await limitAi(this.cache, me.user.id);
    return this.inbox.analyze(conversation, LANGUAGE[language]);
  }

  /** Stops the agent in one conversation, or lets it answer again. */
  @Patch("conversations/:id/agent")
  async pause(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { paused } = parse(z.object({ paused: z.boolean() }), body);
    await this.own(id, me);
    await this.db.conversations.update({ where: { id }, data: paused ? { ai_paused: true, ai_draft: null } : { ai_paused: false, ai_quiet_until: null, ai_handover: null } });
    return { paused };
  }

  private async withMessages(id: string, me: Actor) {
    const conversation = await this.own(id, me);
    if (!(await this.db.messages.count({ where: { conversation_id: id, direction: "in" } }))) throw new ApiError(422, "The customer has not written anything yet.");
    return conversation;
  }

  private async own(id: string, me: Actor) {
    return found(await this.db.conversations.findFirst({ where: { id, organization_id: me.org.id } }), "Conversation not found.");
  }
}
