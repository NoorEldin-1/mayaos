import { Injectable, Logger } from "@nestjs/common";
import type { finance_invoices, finance_recurring, Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse } from "../common/http";
import { LifecycleService } from "./crm/lifecycle.service";
import { OrderDealService } from "./crm/order-deal.service";
import { Events } from "./events";
import { followInvoice } from "./orders/bridge";
import type { Doer } from "./orders/present";
import { following, RESOURCES } from "./resources";
import { Actor, addDays, isoDay, monthOf, round2, settingsOf, today } from "./support";

type Tx = Prisma.TransactionClient;
const system = (org: string): Doer => ({ org, id: null, name: "System", role: null });
export interface NewPayment {
  /** All that is left, when it is not given. */
  amount?: number;
  paid_on: Date;
  method: string;
  note?: string | null;
  bank_id?: string;
  order_id?: string;
}

/** Invoices and what was paid for them. Income is always counted from payments. */
@Injectable()
export class BillingService {
  private readonly log = new Logger("billing");

  constructor(private readonly db: Db, private readonly events: Events, private readonly lifecycle: LifecycleService, private readonly orderDeals: OrderDealService) {}

  /** An invoice made by the system: from a quote, a plan that repeats, or worked hours. */
  async createInvoice(tx: Tx, organizationId: string, input: object, extra: Partial<Prisma.finance_invoicesUncheckedCreateInput> = {}): Promise<finance_invoices> {
    const { schema, before } = RESOURCES.invoices;
    // Only the workspace of the actor is used there.
    const values = await before!(tx, parse(schema, input), null, { org: { id: organizationId } } as Actor);
    return tx.finance_invoices.create({ data: { ...(values as Prisma.finance_invoicesUncheckedCreateInput), ...extra, organization_id: organizationId } });
  }

  /** From an order the bill may still be a draft, and the order writes its own side. From Finance the order follows. */
  async pay(tx: Tx, organizationId: string, invoiceId: string, payment: NewPayment, from: { fromOrder?: boolean; who?: Doer } = {}): Promise<finance_invoices> {
    const invoice = await this.locked(tx, organizationId, invoiceId);
    if (invoice.status !== "sent" && !(from.fromOrder && invoice.status === "draft")) throw new ApiError(422, "Only a sent invoice takes payments.");
    const left = round2(Number(invoice.total) - Number(invoice.paid_amount));
    const amount = payment.amount ?? left;
    if (amount > left) throw invalid({ amount: `Only ${left} is left to pay.` });
    // An invoice of zero is settled by saying so.
    if (amount > 0) await tx.finance_payments.create({ data: { order_id: invoice.order_id, ...payment, amount, invoice_id: invoiceId, organization_id: organizationId, currency: invoice.currency } });
    else if (left > 0) throw invalid({ amount: "Write the amount." });
    const paid = round2(Number(invoice.paid_amount) + amount);
    const full = paid >= Number(invoice.total);
    const now = await tx.finance_invoices.update({ where: { id: invoiceId }, data: { paid_amount: paid, ...(full ? { status: "paid", paid_on: payment.paid_on } : {}) } });
    if (!from.fromOrder) await followInvoice(tx, now, from.who ?? system(organizationId));
    return now;
  }

  /** After a payment is saved or taken back: the customer's file follows, and a full payment is announced. */
  async told(invoice: finance_invoices): Promise<void> {
    await this.lifecycle.invoice(invoice);
    await this.orderDeals.paid(invoice);
    if (invoice.status === "paid") await this.events.emit(invoice.organization_id, "invoice.paid", { invoice_id: invoice.id, contact_id: invoice.contact_id, name: invoice.customer_name, title: `#${invoice.number}`, amount: Number(invoice.total) });
    const order = invoice.status === "paid" && invoice.order_id ? await this.db.orders.findFirst({ where: { id: invoice.order_id, invoice_id: invoice.id, payment_status: "paid" } }) : null;
    if (order) await this.events.emit(order.organization_id, "order.paid", { order_id: order.id, contact_id: order.contact_id, title: order.order_number, name: order.customer_name, amount: Number(order.total), email: order.customer_email, phone: order.customer_phone });
  }

  /** Takes payments back and opens the invoice again. */
  async unpay(tx: Tx, organizationId: string, invoiceId: string, which: Prisma.finance_paymentsWhereInput = {}, who?: Doer): Promise<finance_invoices> {
    const invoice = await this.locked(tx, organizationId, invoiceId);
    const { count } = await tx.finance_payments.deleteMany({ where: { ...which, invoice_id: invoiceId, organization_id: organizationId } });
    if (which.id && !count) throw new ApiError(404, "Not found.");
    const { _sum } = await tx.finance_payments.aggregate({ where: { invoice_id: invoiceId, organization_id: organizationId }, _sum: { amount: true } });
    const now = await tx.finance_invoices.update({ where: { id: invoiceId }, data: { paid_amount: _sum.amount ?? 0, paid_on: null, status: invoice.status === "paid" ? "sent" : invoice.status } });
    await followInvoice(tx, now, who ?? system(organizationId));
    return now;
  }

