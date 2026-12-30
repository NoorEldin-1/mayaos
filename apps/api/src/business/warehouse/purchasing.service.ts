import { Injectable } from "@nestjs/common";
import type { Prisma, purchase_orders } from "@prisma/client";
import { Db } from "../../common/db";
import { ApiError, found, invalid } from "../../common/http";
import { ActionRegistry, refuse } from "../actions/registry";
import type { By } from "../catalog/core";
import { goodsKey, warehouseOf } from "../catalog/stock";
import { Events } from "../events";
import { round2, todayAt } from "../support";

export interface PurchaseLine { product_id: string; variant_id?: string | null; sku?: string | null; name: string; quantity: number; cost: number; received: number }
export const linesOf = (row: Pick<purchase_orders, "items">): PurchaseLine[] => row.items as unknown as PurchaseLine[];
/** Not refused and not finished: what is on them is not suggested again. */
export const OPEN = ["draft", "ai_suggested", "approved", "ordered"];
export const PURCHASE_STATUSES = ["draft", "ai_suggested", "approved", "ordered", "received", "cancelled"] as const;
const STEPS: Record<string, { from: string[]; to: string }> = {
  approve: { from: ["draft", "ai_suggested"], to: "approved" }, reject: { from: OPEN, to: "cancelled" }, mark_ordered: { from: ["approved"], to: "ordered" }, mark_received: { from: ["ordered"], to: "received" },
};

