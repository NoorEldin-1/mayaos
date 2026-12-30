import { Body, Controller, Get, Post } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { found, invalid, parse } from "../common/http";
import { labelOf } from "./catalog/present";
import { goodsKey, lockedLevels, type Taken, warehouseOf, warnLow } from "./catalog/stock";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, Me } from "./support";

/** Stock is the sum of its moves, so every number can be traced to what changed it. */
@Controller("api/stock")
export class StockController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly events: Events) {}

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

  private warehouse(id: string | null | undefined, me: Actor): Promise<string> {
    return warehouseOf(this.db, me.org.id, id);
  }

  /** Only the move that crosses the line warns, not every sale after it. */
  private warnLow(me: Actor, taken: Taken[]): Promise<void> {
    return warnLow(this.db, this.events, me.org.id, taken);
  }
}
