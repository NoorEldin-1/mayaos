import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from "@nestjs/common";
import type { business_settings, organizations, site_pages } from "@prisma/client";
import type { Request } from "express";
import { z } from "zod";
import { Public } from "../auth/context";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { cut, found, literal, parse, pick } from "../common/http";
import { Cache } from "../common/redis";
import { CallsService } from "./calls.service";
import { AppointmentsService, isOpen } from "./appointments.service";
import { LeadsService } from "./crm/leads.service";
import { Events } from "./events";
import { SupportService } from "./support.service";
import { limitVisitor, moment, settingsOf, today } from "./support";

const person = { name: z.string().min(1, "Write your name.").max(255), email: z.email("The email field must be a valid email address.").max(255).nullish(), phone: z.string().max(50).nullish() };

const caller = z.object({ name: z.string("Write your name.").min(1, "Write your name.").max(255), phone: z.string("Write your phone number.").regex(/^[+\d][\d\s()-]{5,30}$/, "Write your phone number."), topic: z.string().max(1000).nullish() });

/** Pages a business shares with its customers. Nothing here shows more than what it chose to publish. */
@Public()
@Controller("api/public")
export class PublicController {
  constructor(private readonly db: Db, private readonly cache: Cache, private readonly support: SupportService, private readonly calls: CallsService, private readonly appointments: AppointmentsService, private readonly events: Events, private readonly leads: LeadsService) {}

  @Get("help/:slug")
  async help(@Param("slug") slug: string, @Query("q") q?: string) {
    const { org } = await this.business(slug, "help_enabled");
    const words = cut(String(q ?? "").trim(), 100).split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
    const match = (w: string) => ({ contains: literal(w), mode: "insensitive" as const });
    const articles = await this.db.support_articles.findMany({
      where: { organization_id: org.id, published: true, ...(words.length ? { OR: words.flatMap((w) => [{ title: match(w) }, { body: match(w) }]) } : {}) },
      orderBy: { views: "desc" }, take: 30, select: { id: true, title: true, body: true },
    });
    return { name: org.name, articles };
  }

  @Post("help/:slug/articles/:id/view")
  @HttpCode(200)
  async viewed(@Param("slug") slug: string, @Param("id") id: string, @Req() req: Request) {
    const { org } = await this.business(slug, "help_enabled");
    await limitVisitor(this.cache, req, "view", 100);
    await this.db.support_articles.updateMany({ where: { id, organization_id: org.id, published: true }, data: { views: { increment: 1 } } });
    return { ok: true };
  }

  /** Someone looked for this and found nothing. */
  @Post("help/:slug/missed")
  @HttpCode(200)
  async missed(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const { org } = await this.business(slug, "help_enabled");
    const { q } = parse(z.object({ q: z.string().min(3).max(100) }), body);
    await limitVisitor(this.cache, req, "missed", 30);
    const query = cut(q.toLowerCase().replace(/\s+/g, " "), 100);
    const { count } = await this.db.support_searches.updateMany({ where: { organization_id: org.id, query }, data: { count: { increment: 1 } } });
    // A stranger must not fill the list without end.
    if (!count && (await this.db.support_searches.count({ where: { organization_id: org.id } })) < 500) await this.db.support_searches.createMany({ data: [{ organization_id: org.id, query }], skipDuplicates: true });
    return { ok: true };
  }

  @Post("help/:slug/tickets")
  async ticket(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const { org } = await this.business(slug, "help_enabled");
    const data = parse(z.object({ ...person, email: z.email("The email field must be a valid email address.").max(255), subject: z.string().min(1).max(255), message: z.string().min(1).max(5000) }), body);
    await limitVisitor(this.cache, req, "ticket", 5);
    const ticket = await this.support.open(org, { subject: data.subject, body: data.message, channel: "help", contact_name: data.name, contact_email: data.email }, null);
    await this.events.tellAdmins(org.id, "ticket_created", `New ticket #${ticket.number}: ${ticket.subject}`, "/support");
    return { number: ticket.number };
  }

  @Get("site/:slug")
  async site(@Param("slug") slug: string) {
    const page = found(await this.db.site_pages.findFirst({ where: { slug, published: true } }));
    await this.count(page, "views");
    const content = page.content as { products?: boolean };
    const products = content.products ? await this.db.products.findMany({ where: { organization_id: page.organization_id, active: true, deleted_at: null }, orderBy: { name: "asc" }, take: 60, select: { id: true, name: true, price: true, description: true } }) : [];
    const { currency } = await settingsOf(this.db, page.organization_id);
    return { ...pick(page, ["title", "content"]), currency, products: products.map((p) => ({ ...p, price: Number(p.price) })) };
  }

  /** For the head of the page; reading it is not a visit. */
  @Get("site/:slug/meta")
  async meta(@Param("slug") slug: string) {
    // A page that became a site keeps its address and leads there.
    const old = await this.db.site_pages.findFirst({ where: { slug }, select: { id: true } });
    const site = old && (await this.db.sites.findFirst({ where: { page_id: old.id, status: "live" }, select: { slug: true, name: true } }));
    if (site) return { title: site.name, description: "", moved: `/w/${site.slug}` };
    const { title, content } = found(await this.db.site_pages.findFirst({ where: { slug, published: true } }));
    const { description, tagline } = content as { description?: string; tagline?: string };
    return { title, description: description || tagline || "" };
  }