/** What is bought from suppliers, from the first idea until it lies on the shelf. */
@Injectable()
export class PurchasingService {
  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly events: Events) {}

  async list(organization_id: string, input: { status?: string | null; page: number; per_page: number }) {
    const where = { organization_id, ...(input.status ? { status: input.status } : {}) };
    const [rows, total] = await Promise.all([this.db.purchase_orders.findMany({ where, orderBy: { number: "desc" }, skip: (input.page - 1) * input.per_page, take: input.per_page }), this.db.purchase_orders.count({ where })]);
    const suppliers = await this.db.suppliers.findMany({ where: { id: { in: rows.flatMap((r) => r.supplier_id ?? []) }, organization_id }, select: { id: true, name: true } });
    return {
      purchase_orders: rows.map((p) => ({
        po_id: p.id, number: p.number, status: p.status, supplier_name: suppliers.find((s) => s.id === p.supplier_id)?.name ?? null, urgency: p.urgency, total_cost: Number(p.total), items_count: linesOf(p).length, created_by: p.created_by,
        reasoning: p.reasoning, expected_delivery: p.expected_on?.toISOString().slice(0, 10) ?? null,
      })),
      total, page: input.page, per_page: input.per_page,
    };
  }

  async act(who: By, id: string | null | undefined, action: string | null | undefined) {
    const row = id ? await this.db.purchase_orders.findFirst({ where: { id, organization_id: who.org } }) : null;
    if (!row) throw refuse("PO_NOT_FOUND", "This purchase no longer exists.");
    const step = action && Object.hasOwn(STEPS, action) ? STEPS[action] : null;
    if (!step) throw refuse("INVALID_ACTION", "This cannot be done with a purchase.");
    const wrongTurn = (from: string) => refuse("INVALID_TRANSITION", "This purchase is no longer at that step.", { from });
    if (!step.from.includes(row.status)) throw wrongTurn(row.status);
    if (action === "mark_received") return { po_id: row.id, po_status: (await this.receive(who, row.id)).status };
    // Some of it already lies on the shelf, so it is closed, not refused.
    if (action === "reject" && row.receipts) throw refuse("INVALID_TRANSITION", "Part of this purchase already arrived. Close it instead.", { from: row.status });
    const { count } = await this.db.purchase_orders.updateMany({ where: { id: row.id, status: row.status, receipts: row.receipts }, data: { status: step.to, ...(action === "approve" ? { approved_by: who.id, approved_at: new Date() } : {}) } });
    if (!count) throw wrongTurn((await this.db.purchase_orders.findUniqueOrThrow({ where: { id: row.id } })).status);
    return { po_id: row.id, po_status: step.to };
  }

  /** Puts what arrived in stock, keeps its cost, and writes the expense. Without items, all that is left arrived. */
  async receive(who: By, id: string, data: { items?: { product_id: string; variant_id?: string | null; quantity: number }[] | null; expense?: boolean } = {}): Promise<purchase_orders> {
    const purchase = found(await this.db.purchase_orders.findFirst({ where: { id, organization_id: who.org } }));
    const [warehouse, supplier, day, books] = await Promise.all([
      warehouseOf(this.db, who.org, purchase.warehouse_id), purchase.supplier_id ? this.db.suppliers.findFirst({ where: { id: purchase.supplier_id, organization_id: who.org } }) : null, todayAt(this.db, who.org), this.registry.enabled(who.org, "finance"),
    ]);
    const row = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${id} FOR UPDATE`;
      const now_ = found(await tx.purchase_orders.findFirst({ where: { id, organization_id: who.org } }));
      if (now_.status !== "ordered") throw new ApiError(422, "Only an ordered purchase can be received.");
      const key = (l: { product_id: string; variant_id?: string | null }) => goodsKey(l.product_id, l.variant_id);
      const arrived = linesOf(now_).map((l) => ({ ...l, now: data.items ? data.items.filter((i) => key(i) === key(l)).reduce((s, i) => s + i.quantity, 0) : l.quantity - l.received }));
      for (const l of arrived) if (l.now > l.quantity - l.received) throw invalid({ items: `Only ${l.quantity - l.received} of ${l.name} are still expected.` });
      const now = arrived.filter((l) => l.now > 0);
      if (!now.length) throw invalid({ items: "Write what arrived." });
      // Always in the same order, or two deliveries of the same goods would wait for each other.
      const products = [...new Set(now.map((l) => l.product_id))].sort();
      await tx.$queryRaw`SELECT id FROM products WHERE id = ANY(${products}) ORDER BY id FOR UPDATE`;
      const [alive, variants] = await Promise.all([
        tx.products.findMany({ where: { organization_id: who.org, id: { in: products } }, select: { id: true } }), tx.product_variants.findMany({ where: { organization_id: who.org, id: { in: now.flatMap((l) => l.variant_id || []) } }, select: { id: true } }),
      ]);
      const kept = now.filter((l) => alive.some((p) => p.id === l.product_id) && (!l.variant_id || variants.some((v) => v.id === l.variant_id)));
      await tx.stock_moves.createMany({
        data: kept.map((l) => ({ organization_id: who.org, product_id: l.product_id, variant_id: l.variant_id ?? "", warehouse_id: warehouse, quantity: l.now, reason: "purchase", note: `#${now_.number}`, reference_type: "purchase_order", reference_id: id, user_id: who.id, user_name: who.name })),
      });
      // The margin follows the last price paid.
      for (const l of kept) if (l.cost > 0) await (l.variant_id ? tx.product_variants.update({ where: { id: l.variant_id }, data: { cost: l.cost } }) : tx.products.update({ where: { id: l.product_id }, data: { cost: l.cost } }));
      const receipts = now_.receipts + 1;
      const amount = round2(now.reduce((s, l) => s + l.now * l.cost, 0));
      if (books && data.expense !== false && amount > 0) {
        await tx.finance_expenses.create({ data: { organization_id: who.org, spent_on: day, category: "Stock", vendor: supplier?.name, amount, notes: `Purchase #${now_.number}`, reference: `purchase:${id}:${receipts}` } });
      }
      return tx.purchase_orders.update({
        where: { id },
        data: { receipts, warehouse_id: warehouse, items: arrived.map(({ now: n, ...l }) => ({ ...l, received: l.received + n })) as unknown as Prisma.InputJsonArray, status: arrived.every((l) => l.received + l.now >= l.quantity) ? "received" : "ordered" },
      });
    });
    await this.events.record(who.org, who.id, "purchase_received", "purchases", id, `#${row.number}`);
    return row;
  }
}
