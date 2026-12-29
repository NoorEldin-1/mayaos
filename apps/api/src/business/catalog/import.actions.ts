import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { Db } from "../../common/db";
import type { Separator } from "../../shared/sheet";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { checkedRows, FILE, forget, imported, mappings, part, summed } from "../file-import";
import { hasRole } from "../support";
import { by, flag, type Tx } from "./core";
import { type Cell, type Item, type Options, type Plan, planFile } from "./import-plan";
import { firstWarehouse } from "./stock";
import { insertVariant } from "./variants";

/** The columns an import may change. One that a row does not mention stays as it is, also when its cell is empty. */
const TYPES = {
  name: "text", description: "text", active: "boolean", price: "numeric", cost: "numeric", tax_rate: "numeric", image_url: "text", category_id: "text", barcode: "text", uom: "text", low_stock_at: "int", dtype: "text", delivery: "text", delivery_value: "text",
  service_type: "text", service_cat: "text", duration_min: "int", max_attendees: "int", platform: "text", task_type: "text", service_location: "text", available_time: "text", client_location_required: "boolean",
} as const;
const list = (make: (column: string, type: string) => string, types: Record<string, string> = TYPES): Prisma.Sql => Prisma.raw(Object.entries(types).map(([c, t]) => make(c, t)).join(", "));
const SET = list((c) => `"${c}" = COALESCE(x."${c}", p."${c}")`);
const READ = list((c, t) => `"${c}" ${t}`);

