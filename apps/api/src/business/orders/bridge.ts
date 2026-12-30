import type { finance_invoices, orders, Prisma } from "@prisma/client";
import type { Db } from "../../common/db";
import { cut } from "../../common/http";
import type { Tx } from "../catalog/core";
import { dropCase } from "../finance/cases";
import { nextNumber } from "../resources";
import { addDays, round2, todayAt } from "../support";
import { type Doer, log } from "./present";
import { linesOf } from "./plan";

const DUE_IN_DAYS = 14;
const VOID = "void";
/** Somebody else's word for it: the payments of Finance know fewer ways to pay. */
const WAYS: Record<string, string> = { cash: "cash", cod: "cash", card: "card", bank_transfer: "bank" };
export const wayOf = (method: string | null | undefined): string => WAYS[method ?? ""] ?? "other";

/** The bill of the order that still stands. A void one stays linked, and a new one may take its place. */
export async function liveInvoice(tx: Tx, order: orders): Promise<finance_invoices | null> {
  return order.invoice_id ? tx.finance_invoices.findFirst({ where: { id: order.invoice_id, organization_id: order.organization_id, status: { not: VOID } } }) : null;
}

/** Always the invoice before the order, everywhere, or a payment in Finance and one here would wait for each other. */
export async function lockWithInvoice(tx: Tx, org: string, id: string | null | undefined): Promise<void> {
  const row = id ? await tx.orders.findFirst({ where: { id, organization_id: org }, select: { invoice_id: true } }) : null;
  if (row?.invoice_id) await tx.$queryRaw`SELECT id FROM finance_invoices WHERE id = ${row.invoice_id} FOR UPDATE`;
}

/**
 * The bill of a sale that was already made. Every figure is copied and nothing is worked out again, so the two can never
 * differ. What was paid before is not taken twice: the same payments now belong to the invoice.
 */
export async function invoiceOrder(tx: Tx, order: orders): Promise<finance_invoices> {
  const org = order.organization_id;
  const lines = await linesOf(tx, order.id);
  const total = Number(order.total);
  const paid = Math.min(Number(order.amount_paid), total);
  const covered = total > 0 && paid >= total - 0.01;
  const today = await todayAt(tx as unknown as Db, org);
  const last = await tx.finance_payments.findFirst({ where: { order_id: order.id, amount: { gt: 0 } }, orderBy: { paid_on: "desc" } });
  const rate = order.tax_rate ?? lines.find((l) => Number(l.tax_rate) > 0)?.tax_rate ?? 0;
  const items = lines.map((l) => ({
    description: cut(`${l.parent_line_id ? "↳ " : ""}${l.name}${l.sku ? ` [${l.sku}]` : ""}${l.capture_text ? ` — “${l.capture_text}”` : ""}`, 255),
    quantity: l.qty, unit_price: Number(l.unit_price), ...(Number(l.discount) ? { discount: Number(l.discount) } : {}),
  }));
  const invoice = await tx.finance_invoices.create({
    data: {
      organization_id: org, number: await nextNumber(tx, "finance_invoices", org), contact_id: order.contact_id, customer_name: order.customer_name, items: items as Prisma.InputJsonArray, subtotal: order.subtotal, tax_rate: rate, tax: order.tax, total: order.total,
      currency: order.currency, status: covered ? "paid" : "draft", paid_amount: paid, paid_on: covered ? last?.paid_on ?? today : null, issued_on: today, due_on: addDays(today, DUE_IN_DAYS), order_id: order.id, reference_number: order.order_number, deal_id: order.deal_id,
    },
  });
  await tx.finance_payments.updateMany({ where: { order_id: order.id, invoice_id: null }, data: { invoice_id: invoice.id } });
  await tx.orders.update({ where: { id: order.id }, data: { invoice_id: invoice.id } });
  return invoice;
}

/** Money moved on the invoice, in Finance: the order says the same. */
export async function followInvoice(tx: Tx, invoice: finance_invoices, who: Doer): Promise<void> {
  if (!invoice.order_id) return;
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${invoice.order_id} FOR UPDATE`;
  const order = await tx.orders.findFirst({ where: { id: invoice.order_id, organization_id: invoice.organization_id } });
  if (!order || order.invoice_id !== invoice.id) return;
  const total = Number(order.total);
  const amount = round2(Math.min(Number(invoice.paid_amount), total));
  const status = invoice.status === "paid" || (total > 0 && amount >= total - 0.01) ? "paid" : amount > 0 ? "partial" : ["paid", "partial"].includes(order.payment_status) ? "unpaid" : order.payment_status;
  if (status === order.payment_status && amount === Number(order.amount_paid)) return;
  await tx.orders.update({ where: { id: order.id }, data: { payment_status: status, amount_paid: amount } });
  await log(tx, who, order.id, { entry_type: "payment", via: "system", note: `${order.payment_status} → ${status} · #${invoice.number}` });
}

/** All the money of the bill went back: so did that of the order. A part of it has no word on the order, which stays as it is. */
export async function refundOrder(tx: Tx, invoice: finance_invoices, who: Doer): Promise<void> {
  if (!invoice.order_id) return;
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${invoice.order_id} FOR UPDATE`;
  const order = await tx.orders.findFirst({ where: { id: invoice.order_id, organization_id: invoice.organization_id, invoice_id: invoice.id } });
  if (!order || order.payment_status === "refunded") return;
  await tx.orders.update({ where: { id: order.id }, data: { payment_status: "refunded", amount_paid: 0 } });
  await log(tx, who, order.id, { entry_type: "payment", via: "system", note: `${order.payment_status} → refunded · #${invoice.number} credit note` });
}

/** The order hears that its bill was cancelled in Finance, and can be billed again. */
export async function invoiceVoided(tx: Tx, invoice: Pick<finance_invoices, "id" | "number" | "order_id" | "organization_id">, who: Doer): Promise<void> {
  const order = invoice.order_id ? await tx.orders.findFirst({ where: { id: invoice.order_id, organization_id: invoice.organization_id, invoice_id: invoice.id } }) : null;
  if (order) await log(tx, who, order.id, { entry_type: "invoice", via: "system", note: `Invoice #${invoice.number} cancelled` });
}

/** What becomes of the bill of an order that is cancelled. One that holds money is never thrown away here. */
export async function voidWithOrder(tx: Tx, order: orders, mayVoidSent: boolean, who: Doer): Promise<void> {
  const invoice = await liveInvoice(tx, order);
  if (!invoice) return;
  const said = (note: string) => log(tx, who, order.id, { entry_type: "invoice", via: "system", note: `Invoice #${invoice.number} ${note}` });
  if (!["draft", "sent"].includes(invoice.status) || Number(invoice.paid_amount) > 0) return said("kept — it holds a payment; refund it with a credit note in Finance");
  if (invoice.status === "sent" && !mayVoidSent) return said("kept — it was issued; cancel it in Finance");
  await tx.finance_invoices.update({ where: { id: invoice.id }, data: { status: VOID } });
  await dropCase(tx, invoice.id);
  await said("cancelled with the order");
}
