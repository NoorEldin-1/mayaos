import { Prisma, type product_variants, type products } from "@prisma/client";
import { z } from "zod";
import type { Db } from "../../common/db";
import { known } from "../../common/http";
import { ActionRegistry, defineAction, refuse } from "../actions/registry";
import type { Events } from "../events";
import { by, id, LIMITS, missing, money, page, paging, sent, state, type Tx, whole, wire, words, wrong } from "./core";
import { contains, writeFields } from "./fields";
import { type Axis, availableAxes, axesOf, type Cell, liveOptions, planCells, signatureOf, sizeOf, skuFor } from "./matrix";
import { presentMoves, presentOne, presentVariants } from "./present";
import { liveProduct, syncStock } from "./products";
import { claimSku, renameSku, skuTaken } from "./skus";
import { adjust, checkPlace, deltaFor, goodsOf, opening, REASONS, relocate, stockRow, warnLow } from "./stock";
import { refuseInUse } from "./usage";

const VARIANT = {
  sku: words(100), barcode: words(100), price: money.nullish(), cost: money.nullish(), imageUrl: words(2048), status: state.nullish(), position: whole.min(0).max(1e6).nullish(),
  minStock: whole.min(0).max(1e6).nullish(), warehouseId: id.nullish(), binId: id.nullish(), balance: whole.min(0).max(1e6).nullish(), customFields: z.record(z.string(), z.unknown()).nullish(),
};
type VariantInput = Partial<z.output<z.ZodObject<typeof VARIANT>>>;
const axes = z.array(z.object({ fieldKey: z.string().max(60), values: z.array(z.string().max(200)).max(200) })).max(10).nullish();
const productKey = { productId: id.nullish(), id: id.nullish() };
const duplicate = () => refuse("sku_duplicate", "Another product already has this code.");

/** One combination with its code, its stock and its first pieces. */
export async function insertVariant(tx: Tx, who: ReturnType<typeof by>, product: products, cell: Cell & { revives?: string | null }, fields: Map<string, { id: string }>, position: number, data: VariantInput): Promise<string> {
  const own = { organization_id: who.org };
  const values = { barcode: data.barcode, price: data.price, cost: data.cost, image_url: data.imageUrl, active: data.status !== "inactive", position, sku: cell.sku };
  const row = cell.revives
    ? await tx.product_variants.update({ where: { id: cell.revives }, data: { ...values, barcode: data.barcode ?? null, price: data.price ?? null, cost: data.cost ?? null, deleted_at: null } })
    : await tx.product_variants.create({ data: { ...values, ...own, product_id: product.id, axis_signature: cell.signature } });
  if (!(cell.revives ? await renameSku(tx, who.org, cell.sku, "variant", row.id) : await claimSku(tx, who.org, cell.sku, "variant", row.id))) throw duplicate();
  await tx.product_variant_axis_values.createMany({ data: Object.entries(cell.coords).flatMap(([key, option_value]) => (fields.has(key) ? [{ ...own, variant_id: row.id, field_id: fields.get(key)!.id, option_value }] : [])), skipDuplicates: true });
  const status = row.active && product.active ? "in_stock" : "discontinued";
  const stock = { reorder_point: data.minStock ?? 0, status };
  // The pieces of a combination that comes back are still where they were.
  const kept = cell.revives ? await stockRow(tx, goodsOf(product.id, row.id)) : null;
  if (kept) {
    await tx.inventory.update({ where: { id: kept.id }, data: stock });
    if (data.warehouseId && data.warehouseId !== kept.warehouse_id) await relocate(tx, who, goodsOf(product.id, row.id), { warehouse_id: data.warehouseId, bin_id: data.binId ?? null });
  } else await tx.inventory.create({ data: { ...own, ...goodsOf(product.id, row.id), ...stock, warehouse_id: data.warehouseId, bin_id: data.warehouseId ? data.binId : null } });
  await opening(tx, who, goodsOf(product.id, row.id), data.balance ?? 0);
  await writeFields(tx, who.org, "product_variant", row.id, data.customFields);
  return row.id;
}

export async function nextPosition(tx: Tx, product: string): Promise<number> {
  return ((await tx.product_variants.aggregate({ where: { product_id: product }, _max: { position: true } }))._max.position ?? 0) + 1;
}
export const markVariants = async (tx: Tx, product: string): Promise<void> => {
  await tx.products.update({ where: { id: product }, data: { has_variants: (await tx.product_variants.count({ where: { product_id: product, deleted_at: null } })) > 0 } });
};

