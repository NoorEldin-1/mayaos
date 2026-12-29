import { Body, Controller, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { Public } from "../auth/context";
import { Db } from "../common/db";
import { found, parse, pick } from "../common/http";
import { Cache } from "../common/redis";
import { QuotesService } from "./quotes.service";
import { limitVisitor } from "./support";

const PAPER = ["number", "customer_name", "items", "subtotal", "tax_rate", "tax", "total", "currency", "status", "notes"] as const;

/** Papers sent to one customer by a link nobody can guess. */
@Public()
@Controller("api/public")
export class SharedLinksController {
  constructor(private readonly db: Db, private readonly cache: Cache, private readonly quotes: QuotesService) {}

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
    return { ...pick(invoice, [...PAPER, "issued_on", "due_on", "paid_amount"]), business: await this.nameOf(invoice.organization_id) };
  }

  private async nameOf(id: string): Promise<string> {
    return found(await this.db.organizations.findFirst({ where: { id } })).name;
  }
}
