import { Injectable } from "@nestjs/common";
import type { sales_quotes } from "@prisma/client";
import { Db } from "../common/db";
import { ApiError, found } from "../common/http";
import { BillingService } from "./billing.service";
import { stageChange } from "./crm/deal-rules";
import { LifecycleService } from "./crm/lifecycle.service";
import { Events } from "./events";
import { today } from "./support";

/** The customer's answer to a quote, from the link they were sent. */
@Injectable()
export class QuotesService {
  constructor(private readonly db: Db, private readonly billing: BillingService, private readonly events: Events, private readonly lifecycle: LifecycleService) {}

  async open(slug: string): Promise<sales_quotes> {
    return found(await this.db.sales_quotes.findFirst({ where: { slug, status: { not: "draft" } } }));
  }

  expired(quote: sales_quotes): boolean {
    return quote.status === "sent" && quote.valid_until < today();
  }

  /** Wins the deal and prepares the invoice. Pressed twice, it counts once. */
  async accept(slug: string, name: string): Promise<void> {
    const quote = await this.open(slug);
    if (this.expired(quote)) throw new ApiError(422, "This quote is no longer valid. Ask for a new one.");
    const own = { organization_id: quote.organization_id };
    const deal = await this.db.$transaction(async (tx) => {
      const { count } = await tx.sales_quotes.updateMany({ where: { id: quote.id, status: "sent" }, data: { status: "accepted", decided_at: new Date(), decided_by: name } });
      if (!count) throw new ApiError(422, "This quote was already answered.");
      const contact = quote.contact_id ? await tx.crm_contacts.count({ where: { ...own, id: quote.contact_id } }) : 0;
      const invoice = await this.billing.createInvoice(tx, quote.organization_id, { contact_id: contact ? quote.contact_id : null, customer_name: quote.customer_name, items: quote.items, tax_rate: Number(quote.tax_rate), notes: `Quote #${quote.number}: ${quote.title}` }, { currency: quote.currency, deal_id: quote.deal_id });
      await tx.sales_quotes.update({ where: { id: quote.id }, data: { invoice_id: invoice.id } });
      const before = quote.deal_id ? await tx.crm_deals.findFirst({ where: { ...own, id: quote.deal_id } }) : null;
      if (!before || before.stage === "won") return null;
      return tx.crm_deals.update({ where: { id: before.id }, data: { ...stageChange("won", before, null), value: quote.total, lost_reason: null, payment_status: "invoiced" } });
    });
    if (quote.contact_id) await this.lifecycle.promote(quote.organization_id, quote.contact_id, new Date(), `Accepted quote #${quote.number}`);
    await this.events.record(quote.organization_id, null, "quote_accepted", "quotes", quote.id, `#${quote.number}`);
    await this.events.tellAdmins(quote.organization_id, "quote_accepted", `${name} accepted quote #${quote.number}`, "/sales#quotes");
    if (deal) await this.events.emit(quote.organization_id, "deal.won", { deal_id: deal.id, contact_id: deal.contact_id, title: deal.title, name: deal.title, amount: Number(deal.value) });
  }

  async decline(slug: string, reason: string | null | undefined): Promise<void> {
    const quote = await this.open(slug);
    const { count } = await this.db.sales_quotes.updateMany({ where: { id: quote.id, status: "sent" }, data: { status: "declined", decided_at: new Date(), decline_reason: reason } });
    if (!count) throw new ApiError(422, "This quote was already answered.");
    await this.events.record(quote.organization_id, null, "quote_declined", "quotes", quote.id, `#${quote.number}`);
    await this.events.tellAdmins(quote.organization_id, "quote_declined", `Quote #${quote.number} was declined${reason ? `: ${reason}` : ""}`.slice(0, 400), "/sales#quotes");
  }
}
