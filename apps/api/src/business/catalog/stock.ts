import type { inventory, stock_moves, warehouse_bins, warehouses } from "@prisma/client";
import type { Db } from "../../common/db";
import { found } from "../../common/http";
import { refuse } from "../actions/registry";
import type { Events } from "../events";
import { settingsOf } from "../support";
import { type By, missing, type Tx, wrong } from "./core";

export const REASONS = ["stock_in", "stock_out", "correction", "damaged", "return"] as const;
export type Reason = (typeof REASONS)[number];
/** A correction goes the way it was typed; the others know their own direction. */
export const deltaFor = (reason: Reason, qty: number): number => (reason === "correction" ? qty : reason === "stock_out" || reason === "damaged" ? -Math.abs(qty) : Math.abs(qty));
export const typeFor = (reason: string): string => ({ stock_in: "inbound", stock_out: "outbound", return: "return", move: "transfer" })[reason] ?? "adjustment";

export interface Goods { product_id: string; variant_id: string }
export const goodsOf = (product_id: string, variant_id = ""): Goods => ({ product_id, variant_id });
export const stockRow = (tx: Tx, goods: Goods): Promise<inventory | null> => tx.inventory.findUnique({ where: { product_id_variant_id: goods } });

/** Takes the product first, like every other writer of stock, so two people cannot both use the last piece. */
export async function locked(tx: Tx, goods: Goods): Promise<inventory> {
  await tx.$queryRaw`SELECT id FROM products WHERE id = ${goods.product_id} FOR UPDATE`;
  const row = await stockRow(tx, goods);
  if (!row) throw missing();
  return row;
}

async function levels(tx: Tx, goods: Goods): Promise<{ warehouse_id: string; quantity: number }[]> {
  const rows = await tx.stock_moves.groupBy({ by: ["warehouse_id"], where: { ...goods }, _sum: { quantity: true } });
  return rows.map((r) => ({ warehouse_id: r.warehouse_id, quantity: r._sum.quantity ?? 0 })).filter((r) => r.quantity).sort((a, b) => b.quantity - a.quantity);
}

/** "about" says what the move was for, and "from" which warehouse takes it, or gives first when it has any. */
export async function adjust(tx: Tx, who: By, goods: Goods, reason: Reason, qty: number, note?: string | null, about: { order_id?: string; reference_type?: string; reference_id?: string } = {}, from?: string | null): Promise<stock_moves> {
  const delta = deltaFor(reason, qty);
  if (!delta) throw wrong("Enter a quantity.");
  const row = await locked(tx, goods);
  if (row.quantity + delta < 0) throw refuse("insufficient_stock", `Only ${row.quantity} in stock.`, { balance: row.quantity });
  const have = await levels(tx, goods);
  const home = (from && (delta > 0 || have.some((h) => h.warehouse_id === from)) ? from : row.warehouse_id) ?? have[0]?.warehouse_id ?? (await firstWarehouse(tx, who.org)).id;
  const parts: { warehouse_id: string; quantity: number }[] = [];
  if (delta > 0) parts.push({ warehouse_id: home, quantity: delta });
  else {
    // From where it usually lies, then from wherever the rest is.
    let left = -delta;
    for (const place of [...have.filter((h) => h.warehouse_id === home), ...have.filter((h) => h.warehouse_id !== home)]) {
      const take = Math.min(left, Math.max(0, place.quantity));
      if (take) parts.push({ warehouse_id: place.warehouse_id, quantity: -take });
      left -= take;
    }
    if (left) parts.push({ warehouse_id: home, quantity: -left });
  }
  let first: stock_moves | null = null;
  let last!: stock_moves;
  for (const part of parts) {
    last = await tx.stock_moves.create({ data: { organization_id: who.org, ...goods, ...part, ...about, reason, type: typeFor(reason), note, bin_id: part.warehouse_id === row.warehouse_id ? row.bin_id : null, user_id: who.id, user_name: who.name } });
    first ??= last;
  }
  return { ...first!, quantity: delta, balance_after: last.balance_after };
}

