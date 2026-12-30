import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse } from "../common/http";
import { Cache } from "../common/redis";
import { labelOf } from "./catalog/present";
import { goodsKey, lockedLevels, warehouseOf, warnLow } from "./catalog/stock";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, addDays, Me, round2, settingsOf } from "./support";
import { linesOf, OPEN, PurchasingService } from "./warehouse/purchasing.service";

const id = z.string().max(64);
const whole = z.coerce.number().int();

/** Buying, moving and counting stock, and what the sales say about it. */
@MinRole("ADMIN")
@Controller("api/stock")
export class PurchasingController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly events: Events, private readonly cache: Cache, private readonly purchasing: PurchasingService) {}

  @Post("purchases/:id/order")
  @HttpCode(200)
  async order(@Param("id") purchaseId: string, @Me() me: Actor) {
    const purchase = await this.records.own(resource("purchases"), purchaseId, me);
    const { count } = await this.db.purchase_orders.updateMany({ where: { id: purchaseId, status: { in: ["draft", "approved"] } }, data: { status: "ordered" } });
    if (!count) throw new ApiError(422, purchase.status === "ai_suggested" ? "Approve this purchase first." : "This purchase was already ordered.");
    await this.events.record(me.org.id, me.user.id, "purchase_ordered", "purchases", purchaseId, `#${purchase.number}`);
    return this.records.get("purchases", purchaseId, me);
  }

  /** Puts what arrived in stock, keeps its cost, and writes the expense. Without items, all that is left arrived. */
  @Post("purchases/:id/receive")
  @HttpCode(200)
  async receive(@Param("id") purchaseId: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ items: z.array(z.object({ product_id: id, variant_id: id.nullish(), quantity: whole.min(0).max(1e6) })).max(100).nullish(), expense: z.boolean().default(true) }), body);
    await this.records.own(resource("purchases"), purchaseId, me);
    await this.purchasing.receive({ org: me.org.id, id: me.user.id, name: me.user.name }, purchaseId, data);
    return this.records.get("purchases", purchaseId, me);
  }

  /** Nothing more will arrive. What did arrive stays in stock. */
  @Post("purchases/:id/close")
  @HttpCode(200)
  async close(@Param("id") purchaseId: string, @Me() me: Actor) {
    const purchase = await this.records.own(resource("purchases"), purchaseId, me);
    const { count } = await this.db.purchase_orders.updateMany({ where: { id: purchaseId, status: "ordered" }, data: { status: purchase.receipts ? "received" : "cancelled" } });
    if (!count) throw new ApiError(422, "Only an ordered purchase can be closed.");
    await this.events.record(me.org.id, me.user.id, "purchase_closed", "purchases", purchaseId, `#${purchase.number}`);
    return this.records.get("purchases", purchaseId, me);
  }

  @Post("transfer")
  @HttpCode(200)
  async transfer(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ product_id: id, variant_id: id.nullish(), from: id, to: id, quantity: whole.positive().max(1e6), note: z.string().max(500).nullish() }), body);
    if (data.from === data.to) throw invalid({ to: "Choose two different warehouses." });
    const product = await this.records.own(resource("products"), data.product_id, me);
    const variant_id = data.variant_id ? found(await this.db.product_variants.findFirst({ where: { id: data.variant_id, product_id: product.id, deleted_at: null } })).id : "";
    for (const w of [data.from, data.to]) await warehouseOf(this.db, me.org.id, w || "-");
    await this.db.$transaction(async (tx) => {
      const have = (await lockedLevels(tx, me.org.id, [product.id], data.from)).get(goodsKey(product.id, variant_id)) ?? 0;
      if (have < data.quantity) throw invalid({ quantity: `Only ${have} in this warehouse.` });
      const move = { organization_id: me.org.id, product_id: product.id as string, variant_id, reason: "transfer", note: data.note, user_id: me.user.id, user_name: me.user.name };
      await tx.stock_moves.createMany({ data: [{ ...move, warehouse_id: data.from, quantity: -data.quantity, counterpart: true }, { ...move, warehouse_id: data.to, from_warehouse_id: data.from, quantity: data.quantity }] });
    });
    await this.events.record(me.org.id, me.user.id, "stock_moved", "products", product.id, `${product.name} ${data.quantity}`);
    return { ok: true };
  }

  /** What was counted on the shelf becomes the level; the difference is written as a move. */
  @Post("count")
  @HttpCode(200)
  async count(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ warehouse_id: id, counts: z.array(z.object({ product_id: id, variant_id: id.nullish(), counted: whole.min(0).max(1e6) })).min(1, "Count at least one product.").max(500) }), body);
    const warehouse = await warehouseOf(this.db, me.org.id, data.warehouse_id || "-");
    const counted = new Map(data.counts.map((c) => [goodsKey(c.product_id, c.variant_id), { product_id: c.product_id, variant_id: c.variant_id ?? "", counted: c.counted }]));
    const lines = [...counted.values()];
    const goods = await this.db.products.findMany({ where: { organization_id: me.org.id, kind: "physical", deleted_at: null, id: { in: lines.map((l) => l.product_id) } }, select: { id: true } });
    const variants = await this.db.product_variants.findMany({ where: { organization_id: me.org.id, deleted_at: null, id: { in: lines.map((l) => l.variant_id) } }, select: { id: true, product_id: true } });
    if (lines.some((l) => !goods.some((g) => g.id === l.product_id) || (l.variant_id && !variants.some((v) => v.id === l.variant_id && v.product_id === l.product_id)))) throw invalid({ counts: "A selected product no longer exists." });
    const changes = await this.db.$transaction(async (tx) => {
      const have = await lockedLevels(tx, me.org.id, goods.map((g) => g.id), warehouse);
      const moves = lines.map(({ counted: n, ...goods }) => ({ ...goods, quantity: n - (have.get(goodsKey(goods.product_id, goods.variant_id)) ?? 0) })).filter((m) => m.quantity !== 0);
      await tx.stock_moves.createMany({ data: moves.map((m) => ({ ...m, organization_id: me.org.id, warehouse_id: warehouse, reason: "count", user_id: me.user.id, user_name: me.user.name })) });
      return moves;
    });
    await this.events.record(me.org.id, me.user.id, "stock_counted", "warehouses", warehouse, `${counted.size}`);
    await warnLow(this.db, this.events, me.org.id, changes.filter((c) => c.quantity < 0).map((c) => ({ id: c.product_id, variant_id: c.variant_id, taken: -c.quantity })));
    return { counted: counted.size, changed: changes.length, missing: -changes.filter((c) => c.quantity < 0).reduce((s, c) => s + c.quantity, 0), extra: changes.filter((c) => c.quantity > 0).reduce((s, c) => s + c.quantity, 0) };
  }

  /** What sells, what stands still, and what to buy before it runs out. All from real moves and orders, and each variation by itself. */
  @Get("insights")
  async insights(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [{ currency }, products, variants, lines, levels, sold, orders, purchases, suppliers] = await Promise.all([
      settingsOf(this.db, me.org.id),
      this.db.products.findMany({ where: { ...own, active: true, deleted_at: null }, select: { id: true, name: true, kind: true, cost: true, low_stock_at: true, supplier_id: true, has_variants: true, created_at: true } }),
      this.db.product_variants.findMany({ where: { ...own, active: true, deleted_at: null }, orderBy: { position: "asc" }, select: { id: true, product_id: true, axis_signature: true, cost: true, created_at: true } }),
      this.db.inventory.findMany({ where: { ...own, variant_id: { not: "" } }, select: { variant_id: true, reorder_point: true } }),
      this.db.stock_moves.groupBy({ by: ["product_id", "variant_id"], where: own, _sum: { quantity: true } }),
      // A cancelled order puts its pieces back with the same order on it.
      this.db.stock_moves.groupBy({ by: ["product_id", "variant_id"], where: { ...own, order_id: { not: null }, created_at: { gte: addDays(new Date(), -30) } }, _sum: { quantity: true } }),
      this.db.$queryRaw<{ product_id: string; variant_id: string | null; units: number; revenue: number }[]>`
        SELECT l.product_id, l.variant_id, SUM(l.qty)::int AS units, SUM(l.net)::float8 AS revenue FROM order_lines l JOIN orders o ON o.id = l.order_id
        WHERE l.organization_id = ${me.org.id} AND l.product_id IS NOT NULL AND o.status <> 'cancelled' AND o.placed_at >= ${addDays(new Date(), -90)} GROUP BY 1, 2`,
      this.db.purchase_orders.findMany({ where: { ...own, status: { in: OPEN } }, select: { items: true } }),
      this.db.suppliers.findMany({ where: own, select: { id: true, name: true } }),
    ]);
    const sums = (rows: { product_id: string; variant_id: string; _sum: { quantity: number | null } }[]) => new Map(rows.map((r) => [goodsKey(r.product_id, r.variant_id), r._sum.quantity ?? 0]));
    const [have, left] = [sums(levels), sums(sold)];
    const incoming = new Map<string, number>();
    for (const l of purchases.flatMap(linesOf)) incoming.set(goodsKey(l.product_id, l.variant_id), (incoming.get(goodsKey(l.product_id, l.variant_id)) ?? 0) + l.quantity - l.received);
    const units = products.filter((p) => p.kind === "physical").flatMap((p) => p.has_variants
      ? variants.filter((v) => v.product_id === p.id).map((v) => ({ product: p, variant_id: v.id as string | null, name: `${p.name} (${labelOf(v.axis_signature)})`, cost: Number(v.cost ?? p.cost ?? 0), low_at: lines.find((l) => l.variant_id === v.id)?.reorder_point || null, created_at: v.created_at }))
      : [{ product: p, variant_id: null, name: p.name, cost: Number(p.cost ?? 0), low_at: p.low_stock_at, created_at: p.created_at }]);
    const goods = units.map(({ product, variant_id, name, cost, low_at, created_at }) => {
      const key = goodsKey(product.id, variant_id);
      const stock = have.get(key) ?? 0;
      const month = Math.max(0, -(left.get(key) ?? 0));
      const coming = incoming.get(key) ?? 0;
      const days = month ? Math.max(0, Math.floor((stock / month) * 30)) : null;
      const low = low_at !== null && stock <= low_at;
      // Enough for the next 30 days and the level it should not fall below.
      const quantity = low || (days !== null && days <= 14) ? Math.max(0, month + (low_at ?? 0) + Number(!month) - stock - coming) : 0;
      return { id: key, product_id: product.id, variant_id, name, stock, sold_month: month, days_left: days, incoming: coming, quantity, supplier: suppliers.find((s) => s.id === product.supplier_id)?.name ?? null, value: round2(Math.max(0, stock) * cost), created_at };
    });
    const moving = new Set(orders.map((o) => goodsKey(o.product_id, o.variant_id)));
    return {
      currency, stock_value: round2(goods.reduce((s, g) => s + g.value, 0)),
      reorder: goods.filter((g) => g.quantity > 0).sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0)),
      best: products.flatMap((p) => {
        const mine = orders.filter((o) => o.product_id === p.id);
        if (!mine.length) return [];
        const revenue = round2(mine.reduce((s, o) => s + o.revenue, 0));
        const costs = mine.map((o) => ({ units: o.units, cost: variants.find((v) => v.id === o.variant_id)?.cost ?? p.cost }));
        return [{ id: p.id, name: p.name, units: mine.reduce((s, o) => s + o.units, 0), revenue, profit: costs.some((c) => c.cost === null) ? null : round2(revenue - costs.reduce((s, c) => s + c.units * Number(c.cost), 0)) }];
      }).sort((a, b) => b.revenue - a.revenue).slice(0, 10),
      still: goods.filter((g) => g.stock > 0 && !moving.has(g.id) && g.created_at < addDays(new Date(), -30)).sort((a, b) => b.value - a.value).slice(0, 10),
    };
  }

  /** Draft purchases from the suggestions, one for each supplier. */
  @Post("reorder")
  @HttpCode(200)
  async reorder(@Body() body: unknown, @Me() me: Actor) {
    const { items } = parse(z.object({ items: z.array(z.object({ product_id: id, variant_id: id.nullish(), quantity: whole.positive().max(1e6) })).min(1, "Add at least one product.").max(100) }), body);
    const made = await this.cache.withLock(`reorder:${me.org.id}`, 30, async () => {
      const products = await this.db.products.findMany({ where: { organization_id: me.org.id, deleted_at: null, id: { in: items.map((i) => i.product_id) } }, select: { id: true, supplier_id: true } });
      const groups = new Map<string | null, typeof items>();
      for (const i of items) {
        const product = products.find((p) => p.id === i.product_id);
        if (!product) throw invalid({ items: "A selected product no longer exists." });
        groups.set(product.supplier_id, [...(groups.get(product.supplier_id) ?? []), i]);
      }
      for (const [supplier_id, lines] of groups) await this.records.create("purchases", { supplier_id, items: lines }, me);
      return groups.size;
    });
    if (made === null) throw new ApiError(409, "The purchases are being made. Wait a moment.");
    return { purchases: made };
  }
}
