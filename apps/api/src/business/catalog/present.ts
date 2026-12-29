import type { catalog_additions, catalog_categories, catalog_fields, catalog_product_additions, catalog_tags, inventory, product_variants, products, stock_moves } from "@prisma/client";
import { settingsOf } from "../support";
import type { Db } from "../../common/db";
import type { Tx } from "./core";
import { fieldValues } from "./fields";
import { nameOf, tagsOf } from "./taxonomy";
import { partnersOf } from "./template";

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const unique = (ids: (string | null | undefined)[]): string[] => [...new Set(ids.filter((v): v is string => Boolean(v)))];

export const currencyOf = async (tx: Tx, org: string): Promise<string> => (await settingsOf(tx as Db, org)).currency;

/** Names and codes for the ids on a page of rows, asked for once. */
async function codes(tx: Tx, org: string, warehouses: (string | null | undefined)[], bins: (string | null | undefined)[]) {
  const [w, b] = await Promise.all([
    tx.warehouses.findMany({ where: { organization_id: org, id: { in: unique(warehouses) } }, select: { id: true, code: true } }),
    tx.warehouse_bins.findMany({ where: { organization_id: org, id: { in: unique(bins) } }, select: { id: true, code: true } }),
  ]);
  const warehouse = new Map(w.map((x) => [x.id, x.code]));
  const bin = new Map(b.map((x) => [x.id, x.code]));
  // An id whose warehouse is gone is not shown as if it were still there.
  return { warehouse: (id?: string | null) => (id && warehouse.has(id) ? { id, code: warehouse.get(id)! } : null), bin: (id?: string | null) => (id && bin.has(id) ? { id, code: bin.get(id)! } : null) };
}
type Codes = Awaited<ReturnType<typeof codes>>;

const place = (at: Codes, stock: inventory | null | undefined) => {
  const warehouse = at.warehouse(stock?.warehouse_id);
  const bin = at.bin(stock?.bin_id);
  return { balance: stock?.quantity ?? 0, reserved: stock?.reserved_quantity ?? 0, minStock: stock?.reorder_point ?? 0, warehouseId: warehouse?.id ?? null, warehouseCode: warehouse?.code ?? null, binId: bin?.id ?? null, bin: bin?.code ?? null };
};

/** Products and services as the screens, the assistant and the files see them. The one place their shape is written. */
export async function present(tx: Tx, org: string, rows: products[]): Promise<Record<string, unknown>[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [currency, values, tags, stock, employees, categories] = await Promise.all([
    currencyOf(tx, org), fieldValues(tx, org, ids), tagsOf(tx, ids),
    tx.inventory.findMany({ where: { product_id: { in: ids }, variant_id: "" } }),
    tx.hr_employees.findMany({ where: { organization_id: org, id: { in: unique(rows.map((r) => r.employee_id)) } }, select: { id: true, name: true } }),
    tx.catalog_categories.findMany({ where: { organization_id: org, deleted_at: null, id: { in: unique(rows.map((r) => r.category_id)) } }, select: { id: true } }),
  ]);
  const at = await codes(tx, org, stock.map((s) => s.warehouse_id), stock.map((s) => s.bin_id));
  return rows.map((p) => {
    const base = {
      id: p.id, name: p.name, description: p.description, status: p.active ? "active" : "inactive", kind: p.kind, price: Number(p.price), cost: num(p.cost), currency, taxRate: num(p.tax_rate), imageUrl: p.image_url,
      categoryId: categories.some((c) => c.id === p.category_id) ? p.category_id : null, tags: tags.get(p.id) ?? [], customFields: values.get(p.id) ?? {}, supplierId: p.supplier_id,
      createdBy: p.created_by, createdAt: p.created_at, updatedAt: p.updated_at, deletedAt: p.deleted_at,
    };
    if (p.kind === "service") {
      const employee = employees.find((e) => e.id === p.employee_id);
      return {
        ...base, cat: p.service_cat, type: p.service_type,
        ...(p.service_type === "time" ? { employeeId: employee?.id ?? null, employeeName: employee?.name ?? null, durationMin: p.duration_min ?? 0, maxAttendees: p.max_attendees ?? 1, platform: p.platform ?? "other" }
          : p.service_type === "task" ? { taskType: p.task_type ?? "" }
          : p.service_type === "instore" ? { location: p.service_location ?? "", availableTime: p.available_time ?? "" }
          : { clientLocationRequired: p.client_location_required }),
      };
    }
    if (p.kind === "digital") {
      return {
        ...base, sku: p.sku, dtype: p.dtype ?? "other", limit: p.limit_mode === "limited" ? { mode: "limited", qty: p.limit_qty ?? 0 } : { mode: "unlimited" }, delivery: p.delivery ?? "download_link", deliveryValue: p.delivery_value,
        access: p.access_mode === "subscription" ? { mode: "subscription", autoRenew: p.auto_renew } : { mode: "fixed", period: p.access_period ?? "lifetime" }, sold: p.sold,
      };
    }
    const row = stock.find((s) => s.product_id === p.id);
    return { ...base, sku: p.sku, barcode: p.barcode, uom: p.uom, ...place(at, row), stockStatus: p.active ? row?.status ?? "out_of_stock" : "discontinued", hasVariants: p.has_variants, variantAxes: p.variant_axes ?? [] };
  });
}

