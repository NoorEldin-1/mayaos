import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse } from "../common/http";
import { OrderDealService } from "./crm/order-deal.service";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, Me } from "./support";

interface Item {
  product_id: string;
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
    const rows = await this.db.stock_moves.groupBy({ by: ["product_id", "warehouse_id"], where: { organization_id: me.org.id }, _sum: { quantity: true } });
    return { levels: rows.map((r) => ({ product_id: r.product_id, warehouse_id: r.warehouse_id, quantity: r._sum.quantity ?? 0 })) };
  }

  @Get("moves")
  async moves(@Me() me: Actor) {
    return { moves: await this.db.stock_moves.findMany({ where: { organization_id: me.org.id }, orderBy: { created_at: "desc" }, take: 100 }) };
  }

  @MinRole("ADMIN")
  @Post("moves")
  async move(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(
      z.object({ product_id: z.string(), warehouse_id: z.string().nullish(), quantity: z.coerce.number().int().min(-1e6).max(1e6).refine((n) => n !== 0, "The quantity cannot be zero."), reason: z.enum(["purchase", "adjustment", "damage", "return"]), note: z.string().max(500).nullish() }),
      body,
    );
    const product = await this.records.own(resource("products"), data.product_id, me);
    if (product.kind === "service") throw invalid({ product_id: "Services have no stock." });
    const warehouse = await this.warehouse(data.warehouse_id, me);
    await this.db.$transaction(async (tx) => {
      const have = await lockedLevels(tx, me.org.id, [product.id], warehouse);
      if ((have.get(product.id) ?? 0) + data.quantity < 0) throw invalid({ quantity: `Only ${have.get(product.id) ?? 0} in this warehouse.` });
      await tx.stock_moves.create({ data: { organization_id: me.org.id, product_id: product.id, warehouse_id: warehouse, quantity: data.quantity, reason: data.reason, note: data.note, user_id: me.user.id } });
    });
    await this.events.record(me.org.id, me.user.id, "stock_moved", "products", product.id, `${product.name} ${data.quantity > 0 ? "+" : ""}${data.quantity}`);
    if (data.quantity < 0) await this.warnLow(me, [{ id: product.id, taken: -data.quantity }]);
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
        const have = await lockedLevels(tx, me.org.id, [...goods.keys()], warehouse);
        for (const [product, quantity] of goods) {
          const level = have.get(product) ?? 0;
          if (level < quantity) throw new ApiError(422, `Not enough stock of ${items.find((i) => i.product_id === product)!.name}: ${level} left, ${quantity} ordered.`);
        }
        await tx.stock_moves.createMany({ data: [...goods].map(([product_id, quantity]) => ({ organization_id: me.org.id, product_id, warehouse_id: warehouse, quantity: -quantity, reason: "sale", order_id: id, user_id: me.user.id })) });
        return goods;
      });
      await this.warnLow(me, [...taken].map(([product, quantity]) => ({ id: product, taken: quantity })));
      await this.events.emit(me.org.id, "order.confirmed", { order_id: id, contact_id: order.contact_id, title: `#${order.number}`, name: `#${order.number}`, amount: Number(order.total) });
    } else if (step === "fulfill") {
      await this.claim(this.db, id, ["confirmed"], { status: "fulfilled" });
    } else if (step === "cancel") {
      await this.db.$transaction(async (tx) => {
        await this.claim(tx, id, ["draft", "confirmed"], { status: "cancelled" });
        const moves = await tx.stock_moves.findMany({ where: { order_id: id, organization_id: me.org.id } });
        await tx.stock_moves.createMany({ data: moves.map((m) => ({ organization_id: me.org.id, product_id: m.product_id, warehouse_id: m.warehouse_id, quantity: -m.quantity, reason: "return", order_id: id, user_id: me.user.id })) });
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

  private async goods(tx: Prisma.TransactionClient, me: Actor, items: Item[]): Promise<Map<string, number>> {
    const products = await tx.products.findMany({ where: { organization_id: me.org.id, kind: "product", id: { in: items.map((i) => i.product_id) } }, select: { id: true } });
    const goods = new Map<string, number>();
    for (const i of items) if (products.some((p) => p.id === i.product_id)) goods.set(i.product_id, (goods.get(i.product_id) ?? 0) + i.quantity);
    return goods;
  }

  private warehouse(id: string | null | undefined, me: Actor): Promise<string> {
    return warehouseOf(this.db, me.org.id, id);
  }

  /** Only the move that crosses the line warns, not every sale after it. */
  private warnLow(me: Actor, taken: { id: string; taken: number }[]): Promise<void> {
    return warnLow(this.db, this.events, me.org.id, taken);
  }
}

export async function warnLow(db: Db, events: Events, organizationId: string, taken: { id: string; taken: number }[]): Promise<void> {
  for (const { id, taken: quantity } of taken) {
    const product = await db.products.findFirst({ where: { id, organization_id: organizationId } });
    if (!product || product.low_stock_at === null) continue;
    const { _sum } = await db.stock_moves.aggregate({ where: { product_id: id, organization_id: organizationId }, _sum: { quantity: true } });
    const left = _sum.quantity ?? 0;
    if (left > product.low_stock_at || left + quantity <= product.low_stock_at) continue;
    await events.tellAdmins(organizationId, "stock_low", `Low stock: ${product.name} (${left} left)`, "/products");
    await events.emit(organizationId, "stock.low", { product_id: id, name: product.name, title: product.name, amount: left });
  }
}

/** The warehouse asked for, else the first one, made when there is none. */
export async function warehouseOf(db: Db, organizationId: string, id: string | null | undefined): Promise<string> {
  if (id) return found(await db.warehouses.findFirst({ where: { id, organization_id: organizationId } }), "Warehouse not found.").id;
  const first = await db.warehouses.findFirst({ where: { organization_id: organizationId }, orderBy: { created_at: "asc" } });
  return (first ?? (await db.warehouses.create({ data: { organization_id: organizationId, name: "Main" } }))).id;
}

/** Locks the products first, so two sales cannot both take the last piece. */
export async function lockedLevels(tx: Prisma.TransactionClient, organizationId: string, products: string[], warehouse: string): Promise<Map<string, number>> {
  if (!products.length) return new Map();
  await tx.$queryRaw`SELECT id FROM products WHERE id = ANY(${[...products].sort()}) ORDER BY id FOR UPDATE`;
  const rows = await tx.stock_moves.groupBy({ by: ["product_id"], where: { organization_id: organizationId, warehouse_id: warehouse, product_id: { in: products } }, _sum: { quantity: true } });
  return new Map(rows.map((r) => [r.product_id, r._sum.quantity ?? 0]));
}