/** What a product starts with is a move like any other, or nobody could say where it came from. */
export async function opening(tx: Tx, who: By, goods: Goods, quantity: number): Promise<void> {
  if (!quantity) return;
  const row = await stockRow(tx, goods);
  await tx.stock_moves.create({ data: { organization_id: who.org, ...goods, quantity, warehouse_id: row?.warehouse_id ?? (await firstWarehouse(tx, who.org)).id, bin_id: row?.bin_id, reason: "stock_in", type: "inbound", note: "Opening balance", user_id: who.id, user_name: who.name } });
}

/** Nothing is gained or lost: the pieces leave one place and arrive in the other. */
export async function relocate(tx: Tx, who: By, goods: Goods, to: { warehouse_id: string; bin_id: string | null }, note?: string | null): Promise<stock_moves> {
  const row = await locked(tx, goods);
  const here = row.warehouse_id && row.warehouse_id !== to.warehouse_id ? (await levels(tx, goods)).find((l) => l.warehouse_id === row.warehouse_id)?.quantity ?? 0 : 0;
  await tx.inventory.update({ where: { id: row.id }, data: { ...to, last_movement_at: new Date() } });
  const move = { organization_id: who.org, ...goods, reason: "move", type: "transfer", note, user_id: who.id, user_name: who.name };
  if (here) await tx.stock_moves.create({ data: { ...move, warehouse_id: row.warehouse_id!, bin_id: row.bin_id, quantity: -here, counterpart: true } });
  return tx.stock_moves.create({ data: { ...move, ...to, quantity: here, from_warehouse_id: row.warehouse_id, from_bin_id: row.bin_id } });
}

/** How many more products this place takes. */
export async function spaceIn(tx: Tx, bin: warehouse_bins, except?: string): Promise<number> {
  if (bin.status === "full") return 0;
  if (bin.capacity <= 0) return Infinity;
  return Math.max(0, bin.capacity - (await tx.inventory.count({ where: { bin_id: bin.id, ...(except ? { id: { not: except } } : {}) } })));
}

/** Refuses a place that cannot take the goods, before anything is written. */
export async function checkPlace(tx: Tx, org: string, at: { warehouseId?: string | null; binId?: string | null }, options: { needed?: number; except?: inventory | null; anyBin?: boolean } = {}): Promise<{ warehouse: warehouses; bin: warehouse_bins | null }> {
  const warehouse = at.warehouseId ? await tx.warehouses.findFirst({ where: { id: at.warehouseId, organization_id: org } }) : null;
  if (!warehouse) throw missing("This warehouse no longer exists.");
  if (warehouse.status !== "active") throw refuse("warehouse_inactive", "This warehouse is not in use.");
  if (!at.binId) {
    if (options.anyBin) return { warehouse, bin: null };
    throw wrong("Choose a bin for the selected warehouse.", { field: "binId" });
  }
  const bin = await tx.warehouse_bins.findFirst({ where: { id: at.binId, organization_id: org } });
  if (!bin) throw missing("This bin no longer exists.");
  if (bin.warehouse_id !== warehouse.id) throw refuse("bin_not_in_warehouse", "This bin is in another warehouse.");
  // What already lies there stays, even when the place is full.
  if (options.except?.bin_id === bin.id) return { warehouse, bin };
  const needed = options.needed ?? 1;
  const space = await spaceIn(tx, bin, options.except?.id);
  if (space < needed) throw refuse("bin_full", "This bin is full.", needed > 1 ? { available: space, needed } : {});
  return { warehouse, bin };
}