export async function presentOne(tx: Tx, org: string, id: string): Promise<Record<string, unknown>> {
  return (await present(tx, org, [await tx.products.findFirstOrThrow({ where: { id, organization_id: org } })]))[0];
}

/** "colour=black|size=m" back into its parts. */
export const optionsOf = (signature: string): Record<string, string> => Object.fromEntries(signature.split("|").filter(Boolean).map((part) => [part.slice(0, part.indexOf("=")), part.slice(part.indexOf("=") + 1)]));
export const labelOf = (signature: string): string => Object.values(optionsOf(signature)).map((v) => (v.charAt(0).toUpperCase() + v.slice(1)).replace(/_/g, " ")).join(" / ");

export async function presentVariants(tx: Tx, org: string, rows: product_variants[]): Promise<Record<string, unknown>[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [currency, values, stock, parents] = await Promise.all([
    currencyOf(tx, org), fieldValues(tx, org, ids), tx.inventory.findMany({ where: { variant_id: { in: ids } } }),
    tx.products.findMany({ where: { id: { in: unique(rows.map((r) => r.product_id)) } }, select: { id: true, price: true, cost: true } }),
  ]);
  const at = await codes(tx, org, stock.map((s) => s.warehouse_id), stock.map((s) => s.bin_id));
  return rows.map((v) => {
    const row = stock.find((s) => s.variant_id === v.id);
    const parent = parents.find((p) => p.id === v.product_id);
    return {
      id: v.id, productId: v.product_id, sku: v.sku, barcode: v.barcode, price: num(v.price), cost: num(v.cost),
      // Empty means "as the product", so both are told: what was typed and what it comes to.
      effectivePrice: Number(v.price ?? parent?.price ?? 0), currency, imageUrl: v.image_url, status: v.active ? "active" : "inactive", position: v.position,
      axisSignature: v.axis_signature, options: optionsOf(v.axis_signature), label: labelOf(v.axis_signature), ...place(at, row), stockStatus: v.active ? row?.status ?? "out_of_stock" : "discontinued",
      customFields: values.get(v.id) ?? {}, createdAt: v.created_at, updatedAt: v.updated_at, deletedAt: v.deleted_at,
    };
  });
}

