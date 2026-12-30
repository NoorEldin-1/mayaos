import { Prisma, type products } from "@prisma/client";
import { z } from "zod";
import type { Db } from "../../common/db";
import { known } from "../../common/http";
import { ActionRegistry, defineAction, refuse } from "../actions/registry";
import type { Events } from "../events";
import { by, flag, id, missing, money, page, paging, sent, state, taxonomyFilter, type Tx, whole, wire, words, wrong } from "./core";
import { contains, customFilter, customSearch, entityOf, writeFields } from "./fields";
import { currencyOf, present, presentMoves, presentOne } from "./present";
import { claimSku, nextSku, renameSku, skuTaken } from "./skus";
import { adjust, checkPlace, deltaFor, goodsOf, opening, REASONS, relocate, stockRow, warnLow } from "./stock";
import { breakdown, filing, setTags, taxonomyWhere } from "./taxonomy";
import { onOpenOrders, refuseInUse } from "./usage";

/** What every kind has in common. A key that was not sent stays as it is. */
export const COMMON = {
  name: words(255), description: words(5000), status: state.nullish(), price: money.nullish(), cost: money.nullish(), taxRate: z.coerce.number().min(0).max(100).nullish(), imageUrl: words(2048),
  customFields: z.record(z.string(), z.unknown()).nullish(), categoryId: id.nullish(), tags: z.array(id).max(200).nullish(), supplierId: id.nullish(),
};
export const PRODUCT = {
  ...COMMON, sku: words(100), barcode: words(100), uom: words(20), balance: whole.min(0).max(1e6).nullish(), minStock: whole.min(0).max(1e6).nullish(), warehouseId: id.nullish(), binId: id.nullish(),
  dtype: z.enum(["course", "ebook", "software", "license", "other"]).nullish(), delivery: z.enum(["download_link", "portal_access", "sending_code"]).nullish(), deliveryValue: words(2048),
  limit: z.object({ mode: z.enum(["limited", "unlimited"]).nullish(), qty: whole.min(0).max(1e9).nullish() }).nullish(), access: z.object({ mode: z.enum(["subscription", "fixed"]).nullish(), period: words(50), autoRenew: flag }).nullish(),
};
const Product = z.object(PRODUCT);
export type ProductInput = z.output<typeof Product> & { kind?: string | null };

/** The columns every kind shares. A price somebody emptied is zero. */
export function common(data: z.output<z.ZodObject<typeof COMMON>>): Record<string, unknown> {
  const out = sent(data, { name: "name", description: "description", price: "price", cost: "cost", taxRate: "tax_rate", imageUrl: "image_url", supplierId: "supplier_id" });
  if ("price" in out) out.price ??= 0;
  if ("name" in out && !out.name) throw wrong("A name is required.", { field: "name" });
  if (data.status) out.active = data.status === "active";
  return out;
}

function columns(data: ProductInput, kind: string): Record<string, unknown> {
  const out = common(data);
  if (kind === "physical") {
    Object.assign(out, sent(data, { barcode: "barcode", uom: "uom", minStock: "low_stock_at" }));
    if ("uom" in out) out.uom ??= "unit";
    return out;
  }
  Object.assign(out, sent(data, { dtype: "dtype", delivery: "delivery", deliveryValue: "delivery_value" }));
  // The code is made when it is sold, so nothing typed here counts.
  if (out.delivery === "sending_code") out.delivery_value = "AUTO-CODE";
  if (data.limit) {
    const limited = data.limit.mode === "limited";
    Object.assign(out, { limit_mode: limited ? "limited" : "unlimited", limit_qty: limited ? data.limit.qty ?? 0 : null });
  }
  if (data.access) {
    const renews = data.access.mode === "subscription";
    Object.assign(out, { access_mode: renews ? "subscription" : "fixed", access_period: renews ? null : data.access.period ?? "lifetime", auto_renew: renews && Boolean(data.access.autoRenew) });
  }
  return out;
}

export async function liveProduct(tx: Tx, org: string, productId: string | null | undefined, kind?: "service" | "goods"): Promise<products> {
  const row = productId ? await tx.products.findFirst({ where: { id: productId, organization_id: org, deleted_at: null, ...(kind === "service" ? { kind } : kind ? { kind: { not: "service" } } : {}) } }) : null;
  if (!row) throw missing();
  return row;
}

