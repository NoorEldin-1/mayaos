import type { order_assignments, order_events, order_lines, order_parcels, orders } from "@prisma/client";
import type { Db } from "../../common/db";
import type { ActionRegistry } from "../actions/registry";
import type { By, Tx } from "../catalog/core";
import { cut } from "../../common/http";
import { CANCELLED, LOCKED, nextOf, stageFor } from "./status";

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Four things and how many more. An add-on says something about a thing, it is not one more thing. */
function contents(lines: order_lines[]): string {
  const hosts = lines.filter((l) => !l.parent_line_id);
  const said = hosts.slice(0, 4).map((l) => `${l.qty}× ${l.name}`).join(", ");
  return hosts.length > 4 ? `${said} +${hosts.length - 4}` : said;
}

/** The row of a list. The lines stay on the server, so what is in the order is said in words. */
export function summary(order: orders, lines: order_lines[]) {
  const next = nextOf(order);
  return {
    id: order.id, orderNumber: order.order_number, kind: order.kind, status: order.status, paymentStatus: order.payment_status, customerName: order.customer_name, contents: contents(lines),
    itemCount: lines.filter((l) => !l.parent_line_id).reduce((s, l) => s + l.qty, 0), total: Number(order.total), currency: order.currency, placedAt: order.placed_at, source: order.source,
    nextStatus: next, nextStage: next && stageFor(order.status, next),
  };
}

const presentParcel = (p: order_parcels) => ({ id: p.id, parcelNo: p.parcel_no, packedAt: p.packed_at, shippedAt: p.shipped_at, token: p.token });
const presentHolder = (a: order_assignments) => ({ stage: a.stage, holderId: a.user_id, holderName: a.user_name, claimedAt: a.claimed_at });
const presentEvent = (e: order_events) => ({ id: e.id, entryType: e.entry_type, fromStatus: e.from_status, toStatus: e.to_status, via: e.via, userName: e.user_name, role: e.role, note: e.note, createdAt: e.created_at });

export async function presentOrder(db: Db, registry: ActionRegistry, org: string, id: string) {
  const own = { organization_id: org };
  const order = await db.orders.findFirstOrThrow({ where: { ...own, id } });
  const [lines, parcels, holders, events, contact, invoice, finance, chat] = await Promise.all([
    db.order_lines.findMany({ where: { order_id: id }, orderBy: [{ sort_order: "asc" }, { id: "asc" }] }), db.order_parcels.findMany({ where: { order_id: id, live: 1 }, orderBy: { parcel_no: "asc" } }),
    db.order_assignments.findMany({ where: { order_id: id, live: 1 } }), db.order_events.findMany({ where: { order_id: id }, orderBy: { seq: "desc" }, take: 500 }),
    order.contact_id ? db.crm_contacts.findFirst({ where: { ...own, id: order.contact_id }, select: { id: true, lifecycle: true, lead_number: true } }) : null,
    order.invoice_id ? db.finance_invoices.findFirst({ where: { ...own, id: order.invoice_id }, select: { id: true, number: true, status: true } }) : null, registry.enabled(org, "finance"),
    order.source === "chat" ? db.chat_order_drafts.findFirst({ where: { ...own, order_id: id }, select: { conversation_id: true } }) : null,
  ]);
  const ids = (key: "warehouse_id" | "bin_id" | "assigned_to") => lines.flatMap((l) => l[key] ?? []);
  const [warehouses, bins, people] = await Promise.all([
    db.warehouses.findMany({ where: { ...own, id: { in: ids("warehouse_id") } }, select: { id: true, code: true, name: true } }), db.warehouse_bins.findMany({ where: { ...own, id: { in: ids("bin_id") } }, select: { id: true, code: true } }),
    db.users.findMany({ where: { id: { in: ids("assigned_to") } }, select: { id: true, name: true } }),
  ]);
  const live = invoice && invoice.status !== "void";
  return {
    ...summary(order, lines), customerId: contact?.id ?? null, customerEmail: order.customer_email, customerPhone: order.customer_phone, customerAddress: order.customer_address,
    totals: { currency: order.currency, subtotal: Number(order.subtotal), discount: Number(order.discount), tax: Number(order.tax), total: Number(order.total), amountPaid: Number(order.amount_paid) },
    taxRate: num(order.tax_rate), paymentMethod: order.payment_method, linesLocked: LOCKED.includes(order.status) || Boolean(live), notes: order.notes, warehouseId: order.warehouse_id, conversationId: chat?.conversation_id ?? null, parcelCount: order.parcel_count,
    lines: lines.map((l) => ({
      id: l.id, refType: l.item_type, refId: l.item_type === "addition" ? l.addition_id : l.item_type === "variant" ? l.variant_id : l.product_id, productId: l.product_id, parentLineId: l.parent_line_id, additionId: l.addition_id, captureText: l.capture_text,
      additionScales: l.addition_scales, sku: l.sku, name: l.name, lineKind: l.line_kind, qty: l.qty, unitPrice: Number(l.unit_price), discount: Number(l.discount), taxRate: Number(l.tax_rate), net: Number(l.net), tax: Number(l.tax), gross: Number(l.gross),
      warehouseCode: warehouses.find((w) => w.id === l.warehouse_id)?.code ?? null, bin: bins.find((b) => b.id === l.bin_id)?.code ?? null, qtyReserved: l.qty_reserved, qtyShipped: l.qty_shipped,
      jobStatus: l.job_status, assigneeId: l.assigned_to, assigneeName: people.find((p) => p.id === l.assigned_to)?.name ?? null, scheduledAt: l.scheduled_at, durationMin: l.duration_min,
    })),
    parcels: parcels.map(presentParcel), assignments: holders.map(presentHolder), events: events.map(presentEvent),
    crm: contact && { customerId: contact.id, lifecycle: contact.lifecycle, leadNumber: contact.lead_number, dealId: order.deal_id },
    invoiceId: invoice?.id ?? null, invoiceNumber: invoice ? `#${invoice.number}` : null, invoiceStatus: invoice?.status ?? null, invoiceable: order.status !== CANCELLED && !live && finance,
    cancelReason: order.cancel_reason, deliveredAt: order.delivered_at, completedAt: order.completed_at, cancelledAt: order.cancelled_at, createdAt: order.created_at, updatedAt: order.updated_at,
  };
}

export interface Doer extends By { role: string | null }
/** One line of the history of an order. */
export async function log(tx: Tx, who: Doer, order: string, entry: { entry_type: string; via: string; from_status?: string; to_status?: string; note?: string | null }): Promise<void> {
  await tx.order_events.create({ data: { ...entry, note: entry.note ? cut(entry.note, 500) : null, organization_id: who.org, order_id: order, user_id: who.id, user_name: who.name, role: who.role } });
}