const SORTS: Record<string, Prisma.Sql> = { position: Prisma.sql`v.position`, sku: Prisma.sql`LOWER(v.sku)`, price: Prisma.sql`v.price`, status: Prisma.sql`v.active`, balance: Prisma.sql`COALESCE(i.quantity, 0)` };

export function registerVariants(registry: ActionRegistry, db: Db, events: Events): void {
  const base = { engine: "Catalog", module: "products", role: "USER" } as const;
  const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
  const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;

  const live = async (tx: Tx, org: string, variant: string): Promise<product_variants> => {
    const row = await tx.product_variants.findFirst({ where: { id: variant, organization_id: org, deleted_at: null } });
    if (!row) throw missing();
    return row;
  };
  const one = async (org: string, variant: string) => ({ variant: (await presentVariants(db, org, [await live(db, org, variant)]))[0] });
  const physical = async (org: string, input: { productId?: string | null; id?: string | null }): Promise<products> => {
    const row = await liveProduct(db, org, input.productId ?? input.id, "goods");
    // A file has no shelf and nothing a matrix would mean.
    if (row.kind !== "physical") throw refuse("variants_not_supported", "Only a physical product has variations.");
    return row;
  };
  /** From the call, or as they were kept. */
  const chosen = async (org: string, row: products, given: z.output<typeof axes>): Promise<Axis[]> => {
    const out = await axesOf(db, org, given ?? row.variant_axes);
    if (!out.length) throw refuse("variant_axis_required", "Choose what the product differs by first.");
    return out;
  };
  const fits = (size: number): void => {
    if (size > LIMITS.variants) throw wrong(`This would make ${size} variations. The most is ${LIMITS.variants}.`, { max: LIMITS.variants, size });
  };

  registry.register([
    defineAction({
      ...read, name: "variant.list", input: z.object({ ...page, ...productKey, status: state.nullish(), stockStatus: words(30) }),
      run: async ({ organizationId: org }, input) => {
        const product = await liveProduct(db, org, input.productId ?? input.id, "goods");
        const where = [Prisma.sql`v.product_id = ${product.id}`, Prisma.sql`v.deleted_at IS NULL`];
        if (input.status) where.push(Prisma.sql`v.active = ${input.status === "active"}`);
        if (input.stockStatus) where.push(Prisma.sql`i.status = ${input.stockStatus}`);
        const q = input.q?.trim();
        // The signature carries the choices, so "walnut" finds its variations.
        if (q) where.push(Prisma.sql`(${Prisma.join([Prisma.sql`v.sku`, Prisma.sql`v.barcode`, Prisma.sql`v.axis_signature`].map((c) => contains(c, q)), " OR ")})`);
        const { page: at, perPage, skip } = paging(input, 50);
        const from = Prisma.sql`FROM product_variants v LEFT JOIN inventory i ON i.variant_id = v.id WHERE ${Prisma.join(where, " AND ")}`;
        const [ids, [{ total }]] = await Promise.all([
          db.$queryRaw<{ id: string }[]>`SELECT v.id ${from} ORDER BY ${known(SORTS, input.sort, SORTS.position)} ${input.dir === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`}, v.created_at, v.id LIMIT ${perPage} OFFSET ${skip}`,
          db.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS total ${from}`,
        ]);
        const rows = new Map((await db.product_variants.findMany({ where: { id: { in: ids.map((r) => r.id) } } })).map((v) => [v.id, v]));
        return { items: await presentVariants(db, org, ids.flatMap((r) => rows.get(r.id) ?? [])), total, page: at, perPage };
      },
    }),
    defineAction({ ...read, name: "variant.get", input: z.object({ id }), run: (ctx, input) => one(ctx.organizationId, input.id) }),
    defineAction({
      // Looking changes nothing, not even the choice that was looked at.
      ...read, name: "variant.plan", input: z.object({ ...productKey, axes }),
      run: async ({ organizationId: org }, input) => {
        const product = await physical(org, input);
        const by = await chosen(org, product, input.axes);
        fits(sizeOf(by));
        const cells = (await planCells(db, org, product, by)).map(({ revives: _, ...cell }) => cell);
        return { cells, total: cells.length, toCreate: cells.filter((c) => !c.exists).length };
      },
    }),
    defineAction({
      ...write, name: "variant.setAxes", input: z.object({ ...productKey, axes }),
      run: async ({ organizationId: org }, input) => {
        const product = await physical(org, input);
        await chosen(org, product, input.axes);
        if (input.axes) await db.products.update({ where: { id: product.id }, data: { variant_axes: input.axes } });
        return { product: await presentOne(db, org, product.id) };
      },
    }),
    defineAction({
      // Only adds. A combination nobody chooses any more may have been sold, so a person deletes it.
      ...write, name: "variant.generate", input: wire({ ...VARIANT, ...productKey, axes }),
      run: async (ctx, input) => {
        const org = ctx.organizationId;
        const product = await physical(org, input);
        const by_ = await chosen(org, product, input.axes);
        fits(sizeOf(by_));
        const made = await db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM products WHERE id = ${product.id} FOR UPDATE`;
          if (input.axes) await tx.products.update({ where: { id: product.id }, data: { variant_axes: input.axes } });
          const cells = (await planCells(tx, org, product, by_)).filter((c) => !c.exists);
          const data: VariantInput = { ...pickDefaults(input) };
          if (input.warehouseId === undefined && input.binId === undefined) {
            // They lie beside the product unless somebody says otherwise.
            const home = await stockRow(tx, goodsOf(product.id));
            if (home?.warehouse_id) Object.assign(data, { warehouseId: home.warehouse_id, binId: home.bin_id });
          }
          if (data.warehouseId && cells.length) await checkPlace(tx, org, data, { needed: cells.length, anyBin: true });
          const fields = new Map(by_.map((a) => [a.key, a.field]));
          let position = await nextPosition(tx, product.id);
          const ids: string[] = [];
          for (const cell of cells) ids.push(await insertVariant(tx, by(ctx), product, cell, fields, position++, data));
          await markVariants(tx, product.id);
          return ids;
        }, { timeout: 60_000 });
        const rows = await db.product_variants.findMany({ where: { id: { in: made } }, orderBy: { position: "asc" } });
        return { items: await presentVariants(db, org, rows), created: made.length };
      },
    }),
    defineAction({
      ...write, name: "variant.create", input: wire({ ...VARIANT, productId: id, options: z.record(z.string(), z.coerce.string()).nullish() }),
      run: async (ctx, input) => {
        const org = ctx.organizationId;
        const product = await physical(org, input);
        const coords = input.options ?? {};
        const fields = await availableAxes(db, org);
        if (!Object.keys(coords).length) throw refuse("variant_axis_required", "Choose what this variation differs by.");
        const unknown = Object.keys(coords).filter((k) => !fields.has(k));
        if (unknown.length) throw wrong(`Unknown variation option: ${unknown.join(", ")}.`, { keys: unknown });
        for (const [key, value] of Object.entries(coords)) if (!liveOptions(fields.get(key)!).includes(value)) throw wrong(`"${value}" is not a choice of ${key}.`, { keys: [key] });
        const signature = signatureOf(coords);
        const made = await db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM products WHERE id = ${product.id} FOR UPDATE`;
          fits((await tx.product_variants.count({ where: { product_id: product.id, deleted_at: null } })) + 1);
          const old = await tx.product_variants.findUnique({ where: { product_id_axis_signature: { product_id: product.id, axis_signature: signature } } });
          if (old && !old.deleted_at) throw wrong("That combination already exists.");
          if (input.warehouseId) await checkPlace(tx, org, input, { anyBin: true });
          const sku = input.sku || (old?.sku ?? (await skuFor(tx, org, product, coords)));
          if (await skuTaken(tx, org, sku, old ? [{ type: "variant", id: old.id }] : [])) throw duplicate();
          const made = await insertVariant(tx, by(ctx), product, { coords, signature, sku, revives: old?.id }, fields, await nextPosition(tx, product.id), input);
          await markVariants(tx, product.id);
          return made;
        });
        return one(org, made);
      },
    }),
    defineAction({
      ...write, name: "variant.update", input: wire({ ...VARIANT, id }),
      run: async (ctx, input) => {
        const org = ctx.organizationId;
        const old = await live(db, org, input.id);
        const product = await liveProduct(db, org, old.product_id, "goods");
        await db.$transaction(async (tx) => {
          if (input.warehouseId) await checkPlace(tx, org, input, { except: await stockRow(tx, goodsOf(product.id, old.id)), anyBin: true });
          if (input.sku && !(await renameSku(tx, org, input.sku, "variant", old.id))) throw duplicate();
          const row = await tx.product_variants.update({
            where: { id: old.id },
            // An empty price means "as the product"; zero means free.
            data: { ...sent(input, { barcode: "barcode", imageUrl: "image_url", price: "price", cost: "cost" }), ...(input.position === undefined || input.position === null ? {} : { position: input.position }), ...(input.sku ? { sku: input.sku.trim() } : {}), ...(input.status ? { active: input.status === "active" } : {}) },
          });
          await syncStock(tx, by(ctx), product, input, row);
          await writeFields(tx, org, "product_variant", old.id, input.customFields);
        });
        return one(org, old.id);
      },
    }),
    defineAction({
      ...write, name: "variant.bulkUpdate", input: wire({ productId: id, ids: z.array(id).max(1000).nullish(), price: money.nullish(), cost: money.nullish(), minStock: whole.min(0).max(1e6).nullish(), status: state.nullish() }),
      run: async (ctx, input) => {
        const product = await liveProduct(db, ctx.organizationId, input.productId, "goods");
        const data = { ...sent(input, { price: "price", cost: "cost" }), ...(input.status ? { active: input.status === "active" } : {}) };
        if (!Object.keys(data).length && input.minStock === undefined) throw wrong("Nothing to apply.");
        const updated = await db.$transaction(async (tx) => {
          const rows = await tx.product_variants.findMany({ where: { product_id: product.id, deleted_at: null, ...(input.ids?.length ? { id: { in: input.ids } } : {}) } });
          for (const row of rows) await syncStock(tx, by(ctx), product, { minStock: input.minStock }, Object.keys(data).length ? await tx.product_variants.update({ where: { id: row.id }, data }) : row);
          return rows.length;
        });
        return { updated };
      },
    }),
    defineAction({
      ...write, name: "variant.delete", risk: "critical", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const row = await live(db, org, input.id);
        await db.$transaction(async (tx) => {
          await refuseInUse(tx, org, "variant_id", row.id);
          await tx.inventory.updateMany({ where: { variant_id: row.id }, data: { status: "discontinued" } });
          await tx.product_variants.update({ where: { id: row.id }, data: { deleted_at: new Date() } });
          await markVariants(tx, row.product_id);
        });
        return { id: row.id, name: row.sku };
      },
    }),
    defineAction({
      ...write, name: "variant.adjustStock", input: z.object({ id, reason: z.enum(REASONS), qty: whole.min(-1e6).max(1e6), note: words(500) }),
      run: async (ctx, input) => {
        const row = await live(db, ctx.organizationId, input.id);
        const move = await db.$transaction((tx) => adjust(tx, by(ctx), goodsOf(row.product_id, row.id), input.reason, input.qty, input.note));
        const delta = deltaFor(input.reason, input.qty);
        if (delta < 0) await warnLow(db, events, ctx.organizationId, [{ id: row.product_id, variant_id: row.id, taken: -delta }]);
        return { ...(await one(ctx.organizationId, row.id)), movement: (await presentMoves(db, ctx.organizationId, [move]))[0] };
      },
    }),
    defineAction({
      ...write, name: "variant.move", input: z.object({ id, warehouseId: id, binId: id.nullish(), note: words(500) }),
      run: async (ctx, input) => {
        const row = await live(db, ctx.organizationId, input.id);
        const goods = goodsOf(row.product_id, row.id);
        const move = await db.$transaction(async (tx) => {
          const { warehouse, bin } = await checkPlace(tx, ctx.organizationId, input, { except: await stockRow(tx, goods), anyBin: true });
          return relocate(tx, by(ctx), goods, { warehouse_id: warehouse.id, bin_id: bin?.id ?? null }, input.note);
        });
        return { ...(await one(ctx.organizationId, row.id)), movement: (await presentMoves(db, ctx.organizationId, [move]))[0] };
      },
    }),
  ]);
}

/** What one form says about all the new variations at once. A code or a barcode is of one only. */
const pickDefaults = ({ balance, minStock, price, cost, status, warehouseId, binId }: VariantInput): VariantInput => ({ balance, minStock, price, cost, status, warehouseId, binId });