const duplicate = () => refuse("sku_duplicate", "Another product already has this code.");
const suppliers = async (tx: Tx, org: string, supplier: string | null | undefined): Promise<void> => {
  if (supplier && !(await tx.suppliers.count({ where: { id: supplier, organization_id: org } }))) throw missing("This supplier no longer exists.");
};

/** The product, its code, its stock, its fields and its tags are saved together, or none of them. */
export async function createProduct(tx: Tx, who: ReturnType<typeof by>, data: ProductInput): Promise<string> {
  const { org } = who;
  const kind = data.kind === "digital" ? "digital" : "physical";
  if (!data.name) throw wrong("A name is required.", { field: "name" });
  if (kind === "physical" && data.warehouseId) await checkPlace(tx, org, data);
  if (data.sku && (await skuTaken(tx, org, data.sku))) throw duplicate();
  const filed = await filing(tx, org, data);
  await suppliers(tx, org, data.supplierId);
  const row = await tx.products.create({ data: { ...columns(data, kind), name: data.name, kind, organization_id: org, category_id: filed.category, created_by: who.id } });
  const sku = data.sku ? ((await claimSku(tx, org, data.sku, "product", row.id)) ? data.sku.trim() : null) : await nextSku(tx, org, kind === "digital" ? "DGT" : "GEN", row.id);
  // Somebody took the code a moment ago.
  if (!sku) throw duplicate();
  await tx.products.update({ where: { id: row.id }, data: { sku } });
  if (kind === "physical") {
    await tx.inventory.create({ data: { organization_id: org, product_id: row.id, warehouse_id: data.warehouseId, bin_id: data.warehouseId ? data.binId : null, reorder_point: data.minStock ?? 0, status: row.active ? "in_stock" : "discontinued" } });
    await opening(tx, who, goodsOf(row.id), data.balance ?? 0);
  }
  await writeFields(tx, org, entityOf(kind), row.id, data.customFields);
  await setTags(tx, org, row.id, filed.tags);
  return row.id;
}

/** The balance is not among the fields: only a move changes it, so the ledger stays whole. */
export async function updateProduct(tx: Tx, who: ReturnType<typeof by>, old: products, data: ProductInput): Promise<void> {
  const { org } = who;
  const stock = old.kind === "physical" ? await stockRow(tx, goodsOf(old.id)) : null;
  if (stock && data.warehouseId) await checkPlace(tx, org, data, { except: stock });
  if (old.kind === "digital" && data.limit?.mode === "limited" && (data.limit.qty ?? 0) < old.sold) throw refuse("digital_limit_exceeded", `${old.sold} were already sold.`, { sold: old.sold });
  if (data.sku && !(await renameSku(tx, org, data.sku, "product", old.id))) throw duplicate();
  const filed = await filing(tx, org, data);
  await suppliers(tx, org, data.supplierId);
  const row = await tx.products.update({ where: { id: old.id }, data: { ...columns(data, old.kind), ...(data.sku ? { sku: data.sku.trim() } : {}), ...(filed.category === undefined ? {} : { category_id: filed.category }) } });
  if (stock) await syncStock(tx, who, row, data);
  await writeFields(tx, org, entityOf(old.kind), old.id, data.customFields);
  await setTags(tx, org, old.id, filed.tags);
}

/** What the stock row repeats of its product or variation. */
export async function syncStock(tx: Tx, who: ReturnType<typeof by>, row: { id: string; active: boolean }, data: { minStock?: number | null; warehouseId?: string | null; binId?: string | null }, variant?: { id: string; active: boolean }): Promise<void> {
  const goods = goodsOf(row.id, variant?.id);
  const stock = await stockRow(tx, goods);
  if (!stock) return;
  const active = row.active && (variant?.active ?? true);
  await tx.inventory.update({
    where: { id: stock.id },
    data: {
      ...(data.minStock === undefined ? {} : { reorder_point: data.minStock ?? 0 }),
      // Back on sale it has to be said once; from then on the state follows the number.
      ...(!active ? { status: "discontinued" } : stock.status === "discontinued" ? { status: "in_stock" } : {}),
      ...(data.warehouseId === null ? { warehouse_id: null, bin_id: null } : {}),
    },
  });
  if (data.warehouseId && (data.warehouseId !== stock.warehouse_id || (data.binId !== undefined && data.binId !== stock.bin_id))) await relocate(tx, who, goods, { warehouse_id: data.warehouseId, bin_id: data.binId ?? null });
}

