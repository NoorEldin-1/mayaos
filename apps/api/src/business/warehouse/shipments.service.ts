import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { ActionRegistry, refuse } from "../actions/registry";
import { type By, missing } from "../catalog/core";
import { adjust, goodsOf, locked, warnLow } from "../catalog/stock";
import { Events } from "../events";
import { nextNumber } from "../resources";
import { todayAt } from "../support";
import { isoDate, itemsWhere, nameOfItem, needItem } from "./items";

export const SHIPMENT_STATUSES = ["draft", "pending", "in_transit", "arrived", "processing", "completed", "cancelled"] as const;
/** One step at a time, and out of any step that is not the last. */
const NEXT: Record<string, string[]> = {
  draft: ["pending", "cancelled"], pending: ["in_transit", "cancelled"], in_transit: ["arrived", "cancelled"], arrived: ["processing", "cancelled"], processing: ["completed", "cancelled"], completed: [], cancelled: [],
};

export interface ShipmentInput {
  shipment_id?: string | null; type?: "inbound" | "outbound" | null; warehouse_id?: string | null; tracking_number?: string | null; carrier?: string | null; customer_id?: string | null; expected_date?: Date | null; shipping_cost?: number | null; notes?: string | null;
  items?: { item_id?: string | null; sku?: string | null; quantity: number }[] | null;
}

