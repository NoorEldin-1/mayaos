import type { catalog_fields, products } from "@prisma/client";
import type { Tx } from "./core";
import { skuTaken } from "./skus";

interface Option { value: string; label?: { en?: string; ar?: string }; archived?: boolean }
export const liveOptions = (field: Pick<catalog_fields, "options">): string[] => ((field.options ?? []) as unknown as Option[]).filter((o) => !o.archived).map((o) => String(o.value));

export interface Axis { key: string; field: catalog_fields; values: string[] }
export interface Cell { coords: Record<string, string>; signature: string; sku: string }

/** The fields a product can differ by, whatever this product uses of them. */
export async function availableAxes(tx: Tx, org: string): Promise<Map<string, catalog_fields>> {
  const rows = await tx.catalog_fields.findMany({ where: { organization_id: org, entity_type: "product_physical", is_variant_axis: true, type: "select", deleted_at: null } });
  return new Map(rows.map((f) => [f.field_key, f]));
}

/** What this product chose, as far as the fields still offer it. Always in one order, so one combination has one spelling. */
export async function axesOf(tx: Tx, org: string, chosen: unknown): Promise<Axis[]> {
  const fields = await availableAxes(tx, org);
  const out: Axis[] = [];
  for (const { fieldKey, values } of (Array.isArray(chosen) ? chosen : []) as { fieldKey?: string; values?: unknown[] }[]) {
    const field = fields.get(String(fieldKey ?? ""));
    if (!field || out.some((a) => a.key === field.field_key)) continue;
    const live = liveOptions(field);
    const kept = [...new Set((values ?? []).map(String))].filter((v) => live.includes(v));
    if (kept.length) out.push({ key: field.field_key, field, values: kept });
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : 1));
}

export const sizeOf = (axes: Axis[]): number => (axes.length ? axes.reduce((n, a) => n * a.values.length, 1) : 0);
const sorted = (coords: Record<string, string>) => Object.entries(coords).sort(([a], [b]) => (a < b ? -1 : 1));
export const signatureOf = (coords: Record<string, string>): string => sorted(coords).map(([k, v]) => `${k}=${v}`).join("|");

/** CHAIR-001-BLAC-M: the code of the product and a word for each choice. A choice in Arabic becomes its place in the row. */
export const stemOf = (sku: string | null, coords: Record<string, string>): string => [sku, ...sorted(coords).map(([, v], i) => v.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() || `OPT${i + 1}`)].join("-");
export async function skuFor(tx: Tx, org: string, product: Pick<products, "sku">, coords: Record<string, string>, planned: Set<string> = new Set()): Promise<string> {
  const stem = stemOf(product.sku, coords);
  for (let n = 1; ; n++) {
    const sku = n === 1 ? stem : `${stem}-${n}`;
    if (!planned.has(sku.toLowerCase()) && !(await skuTaken(tx, org, sku))) return sku;
  }
}

/** Every combination the choices make, whether it exists or not. */
export async function planCells(tx: Tx, org: string, product: Pick<products, "id" | "sku">, axes: Axis[]): Promise<(Cell & { revives: string | null; exists: boolean })[]> {
  if (!axes.length) return [];
  let coords: Record<string, string>[] = [{}];
  for (const a of axes) coords = coords.flatMap((c) => a.values.map((v) => ({ ...c, [a.key]: v })));
  const known = new Map((await tx.product_variants.findMany({ where: { product_id: product.id }, select: { id: true, sku: true, axis_signature: true, deleted_at: true } })).map((v) => [v.axis_signature, v]));
  const planned = new Set<string>();
  const out = [];
  for (const c of coords) {
    const signature = signatureOf(c);
    const old = known.get(signature);
    // A combination that was deleted comes back as itself, with its code and its history.
    const sku = old ? old.sku : await skuFor(tx, org, product, c, planned);
    planned.add(sku.toLowerCase());
    out.push({ coords: c, signature, sku, exists: Boolean(old && !old.deleted_at), revives: old?.deleted_at ? old.id : null });
  }
  return out;
}
