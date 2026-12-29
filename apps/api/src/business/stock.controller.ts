import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse } from "../common/http";
import { labelOf } from "./catalog/present";
import { goodsKey, lockedLevels, type Taken, warehouseOf, warnLow } from "./catalog/stock";
import { OrderDealService } from "./crm/order-deal.service";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, Me } from "./support";

interface Item {
  product_id: string;
  variant_id?: string;
  name: string;
  quantity: number;
  price: number;
}

/** Stock is the sum of its moves, so every number can be traced to what changed it. */
@Controller("api/stock")
export class StockController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly events: Events, private readonly orderDeals: OrderDealService) {}

  @Get()
  async levels(@Me() me: Actor) {
    const rows = await this.db.stock_moves.groupBy({ by: ["product_id", "variant_id", "warehouse_id"], where: { organization_id: me.org.id }, _sum: { quantity: true } });
    const live = { organization_id: me.org.id, deleted_at: null };
    const [variants, parents] = await Promise.all([this.db.product_variants.findMany({ where: live, orderBy: [{ product_id: "asc" }, { position: "asc" }] }), this.db.products.findMany({ where: { ...live, has_variants: true }, select: { id: true, price: true } })]);
    return {
      variants: variants.map((v) => ({ id: v.id, product_id: v.product_id, sku: v.sku, label: labelOf(v.axis_signature), price: Number(v.price ?? parents.find((p) => p.id === v.product_id)?.price ?? 0), active: v.active })),
      levels: rows.map((r) => ({ product_id: r.product_id, variant_id: r.variant_id || null, warehouse_id: r.warehouse_id, quantity: r._sum.quantity ?? 0 })),
    };
  }

  @Get("moves")
  async moves(@Me() me: Actor) {
    return { moves: await this.db.stock_moves.findMany({ where: { organization_id: me.org.id }, orderBy: { seq: "desc" }, take: 100 }) };
  }

  @MinRole("ADMIN")
  @Post("moves")
  async move(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(
      z.object({ product_id: z.string(), variant_id: z.string().max(64).nullish(), warehouse_id: z.string().nullish(), quantity: z.coerce.number().int().min(-1e6).max(1e6).refine((n) => n !== 0, "The quantity cannot be zero."), reason: z.enum(["purchase", "adjustment", "damage", "return"]), note: z.string().max(500).nullish() }),
      body,
    );
    const product = await this.records.own(resource("products"), data.product_id, me);
    if (product.kind !== "physical") throw invalid({ product_id: product.kind === "service" ? "Services have no stock." : "A digital product has no stock." });
    const variant = data.variant_id ? found(await this.db.product_variants.findFirst({ where: { id: data.variant_id, product_id: product.id, deleted_at: null } })) : null;
    const key = goodsKey(product.id, variant?.id);
    const warehouse = await this.warehouse(data.warehouse_id, me);
    await this.db.$transaction(async (tx) => {
      const have = await lockedLevels(tx, me.org.id, [product.id], warehouse);
      if ((have.get(key) ?? 0) + data.quantity < 0) throw invalid({ quantity: `Only ${have.get(key) ?? 0} in this warehouse.` });
      await tx.stock_moves.create({ data: { organization_id: me.org.id, product_id: product.id, variant_id: variant?.id, warehouse_id: warehouse, quantity: data.quantity, reason: data.reason, note: data.note, user_id: me.user.id, user_name: me.user.name } });
    });
    await this.events.record(me.org.id, me.user.id, "stock_moved", "products", product.id, `${product.name} ${data.quantity > 0 ? "+" : ""}${data.quantity}`);
    if (data.quantity < 0) await this.warnLow(me, [{ id: product.id, variant_id: variant?.id, taken: -data.quantity }]);
    return { ok: true };
  }

  @Post("orders/:id/:step")
  @HttpCode(200)
  async step(@Param("id") id: string, @Param("step") step: string, @Me() me: Actor) {
    const order = await this.records.own(resource("orders"), id, me);
    const items = order.items as Item[];
    if (step === "confirm") {
      const warehouse = await this.warehouse(order.warehouse_id, me);
      const taken = await this.db.$transaction(async (tx) => {
        await this.claim(tx, id, ["draft"], { status: "confirmed", warehouse_id: warehouse });
        const goods = await this.goods(tx, me, items);
        const have = await lockedLevels(tx, me.org.id, [...goods.values()].map((g) => g.id), warehouse);
        for (const [key, { name, taken: quantity }] of goods) {
          const level = have.get(key) ?? 0;
          if (level < quantity) throw new ApiError(422, `Not enough stock of ${name}: ${level} left, ${quantity} ordered.`);
        }
        await tx.stock_moves.createMany({ data: [...goods.values()].map((g) => ({ organization_id: me.org.id, product_id: g.id, variant_id: g.variant_id ?? undefined, warehouse_id: warehouse, quantity: -g.taken, reason: "sale", order_id: id, user_id: me.user.id, user_name: me.user.name })) });
        return goods;
      });
      await this.warnLow(me, [...taken.values()]);
      await this.events.emit(me.org.id, "order.confirmed", { order_id: id, contact_id: order.contact_id, title: `#${order.number}`, name: `#${order.number}`, amount: Number(order.total) });
    } else if (step === "fulfill") {
      await this.claim(this.db, id, ["confirmed"], { status: "fulfilled" });
    } else if (step === "cancel") {
      await this.db.$transaction(async (tx) => {
        await this.claim(tx, id, ["draft", "confirmed"], { status: "cancelled" });
        const moves = await tx.stock_moves.findMany({ where: { order_id: id, organization_id: me.org.id } });
        await tx.stock_moves.createMany({ data: moves.map((m) => ({ organization_id: me.org.id, product_id: m.product_id, variant_id: m.variant_id, warehouse_id: m.warehouse_id, quantity: -m.quantity, reason: "return", order_id: id, user_id: me.user.id, user_name: me.user.name })) });
      });
    } else throw new ApiError(404, "Not found.");
    await this.orderDeals.project(me.org.id, id);
    await this.events.record(me.org.id, me.user.id, `order_${step}`, "orders", id, `#${order.number}`);
    return this.records.get("orders", id, me);
  }

  /** A draft invoice with the lines of the order; asking twice gives the same one. */
  @MinRole("ADMIN")
  @Post("orders/:id/invoice/create")
  @HttpCode(200)
  async invoice(@Param("id") id: string, @Me() me: Actor) {
    const order = await this.records.own(resource("orders"), id, me);
    if (order.invoice_id) return { invoice_id: order.invoice_id };
    if (!["confirmed", "fulfilled"].includes(order.status)) throw new ApiError(422, "Confirm the order first.");
    const invoice = await this.records.create("invoices", {
      // A confirmed order cannot get a customer any more, but the draft invoice can still be given a name.
      ...(order.contact_id ? { contact_id: order.contact_id } : { customer_name: "Walk-in customer" }), notes: `Order #${order.number}`, items: (order.items as Item[]).map((i) => ({ description: i.name, quantity: i.quantity, unit_price: i.price })) }, me);
    const { count } = await this.db.orders.updateMany({ where: { id, invoice_id: null }, data: { invoice_id: invoice.id } });
    if (!count) {
      // Asked twice at the same moment: keep the first.
      await this.records.remove("invoices", invoice.id, me);
      return { invoice_id: (await this.records.own(resource("orders"), id, me)).invoice_id };
    }
    await this.orderDeals.project(me.org.id, id);
    return { invoice_id: invoice.id as string };
  }

  /** Moves the order on only if nobody else did meanwhile. */
  private async claim(tx: Prisma.TransactionClient, id: string, from: string[], data: Prisma.ordersUpdateManyMutationInput): Promise<void> {
    const { count } = await tx.orders.updateMany({ where: { id, status: { in: from } }, data });
    if (!count) throw new ApiError(422, "The order is no longer in a state that allows this.");
  }

  private async goods(tx: Prisma.TransactionClient, me: Actor, items: Item[]): Promise<Map<string, Taken & { name: string }>> {
    const products = await tx.products.findMany({ where: { organization_id: me.org.id, kind: "physical", id: { in: items.map((i) => i.product_id) } }, select: { id: true } });
    const goods = new Map<string, Taken & { name: string }>();
    for (const i of items) {
      if (!products.some((p) => p.id === i.product_id)) continue;
      const key = goodsKey(i.product_id, i.variant_id);
      goods.set(key, { id: i.product_id, variant_id: i.variant_id, name: i.name, taken: (goods.get(key)?.taken ?? 0) + i.quantity });
    }
    return goods;
  }

  private warehouse(id: string | null | undefined, me: Actor): Promise<string> {
    return warehouseOf(this.db, me.org.id, id);
  }

  /** Only the move that crosses the line warns, not every sale after it. */
  private warnLow(me: Actor, taken: Taken[]): Promise<void> {
    return warnLow(this.db, this.events, me.org.id, taken);
  }
}
