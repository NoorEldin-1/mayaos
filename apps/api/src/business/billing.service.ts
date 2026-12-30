import { Injectable, Logger } from "@nestjs/common";
import type { finance_invoices, finance_recurring, Prisma } from "@prisma/client";
import { ActionRegistry } from "./actions/registry";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse } from "../common/http";
import { LifecycleService } from "./crm/lifecycle.service";
import { OrderDealService } from "./crm/order-deal.service";
import { Events } from "./events";
import { followCase } from "./finance/cases";
import { InvoiceDelivery } from "./finance/delivery.service";
import { followInvoice } from "./orders/bridge";
import type { Doer } from "./orders/present";
import { following, RESOURCES, withinCredit } from "./resources";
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
  reference?: string | null;
}

/** Invoices and what was paid for them. Income is always counted from payments. */
@Injectable()
export class BillingService {
  private readonly log = new Logger("billing");

  constructor(private readonly db: Db, private readonly events: Events, private readonly lifecycle: LifecycleService, private readonly orderDeals: OrderDealService, private readonly delivery: InvoiceDelivery, private readonly registry: ActionRegistry) {}

  /** An invoice made by the system: from a quote, a plan that repeats, or worked hours. */
  async createInvoice(tx: Tx, organizationId: string, input: object, extra: Partial<Prisma.finance_invoicesUncheckedCreateInput> = {}): Promise<finance_invoices> {
    const { schema, before } = RESOURCES.invoices;
    // Only the workspace of the actor is used there.
    const values = await before!(tx, parse(schema, input), null, { org: { id: organizationId } } as Actor);
    return tx.finance_invoices.create({ data: { ...(values as Prisma.finance_invoicesUncheckedCreateInput), ...extra, organization_id: organizationId } });
  }

