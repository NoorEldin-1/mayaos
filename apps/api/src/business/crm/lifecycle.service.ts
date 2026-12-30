import { Injectable, Logger } from "@nestjs/common";
import type { finance_invoices, orders } from "@prisma/client";
import { Db } from "../../common/db";
import { Events } from "../events";
import { settingsOf } from "../support";

/** A lead somebody already decided about is left as it is. */
export const DECIDED = ["converted", "won", "lost"];

/** When a prospect becomes a customer: with the first payment in full, and never back again by itself. */
@Injectable()
export class LifecycleService {
  private readonly log = new Logger("lifecycle");

  constructor(private readonly db: Db, private readonly events: Events) {}

  /** Runs after the payment is saved, and never throws: a label in the CRM must not undo real money. */
  async invoice(invoice: finance_invoices): Promise<void> {
    if (!invoice.contact_id) return;
    try {
      await this.recount(invoice.organization_id, invoice.contact_id);
      if (invoice.status === "paid") await this.promote(invoice.organization_id, invoice.contact_id, invoice.paid_on ?? new Date(), "Became a customer on first settled payment");
    } catch (e) {
      this.log.error(`invoice ${invoice.id}: ${(e as Error).message}`);
    }
  }

  /** The same for an order paid without a bill. */
  async order(order: orders): Promise<void> {
    if (!order.contact_id) return;
    try {
      await this.recount(order.organization_id, order.contact_id);
      if (order.payment_status === "paid" && order.status !== "cancelled") await this.promote(order.organization_id, order.contact_id, order.placed_at, "Became a customer on first settled payment");
    } catch (e) {
      this.log.error(`order ${order.id}: ${(e as Error).message}`);
    }
  }

  /** What they paid, added up again from the payments each time, so nothing is ever counted twice. */
  async recount(organizationId: string, contactId: string): Promise<void> {
    const { currency } = await settingsOf(this.db, organizationId);
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm_contacts WHERE id = ${contactId} FOR UPDATE`;
      await tx.$executeRaw`
        UPDATE crm_contacts SET total_spend = COALESCE((
          SELECT sum(p.amount) FROM finance_payments p LEFT JOIN finance_invoices i ON i.id = p.invoice_id LEFT JOIN orders o ON o.id = p.order_id AND p.invoice_id IS NULL
          WHERE p.organization_id = ${organizationId} AND COALESCE(i.contact_id, o.contact_id) = ${contactId} AND p.currency = ${currency}), 0) - COALESCE((
          SELECT sum(c.amount) FROM finance_credit_notes c JOIN finance_invoices i ON i.id = c.invoice_id WHERE c.organization_id = ${organizationId} AND i.contact_id = ${contactId} AND c.currency = ${currency}), 0),
          avg_days_to_pay = (SELECT round(avg(GREATEST(0, i.paid_on - i.issued_on)), 2) FROM finance_invoices i WHERE i.organization_id = ${organizationId} AND i.contact_id = ${contactId} AND i.status = 'paid' AND i.paid_on IS NOT NULL)
        WHERE id = ${contactId} AND organization_id = ${organizationId}`;
    });
  }

  /** Prospect to customer, once. The date of the first time stays whatever comes after. */
  async promote(organizationId: string, contactId: string, at: Date, why: string): Promise<void> {
    const own = { id: contactId, organization_id: organizationId };
    const { count } = await this.db.crm_contacts.updateMany({ where: { ...own, lifecycle: "prospect" }, data: { lifecycle: "customer", became_customer_at: at } });
    if (!count) return;
    await this.convertLead(organizationId, contactId, why);
    const c = await this.db.crm_contacts.findUnique({ where: { id: contactId } });
    if (c) await this.events.emit(organizationId, "customer.converted", { contact_id: c.id, conversation_id: c.conversation_id, name: c.name, email: c.email, phone: c.phone, amount: Number(c.total_spend) });
  }

  /** Closes the lead that led here, once. */
  private async convertLead(organizationId: string, contactId: string, content: string): Promise<void> {
    const { count } = await this.db.crm_contacts.updateMany({ where: { id: contactId, organization_id: organizationId, lead_status: { notIn: DECIDED } }, data: { lead_status: "converted" } });
    if (count) await this.db.crm_activities.create({ data: { organization_id: organizationId, contact_id: contactId, kind: "converted", content } });
  }
}
