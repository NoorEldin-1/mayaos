import { Prisma } from "@prisma/client";
import type { ActionContext } from "../actions/registry";
import { refuse } from "../actions/registry";
import { by, type Tx } from "../catalog/core";
import { labelOf } from "../catalog/present";
import { createProduct } from "../catalog/products";
import { adjust, checkPlace, firstWarehouse, goodsOf, locked, relocate, spaceIn } from "../catalog/stock";
import { nameOf } from "../catalog/taxonomy";
import { hasRole } from "../support";

export const STATUSES = ["in_stock", "low_stock", "out_of_stock", "discontinued", "quarantine"] as const;
/** What needs to be bought again. */
export const LOW = ["low_stock", "out_of_stock"];

/** What lies on the shelves: each product, or each of its variations, with its stock. */
export const items = (org: string): Prisma.Sql => Prisma.sql`(
  SELECT i.id, i.product_id, i.variant_id, i.warehouse_id, i.bin_id, i.quantity, i.reserved_quantity, i.reorder_point, i.reorder_quantity, i.status, i.batch_number, i.expiry_date, i.velocity_score, i.days_of_stock, i.created_at,
    COALESCE(v.sku, p.sku, '') AS sku, p.name AS product, v.axis_signature, p.category_id, p.supplier_id, COALESCE(v.cost, p.cost, 0)::float8 AS unit_cost, COALESCE(v.price, p.price)::float8 AS unit_price,
    w.name AS warehouse, b.code AS bin, COALESCE(NULLIF(c.name->>'en', ''), c.name->>'ar') AS category
  FROM inventory i JOIN products p ON p.id = i.product_id AND p.deleted_at IS NULL
  LEFT JOIN product_variants v ON v.id = i.variant_id LEFT JOIN warehouses w ON w.id = i.warehouse_id LEFT JOIN warehouse_bins b ON b.id = i.bin_id
  LEFT JOIN catalog_categories c ON c.id = p.category_id AND c.deleted_at IS NULL
  WHERE i.organization_id = ${org} AND v.deleted_at IS NULL AND (NOT p.has_variants OR i.variant_id <> '' OR i.quantity <> 0))`;

export interface Item {
  id: string; product_id: string; variant_id: string; warehouse_id: string | null; bin_id: string | null; quantity: number; reserved_quantity: number; reorder_point: number; reorder_quantity: number; status: string;
  batch_number: string | null; expiry_date: Date | null; velocity_score: number; days_of_stock: number | null; created_at: Date; sku: string; product: string; axis_signature: string | null; category_id: string | null; supplier_id: string | null;
  unit_cost: number; unit_price: number; warehouse: string | null; bin: string | null; category: string | null;
}
export const nameOfItem = (i: Pick<Item, "product" | "axis_signature">): string => (i.axis_signature ? `${i.product} (${labelOf(i.axis_signature)})` : i.product);
export const isoDate = (d: Date | null): string | null => d && d.toISOString().slice(0, 10);

export const itemsWhere = (tx: Tx, org: string, where: Prisma.Sql, tail: Prisma.Sql = Prisma.empty): Promise<Item[]> => tx.$queryRaw<Item[]>`SELECT x.* FROM ${items(org)} x WHERE ${where} ${tail}`;

/** By its own number, or by the code printed on it. */
export async function itemOf(tx: Tx, org: string, by: { item_id?: string | null; sku?: string | null }): Promise<Item | null> {
  if (!by.item_id && !by.sku?.trim()) return null;
  return (await itemsWhere(tx, org, by.item_id ? Prisma.sql`x.id = ${by.item_id}` : Prisma.sql`LOWER(x.sku) = ${by.sku!.trim().toLowerCase()}`, Prisma.sql`LIMIT 1`))[0] ?? null;
}
export const noItem = (): Error => refuse("ITEM_NOT_FOUND", "This item no longer exists.");
export async function needItem(tx: Tx, org: string, by: { item_id?: string | null; sku?: string | null }): Promise<Item> {
  const item = await itemOf(tx, org, by);
  if (!item) throw noItem();
  return item;
}

/** The first bin of a warehouse that still takes something. */
export async function openBin(tx: Tx, warehouse: string): Promise<string | null> {
  for (const bin of await tx.warehouse_bins.findMany({ where: { warehouse_id: warehouse, status: "available" }, orderBy: [{ created_at: "asc" }, { id: "asc" }] })) if ((await spaceIn(tx, bin)) > 0) return bin.id;
  return null;
}
/** Where goods go when a warehouse, a bin, or both were named. */
export async function placeFor(tx: Tx, org: string, to: { warehouse_id?: string | null; bin_id?: string | null }, item: Item | null): Promise<{ warehouse_id: string; bin_id: string | null } | null> {
  if (!to.warehouse_id && !to.bin_id) return null;
  const warehouseId = to.warehouse_id || (await tx.warehouse_bins.findFirst({ where: { id: to.bin_id!, organization_id: org } }))?.warehouse_id;
  const stays = item && item.warehouse_id === warehouseId ? item.bin_id : null;
  const except = item && (await tx.inventory.findUnique({ where: { id: item.id } }));
  const { warehouse, bin } = await checkPlace(tx, org, { warehouseId, binId: to.bin_id || stays || (warehouseId ? await openBin(tx, warehouseId) : null) }, { except, anyBin: true });
  return { warehouse_id: warehouse.id, bin_id: bin?.id ?? null };
}