  /** Makes every repeating invoice and expense that is due. Several missed dates are caught up, each once. */
  async runRecurring(): Promise<void> {
    const rows = await this.db.finance_recurring.findMany({ where: { active: true, next_on: { lte: today() } }, take: 500 });
    for (const row of rows) {
      let date: Date | null = row.next_on;
      for (let i = 0; date && date <= today() && i < 12; i++) {
        const next = following(date, row.every, row.anchor_day);
        const over = Boolean(row.ends_on && next > row.ends_on);
        try {
          await this.make(row, date, next, over);
        } catch (e) {
          this.log.error(`recurring ${row.id}: ${(e as Error).message}`);
          break;
        }
        date = over ? null : next;
      }
    }
  }

  private async make(row: finance_recurring, date: Date, next: Date, over: boolean): Promise<void> {
    const own = { organization_id: row.organization_id };
    const invoice = await this.db.$transaction(async (tx) => {
      const { count } = await tx.finance_recurring.updateMany({ where: { id: row.id, active: true, next_on: date }, data: { next_on: next, last_on: date, active: !over } });
      if (!count) return null;
      if (row.kind === "expense") {
        await tx.finance_expenses.createMany({ data: [{ ...own, spent_on: date, category: row.category!, vendor: row.vendor, amount: row.amount, notes: row.title, reference: `recurring:${row.id}:${isoDay(date)}` }], skipDuplicates: true });
        return null;
      }
      const contact = row.contact_id ? await tx.crm_contacts.count({ where: { ...own, id: row.contact_id } }) : 0;
      return this.createInvoice(
        tx, row.organization_id,
        { contact_id: contact ? row.contact_id : null, customer_name: row.customer_name, items: row.items, tax_rate: Number(row.tax_rate), issued_on: isoDay(date), due_on: isoDay(addDays(date, 14)), notes: row.title },
        { recurring_id: row.id, status: row.send ? "sent" : "draft" },
      );
    });
    if (invoice) await this.events.tellAdmins(row.organization_id, "invoice_recurring", `Invoice #${invoice.number} for ${invoice.customer_name} is ready`, "/finance#invoices");
  }

  /** What each budget has left this month. Categories match whatever their capitals. */
  async budgets(organizationId: string) {
    const month = monthOf(new Date());
    const [budgets, expenses] = await Promise.all([
      this.db.finance_budgets.findMany({ where: { organization_id: organizationId }, orderBy: { category: "asc" } }),
      this.db.finance_expenses.findMany({ where: { organization_id: organizationId, spent_on: { gte: new Date(`${month}-01T00:00:00.000Z`), lte: addDays(today(), 31) } }, select: { category: true, amount: true, spent_on: true } }),
    ]);
    return budgets.map((b) => {
      const spent = round2(expenses.filter((e) => monthOf(e.spent_on) === month && e.category.toLowerCase() === b.category.toLowerCase()).reduce((s, e) => s + Number(e.amount), 0));
      return { ...b, amount: Number(b.amount), spent, percent: Math.round((spent / Number(b.amount)) * 100) };
    });
  }

  async alertBudgets(): Promise<void> {
    const month = monthOf(new Date());
    const waiting = await this.db.finance_budgets.findMany({ where: { OR: [{ alerted_month: null }, { alerted_month: { not: month } }] }, select: { organization_id: true }, distinct: ["organization_id"] });
    for (const { organization_id } of waiting) {
      for (const b of await this.budgets(organization_id)) {
        if (b.spent <= b.amount || b.alerted_month === month) continue;
        await this.db.finance_budgets.update({ where: { id: b.id }, data: { alerted_month: month } });
        const { currency } = await settingsOf(this.db, organization_id);
        await this.events.tellAdmins(organization_id, "budget_over", `${b.category} is over its budget this month: ${b.spent} of ${b.amount} ${currency}`, "/finance#budgets");
      }
    }
  }

  private async locked(tx: Tx, organizationId: string, id: string): Promise<finance_invoices> {
    await tx.$queryRaw`SELECT id FROM finance_invoices WHERE id = ${id} FOR UPDATE`;
    return found(await tx.finance_invoices.findFirst({ where: { id, organization_id: organizationId } }), "Invoice not found.");
  }
}
