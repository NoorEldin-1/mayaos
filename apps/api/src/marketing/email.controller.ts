import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from "@nestjs/common";
import type { email_sends } from "@prisma/client";
import type { Request, Response } from "express";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { Machine, MinRole, Public } from "../auth/context";
import { Actor, FACTS, LANGUAGE, limitVisitor, Me, moment, settingsOf } from "../business/support";
import { Db } from "../common/db";
import { ApiError, cut, found, invalid, parse } from "../common/http";
import { Cache } from "../common/redis";
import { ChannelSender } from "../messaging/sender.service";
import { PublishQueue } from "../posts/publish.queue";
import { EmailCampaigns, emailHtml, linksOf } from "./email.service";

export const audienceInput = z.object({ status: z.array(z.string().max(40)).max(20).nullish(), source: z.array(z.string().max(40)).max(40).nullish(), campaign_id: z.string().max(64).nullish(), segment: z.enum(["all", "active", "new", "vip"]).nullish(), customer_id: z.string().max(64).nullish(), to_email: z.email("The email address is not valid.").max(255).nullish(), to_name: z.string().max(200).nullish() });

@MinRole("ADMIN")
@Controller("api/marketing/email")
export class EmailController {
  constructor(private readonly db: Db, private readonly emails: EmailCampaigns, private readonly sender: ChannelSender, private readonly ai: AiService, private readonly cache: Cache, private readonly queue: PublishQueue) {}

  @Get("status")
  async status(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [ready, reachable, stopped, settings, segments] = await Promise.all([this.sender.emailReady(me.org.id), this.emails.recipients(me.org.id, {}), this.db.email_optouts.count({ where: own }), settingsOf(this.db, me.org.id), this.emails.segments(me.org.id)]);
    const info = (settings.business_info ?? {}) as { street?: string; city?: string };
    return { ready, segments, reachable: reachable.people.length, stopped, has_address: Boolean(info.street || info.city) };
  }

  @Post("audience")
  @HttpCode(200)
  async audience(@Body() body: unknown, @Me() me: Actor) {
    const { people, left } = await this.emails.recipients(me.org.id, parse(audienceInput, body));
    return { count: people.length, left, sample: people.slice(0, 5).map((p) => ({ name: p.name, email: p.email })) };
  }

  @Post("write")
  @HttpCode(200)
  async write(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ brief: z.string("Say what the email is about.").min(3, "Say what the email is about.").max(2000), language: z.enum(["ar", "en"]).default("ar") }), body);
    await limitAi(this.cache, me.user.id);
    const { about } = await settingsOf(this.db, me.org.id);
    const answer = await this.ai.json(
      `You write a marketing email for a business. One clear message, short paragraphs separated by an empty line, start with a greeting that uses {{name}}. Do not add an unsubscribe line: it is added later. If the brief gives a web address, put it alone on a line as [words](address). ${FACTS} Write in ${LANGUAGE[data.language]}. Respond ONLY as JSON: {"subject":"at most 60 characters","preview":"at most 100 characters","body":""}`,
      JSON.stringify({ business: me.org.name, about, brief: data.brief }),
    );
    return { subject: cut(String(answer.subject ?? ""), 255), preview: cut(String(answer.preview ?? ""), 255), body: cut(String(answer.body ?? ""), 20_000) };
  }

  /** The email as its reader sees it, for the screen. */
  @Post("preview")
  @HttpCode(200)
  async preview(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ subject: z.string().max(255).nullish(), preview: z.string().max(255).nullish(), body: z.string().max(20_000).nullish(), language: z.enum(["ar", "en"]).default("en") }), body);
    const info = ((await settingsOf(this.db, me.org.id)).business_info ?? {}) as { street?: string; city?: string };
    return { html: emailHtml({ subject: data.subject ?? "", preview: data.preview ?? null, body: data.body ?? "", language: data.language }, { name: me.user.name, token: "preview" }, { name: me.org.name, address: [info.street, info.city].filter(Boolean).join(", ") }) };
  }

  @Get(":id")
  async show(@Param("id") id: string, @Me() me: Actor) {
    const email = await this.own(id, me);
    const [groups, clicked, stopped, problems] = await Promise.all([
      this.db.email_sends.groupBy({ by: ["status"], where: { email_id: id }, _count: { _all: true } }),
      this.db.email_sends.count({ where: { email_id: id, clicked_at: { not: null } } }),
      this.db.email_sends.count({ where: { email_id: id, opted_out_at: { not: null } } }),
      this.db.email_sends.findMany({ where: { email_id: id, status: "failed" }, take: 50, select: { id: true, email: true, error: true } }),
    ]);
    const count = Object.fromEntries(groups.map((g) => [g.status, g._count._all]));
    return { ...email, counts: { total: groups.reduce((s, g) => s + g._count._all, 0), sent: count.sent ?? 0, failed: count.failed ?? 0, waiting: (count.pending ?? 0) + (count.sending ?? 0), clicked, stopped }, problems };
  }

  @Post(":id/test")
  @HttpCode(200)
  async test(@Param("id") id: string, @Me() me: Actor) {
    const email = await this.own(id, me);
    if ((await this.cache.hit(`email-test:${me.user.id}`, 3600)) > 20) throw new ApiError(429, "Too many attempts. Please try again later.");
    await this.emails.test(me.org, email, me.user);
    return { to: me.user.email };
  }

  @Post(":id/send")
  @HttpCode(200)
  async send(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { at } = parse(z.object({ at: moment.nullish() }), body);
    if (at && at < new Date()) throw invalid({ at: "Choose a time in the future." });
    const email = await this.emails.start(await this.own(id, me), at ?? null);
    if (!at) await this.queue.queue.add("email-tick", {}, { attempts: 1 });
    return email;
  }

  /** What was not sent yet stays unsent. */
  @Post(":id/stop")
  @HttpCode(200)
  async stop(@Param("id") id: string, @Me() me: Actor) {
    await this.own(id, me);
    const { count } = await this.db.email_campaigns.updateMany({ where: { id, status: "scheduled" }, data: { status: "draft", scheduled_at: null } });
    if (!count) {
      const stopped = await this.db.email_campaigns.updateMany({ where: { id, status: "sending" }, data: { status: "stopped", finished_at: new Date() } });
      if (!stopped.count) throw new ApiError(422, "There is nothing to stop.");
    }
    return this.own(id, me);
  }

  private async own(id: string, me: Actor) {
    return found(await this.db.email_campaigns.findFirst({ where: { id, organization_id: me.org.id } }));
  }
}