/** The category with this name. Only an admin makes a new one by naming it, as in the settings of the catalog. */
async function categoryNamed(tx: Tx, ctx: ActionContext, said: string): Promise<string> {
  const org = ctx.organizationId;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`categories:${org}`}))`;
  const rows = await tx.catalog_categories.findMany({ where: { organization_id: org, deleted_at: null }, orderBy: { depth: "asc" } });
  const same = (a: string) => a.trim().toLowerCase() === said.trim().toLowerCase();
  const known = rows.find((c) => same(nameOf(c.name).en) || same(nameOf(c.name).ar));
  if (known) return known.id;
  if (!ctx.me || !hasRole(ctx.me.role, "ADMIN")) throw refuse("CATEGORY_NOT_FOUND", "There is no category with this name. An admin can add it.", { field: "category" });
  return (await tx.catalog_categories.create({ data: { organization_id: org, name: { en: said.trim(), ar: "" }, sort_order: rows.filter((c) => !c.parent_id).length } })).id;
}

export interface Told {
  product_name?: string | null; category?: string | null; description?: string | null; unit_cost?: number | null; unit_price?: number | null; reorder_point?: number | null; reorder_quantity?: number | null;
  expiry_date?: Date | null; batch_number?: string | null;
}
/** What is written about an item, apart from how many there are and where they lie. A key that was not sent stays as it is. */
export async function describe(tx: Tx, ctx: ActionContext, item: Item, told: Told): Promise<void> {
  const product: Prisma.productsUncheckedUpdateInput = {};
  const prices = { ...(told.unit_cost == null ? {} : { cost: told.unit_cost || null }), ...(told.unit_price == null ? {} : { price: told.unit_price }) };
  if (item.variant_id) {
    // The name and the category belong to the product all the variations share.
    if (Object.keys(prices).length) await tx.product_variants.update({ where: { id: item.variant_id }, data: prices });
  } else {
    Object.assign(product, prices, told.product_name ? { name: told.product_name } : {}, told.description === undefined ? {} : { description: told.description }, told.reorder_point == null ? {} : { low_stock_at: told.reorder_point });
    if (told.category !== undefined) product.category_id = told.category ? await categoryNamed(tx, ctx, told.category) : null;
    if (Object.keys(product).length) await tx.products.update({ where: { id: item.product_id }, data: product });
  }
  const stock = {
    ...(told.reorder_point == null ? {} : { reorder_point: told.reorder_point }), ...(told.reorder_quantity == null ? {} : { reorder_quantity: told.reorder_quantity }),
    ...(told.expiry_date === undefined ? {} : { expiry_date: told.expiry_date }), ...(told.batch_number === undefined ? {} : { batch_number: told.batch_number }),
  };
  if (Object.keys(stock).length) await tx.inventory.update({ where: { id: item.id }, data: stock });
}

export interface NewItem extends Told { sku: string; product_name: string; quantity?: number | null; warehouse_id?: string | null; bin_id?: string | null }
/** An item is a product with stock, so a new one is in the catalog as well. With `placed` it gets a place even when it is empty. */
export async function createItem(tx: Tx, ctx: ActionContext, data: NewItem, placed = false): Promise<Item> {
  const org = ctx.organizationId;
  const at = (await placeFor(tx, org, data, null)) ?? (placed ? await placeFor(tx, org, { warehouse_id: (await firstWarehouse(tx, org)).id }, null) : null);
  const product = await createProduct(tx, by(ctx), {
    kind: "physical", name: data.product_name, sku: data.sku, description: data.description, price: data.unit_price ?? 0, cost: data.unit_cost || null, minStock: data.reorder_point ?? 10, balance: data.quantity ?? 0,
    categoryId: data.category ? await categoryNamed(tx, ctx, data.category) : null, warehouseId: at?.bin_id ? at.warehouse_id : null, binId: at?.bin_id,
  });
  const item = (await itemsWhere(tx, org, Prisma.sql`x.product_id = ${product}`))[0];
  await describe(tx, ctx, item, { reorder_quantity: data.reorder_quantity ?? 50, expiry_date: data.expiry_date, batch_number: data.batch_number });
  return needItem(tx, org, { item_id: item.id });
}

/** Makes the item, or brings the one with this code up to date. A number that differs from the books is written as a correction. */
export async function saveItem(tx: Tx, ctx: ActionContext, data: Omit<NewItem, "product_name"> & { product_name?: string | null }): Promise<{ item: Item; created: boolean; before: number }> {
  const org = ctx.organizationId;
  const old = await itemOf(tx, org, { sku: data.sku });
  if (!old) {
    if (!data.product_name) throw refuse("MISSING_PRODUCT_NAME", "A name is required.", { field: "product_name" });
    return { item: await createItem(tx, ctx, { ...data, product_name: data.product_name }), created: true, before: 0 };
  }
  const { quantity } = await locked(tx, goodsOf(old.product_id, old.variant_id));
  // An empty cell of a list says nothing about the item.
  await describe(tx, ctx, old, Object.fromEntries(Object.entries(data).filter(([, v]) => v != null)));
  const at = await placeFor(tx, org, data, old);
  if (at && (at.warehouse_id !== old.warehouse_id || at.bin_id !== old.bin_id)) await relocate(tx, by(ctx), goodsOf(old.product_id, old.variant_id), at);
  if (data.quantity != null && data.quantity !== quantity) await adjust(tx, by(ctx), goodsOf(old.product_id, old.variant_id), "correction", data.quantity - quantity, "Inventory upsert");
  return { item: await needItem(tx, org, { item_id: old.id }), created: false, before: quantity };
}