/** Goods must lie somewhere: a warehouse without a place in it could never be used. */
export async function ensureStorage(tx: Tx, warehouse: Pick<warehouses, "id" | "organization_id" | "code">): Promise<void> {
  if (await tx.warehouse_bins.count({ where: { warehouse_id: warehouse.id } })) return;
  const own = { organization_id: warehouse.organization_id, warehouse_id: warehouse.id };
  const zone = (await tx.warehouse_zones.findFirst({ where: own, orderBy: { created_at: "asc" } })) ?? (await tx.warehouse_zones.create({ data: { ...own, name: (await settingsOf(tx, own.organization_id)).language === "ar" ? "التخزين العام" : "General storage" } }));
  const prefix = (warehouse.code || "WH").slice(0, 96);
  for (let n = 1; ; n++) {
    const code = n <= 50 ? `${prefix}-A${n}` : `${prefix}-${warehouse.id.slice(0, 8)}${n}`;
    const { count } = await tx.warehouse_bins.createMany({ data: [{ ...own, zone_id: zone.id, code, capacity: 0 }], skipDuplicates: true });
    if (count) return;
  }
}

export async function freeWarehouseCode(tx: Tx, org: string): Promise<string> {
  const taken = new Set((await tx.warehouses.findMany({ where: { organization_id: org }, select: { code: true } })).map((w) => w.code));
  let n = taken.size + 1;
  while (taken.has(`WH${n}`)) n++;
  return `WH${n}`;
}

/** The first warehouse, made when there is none. */
export async function firstWarehouse(tx: Tx, org: string): Promise<warehouses> {
  const find = () => tx.warehouses.findFirst({ where: { organization_id: org, status: "active" }, orderBy: [{ created_at: "asc" }, { id: "asc" }] });
  const first = await find();
  if (first) return first;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`warehouse:${org}`}))`;
  const made = (await find()) ?? (await tx.warehouses.create({ data: { organization_id: org, name: "Main", code: await freeWarehouseCode(tx, org) } }));
  await ensureStorage(tx, made);
  return made;
}

/** The warehouse asked for, else the first one, made when there is none. */
export async function warehouseOf(db: Db, org: string, id: string | null | undefined): Promise<string> {
  if (id) return found(await db.warehouses.findFirst({ where: { id, organization_id: org } }), "Warehouse not found.").id;
  return (await db.$transaction((tx) => firstWarehouse(tx, org))).id;
}

/** A product and each of its variations are counted apart. */
export const goodsKey = (product: string, variant?: string | null): string => (variant ? `${product}:${variant}` : product);

/** Locks the products first, so two sales cannot both take the last piece. The levels are by goodsKey. */
export async function lockedLevels(tx: Tx, org: string, products: string[], warehouse: string): Promise<Map<string, number>> {
  if (!products.length) return new Map();
  const ids = [...new Set(products)].sort();
  await tx.$queryRaw`SELECT id FROM products WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
  const rows = await tx.stock_moves.groupBy({ by: ["product_id", "variant_id"], where: { organization_id: org, warehouse_id: warehouse, product_id: { in: ids } }, _sum: { quantity: true } });
  return new Map(rows.map((r) => [goodsKey(r.product_id, r.variant_id), r._sum.quantity ?? 0]));
}

export interface Taken { id: string; variant_id?: string | null; taken: number }
/** Only the move that crosses the line warns, not every sale after it. */
export async function warnLow(db: Db, events: Events, org: string, taken: Taken[]): Promise<void> {
  for (const { id, variant_id, taken: quantity } of taken) {
    const [product, row, variant] = await Promise.all([
      db.products.findFirst({ where: { id, organization_id: org, deleted_at: null } }), stockRow(db, goodsOf(id, variant_id ?? "")),
      variant_id ? db.product_variants.findUnique({ where: { id: variant_id }, select: { sku: true } }) : null,
    ]);
    const line = variant_id ? row?.reorder_point || null : product?.low_stock_at ?? null;
    if (!product || !row || line === null || row.quantity > line || row.quantity + quantity <= line) continue;
    const name = variant ? `${product.name} (${variant.sku})` : product.name;
    await events.tellAdmins(org, "stock_low", `Low stock: ${name} (${row.quantity} left)`, "/products");
    await events.emit(org, "stock.low", { product_id: id, name, title: name, amount: row.quantity });
  }
}