/** Goods on their way in or out. The stock changes once, when a shipment is completed. */
@Injectable()
export class ShipmentsService {
  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly events: Events) {}

  async list(organization_id: string, input: { status?: string | null; type?: string | null; page: number; per_page: number }) {
    const where = { organization_id, ...(input.status ? { status: input.status } : {}), ...(input.type ? { type: input.type } : {}) };
    const [rows, total] = await Promise.all([this.db.shipments.findMany({ where, orderBy: { number: "desc" }, skip: (input.page - 1) * input.per_page, take: input.per_page }), this.db.shipments.count({ where })]);
    const lines = await this.db.shipment_items.findMany({ where: { shipment_id: { in: rows.map((r) => r.id) } }, orderBy: { created_at: "asc" } });
    const [goods, places, people] = await Promise.all([
      lines.length ? itemsWhere(this.db, organization_id, Prisma.sql`x.id IN (${Prisma.join(lines.map((l) => l.inventory_id))})`) : [],
      this.db.warehouses.findMany({ where: { id: { in: rows.flatMap((r) => r.warehouse_id ?? []) } }, select: { id: true, name: true } }), this.db.crm_contacts.findMany({ where: { id: { in: rows.flatMap((r) => r.contact_id ?? []) } }, select: { id: true, name: true } }),
    ]);
    return {
      shipments: rows.map((s) => {
        const own = lines.filter((l) => l.shipment_id === s.id);
        return {
          shipment_id: s.id, number: s.number, type: s.type, status: s.status, next: NEXT[s.status] ?? [], tracking_number: s.tracking_number, carrier: s.carrier, warehouse_id: s.warehouse_id, warehouse: places.find((w) => w.id === s.warehouse_id)?.name ?? null,
          customer_id: s.contact_id, customer: people.find((c) => c.id === s.contact_id)?.name ?? null, items_count: own.length, shipping_cost: Number(s.shipping_cost), expected_date: isoDate(s.expected_on), actual_date: isoDate(s.arrived_on), notes: s.notes,
          items: own.map((l) => {
            const item = goods.find((g) => g.id === l.inventory_id);
            return { item_id: l.inventory_id, sku: item?.sku ?? null, name: item ? nameOfItem(item) : null, quantity: l.quantity, received_quantity: l.received_quantity, status: l.status };
          }),
        };
      }),
      total, page: input.page, per_page: input.per_page,
    };
  }

  async save(who: By, input: ShipmentInput) {
    const org = who.org;
    const old = input.shipment_id ? await this.db.shipments.findFirst({ where: { id: input.shipment_id, organization_id: org } }) : null;
    if (input.shipment_id && !old) throw refuse("SHIPMENT_NOT_FOUND", "This shipment no longer exists.");
    if (old && !NEXT[old.status]?.length) throw refuse("SHIPMENT_CLOSED", "This shipment is finished and can no longer be changed.");
    const type = input.type ?? old?.type;
    if (!type) throw refuse("INVALID_TYPE", "Say whether the shipment comes in or goes out.", { field: "type" });
    if (input.warehouse_id && !(await this.db.warehouses.count({ where: { id: input.warehouse_id, organization_id: org } }))) throw missing("This warehouse no longer exists.");
    if (input.customer_id && !(await this.db.crm_contacts.count({ where: { id: input.customer_id, organization_id: org } }))) throw missing("This customer no longer exists.");
    const data = {
      type, ...(input.warehouse_id === undefined ? {} : { warehouse_id: input.warehouse_id }), ...(input.tracking_number === undefined ? {} : { tracking_number: input.tracking_number }), ...(input.carrier === undefined ? {} : { carrier: input.carrier }),
      ...(input.customer_id === undefined ? {} : { contact_id: input.customer_id }), ...(input.expected_date === undefined ? {} : { expected_on: input.expected_date }), ...(input.shipping_cost == null ? {} : { shipping_cost: input.shipping_cost }), ...(input.notes === undefined ? {} : { notes: input.notes }),
    };
    if (old) {
      const { count } = await this.db.shipments.updateMany({ where: { id: old.id, status: old.status }, data });
      if (!count) throw refuse("SHIPMENT_CLOSED", "This shipment moved on meanwhile. Look again.");
      return { shipment_id: old.id, number: old.number, created: false };
    }
    const made = await this.db.$transaction(async (tx) => {
      const row = await tx.shipments.create({ data: { ...data, organization_id: org, number: await nextNumber(tx, "shipments", org) } });
      for (const line of input.items ?? []) await tx.shipment_items.create({ data: { organization_id: org, shipment_id: row.id, inventory_id: (await needItem(tx, org, line)).id, quantity: line.quantity } });
      return row;
    });
    return { shipment_id: made.id, number: made.number, created: true };
  }

  async move(who: By, id: string | null | undefined, to: string | null | undefined) {
    const org = who.org;
    const [day, books] = await Promise.all([todayAt(this.db, org), this.registry.enabled(org, "finance")]);
    const taken = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM shipments WHERE id = ${id ?? ""} FOR UPDATE`;
      const row = id ? await tx.shipments.findFirst({ where: { id, organization_id: org } }) : null;
      if (!row) throw refuse("SHIPMENT_NOT_FOUND", "This shipment no longer exists.");
      if (!to || !NEXT[row.status]?.includes(to)) throw refuse("INVALID_TRANSITION", "The shipment cannot go to that step from here.", { from: row.status });
      const left: { id: string; variant_id: string; taken: number }[] = [];
      if (to === "completed") {
        const lines = await tx.shipment_items.findMany({ where: { shipment_id: row.id } });
        const stock = await tx.inventory.findMany({ where: { id: { in: lines.map((l) => l.inventory_id) } }, orderBy: { product_id: "asc" } });
        for (const s of stock) {
          const goods = goodsOf(s.product_id, s.variant_id);
          for (const line of lines.filter((l) => l.inventory_id === s.id)) {
            const now = await locked(tx, goods);
            // What an order holds is not for a shipment to take, and only what really left is written.
            const moved = row.type === "inbound" ? line.quantity : Math.min(line.quantity, Math.max(0, now.quantity - now.reserved_quantity));
            if (moved) await adjust(tx, who, goods, row.type === "inbound" ? "stock_in" : "stock_out", moved, `Shipment ${row.tracking_number || `#${row.number}`}`, { reference_type: "shipment", reference_id: row.id }, row.warehouse_id);
            await tx.shipment_items.update({ where: { id: line.id }, data: { received_quantity: moved, status: moved < line.quantity ? "partial" : "received" } });
            if (moved && row.type === "outbound") left.push({ id: s.product_id, variant_id: s.variant_id, taken: moved });
          }
        }
        if (books && Number(row.shipping_cost) > 0) await tx.finance_expenses.create({ data: { organization_id: org, spent_on: day, category: "Shipping", vendor: row.carrier, amount: row.shipping_cost, notes: `Shipment #${row.number}`, reference: `shipment:${row.id}` } });
      }
      await tx.shipments.update({ where: { id: row.id }, data: { status: to, ...(to === "completed" ? { arrived_on: day } : {}) } });
      return left;
    });
    await warnLow(this.db, this.events, org, taken);
    return { shipment_id: id!, shipment_status: to! };
  }
}