/** One line of the ledger. A move between places changes no number, so it says where from and where to. */
export async function presentMoves(tx: Tx, org: string, rows: stock_moves[]): Promise<Record<string, unknown>[]> {
  if (!rows.length) return [];
  const [goods, variants, users] = await Promise.all([
    tx.products.findMany({ where: { organization_id: org, id: { in: unique(rows.map((r) => r.product_id)) } }, select: { id: true, name: true, sku: true } }),
    tx.product_variants.findMany({ where: { organization_id: org, id: { in: unique(rows.map((r) => r.variant_id)) } }, select: { id: true, sku: true, axis_signature: true } }),
    tx.users.findMany({ where: { id: { in: unique(rows.map((r) => (r.user_name ? null : r.user_id))) } }, select: { id: true, name: true } }),
  ]);
  const at = await codes(tx, org, rows.flatMap((r) => [r.warehouse_id, r.from_warehouse_id]), rows.flatMap((r) => [r.bin_id, r.from_bin_id]));
  return rows.map((m) => {
    const product = goods.find((p) => p.id === m.product_id);
    const variant = variants.find((v) => v.id === m.variant_id);
    const moved = m.type === "transfer";
    const came = moved || m.quantity >= 0;
    const from = moved ? [m.from_warehouse_id, m.from_bin_id] : came ? [null, null] : [m.warehouse_id, m.bin_id];
    const to = came ? [m.warehouse_id, m.bin_id] : [null, null];
    return {
      id: m.id, productId: product?.id ?? null, variantId: variant?.id ?? null, variantOptions: variant ? optionsOf(variant.axis_signature) : null, productName: product?.name ?? "", sku: variant?.sku ?? product?.sku ?? "",
      type: m.type ?? "adjustment", reason: m.reason, qtyDelta: moved ? 0 : m.quantity, moved: moved ? Math.abs(m.quantity) : 0, balanceAfter: m.balance_after ?? 0,
      fromWarehouseId: at.warehouse(from[0])?.id ?? null, fromWarehouseCode: at.warehouse(from[0])?.code ?? null, fromBin: at.bin(from[1])?.code ?? null,
      toWarehouseId: at.warehouse(to[0])?.id ?? null, toWarehouseCode: at.warehouse(to[0])?.code ?? null, toBin: at.bin(to[1])?.code ?? null,
      note: m.note, orderId: m.order_id, referenceType: m.reference_type, referenceId: m.reference_id, userId: m.user_id, userName: m.user_name || (users.find((u) => u.id === m.user_id)?.name ?? "—"), at: m.created_at,
    };
  });
}

export const presentField = (d: catalog_fields) => ({
  id: d.id, entityType: d.entity_type, key: d.field_key, tier: d.tier, type: d.type, label: nameOf(d.label), helpText: d.help_text ? nameOf(d.help_text) : null, required: d.is_required,
  defaultValue: (d.default_value as { v?: unknown } | null)?.v ?? null, options: d.options, validation: d.validation, optionSource: d.option_source, group: d.group_name, order: d.sort_order,
  visible: d.visible, showInTable: d.show_in_table, isFilterable: d.is_filterable, isSearchable: d.is_searchable, readOnly: d.read_only, showWhen: d.show_when, linkedWith: partnersOf(d.entity_type, d.field_key),
  isVariantAxis: d.is_variant_axis, aiEnrichable: d.ai_enrichable, knowledgeIndexed: d.knowledge_indexed, deletedAt: d.deleted_at, createdAt: d.created_at, updatedAt: d.updated_at,
});

export const presentCategory = (c: catalog_categories, counts: Map<string, number>) => ({ id: c.id, parentId: c.parent_id, name: nameOf(c.name), depth: c.depth, order: c.sort_order, productCount: counts.get(c.id) ?? 0, createdAt: c.created_at });
export const presentTag = (t: catalog_tags, counts: Map<string, number>) => ({ id: t.id, name: t.name, usageCount: counts.get(t.id) ?? 0 });

export const presentAddition = (a: catalog_additions, uses = 0) => ({
  id: a.id, name: a.name, kind: a.kind, status: a.active ? "active" : "inactive", description: a.description, defaultPrice: Number(a.default_price), scalesWithParent: a.scales_with_parent, createsJob: a.creates_job,
  capture: a.capture, captureLabel: a.capture_label ? nameOf(a.capture_label) : null, captureOptional: a.capture_optional, captureMax: a.capture_max, maxQty: a.max_qty, linkType: a.link_type, linkId: a.link_id, usageCount: uses,
});

/** Nobody orders more than this of one add-on for one line, whatever was typed. */
export const HARD_MAX_QTY = 99;
export const capOf = (a: Pick<catalog_additions, "max_qty">, pair: Pick<catalog_product_additions, "max_qty">): number => Math.min(HARD_MAX_QTY, ...[a.max_qty, pair.max_qty].filter((n): n is number => Boolean(n && n > 0)));
/** An add-on on one product, at the price of that product. Empty means "the usual price", zero means free. */
export const presentOffer = (pair: catalog_product_additions, a: catalog_additions) => ({
  additionId: a.id, name: a.name, kind: a.kind, price: Number(pair.price ?? a.default_price), priceInherited: pair.price === null, defaultPrice: Number(a.default_price), required: pair.required, maxQty: capOf(a, pair), ownMaxQty: pair.max_qty,
  capture: a.capture, captureLabel: a.capture_label ? nameOf(a.capture_label) : null, captureOptional: a.capture_optional, captureMax: a.capture_max, scalesWithParent: a.scales_with_parent, sortOrder: pair.sort_order,
});