/** Thousands of rows in a few questions, because one question for each would keep the shop waiting for minutes. */
async function write(tx: Tx, who: ReturnType<typeof by>, plan: Plan): Promise<void> {
  const own = { organization_id: who.org };
  await make(tx, own, plan);

  const [fresh, old] = [plan.items.filter((i) => i.creating), plan.items.filter((i) => !i.creating)];
  const columns = (i: Item) => ({ ...i.columns, ...(i.category ? { category_id: i.category } : {}) });
  for (const rows of part(fresh, 500)) {
    await tx.products.createMany({ data: rows.map((i) => ({ ...(columns(i) as { name: string }), ...own, id: i.id, kind: i.kind, sku: i.sku || null, created_by: who.id })) });
    const coded = rows.filter((i) => i.sku);
    if (coded.length) await tx.catalog_skus.createMany({ data: coded.map((i) => ({ ...own, sku: i.sku, sku_key: i.sku.toLowerCase(), owner_type: "product", owner_id: i.id })) });
  }
  // A service of another kind keeps nothing of the old one.
  const retyped = old.filter((i) => i.retyped).map((i) => i.id);
  if (retyped.length) await tx.products.updateMany({ where: { ...own, id: { in: retyped } }, data: { employee_id: null, duration_min: null, max_attendees: null, platform: null, task_type: null, service_location: null, available_time: null, client_location_required: false } });
  for (const rows of part(old)) {
    await tx.$executeRaw`UPDATE products p SET ${SET}, updated_at = CURRENT_TIMESTAMP FROM jsonb_to_recordset(${JSON.stringify(rows.map((i) => ({ id: i.id, ...columns(i) })))}::jsonb) AS x("id" text, ${READ}) WHERE p.id = x.id AND p.organization_id = ${who.org}`;
  }
  // Zero means "no warning", as in the form.
  for (const rows of part(plan.items.filter((i) => i.minStock === 0))) await tx.products.updateMany({ where: { ...own, id: { in: rows.map((i) => i.id) } }, data: { low_stock_at: null } });

  /* ── Stock ── */
  const goods = fresh.filter((i) => i.kind === "physical");
  const home = [...goods, ...plan.cells].some((g) => g.balance > 0) ? (await firstWarehouse(tx, who.org)).id : "";
  const stocked = async (rows: { product: string; variant: string; active: boolean; place?: { warehouse: string; bin: string | null }; balance: number; minStock?: number }[]): Promise<void> => {
    for (const some of part(rows)) {
      await tx.inventory.createMany({ data: some.map((r) => ({ ...own, product_id: r.product, variant_id: r.variant, warehouse_id: r.place?.warehouse, bin_id: r.place?.bin, reorder_point: r.minStock ?? 0, status: r.active ? "in_stock" : "discontinued" })) });
      // What it starts with is a move like any other.
      const moves = some.filter((r) => r.balance > 0);
      if (moves.length) await tx.stock_moves.createMany({ data: moves.map((r) => ({ ...own, product_id: r.product, variant_id: r.variant, quantity: r.balance, warehouse_id: r.place?.warehouse ?? home, bin_id: r.place?.bin, reason: "stock_in", type: "inbound", note: "Opening balance", user_id: who.id, user_name: who.name })) });
    }
  };
  await stocked(goods.map((i) => ({ product: i.id, variant: "", active: i.columns.active !== false, place: i.place, balance: i.balance, minStock: i.minStock })));
  // Of a product that is here only the warning and whether it is sold. How many there are is changed by moves alone.
  const known = old.filter((i) => i.kind === "physical" && (i.minStock !== undefined || i.columns.active !== undefined)).map((i) => ({ product: i.id, variant: "", least: i.minStock, active: i.deleted ? undefined : i.columns.active }));
  const restate = async (rows: { product: string; variant: string; least?: number; active?: unknown }[]): Promise<void> => {
    for (const some of part(rows)) await tx.$executeRaw`UPDATE inventory i SET reorder_point = COALESCE(x.least, i.reorder_point), status = CASE WHEN x.active IS FALSE THEN 'discontinued' WHEN x.active AND i.status = 'discontinued' THEN 'in_stock' ELSE i.status END, updated_at = CURRENT_TIMESTAMP
      FROM jsonb_to_recordset(${JSON.stringify(some)}::jsonb) AS x(product text, variant text, least int, active boolean) WHERE i.organization_id = ${who.org} AND i.product_id = x.product AND i.variant_id = x.variant`;
  };
  await restate(known);

  /* ── Variations ── */
  const above = new Map((await tx.products.findMany({ where: { ...own, id: { in: [...new Set(plan.cells.map((c) => c.product))] } } })).map((p) => [p.id, p]));
  const places = new Map((await tx.inventory.findMany({ where: { product_id: { in: [...above.keys()] }, variant_id: "" }, select: { product_id: true, warehouse_id: true, bin_id: true } })).map((i) => [i.product_id, i]));
  const room = await rooms(tx, who.org, plan.cells.filter((c) => !c.exists && !c.place).flatMap((c) => places.get(c.product)?.bin_id ?? []));
  const beside = (c: Cell): { warehouse: string; bin: string | null } | undefined => {
    if (c.place) return c.place;
    const at = places.get(c.product);
    return at?.warehouse_id ? { warehouse: at.warehouse_id, bin: at.bin_id && room(at.bin_id) ? at.bin_id : null } : undefined;
  };
  const made = plan.cells.filter((c) => !c.exists && !c.revives);
  for (const rows of part(made)) {
    await tx.product_variants.createMany({ data: rows.map((c) => ({ ...own, ...c.columns, id: c.id, product_id: c.product, sku: c.sku, axis_signature: c.signature, position: c.position })) });
    await tx.catalog_skus.createMany({ data: rows.map((c) => ({ ...own, sku: c.sku, sku_key: c.sku.toLowerCase(), owner_type: "variant", owner_id: c.id })) });
    await tx.product_variant_axis_values.createMany({ data: rows.flatMap((c) => Object.entries(c.coords).map(([key, option_value]) => ({ ...own, variant_id: c.id, field_id: plan.axes.get(key)!.id, option_value }))) });
  }
  await stocked(made.map((c) => ({ product: c.product, variant: c.id, active: c.columns.active !== false && above.get(c.product)!.active, place: beside(c), balance: c.balance, minStock: c.minStock })));
  // One that was deleted comes back as itself, with its history. There are never many.
  for (const c of plan.cells.filter((x) => x.revives)) {
    const at = beside(c);
    await insertVariant(tx, who, above.get(c.product)!, { ...c }, plan.axes, c.position, { price: c.columns.price, cost: c.columns.cost, barcode: c.columns.barcode, status: c.columns.active === false ? "inactive" : "active", balance: c.balance, minStock: c.minStock, warehouseId: at?.warehouse, binId: at?.bin });
  }
  const kept = plan.cells.filter((c) => c.exists);
  for (const rows of part(kept)) {
    await tx.$executeRaw`UPDATE product_variants v SET price = COALESCE(x.price, v.price), cost = COALESCE(x.cost, v.cost), barcode = COALESCE(x.barcode, v.barcode), active = COALESCE(x.active, v.active), updated_at = CURRENT_TIMESTAMP
      FROM jsonb_to_recordset(${JSON.stringify(rows.map((c) => ({ id: c.id, ...c.columns })))}::jsonb) AS x(id text, price numeric, cost numeric, barcode text, active boolean) WHERE v.id = x.id AND v.organization_id = ${who.org}`;
  }
  await restate(kept.filter((c) => c.columns.active !== undefined).map((c) => ({ product: c.product, variant: c.id, active: c.columns.active && above.get(c.product)!.active })));
  if (above.size) await tx.products.updateMany({ where: { id: { in: [...above.keys()] } }, data: { has_variants: true } });
  for (const i of plan.items) if (i.axes.length && !i.deleted) await tx.products.update({ where: { id: i.id }, data: { variant_axes: i.axes } });

  /* ── What hangs from them ── */
  const values = [...plan.items, ...plan.cells].flatMap((r) => r.values.map((v) => ({ ...v, entity_id: r.id })));
  for (const rows of part(values)) {
    await tx.$executeRaw`INSERT INTO catalog_field_values (id, organization_id, field_id, entity_type, entity_id, field_key, value_text, value_number, value_json, is_null, updated_at)
      SELECT gen_random_uuid()::text, ${who.org}, x.field_id, x.entity_type, x.entity_id, x.field_key, x.value_text, x.value_number, NULLIF(x.value_json, 'null'::jsonb), false, CURRENT_TIMESTAMP
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(field_id text, entity_type text, entity_id text, field_key text, value_text text, value_number numeric, value_json jsonb)
      ON CONFLICT (field_id, entity_id) DO UPDATE SET value_text = EXCLUDED.value_text, value_number = EXCLUDED.value_number, value_json = EXCLUDED.value_json, is_null = false, updated_at = CURRENT_TIMESTAMP`;
  }
  const tagged = plan.items.filter((i) => i.tags);
  if (tagged.length) await tx.catalog_taggables.deleteMany({ where: { ...own, product_id: { in: tagged.map((i) => i.id) } } });
  for (const data of part(tagged.flatMap((i) => i.tags!.map((tag_id) => ({ ...own, tag_id, product_id: i.id }))))) await tx.catalog_taggables.createMany({ data });
  // Only added: what is offered already keeps its price there.
  for (const data of part(plan.items.flatMap((i) => i.offers.map((o, n) => ({ ...own, addition_id: o.id, product_id: i.id, price: o.price, sort_order: 100 + n }))))) await tx.catalog_product_additions.createMany({ data, skipDuplicates: true });
}