/** The links inside an email someone received. */
@Controller()
export class EmailLinksController {
  constructor(private readonly db: Db, private readonly cache: Cache) {}

  @Public()
  @Get("e/:token/:place")
  async click(@Param("token") token: string, @Param("place") place: string, @Res() res: Response) {
    const send = await this.db.email_sends.findUnique({ where: { token } });
    const email = send && (await this.db.email_campaigns.findUnique({ where: { id: send.email_id } }));
    const target = email ? linksOf(email.body)[Number(place)] : undefined;
    if (!send || !target) return res.redirect("/");
    await this.db.email_sends.update({ where: { id: send.id }, data: { clicks: { increment: 1 }, clicked_at: send.clicked_at ?? new Date() } });
    res.setHeader("Cache-Control", "no-store");
    return res.redirect(target);
  }

  @Public()
  @Get("api/public/email/:token")
  async show(@Param("token") token: string) {
    const send = await this.find(token);
    const org = found(await this.db.organizations.findFirst({ where: { id: send.organization_id } }));
    // Forwarded emails carry the link too, so the whole address is not shown.
    return { business: org.name, email: send.email.replace(/^(.).*(@.*)$/, "$1•••$2"), stopped: (await this.db.email_optouts.count({ where: { organization_id: org.id, email: send.email } })) > 0 };
  }

  @Public()
  @Post("api/public/email/:token/stop")
  @HttpCode(200)
  async stop(@Param("token") token: string, @Body() body: unknown, @Req() req: Request) {
    const { reason } = parse(z.object({ reason: z.string().max(500).nullish() }), body);
    await limitVisitor(this.cache, req, "unsubscribe", 60);
    await this.optOut(await this.find(token), reason ?? null);
    return { ok: true };
  }

  /** Pressed inside the mail program (RFC 8058): the secret in the address is the proof. */
  @Machine()
  @Post("api/public/email/:token/one-click")
  @HttpCode(200)
  async oneClick(@Param("token") token: string) {
    await this.optOut(await this.find(token), null);
    return { ok: true };
  }

  private async find(token: string): Promise<email_sends> {
    return found(await this.db.email_sends.findUnique({ where: { token } }));
  }

  private async optOut(send: email_sends, reason: string | null): Promise<void> {
    await this.db.email_optouts.createMany({ data: [{ organization_id: send.organization_id, email: send.email, reason }], skipDuplicates: true });
    await this.db.email_sends.updateMany({ where: { id: send.id, opted_out_at: null }, data: { opted_out_at: new Date() } });
  }
}