/** Taken away, not erased: the pieces are still on the shelf, old orders still name it, and it can come back. */
export async function retire(tx: Tx, ids: string[], at = new Date()): Promise<void> {
  if (!ids.length) return;
  await tx.inventory.updateMany({ where: { product_id: { in: ids } }, data: { status: "discontinued" } });
  await tx.product_variants.updateMany({ where: { product_id: { in: ids }, deleted_at: null }, data: { deleted_at: at } });
  await tx.products.updateMany({ where: { id: { in: ids } }, data: { deleted_at: at, has_variants: false } });
}

/** Only the variations that went with it come back with it. */
export async function restore(tx: Tx, row: products): Promise<void> {
  await tx.product_variants.updateMany({ where: { product_id: row.id, deleted_at: { gte: row.deleted_at! } }, data: { deleted_at: null } });
  const variants = await tx.product_variants.findMany({ where: { product_id: row.id, deleted_at: null }, select: { id: true, active: true } });
  await tx.products.update({ where: { id: row.id }, data: { deleted_at: null, has_variants: variants.length > 0 } });
  if (row.active) await tx.inventory.updateMany({ where: { product_id: row.id, variant_id: { in: ["", ...variants.filter((v) => v.active).map((v) => v.id)] } }, data: { status: "in_stock" } });
}

const SORTS: Record<string, Prisma.Sql> = { name: Prisma.sql`LOWER(p.name)`, sku: Prisma.sql`LOWER(p.sku)`, price: Prisma.sql`p.price`, updatedAt: Prisma.sql`p.updated_at`, balance: Prisma.sql`COALESCE(i.quantity, p.sold)` };
type Listing = z.output<z.ZodObject<typeof page & typeof taxonomyFilter>>;