/** Whether one more fits in a bin, counted while they are handed out. */
async function rooms(tx: Tx, org: string, ids: string[]): Promise<(bin: string) => boolean> {
  const wanted = { in: [...new Set(ids)] };
  const bins = new Map((await tx.warehouse_bins.findMany({ where: { organization_id: org, id: wanted } })).map((b) => [b.id, b]));
  const left = new Map((await tx.inventory.groupBy({ by: ["bin_id"], where: { organization_id: org, bin_id: wanted }, _count: true })).map((r) => [r.bin_id!, r._count]));
  return (id) => {
    const bin = bins.get(id);
    const n = left.get(id) ?? 0;
    if (!bin || (bin.capacity > 0 && n >= bin.capacity)) return false;
    left.set(id, n + 1);
    return true;
  };
}

/** The words the file needs and the workspace does not have. Whoever imports saw their names first. */
async function make(tx: Tx, own: { organization_id: string }, plan: Plan): Promise<void> {
  // One spelling is what a file has. The other language is left for a person.
  if (plan.categories.length) await tx.catalog_categories.createMany({ data: plan.categories.map((c) => ({ ...own, id: c.id, parent_id: c.parent, name: { en: c.name, ar: "" }, depth: c.depth, sort_order: c.order })) });
  if (plan.tags.length) await tx.catalog_tags.createMany({ data: plan.tags.map((t) => ({ ...own, id: t.id, name: t.name, name_key: t.key })) });
  if (plan.additions.length) await tx.catalog_additions.createMany({ data: plan.additions.map((a) => ({ ...own, id: a.id, name: a.name, name_key: a.key, default_price: a.price, source: "import" })) });
  for (const { field, values } of plan.options) {
    const options = [...((field.options ?? []) as Prisma.JsonArray), ...values.map((o) => ({ value: o.value, label: { en: o.label, ar: "" }, archived: false }))];
    await tx.catalog_fields.update({ where: { id: field.id }, data: { options } });
    field.options = options as Prisma.JsonArray;
  }
}

