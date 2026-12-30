import { Injectable } from "@nestjs/common";
import type { finance_invoices } from "@prisma/client";
import { toBuffer } from "qrcode";
import { Db } from "../../common/db";
import { type BillLine, costOf } from "../../shared/totals";
import { isoDay, settingsOf } from "../support";
import { money } from "./delivery.service";
import { invoicePdf } from "./pdf";
import { leftOf, stateOf } from "./state";

/** Gathers what stands on the printed invoice. Every total is the one that was saved. */
@Injectable()
export class InvoicePaper {
  constructor(private readonly db: Db) {}

  async render(invoice: finance_invoices, language?: string | null): Promise<Buffer> {
    const organization_id = invoice.organization_id;
    const [org, settings, contact, payments, qr] = await Promise.all([
      this.db.organizations.findUniqueOrThrow({ where: { id: organization_id }, select: { name: true } }), settingsOf(this.db, organization_id),
      invoice.contact_id ? this.db.crm_contacts.findFirst({ where: { id: invoice.contact_id, organization_id }, select: { email: true, phone: true } }) : null,
      this.db.finance_payments.findMany({ where: { invoice_id: invoice.id, organization_id }, orderBy: [{ paid_on: "asc" }, { created_at: "asc" }] }),
      toBuffer(`#${invoice.number} · ${money(invoice.total, invoice.currency)}`, { margin: 0, width: 336 }),
    ]);
    const { line_items } = costOf(invoice.items as unknown as BillLine[], { tax_rate: Number(invoice.tax_rate), tax_inclusive: invoice.tax_inclusive });
    return invoicePdf({
      arabic: (language ?? settings.language) === "ar", business: { name: org.name, address: settings.company_address }, number: invoice.number, state: stateOf(invoice), customer: { name: invoice.customer_name, email: contact?.email ?? null, phone: contact?.phone ?? null },
      issued: isoDay(invoice.issued_on), due: isoDay(invoice.due_on), reference: invoice.reference_number, terms: invoice.payment_terms, lines: line_items, subtotal: Number(invoice.subtotal), discount: Number(invoice.discount), tax: Number(invoice.tax), total: Number(invoice.total),
      paid: Number(invoice.paid_amount), left: leftOf(invoice), credited: Number(invoice.credited), currency: invoice.currency, payments: payments.map((p) => ({ on: isoDay(p.paid_on), method: p.method, amount: Number(p.amount) })), notes: invoice.notes, qr,
    });
  }
}