  @Post("site/:slug/leads")
  async lead(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const page = found(await this.db.site_pages.findFirst({ where: { slug, published: true } }));
    const data = parse(z.object({ ...person, message: z.string().max(3000).nullish(), campaign: z.string().max(100).nullish() }).refine((d) => d.email || d.phone, { message: "Write an email or a phone number.", path: ["phone"] }), body);
    await limitVisitor(this.cache, req, "lead", 5);
    const campaign = data.campaign ? await this.db.marketing_campaigns.findFirst({ where: { code: data.campaign, organization_id: page.organization_id } }) : null;
    const { lead } = await this.leads.create(page.organization_id, null, { name: data.name, email: data.email, phone: data.phone, notes: data.message, source: "website" });
    if (campaign && !lead.campaign_id) await this.db.crm_contacts.update({ where: { id: lead.id }, data: { campaign_id: campaign.id } });
    await this.count(page, "leads");
    await this.events.tellAdmins(page.organization_id, "lead_created", `New lead from your website: ${data.name}`, "/sales");
    return { ok: true };
  }

  @Get("call/:slug")
  async line(@Param("slug") slug: string) {
    const { org, settings } = await this.business(slug, "call_enabled");
    const slots = await this.appointments.free(settings);
    return { name: org.name, open: isOpen(settings), hours: settings.call_hours, timezone: settings.timezone, minutes: settings.booking_minutes, slots };
  }

  @Post("call/:slug/callback")
  @HttpCode(200)
  async callBack(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const { org } = await this.business(slug, "call_enabled");
    const data = parse(caller, body);
    await limitVisitor(this.cache, req, "callback", 5);
    await this.calls.callBack(org, data);
    return { ok: true };
  }

  @Post("call/:slug/book")
  @HttpCode(200)
  async book(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const { org, settings } = await this.business(slug, "call_enabled");
    const { at, ...data } = parse(caller.extend({ at: z.string("Choose a time.").pipe(moment) }), body);
    await limitVisitor(this.cache, req, "book", 10);
    const row = await this.appointments.book(settings, at, data);
    const contact = await this.calls.contact(org.id, data);
    await this.db.appointments.update({ where: { id: row.id }, data: { contact_id: contact.id } });
    await this.events.tellAdmins(org.id, "appointment_booked", `${data.name} booked an appointment`, "/call-center#appointments");
    return { starts_at: row.starts_at };
  }

  /** Where to leave a review, the same for everyone, and a way to tell the business directly. */
  @Get("review/:slug")
  async reviewPage(@Param("slug") slug: string) {
    const { org, settings } = await this.business(slug, "review_enabled");
    return { name: org.name, links: settings.review_links ?? {} };
  }

  @Post("review/:slug")
  @HttpCode(200)
  async review(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const { org } = await this.business(slug, "review_enabled");
    const data = parse(z.object({ name: z.string().max(255).nullish(), email: person.email, rating: z.coerce.number("Choose from 1 to 5.").int().min(1, "Choose from 1 to 5.").max(5), message: z.string().min(1).max(3000), reply: z.boolean().default(false) }).refine((d) => !d.reply || d.email, { message: "Write your email so we can answer.", path: ["email"] }), body);
    await limitVisitor(this.cache, req, "review", 5);
    await this.db.reputation_items.create({ data: { organization_id: org.id, source: "direct", external_id: randomString(20), author: data.name, rating: data.rating, content: data.message, posted_at: today() } });
    if (data.reply || data.rating <= 2) {
      const ticket = await this.support.open(org, { subject: cut(data.message, 200), body: data.message, channel: "review", priority: data.rating <= 2 ? "high" : "normal", contact_name: data.name, contact_email: data.email }, null);
      await this.events.tellAdmins(org.id, "ticket_created", `New ticket #${ticket.number}: ${ticket.subject}`, "/support");
    }
    return { ok: true };
  }

  @Post("call/:slug/start")
  async start(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const { org, settings } = await this.business(slug, "call_enabled");
    const { language } = parse(z.object({ language: z.enum(["ar", "en"]).default("ar") }), body);
    await limitVisitor(this.cache, req, "call", 10);
    return this.calls.start(settings, org, language);
  }

  @Post("calls/:id/say")
  @HttpCode(200)
  async say(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const data = parse(z.object({ token: z.string().max(100), text: z.string().min(1).max(600) }), body);
    await limitVisitor(this.cache, req, "say", 200);
    return this.calls.say(id, data.token, data.text);
  }

  @Post("calls/:id/end")
  @HttpCode(200)
  async end(@Param("id") id: string, @Body() body: unknown) {
    const { token } = parse(z.object({ token: z.string().max(100) }), body);
    await this.calls.end(id, token);
    return { ok: true };
  }

  private async count(page: site_pages, what: "views" | "leads"): Promise<void> {
    const key = { page_id: page.id, day: today() };
    await this.db.site_pages.update({ where: { id: page.id }, data: { [what]: { increment: 1 } } });
    await this.db.site_page_days.createMany({ data: [{ ...key, organization_id: page.organization_id }], skipDuplicates: true });
    await this.db.site_page_days.update({ where: { page_id_day: key }, data: { [what]: { increment: 1 } } });
  }

  private async business(slug: string, feature: "help_enabled" | "call_enabled" | "review_enabled"): Promise<{ org: organizations; settings: business_settings }> {
    const settings = found(await this.db.business_settings.findFirst({ where: { slug, [feature]: true } }));
    return { settings, org: found(await this.db.organizations.findFirst({ where: { id: settings.organization_id } })) };
  }
}