const separator = z.string().max(10).nullish();
const INPUT = z.object({ ...FILE, createMissing: flag, categorySeparator: separator, listSeparator: separator });
const kind = z.object({ entity: z.enum(["product", "service"]) });

export function registerImport(registry: ActionRegistry, db: Db): void {
  const base = { engine: "Catalog", module: "products", role: "USER" } as const;
  const run = async (ctx: ActionContext, entity: "product" | "service", input: z.output<typeof INPUT>) => {
    const rows = checkedRows(input.rows);
    const words = Boolean(input.createMissing);
    const options: Options = { levels: input.categorySeparator as Separator, list: input.listSeparator as Separator, words, shape: words && (!ctx.me || hasRole(ctx.me.role, "ADMIN")) };
    const look = async (tx: Tx) => {
      const plan = await planFile(tx, ctx.organizationId, entity, rows, options);
      const summary = { ...summed(plan.rows), newCategories: plan.paths, newTags: plan.tags.map((t) => t.name), newOptions: plan.options.map((o) => ({ fieldKey: o.field.field_key, values: o.values.map((v) => v.label) })), newAdditions: plan.additions.map((a) => ({ name: a.name, price: a.price })) };
      if (summary.errors === rows.length) throw refuse("import_no_valid_rows", "No row in this file can be imported.", summary);
      return { plan, summary };
    };
    if (input.dryRun) return (await look(db)).summary;
    return imported(db, ctx, entity, input, async (tx) => {
      const { plan, summary } = await look(tx);
      await write(tx, by(ctx), plan);
      return summary;
    });
  };
  registry.register([
    ...(["product", "service"] as const).map((entity) => defineAction({ ...base, name: `${entity}.import`, risk: "risky", via: ["http", "agent", "api"], reads: (input) => Boolean(input.dryRun), input: INPUT, run: (ctx, input) => run(ctx, entity, input) })),
    defineAction({ ...base, name: "import.mappings", risk: "safe", via: ["http"], reads: true, input: kind, run: (ctx, { entity }) => mappings(db, ctx.organizationId, entity) }),
    defineAction({ ...base, name: "import.forgetMapping", risk: "risky", via: ["http"], input: kind.extend({ key: z.string().min(1).max(190) }), run: (ctx, { entity, key }) => forget(db, ctx.organizationId, entity, key) }),
  ]);
}
