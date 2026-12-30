import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { Public } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, literal, parse, pick } from "../common/http";
import { Cache } from "../common/redis";
import { ContractsService, markOf } from "./contracts.service";
import { Events } from "./events";
import { goodLink } from "./finance/delivery.service";
import { InvoicePaper } from "./finance/paper.service";
import { sendPdf } from "./finance.controller";
import { QuotesService } from "./quotes.service";
import { limitVisitor } from "./support";

const PAPER = ["number", "customer_name", "items", "subtotal", "tax_rate", "tax", "total", "currency", "status", "notes"] as const;

/** Papers sent to one customer by a link nobody can guess. */
@Public()
@Controller("api/public")
export class SharedLinksController {
  constructor(private readonly db: Db, private readonly cache: Cache, private readonly quotes: QuotesService, private readonly contracts: ContractsService, private readonly events: Events, private readonly paper: InvoicePaper) {}

  @Get("quote/:slug")
  async quote(@Param("slug") slug: string, @Req() req: Request) {
    const quote = await this.quotes.open(slug);
    // The team looking at its own link is not the customer opening it.
    if (!quote.viewed_at && !req.ctx.user) await this.db.sales_quotes.updateMany({ where: { id: quote.id, viewed_at: null }, data: { viewed_at: new Date() } });
    return { ...pick(quote, [...PAPER, "title", "valid_until", "decided_at", "decided_by"]), expired: this.quotes.expired(quote), business: await this.nameOf(quote.organization_id) };
  }

  @Post("quote/:slug/accept")
  @HttpCode(200)
  async accept(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const { name } = parse(z.object({ name: z.string("Write your name.").min(1, "Write your name.").max(255) }), body);
    await limitVisitor(this.cache, req, "quote", 20);
    await this.quotes.accept(slug, name);
    return { ok: true };
  }

  @Post("quote/:slug/decline")
  @HttpCode(200)
  async decline(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const { reason } = parse(z.object({ reason: z.string().max(1000).nullish() }), body);
    await limitVisitor(this.cache, req, "quote", 20);
    await this.quotes.decline(slug, reason);
    return { ok: true };
  }

  @Get("invoice/:slug")
  async invoice(@Param("slug") slug: string) {
    const invoice = found(await this.db.finance_invoices.findFirst({ where: { slug, status: { in: ["sent", "paid"] } } }));
    return { ...pick(invoice, [...PAPER, "issued_on", "due_on", "paid_amount", "discount", "tax_inclusive", "reference_number", "payment_terms", "credited"]), business: await this.nameOf(invoice.organization_id) };
  }

  /** By the address in a message, which ends after a while, or by the shared page, which does not. */
  @Get("invoice/:key/pdf")
  async pdf(@Param("key") key: string, @Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    await limitVisitor(this.cache, req, "invoice-pdf", 60);
    const signed = goodLink(key, query.until, query.mark);
    const invoice = found(await this.db.finance_invoices.findFirst({ where: signed ? { id: key, status: { not: "void" } } : { slug: key, status: { in: ["sent", "paid"] } } }));
    sendPdf(res, invoice.number, await this.paper.render(invoice, query.lang === "ar" || query.lang === "en" ? query.lang : null));
  }

  @Get("contract/:slug")
  async contract(@Param("slug") slug: string, @Req() req: Request) {
    const document = await this.contracts.open(slug);
    if (!document.viewed_at && !req.ctx.user) await this.db.legal_documents.updateMany({ where: { id: document.id, viewed_at: null }, data: { viewed_at: new Date() } });
    return { ...pick(document, ["title", "party", "content", "signed_at", "signed_by"]), mark: document.signed_hash ?? markOf(document), business: await this.nameOf(document.organization_id) };
  }

  @Post("contract/:slug/sign")
  @HttpCode(200)
  async sign(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const data = parse(z.object({ name: z.string("Write your name.").min(1, "Write your name.").max(255), agree: z.literal(true, "Say that you read it and agree."), mark: z.string().max(100) }), body);
    await limitVisitor(this.cache, req, "sign", 20);
    await this.contracts.sign(slug, data.name, data.mark);
    return { ok: true };
  }

  @Get("job/:slug")
  async job(@Param("slug") slug: string) {
    const job = await this.openJob(slug);
    return { ...pick(job, ["title", "department", "description"]), business: await this.nameOf(job.organization_id) };
  }

  @Post("job/:slug/apply")
  async apply(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const job = await this.openJob(slug);
    const data = parse(
      z.object({
        name: z.string().min(1, "Write your name.").max(255), email: z.email("The email field must be a valid email address.").max(255), phone: z.string().max(50).nullish(), resume: z.string().min(1).max(20_000),
        link: z.url("The link is not valid.").max(2048).startsWith("http", "The link is not valid.").nullish(),
      }),
      body,
    );
    await limitVisitor(this.cache, req, "apply", 5);
    const own = { organization_id: job.organization_id, job_id: job.id };
    if (await this.db.hr_candidates.count({ where: { ...own, email: { equals: literal(data.email), mode: "insensitive" } } })) throw new ApiError(422, "You already applied for this job. Thank you.");
    await this.db.hr_candidates.create({ data: { ...data, ...own, source: "page" } });
    await this.events.tellAdmins(job.organization_id, "candidate_applied", `${data.name} applied for ${job.title}`, "/hr#hiring");
    return { ok: true };
  }

  @Get("rate/:slug")
  async ticketToRate(@Param("slug") slug: string) {
    const ticket = found(await this.db.support_tickets.findFirst({ where: { rate_slug: slug } }));
    return { ...pick(ticket, ["number", "subject", "rating"]), business: await this.nameOf(ticket.organization_id) };
  }

  @Post("rate/:slug")
  @HttpCode(200)
  async rate(@Param("slug") slug: string, @Body() body: unknown, @Req() req: Request) {
    const ticket = found(await this.db.support_tickets.findFirst({ where: { rate_slug: slug } }));
    const data = parse(z.object({ rating: z.coerce.number("Choose from 1 to 5.").int().min(1, "Choose from 1 to 5.").max(5), note: z.string().max(1000).nullish() }), body);
    await limitVisitor(this.cache, req, "rate", 20);
    const { count } = await this.db.support_tickets.updateMany({ where: { id: ticket.id, rating: null }, data: { rating: data.rating, rating_note: data.note, rated_at: new Date() } });
    if (!count) throw new ApiError(422, "You already answered. Thank you.");
    if (data.rating <= 2) await this.events.tellAdmins(ticket.organization_id, "ticket_unhappy", `Ticket #${ticket.number} was rated ${data.rating} of 5`, "/support");
    return { ok: true };
  }

  private async openJob(slug: string) {
    return found(await this.db.hr_jobs.findFirst({ where: { slug, published: true, status: "open" } }));
  }

  private async nameOf(id: string): Promise<string> {
    return found(await this.db.organizations.findFirst({ where: { id } })).name;
  }
}