/** One page of products or services, in the order asked for. */
export async function listed(tx: Tx, org: string, where: Prisma.Sql[], input: Listing, entities: string[], search: Prisma.Sql[]) {
  const q = input.q?.trim();
  const all = Prisma.join([
    Prisma.sql`p.organization_id = ${org}`, Prisma.sql`p.deleted_at IS NULL`, ...where, ...customFilter(org, Prisma.sql`p.id`, entities, input.custom), ...(await taxonomyWhere(tx, org, input)),
    ...(q ? [Prisma.sql`(${Prisma.join([...search.map((c) => contains(c, q)), customSearch(org, Prisma.sql`p.id`, entities, q)], " OR ")})`] : []),
  ], " AND ");
  const { page: at, perPage, skip } = paging(input);
  const from = Prisma.sql`FROM products p LEFT JOIN inventory i ON i.product_id = p.id AND i.variant_id = '' WHERE ${all}`;
  const sort = known(SORTS, input.sort, SORTS.updatedAt);
  const direction = input.dir === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const [ids, [{ total }]] = await Promise.all([
    tx.$queryRaw<{ id: string }[]>`SELECT p.id ${from} ORDER BY ${sort} ${direction}, p.created_at DESC, p.id DESC LIMIT ${perPage} OFFSET ${skip}`,
    tx.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS total ${from}`,
  ]);
  const rows = new Map((await tx.products.findMany({ where: { id: { in: ids.map((r) => r.id) } } })).map((r) => [r.id, r]));
  return { items: await present(tx, org, ids.flatMap((r) => rows.get(r.id) ?? [])), total, page: at, perPage };
}

/** Of the whole catalog, whatever is being filtered: a filter must not change what the business is worth. */
async function kpis(tx: Tx, org: string) {
  const [[count], [stock], currency, byCategory] = await Promise.all([
    tx.$queryRaw<{ total: number; physical: number }[]>`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE kind = 'physical')::int AS physical FROM products WHERE organization_id = ${org} AND deleted_at IS NULL AND kind <> 'service'`,
    tx.$queryRaw<{ low: number; none: number; worth: number | null; priced: number }[]>`SELECT COUNT(*) FILTER (WHERE i.status = 'low_stock')::int AS low, COUNT(*) FILTER (WHERE i.status = 'out_of_stock')::int AS none, SUM(CASE WHEN p.cost IS NULL THEN 0 ELSE i.quantity * COALESCE(v.cost, p.cost) END)::float8 AS worth, COUNT(p.cost)::int AS priced
      FROM inventory i JOIN products p ON p.id = i.product_id AND p.deleted_at IS NULL LEFT JOIN product_variants v ON v.id = i.variant_id WHERE i.organization_id = ${org}`,
    currencyOf(tx, org), breakdown(tx, org, false),
  ]);
  // Nothing has a cost yet: "unknown" is the truth, zero is not.
  return { totalSkus: count.total, physicalCount: count.physical, digitalCount: count.total - count.physical, lowStockCount: stock.low, outOfStockCount: stock.none, inventoryValue: stock.priced ? stock.worth : null, currency, byCategory };
}

export function registerProducts(registry: ActionRegistry, db: Db, events: Events): void {
  const base = { engine: "Catalog", module: "products", role: "USER" } as const;
  const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
  const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
  const one = async (org: string, productId: string) => ({ product: await presentOne(db, org, productId) });
  const goods = async (org: string, productId: string) => {
    const row = await liveProduct(db, org, productId, "goods");
    if (row.kind !== "physical") throw missing();
    return row;
  };

  registry.register([
    defineAction({
      ...read, name: "product.list",
      input: z.object({ ...page, ...taxonomyFilter, kind: z.enum(["physical", "digital"]).nullish(), status: state.nullish(), stockStatus: words(30), warehouseId: id.nullish(), dtype: words(20) }),
      run: async ({ organizationId: org }, input) => {
        const where = [Prisma.sql`p.kind <> 'service'`];
        if (input.kind) where.push(Prisma.sql`p.kind = ${input.kind}`);
        if (input.status) where.push(Prisma.sql`p.active = ${input.status === "active"}`);
        if (input.dtype) where.push(Prisma.sql`p.dtype = ${input.dtype}`);
        if (input.stockStatus) where.push(Prisma.sql`i.status = ${input.stockStatus}`);
        if (input.warehouseId) where.push(Prisma.sql`i.warehouse_id = ${input.warehouseId}`);
        const entities = input.kind ? [`product_${input.kind}`] : ["product_physical", "product_digital"];
        const [list, numbers] = await Promise.all([listed(db, org, where, input, entities, [Prisma.sql`p.name`, Prisma.sql`p.sku`, Prisma.sql`p.barcode`]), kpis(db, org)]);
        return { ...list, kpis: numbers };
      },
    }),
    defineAction({
      ...read, name: "product.get", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const row = await liveProduct(db, org, input.id, "goods");
        if (row.kind !== "physical") return one(org, row.id);
        const moves = await db.stock_moves.findMany({ where: { organization_id: org, product_id: row.id, counterpart: false }, orderBy: { seq: "desc" }, take: 50 });
        return { ...(await one(org, row.id)), movements: await presentMoves(db, org, moves) };
      },
    }),
    defineAction({
      // A hint while typing. The save asks again, and there the database decides.
      ...read, name: "product.checkSku", input: z.object({ sku: words(100), excludeId: id.nullish(), excludeVariantId: id.nullish() }),
      run: async (ctx, { sku, excludeId, excludeVariantId }) => ({
        available: !sku || !(await skuTaken(db, ctx.organizationId, sku, [...(excludeId ? [{ type: "product" as const, id: excludeId }] : []), ...(excludeVariantId ? [{ type: "variant" as const, id: excludeVariantId }] : [])])),
      }),
    }),
    defineAction({
      ...write, name: "product.create", input: wire({ ...PRODUCT, kind: z.enum(["physical", "digital"]).nullish() }),
      run: async (ctx, input) => one(ctx.organizationId, await db.$transaction((tx) => createProduct(tx, by(ctx), input))),
    }),
    defineAction({
      ...write, name: "product.update", input: wire({ ...PRODUCT, id }),
      run: async (ctx, input) => {
        const old = await liveProduct(db, ctx.organizationId, input.id, "goods");
        await db.$transaction((tx) => updateProduct(tx, by(ctx), old, input));
        return one(ctx.organizationId, old.id);
      },
    }),
    defineAction({
      ...write, name: "product.delete", risk: "critical", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const row = await liveProduct(db, org, input.id, "goods");
        await db.$transaction(async (tx) => {
          await refuseInUse(tx, org, "product_id", row.id);
          await retire(tx, [row.id]);
        });
        return { id: row.id, name: row.name };
      },
    }),
    defineAction({
      ...write, name: "product.restore", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const row = await db.products.findFirst({ where: { id: input.id, organization_id: org, kind: { not: "service" }, deleted_at: { not: null } } });
        if (!row) throw missing();
        await db.$transaction((tx) => restore(tx, row));
        return one(org, row.id);
      },
    }),
    defineAction({
      ...write, name: "product.setStatus", input: z.object({ id, status: state }),
      run: async (ctx, input) => {
        const row = await liveProduct(db, ctx.organizationId, input.id, "goods");
        await db.$transaction(async (tx) => syncStock(tx, by(ctx), await tx.products.update({ where: { id: row.id }, data: { active: input.status === "active" } }), {}));
        return one(ctx.organizationId, row.id);
      },
    }),
    defineAction({
      // Asked twice: first how many, then "yes, these many". If somebody added one meanwhile, nothing is deleted.
      ...write, name: "product.deleteAll", role: "ADMIN", risk: "critical", via: ["http"], input: z.object({ dryRun: flag, confirm: whole.nullish() }),
      run: async ({ organizationId: org }, input) =>
        db.$transaction(async (tx) => {
          const rows = await tx.products.findMany({ where: { organization_id: org, deleted_at: null, kind: { not: "service" } }, select: { id: true, name: true }, orderBy: { created_at: "asc" } });
          const used = await onOpenOrders(tx, org, "product_id", rows.map((r) => r.id));
          const skipped = rows.filter((r) => used.has(r.id)).map((r) => ({ ...r, orderNumber: used.get(r.id)!.number }));
          const answer = { total: rows.length, deleted: 0, skippedCount: skipped.length, skipped: skipped.slice(0, 50) };
          if (input.dryRun) return { ...answer, dryRun: true };
          if (input.confirm !== rows.length) throw refuse("catalog_changed", "The number of products changed. Look again before you delete.", { count: rows.length });
          const gone = rows.filter((r) => !used.has(r.id));
          await retire(tx, gone.map((r) => r.id));
          return { ...answer, deleted: gone.length };
        }, { timeout: 60_000 }),
    }),
    defineAction({
      ...write, name: "product.adjustStock", input: z.object({ id, reason: z.enum(REASONS), qty: whole.min(-1e6).max(1e6), note: words(500) }),
      run: async (ctx, input) => {
        const row = await goods(ctx.organizationId, input.id);
        const move = await db.$transaction((tx) => adjust(tx, by(ctx), goodsOf(row.id), input.reason, input.qty, input.note));
        const delta = deltaFor(input.reason, input.qty);
        if (delta < 0) await warnLow(db, events, ctx.organizationId, [{ id: row.id, taken: -delta }]);
        return { ...(await one(ctx.organizationId, row.id)), movement: (await presentMoves(db, ctx.organizationId, [move]))[0] };
      },
    }),
    defineAction({
      ...write, name: "product.move", input: z.object({ id, warehouseId: id, binId: id.nullish(), note: words(500) }),
      run: async (ctx, input) => {
        const row = await goods(ctx.organizationId, input.id);
        const move = await db.$transaction(async (tx) => {
          const { warehouse, bin } = await checkPlace(tx, ctx.organizationId, input, { except: await stockRow(tx, goodsOf(row.id)), anyBin: true });
          return relocate(tx, by(ctx), goodsOf(row.id), { warehouse_id: warehouse.id, bin_id: bin?.id ?? null }, input.note);
        });
        return { ...(await one(ctx.organizationId, row.id)), movement: (await presentMoves(db, ctx.organizationId, [move]))[0] };
      },
    }),
  ]);
}
