import { Prisma, type warehouses } from "@prisma/client";
import { z } from "zod";
import type { Db } from "../../common/db";
import { ActionRegistry, defineAction, refuse } from "../actions/registry";
import { EXPORT_MAX, id, missing, page, paging, sent, type Tx, wire, words, wrong } from "./core";
import { contains, customFilter, customSearch, fieldValues, writeFields } from "./fields";
import { optionsOf, presentMoves } from "./present";
import { ensureStorage } from "./stock";

const STATUS = z.enum(["active", "maintenance", "inactive"]);
const WAREHOUSE = { name: words(255), code: words(50), status: STATUS.nullish(), address: words(500), managerId: id.nullish(), contact: words(255), customFields: z.record(z.string(), z.unknown()).nullish() };
type WarehouseInput = Partial<z.output<z.ZodObject<typeof WAREHOUSE>>>;

interface Rollup { skuCount: number; totalQty: number; lowStockCount: number; outOfStockCount: number }
const NOTHING: Rollup = { skuCount: 0, totalQty: 0, lowStockCount: 0, outOfStockCount: 0 };

/** What lies where: each product in its home, and wherever else some of it was put. */
const placed = (org: string) => Prisma.sql`(
  SELECT i.id, i.product_id, i.variant_id, at.warehouse_id, COALESCE(l.qty, 0)::int AS quantity, i.status, i.reorder_point, CASE WHEN at.warehouse_id = i.warehouse_id THEN i.bin_id END AS bin_id
  FROM inventory i JOIN products p ON p.id = i.product_id AND p.deleted_at IS NULL
  CROSS JOIN LATERAL (SELECT i.warehouse_id WHERE i.warehouse_id IS NOT NULL UNION SELECT m.warehouse_id FROM stock_moves m WHERE m.product_id = i.product_id AND m.variant_id = i.variant_id GROUP BY m.warehouse_id HAVING SUM(m.quantity) <> 0) at
  LEFT JOIN LATERAL (SELECT SUM(m.quantity) AS qty FROM stock_moves m WHERE m.product_id = i.product_id AND m.variant_id = i.variant_id AND m.warehouse_id = at.warehouse_id) l ON TRUE
  WHERE i.organization_id = ${org})`;

export async function rollups(tx: Tx, org: string): Promise<Map<string, Rollup>> {
  const rows = await tx.$queryRaw<(Rollup & { id: string })[]>`SELECT s.warehouse_id AS id, COUNT(*)::int AS "skuCount", SUM(s.quantity)::int AS "totalQty", COUNT(*) FILTER (WHERE s.status = 'low_stock')::int AS "lowStockCount", COUNT(*) FILTER (WHERE s.status = 'out_of_stock')::int AS "outOfStockCount" FROM ${placed(org)} s GROUP BY 1`;
  return new Map(rows.map(({ id: warehouse, ...r }) => [warehouse, r]));
}

async function present(tx: Tx, org: string, rows: warehouses[], sums: Map<string, Rollup>) {
  const [values, managers] = await Promise.all([fieldValues(tx, org, rows.map((r) => r.id)), tx.hr_employees.findMany({ where: { organization_id: org, id: { in: rows.flatMap((r) => r.manager_id ?? []) } }, select: { id: true, name: true } })]);
  return rows.map((w) => {
    const manager = managers.find((m) => m.id === w.manager_id);
    return { id: w.id, name: w.name, code: w.code, address: w.location, managerId: manager?.id ?? null, managerName: manager?.name ?? null, contact: w.contact, status: w.status, customFields: values.get(w.id) ?? {}, ...(sums.get(w.id) ?? NOTHING), createdAt: w.created_at };
  });
}

/** R2-S9 comes before R2-S10, as they stand in the aisle. */
export function compareBins(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  const parts = (s: string) => s.split("-").map((p) => Number(p.replace(/\D/g, "")) || 0);
  const [left, right] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(left.length, right.length); i++) if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) - (right[i] ?? 0);
  return a < b ? -1 : a > b ? 1 : 0;
}

