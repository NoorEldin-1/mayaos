import { randomUUID } from "node:crypto";
import type { products, warehouses } from "@prisma/client";
import { refuse } from "../actions/registry";
import type { Actor } from "../support";
import { type Tx, wrong } from "./core";
import { syncStock } from "./products";
import { claimSku, nextSku, renameSku } from "./skus";
import { ensureStorage, freeWarehouseCode } from "./stock";
import { codeTaken } from "./warehouses";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const duplicate = () => refuse("sku_duplicate", "Another product already has this code.");

/** The short form of a product keeps the same rules as the full one: one code each, and a stock row for what has a shelf. */
export async function productRow(tx: Tx, data: Row, old: Row | null, me: Actor): Promise<Row> {
  const org = me.org.id;
  if (old) {
    if (data.kind && data.kind !== old.kind) throw wrong("The kind of a product cannot change. Add a new one instead.", { field: "kind" });
    const { sku, ...rest } = data;
    if (sku && !(await renameSku(tx, org, sku, "product", old.id))) throw duplicate();
    if (old.kind === "physical") await syncStock(tx, { org, id: me.user.id, name: me.user.name }, { ...(old as products), ...rest }, { minStock: data.low_stock_at });
    // What is sold keeps a code. Only a service may go without.
    if (sku === null && old.kind === "service") await tx.catalog_skus.deleteMany({ where: { owner_type: "product", owner_id: old.id } });
    return { ...rest, ...(sku || (sku === null && old.kind === "service") ? { sku } : {}) };
  }
  const id = randomUUID();
  const kind = data.kind ?? "physical";
  const sku = data.sku ? ((await claimSku(tx, org, data.sku, "product", id)) ? data.sku : null) : kind === "service" ? undefined : await nextSku(tx, org, kind === "digital" ? "DGT" : "GEN", id);
  if (sku === null) throw duplicate();
  if (kind === "physical") await tx.inventory.create({ data: { organization_id: org, product_id: id, reorder_point: data.low_stock_at ?? 0, status: data.active === false ? "discontinued" : "in_stock" } });
  return { ...data, id, kind, sku, created_by: me.user.id, ...(kind === "service" ? { service_type: "onsite", service_cat: "offline" } : {}) };
}

export async function warehouseRow(tx: Tx, data: Row, old: Row | null, me: Actor): Promise<Row> {
  const org = me.org.id;
  const { code: typed, ...rest } = data;
  const code: string | undefined = typed?.toUpperCase();
  if (code && code !== old?.code) await codeTaken(tx, org, code, old?.id);
  if (old) return { ...rest, ...(code ? { code } : {}) };
  const made: Pick<warehouses, "id" | "organization_id" | "code"> = { id: randomUUID(), organization_id: org, code: code ?? (await freeWarehouseCode(tx, org)) };
  await ensureStorage(tx, made);
  return { ...rest, id: made.id, code: made.code };
}
