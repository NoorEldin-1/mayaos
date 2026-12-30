import type { collection_cases, collection_logs, finance_invoices, Prisma } from "@prisma/client";
import type { Tx } from "../catalog/core";
import { daysLate, leftOf } from "./state";

/** Nothing more is asked for on these. */
export const CLOSED = ["paid", "closed", "written_off"];
export const CASE_STATUSES = ["pending", "reminder_sent", "follow_up", "overdue", "escalated", "legal", "disputed", "paid", "closed", "written_off"] as const;

export const note = (tx: Tx, about: Pick<collection_cases, "id" | "organization_id" | "invoice_id">, action: string, more: Partial<Prisma.collection_logsUncheckedCreateInput> = {}): Promise<collection_logs> =>
  tx.collection_logs.create({ data: { organization_id: about.organization_id, case_id: about.id, invoice_id: about.invoice_id, action, ...more } });

/** One case for each late invoice. One that was closed and is late again is opened again. */
export async function openCase(tx: Tx, invoice: finance_invoices, today: Date): Promise<void> {
  const now = { days_overdue: daysLate(invoice.due_on, today), outstanding_amount: leftOf(invoice) };
  const { count } = await tx.collection_cases.createMany({ data: [{ organization_id: invoice.organization_id, contact_id: invoice.contact_id, invoice_id: invoice.id, ...now }], skipDuplicates: true });
  if (count) return;
  await tx.collection_cases.updateMany({ where: { invoice_id: invoice.id }, data: now });
  await tx.collection_cases.updateMany({ where: { invoice_id: invoice.id, case_status: { in: ["paid", "closed"] } }, data: { case_status: "pending" } });
}

/** Money moved on the invoice: its case says what is left, closes with the last payment, and opens again when one is taken back. */
export async function followCase(tx: Tx, invoice: finance_invoices): Promise<void> {
  const row = await tx.collection_cases.findUnique({ where: { invoice_id: invoice.id } });
  if (!row) return;
  const left = leftOf(invoice);
  if (invoice.status === "paid") {
    if (row.case_status === "paid" || row.case_status === "closed") return;
    await tx.collection_cases.update({ where: { id: row.id }, data: { case_status: "paid", outstanding_amount: 0, ...(row.promise_status ? { promise_status: row.promise_status === "active" ? "kept" : row.promise_status } : {}) } });
    await tx.collection_promises.updateMany({ where: { case_id: row.id, status: "open" }, data: { status: "kept" } });
    await tx.collection_settlements.updateMany({ where: { case_id: row.id, status: "active" }, data: { status: "withdrawn" } });
    await note(tx, row, "payment_received");
    return;
  }
  await tx.collection_cases.update({ where: { id: row.id }, data: { outstanding_amount: left, ...(row.case_status === "paid" ? { case_status: "pending" } : {}) } });
}

/** The invoice was cancelled, so nobody owes it. */
export async function dropCase(tx: Tx, invoiceId: string): Promise<void> {
  await tx.collection_cases.updateMany({ where: { invoice_id: invoiceId, case_status: { notIn: ["paid", "closed"] } }, data: { case_status: "closed" } });
  await tx.finance_plans.updateMany({ where: { invoice_id: invoiceId, status: "active" }, data: { status: "cancelled" } });
}