async function columns(tx: Tx, org: string, data: WarehouseInput) {
  if (data.managerId && !(await tx.hr_employees.count({ where: { id: data.managerId, organization_id: org } }))) throw missing("This employee no longer exists.");
  return { ...sent(data, { address: "location", managerId: "manager_id", contact: "contact" }), ...(data.name ? { name: data.name } : {}), ...(data.status ? { status: data.status } : {}) };
}
export const codeTaken = async (tx: Tx, org: string, code: string, except?: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`warehouse:${org}`}))`;
  if (await tx.warehouses.count({ where: { organization_id: org, code, ...(except ? { id: { not: except } } : {}) } })) throw refuse("warehouse_code_duplicate", "Another warehouse has this code.");
};

/** What was moved here stays in the ledger; only a warehouse with nothing in it can go. */
export async function removeWarehouse(tx: Tx, org: string, warehouse: string): Promise<void> {
  const own = { organization_id: org, warehouse_id: warehouse };
  await tx.$queryRaw`SELECT id FROM warehouses WHERE id = ${warehouse} FOR UPDATE`;
  const held = (await rollups(tx, org)).get(warehouse);
  if (held) throw refuse("warehouse_has_stock", `${held.skuCount} products are kept here. Move them first.`, { skuCount: held.skuCount, totalQty: held.totalQty });
  await tx.inventory.updateMany({ where: own, data: { warehouse_id: null, bin_id: null } });
  await tx.orders.updateMany({ where: own, data: { warehouse_id: null } });
  await tx.order_lines.updateMany({ where: own, data: { warehouse_id: null, bin_id: null } });
  await tx.purchase_orders.updateMany({ where: own, data: { warehouse_id: null } });
  await tx.shipments.updateMany({ where: own, data: { warehouse_id: null } });
  await tx.warehouse_bins.deleteMany({ where: own });
  await tx.warehouse_zones.deleteMany({ where: own });
  await tx.catalog_field_values.deleteMany({ where: { organization_id: org, entity_type: "warehouse", entity_id: warehouse } });
  await tx.warehouses.delete({ where: { id: warehouse } });
}

export function registerWarehouses(registry: ActionRegistry, db: Db): void {
  const base = { engine: "Warehouse", module: "warehouse", role: "USER" } as const;
  const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
  const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
  const own = async (org: string, warehouse: string) => {
    const row = await db.warehouses.findFirst({ where: { id: warehouse, organization_id: org } });
    if (!row) throw missing("This warehouse no longer exists.");
    return row;
  };
  const one = async (org: string, warehouse: string) => ({ warehouse: (await present(db, org, [await own(org, warehouse)], await rollups(db, org)))[0] });

  registry.register([
    defineAction({
      ...read, name: "warehouse.list", input: z.object({ ...page, status: STATUS.nullish() }),
      run: async ({ organizationId: org }, input) => {
        const q = input.q?.trim();
        const where = [Prisma.sql`w.organization_id = ${org}`, ...customFilter(org, Prisma.sql`w.id`, ["warehouse"], input.custom)];
        if (input.status) where.push(Prisma.sql`w.status = ${input.status}`);
        if (q) where.push(Prisma.sql`(${Prisma.join([...[Prisma.sql`w.name`, Prisma.sql`w.code`, Prisma.sql`w.location`, Prisma.sql`e.name`].map((c) => contains(c, q)), customSearch(org, Prisma.sql`w.id`, ["warehouse"], q)], " OR ")})`);
        const ids = await db.$queryRaw<{ id: string }[]>`SELECT w.id FROM warehouses w LEFT JOIN hr_employees e ON e.id = w.manager_id WHERE ${Prisma.join(where, " AND ")}`;
        const sums = await rollups(db, org);
        const all = await present(db, org, await db.warehouses.findMany({ where: { id: { in: ids.map((r) => r.id) } } }), sums);
        const letters = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
        const sign = input.dir === "desc" ? -1 : 1;
        all.sort((a, b) => sign * (input.sort === "skuCount" || input.sort === "totalQty" ? a[input.sort] - b[input.sort] : input.sort === "code" ? letters.compare(a.code ?? "", b.code ?? "") : letters.compare(a.name, b.name)));
        const { page: at, perPage, skip } = paging(input);
        const sum = (key: keyof Rollup) => all.reduce((s, w) => s + w[key], 0);
        return { items: all.slice(skip, skip + perPage), total: all.length, page: at, perPage, kpis: { warehouseCount: all.length, physicalSkus: sum("skuCount"), lowStockAlerts: sum("lowStockCount"), outOfStockAlerts: sum("outOfStockCount") } };
      },
    }),
    defineAction({ ...read, name: "warehouse.get", input: z.object({ id }), run: (ctx, input) => one(ctx.organizationId, input.id) }),
    defineAction({
      ...write, name: "warehouse.create", input: wire(WAREHOUSE),
      run: async ({ organizationId: org }, input) => {
        const code = input.code?.toUpperCase();
        if (!input.name || !code) throw wrong("A name and a code are required.", { field: input.name ? "code" : "name" });
        const row = await db.$transaction(async (tx) => {
          await codeTaken(tx, org, code);
          const made = await tx.warehouses.create({ data: { ...(await columns(tx, org, input)), name: input.name!, code, organization_id: org } });
          await writeFields(tx, org, "warehouse", made.id, input.customFields);
          await ensureStorage(tx, made);
          return made;
        });
        return one(org, row.id);
      },
    }),
    defineAction({
      ...write, name: "warehouse.update", input: wire({ ...WAREHOUSE, id }),
      run: async ({ organizationId: org }, input) => {
        const old = await own(org, input.id);
        const code = input.code?.toUpperCase();
        await db.$transaction(async (tx) => {
          if (code && code !== old.code) await codeTaken(tx, org, code, old.id);
          await tx.warehouses.update({ where: { id: old.id }, data: { ...(await columns(tx, org, input)), ...(code ? { code } : {}) } });
          await writeFields(tx, org, "warehouse", old.id, input.customFields);
        });
        return one(org, old.id);
      },
    }),
    defineAction({
      ...write, name: "warehouse.delete", risk: "critical", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const row = await own(org, input.id);
        await db.$transaction((tx) => removeWarehouse(tx, org, row.id));
        return { id: row.id, name: row.name };
      },
    }),
    defineAction({
      ...read, name: "warehouse.stockDetail", input: z.object({ ...page, id, stockStatus: words(30) }),
      run: async ({ organizationId: org }, input) => {
        const warehouse = await own(org, input.id);
        const q = input.q?.trim();
        const where = [Prisma.sql`s.warehouse_id = ${warehouse.id}`];
        if (input.stockStatus) where.push(Prisma.sql`s.status = ${input.stockStatus}`);
        if (q) where.push(Prisma.sql`(${Prisma.join([Prisma.sql`p.name`, Prisma.sql`COALESCE(v.sku, p.sku)`, Prisma.sql`b.code`].map((c) => contains(c, q)), " OR ")})`);
        const rows = await db.$queryRaw<{ id: string; product_id: string; variant_id: string; axis_signature: string | null; name: string; sku: string; bin_id: string | null; bin: string | null; quantity: number; reorder_point: number; status: string }[]>`
          SELECT s.id, s.product_id, s.variant_id, v.axis_signature, p.name, COALESCE(v.sku, p.sku) AS sku, s.bin_id, b.code AS bin, s.quantity, s.reorder_point, s.status
          FROM ${placed(org)} s JOIN products p ON p.id = s.product_id LEFT JOIN product_variants v ON v.id = s.variant_id LEFT JOIN warehouse_bins b ON b.id = s.bin_id WHERE ${Prisma.join(where, " AND ")} ORDER BY p.name, sku LIMIT ${EXPORT_MAX}`;
        // In the order somebody walks past them.
        rows.sort((a, b) => compareBins(a.bin, b.bin));
        const { page: at, perPage, skip } = paging(input, 25);
        return {
          items: rows.slice(skip, skip + perPage).map((r) => ({ productId: r.product_id, variantId: r.variant_id || null, variantOptions: r.axis_signature ? optionsOf(r.axis_signature) : null, name: r.name, sku: r.sku, binId: r.bin_id, bin: r.bin, balance: r.quantity, minStock: r.reorder_point, stockStatus: r.status })),
          total: rows.length, page: at, perPage, ...(await one(org, warehouse.id)),
        };
      },
    }),
    defineAction({
      ...read, name: "warehouse.movements", input: z.object({ page: page.page, perPage: page.perPage, id: id.nullish(), productId: id.nullish(), variantId: id.nullish(), type: words(30), from: words(40), to: words(40) }),
      run: async ({ organizationId: org }, input) => {
        const date = (value: string | null | undefined, end = false): Date | undefined => {
          if (!value) return undefined;
          const at = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T${end ? "23:59:59.999" : "00:00:00.000"}Z` : value);
          if (Number.isNaN(at.getTime())) throw wrong("The date is not valid.", { field: end ? "to" : "from" });
          return at;
        };
        const where: Prisma.stock_movesWhereInput = { organization_id: org, counterpart: false, created_at: { gte: date(input.from), lte: date(input.to, true) } };
        if (input.productId) where.product_id = input.productId;
        if (input.variantId) where.variant_id = input.variantId;
        if (input.type) where.type = input.type;
        // What left it is part of its story too, and so is what came before the goods arrived.
        if (input.id) {
          const here = await db.inventory.findMany({ where: { organization_id: org, warehouse_id: input.id }, select: { product_id: true, variant_id: true } });
          where.OR = [{ warehouse_id: input.id }, { from_warehouse_id: input.id }, ...here.map((g) => ({ product_id: g.product_id, variant_id: g.variant_id }))];
        }
        const { page: at, perPage, skip } = paging(input, 25);
        const [rows, total] = await Promise.all([db.stock_moves.findMany({ where, orderBy: { seq: "desc" }, skip, take: perPage }), db.stock_moves.count({ where })]);
        return { items: await presentMoves(db, org, rows), total, page: at, perPage };
      },
    }),
  ]);
}