  /** From an order the bill may still be a draft, and the order writes its own side. From Finance the order follows. */
  async pay(tx: Tx, organizationId: string, invoiceId: string, payment: NewPayment, from: { fromOrder?: boolean; who?: Doer; /** What is too much stays with the customer as credit. */ allowOver?: boolean } = {}): Promise<finance_invoices> {
    const invoice = await this.locked(tx, organizationId, invoiceId);
    if (invoice.status !== "sent" && !(from.fromOrder && invoice.status === "draft")) throw new ApiError(422, "Only a sent invoice takes payments.");
    const left = round2(Number(invoice.total) - Number(invoice.paid_amount));
    const amount = payment.amount ?? left;
    if (amount > left && !from.allowOver) throw invalid({ amount: `Only ${left} is left to pay.` });
    // An invoice of zero is settled by saying so.
    const made = amount > 0 ? await tx.finance_payments.create({ data: { order_id: invoice.order_id, ...payment, amount, invoice_id: invoiceId, organization_id: organizationId, currency: invoice.currency } }) : null;
    if (!made && left > 0) throw invalid({ amount: "Write the amount." });
    const total = Number(invoice.total);
    const given = round2(Number(invoice.paid_amount) + Number(invoice.overpaid) + amount);
    const full = given >= total - 0.01;
    const now = await tx.finance_invoices.update({ where: { id: invoiceId }, data: { paid_amount: Math.min(given, total), overpaid: round2(Math.max(0, given - total)), ...(full ? { status: "paid", paid_on: payment.paid_on, send_failed_at: null } : {}) } });
    await this.credit(tx, invoice, now);
    if (full) {
      await tx.finance_installments.updateMany({ where: { invoice_id: invoiceId, status: "pending" }, data: { status: "paid", payment_id: made?.id ?? null } });
      await tx.finance_plans.updateMany({ where: { invoice_id: invoiceId, status: "active" }, data: { status: "completed" } });
    }
    await followCase(tx, now);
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

  /** Money went back with a credit note: the customer's file and the deal follow, and nothing is announced as paid again. */
  async refunded(invoice: finance_invoices): Promise<void> {
    await this.lifecycle.invoice(invoice);
    await this.orderDeals.paid(invoice);
  }

  /** Takes payments back and opens the invoice again. */
  async unpay(tx: Tx, organizationId: string, invoiceId: string, which: Prisma.finance_paymentsWhereInput = {}, who?: Doer): Promise<finance_invoices> {
    const invoice = await this.locked(tx, organizationId, invoiceId);
    if (Number(invoice.credited)) throw new ApiError(422, "This invoice has a credit note, so its payments stay.");
    const gone = (await tx.finance_payments.findMany({ where: { ...which, invoice_id: invoiceId, organization_id: organizationId }, select: { id: true } })).map((p) => p.id);
    if (which.id && !gone.length) throw new ApiError(404, "Not found.");
    await tx.finance_payments.deleteMany({ where: { id: { in: gone } } });
    const { _sum } = await tx.finance_payments.aggregate({ where: { invoice_id: invoiceId, organization_id: organizationId }, _sum: { amount: true } });
    const now = await tx.finance_invoices.update({ where: { id: invoiceId }, data: { paid_amount: Math.min(Number(_sum.amount ?? 0), Number(invoice.total)), overpaid: round2(Math.max(0, Number(_sum.amount ?? 0) - Number(invoice.total))), paid_on: null, status: invoice.status === "paid" ? "sent" : invoice.status } });
    await this.credit(tx, invoice, now);
    // The parts of a plan these payments settled are waited for again.
    const parts = await tx.finance_installments.findMany({ where: { payment_id: { in: gone } }, select: { plan_id: true } });
    if (parts.length) {
      await tx.finance_installments.updateMany({ where: { payment_id: { in: gone } }, data: { status: "pending", payment_id: null } });
      await tx.finance_plans.updateMany({ where: { id: { in: parts.map((p) => p.plan_id) }, status: "completed" }, data: { status: "active" } });
    }
    await followCase(tx, now);
    await followInvoice(tx, now, who ?? system(organizationId));
    return now;
  }

  /** What was paid beyond the bill belongs to the customer, and leaves them again when the payment is taken back. */
  private async credit(tx: Tx, before: finance_invoices, now: finance_invoices): Promise<void> {
    const moved = round2(Number(now.overpaid) - Number(before.overpaid));
    if (moved && now.contact_id) await tx.crm_contacts.updateMany({ where: { id: now.contact_id, organization_id: now.organization_id }, data: { credit_balance: { increment: moved } } });
  }

  /** Makes every repeating invoice and expense that is due. Several missed dates are caught up, each once. */
  async runRecurring(): Promise<void> {
    const where = { active: true, next_on: { lte: today() } };
    // Asked first, or the closed workspaces would fill the round and nobody else would have a turn.
    const open: string[] = [];
    for (const { organization_id: org } of await this.db.finance_recurring.findMany({ where, distinct: ["organization_id"], select: { organization_id: true } })) if (await this.registry.enabled(org, "finance")) open.push(org);
    const rows = await this.db.finance_recurring.findMany({ where: { ...where, organization_id: { in: open } }, orderBy: { next_on: "asc" }, take: 500 });
    for (const row of rows) {
      let date: Date | null = row.next_on;
      for (let i = 0; date && date <= today() && i < 12; i++) {
        const next = following(date, row.every, row.anchor_day);
        const over = Boolean(row.ends_on && next > row.ends_on);
        try {
          await this.make(row, date, next, over);
        } catch (e) {
          // Its date does not move, so the turn is tried again and never lost without a word.
          this.log.error(`recurring ${row.id}: ${(e as Error).message}`);
          const why = (e as Error).message;
          const { count } = await this.db.finance_recurring.updateMany({ where: { id: row.id, OR: [{ last_error: null }, { last_error: { not: why } }] }, data: { last_error: why } });
          if (count) await this.events.tellAdmins(row.organization_id, "invoice_recurring_failed", `"${row.title}" could not be made: ${why}`, "/finance#recurring");
          break;
        }
        date = over ? null : next;
      }
    }
  }

  private async make(row: finance_recurring, date: Date, next: Date, over: boolean): Promise<void> {
    const own = { organization_id: row.organization_id };
    const invoice = await this.db.$transaction(async (tx) => {
      const { count } = await tx.finance_recurring.updateMany({ where: { id: row.id, active: true, next_on: date }, data: { next_on: next, last_on: date, active: !over, last_error: null } });
      if (!count) return null;
      if (row.kind === "expense") {
        await tx.finance_expenses.createMany({ data: [{ ...own, spent_on: date, category: row.category!, vendor: row.vendor, amount: row.amount, notes: row.title, reference: `recurring:${row.id}:${isoDay(date)}` }], skipDuplicates: true });
        return null;
      }
      const contact = row.contact_id ? await tx.crm_contacts.count({ where: { ...own, id: row.contact_id } }) : 0;
      const made = await this.createInvoice(
        tx, row.organization_id,
        { contact_id: contact ? row.contact_id : null, customer_name: row.customer_name, items: row.items, ...(row.region ? { region: row.region } : { tax_rate: Number(row.tax_rate) }), issued_on: isoDay(date), due_on: isoDay(addDays(date, 14)), notes: row.title },
        { recurring_id: row.id },
      );
      if (contact) await withinCredit(tx, row.organization_id, made.contact_id!, Number(made.total), made.currency);
      return made;
    });
    if (!invoice) return;
    // After it is saved: a message that fails must never make a second invoice.
    if (row.send) await this.delivery.auto(row.organization_id, invoice.id);
    await this.events.tellAdmins(row.organization_id, "invoice_recurring", `Invoice #${invoice.number} for ${invoice.customer_name} is ready`, "/finance#invoices");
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
      if (!(await this.registry.enabled(organization_id, "finance"))) continue;
      for (const b of await this.budgets(organization_id)) {
        if (b.spent <= b.amount || b.alerted_month === month) continue;
        await this.db.finance_budgets.update({ where: { id: b.id }, data: { alerted_month: month } });
        const { currency } = await settingsOf(this.db, organization_id);
        await this.events.tellAdmins(organization_id, "budget_over", `${b.category} is over its budget this month: ${b.spent} of ${b.amount} ${currency}`, "/finance#budgets");
      }
    }
  }

  async locked(tx: Tx, organizationId: string, id: string): Promise<finance_invoices> {
    await tx.$queryRaw`SELECT id FROM finance_invoices WHERE id = ${id} FOR UPDATE`;
    return found(await tx.finance_invoices.findFirst({ where: { id, organization_id: organizationId } }), "Invoice not found.");
  }
}
