import { randomUUID } from "node:crypto";
import type { catalog_additions, inventory, order_lines, product_variants, products } from "@prisma/client";
import { z } from "zod";
import { cut } from "../../common/http";
import { refuse } from "../actions/registry";
import { id, missing, money, type Tx, whole, words, wrong } from "../catalog/core";
import { capOf, labelOf } from "../catalog/present";
import { goodsKey } from "../catalog/stock";
import { affordable } from "../resources";
import { round2 } from "../support";

export const LINE = z.object({
  refType: z.enum(["product", "variant", "service"]).nullish(), refId: id.nullish(), qty: whole.max(1e6).nullish(),
  /** Empty means the price of the catalog. */
  unitPrice: money.nullish(), discount: money.nullish(),
  /** An add-on brings no price: it is the one of that add-on with that product. */
  additions: z.array(z.object({ additionId: id.nullish(), qty: whole.max(1e6).nullish(), text: words(5000) })).max(50).nullish(),
});
export const LINES = z.array(LINE).max(100).nullish();
export type LineInput = z.output<typeof LINE>;
export type PlannedLine = Omit<order_lines, "organization_id" | "order_id" | "sort_order" | "created_at" | "updated_at" | "net" | "tax" | "gross" | "unit_price" | "unit_cost" | "tax_rate" | "discount" | "started_at" | "completed_at" | "scheduled_at" | "assigned_to"> & {
  unit_price: number; unit_cost: number | null; discount: number; tax_rate: number; net: number; tax: number; gross: number;
  assigned_to: string | null; scheduled_at: Date | null; started_at: Date | null; completed_at: Date | null;
};

const count = (n: number | null | undefined): number => Math.max(1, n ?? 1);
const some = (ids: (string | null | undefined)[]): string[] => [...new Set(ids.filter((v): v is string => Boolean(v)))];

/** Rounded on each line, so that the lines always add up to the total under them. */
export function priced<T extends { qty: number; unit_price: number; discount: number }>(line: T, rate: number): T & { tax_rate: number; net: number; tax: number; gross: number } {
  const net = Math.max(0, round2(round2(line.qty * line.unit_price) - line.discount));
  const tax = round2((net * rate) / 100);
  return { ...line, tax_rate: rate, net, tax, gross: round2(net + tax) };
}
export function totalsOf(lines: { net: unknown; tax: unknown; gross: unknown; discount: unknown }[]): { subtotal: number; discount: number; tax: number; total: number } {
  const sum = (key: "net" | "tax" | "gross" | "discount") => round2(lines.reduce((s, l) => s + Number(l[key]), 0));
  return { subtotal: sum("net"), discount: sum("discount"), tax: sum("tax"), total: affordable(sum("gross")) };
}

/** Takes the products first, always in the same order, so two orders cannot both hold the last piece. */
export async function lockProducts(tx: Tx, ids: (string | null | undefined)[]): Promise<void> {
  const all = some(ids).sort();
  if (all.length) await tx.$queryRaw`SELECT id FROM products WHERE id = ANY(${all}) ORDER BY id FOR UPDATE`;
}

/** The counter is raised on its own: an edit of the product never writes an old number over it. */
export const sell = (tx: Tx, product: string, quantity: number): Promise<number> => tx.$executeRaw`UPDATE products SET sold = GREATEST(0, sold + ${quantity}::int) WHERE id = ${product}`;
export const hold = (tx: Tx, product: string, variant: string | null, quantity: number): Promise<number> =>
  tx.$executeRaw`UPDATE inventory SET reserved_quantity = GREATEST(0, reserved_quantity + ${quantity}::int) WHERE product_id = ${product} AND variant_id = ${variant ?? ""}`;

/** Holds the pieces and counts the copies of these lines, or gives them back. */
export async function claim(tx: Tx, lines: Pick<order_lines, "line_kind" | "product_id" | "variant_id" | "qty" | "qty_reserved">[], way: 1 | -1): Promise<void> {
  for (const l of lines) {
    if (l.line_kind === "physical" && l.product_id && l.qty_reserved) await hold(tx, l.product_id, l.variant_id, way * l.qty_reserved);
    if (l.line_kind === "digital" && l.product_id) await sell(tx, l.product_id, way * l.qty);
  }
}

/**
 * Turns what was asked for into lines with the names and prices of the catalog, and refuses what cannot be sold.
 * What the order already holds counts as free for it, or changing a note on the last piece would be refused.
 */
export async function planLines(tx: Tx, org: string, rows: LineInput[] | null | undefined, rate: number, old: order_lines[] = []): Promise<PlannedLine[]> {
  if (!rows?.length) throw refuse("order_empty", "An order needs at least one item.");
  const own = { organization_id: org };
  const additions = await tx.catalog_additions.findMany({ where: { ...own, id: { in: some(rows.flatMap((r) => (r.additions ?? []).map((a) => a.additionId))) } } });
  const variants = await tx.product_variants.findMany({ where: { ...own, id: { in: some([...rows.map((r) => (r.refType === "variant" ? r.refId : null)), ...additions.map((a) => (a.link_type === "variant" ? a.link_id : null))]) } } });
  const ids = some([...rows.map((r) => (r.refType === "variant" ? null : r.refId)), ...variants.map((v) => v.product_id), ...additions.map((a) => (a.link_type === "variant" ? null : a.link_id)), ...old.map((l) => l.product_id)]);
  await lockProducts(tx, ids);
  const [goods, stock, pairs] = await Promise.all([
    tx.products.findMany({ where: { ...own, id: { in: ids } } }), tx.inventory.findMany({ where: { product_id: { in: ids } } }),
    tx.catalog_product_additions.findMany({ where: { ...own, product_id: { in: ids }, addition_id: { in: additions.map((a) => a.id) } } }),
  ]);
  const product = (key: string | null | undefined): products | undefined => goods.find((p) => p.id === key);
  const variant = (key: string | null | undefined): product_variants | undefined => variants.find((v) => v.id === key);
  const shelf = (p: products, v?: product_variants): inventory | undefined => stock.find((s) => s.product_id === p.id && s.variant_id === (v?.id ?? ""));

  const held = new Map<string, number>();
  for (const l of old) {
    const key = l.line_kind === "digital" ? `copies:${l.product_id}` : goodsKey(l.product_id ?? "", l.variant_id);
    held.set(key, (held.get(key) ?? 0) + (l.line_kind === "digital" ? l.qty : l.qty_reserved));
  }
  const claimed = new Map<string, number>();
  const want = (key: string, qty: number): number => {
    claimed.set(key, (claimed.get(key) ?? 0) + qty);
    return claimed.get(key)!;
  };
  /** The same shelf can be asked for by several lines, so the whole order is added up, not one line. */
  const check = (kind: string, p: products, v: product_variants | undefined, qty: number, where: object, name: string): void => {
    if (kind === "physical") {
      const key = goodsKey(p.id, v?.id);
      const row = shelf(p, v);
      const available = Math.max(0, (row?.quantity ?? 0) - (row?.reserved_quantity ?? 0)) + (held.get(key) ?? 0);
      const needed = want(key, qty);
      if (available < needed) throw refuse("insufficient_stock", `Only ${available} of ${name} available, but ${needed} asked for.`, { balance: available, available, needed, sku: v?.sku ?? p.sku, name, ...where });
    }
    if (kind === "digital" && p.limit_mode === "limited") {
      const key = `copies:${p.id}`;
      const limit = p.limit_qty ?? 0;
      const sold = Math.max(0, p.sold - (held.get(key) ?? 0));
      const needed = want(key, qty);
      if (sold + needed > limit) throw refuse("digital_limit_exceeded", `Only ${Math.max(0, limit - sold)} of ${name} left, but ${needed} asked for.`, { sold, limit, available: Math.max(0, limit - sold), needed, name, ...where });
    }
  };
  const blank = { parent_line_id: null, addition_id: null, capture_text: null, addition_scales: false, qty_shipped: 0, job_status: null as string | null, duration_min: null as number | null, assigned_to: null, scheduled_at: null, started_at: null, completed_at: null };

  const plan: PlannedLine[] = [];
  for (const [index, row] of rows.entries()) {
    const v = row.refType === "variant" ? variant(row.refId) : undefined;
    const p = row.refType === "variant" ? product(v?.product_id) : product(row.refId);
    const type = row.refType ?? (p?.kind === "service" ? "service" : "product");
    // Something deleted stays on the order it is on, and cannot be sold again.
    const known = p && old.some((l) => l.product_id === p.id && l.variant_id === (v?.id ?? null));
    if (!p || (type === "variant" && !v) || (type === "service") !== (p.kind === "service") || (!known && (p.deleted_at || v?.deleted_at))) throw refuse("not_found", "That catalog item no longer exists.", { index });
    // "A shirt" cannot be fetched from a shelf; "a black shirt, size M" can.
    if (type === "product" && p.has_variants) throw wrong(`Choose which ${p.name}.`, { index, field: "refId" });
    const kind = p.kind === "service" ? "service" : v ? "physical" : p.kind === "digital" ? "digital" : "physical";
    const qty = count(row.qty);
    const name = v ? `${p.name} (${labelOf(v.axis_signature)})` : p.name;
    check(kind, p, v, qty, { index }, name);
    const place = kind === "physical" ? shelf(p, v) : undefined;
    const host = {
      ...blank, id: randomUUID() as string, item_type: type, product_id: p.id, variant_id: v?.id ?? null, sku: v?.sku ?? p.sku, name, line_kind: kind, qty,
      unit_price: row.unitPrice ?? round2(Number(v?.price ?? p.price)), unit_cost: v?.cost ?? p.cost ? Number(v?.cost ?? p.cost) : null, discount: row.discount ?? 0,
      qty_reserved: kind === "physical" ? qty : 0, warehouse_id: place?.warehouse_id ?? null, bin_id: place?.bin_id ?? null, job_status: kind === "service" ? "requested" : null, duration_min: kind === "service" ? p.duration_min : null,
    };
    plan.push(priced(host, rate));

    for (const [additionIndex, child] of (row.additions ?? []).entries()) {
      const where = { index, additionIndex };
      const a: catalog_additions | undefined = additions.find((x) => x.id === child.additionId);
      if (!a) throw refuse("not_found", "That add-on no longer exists.", where);
      const extra = { ...where, additionName: a.name };
      const pair = pairs.find((x) => x.addition_id === a.id && x.product_id === p.id);
      if (!pair) throw refuse("addition_not_offered", `"${a.name}" is not available as an add-on for that item.`, extra);
      if (!a.active || a.deleted_at) throw refuse("addition_inactive", `"${a.name}" is no longer available as an add-on.`, extra);
      const asked = count(child.qty);
      const max = capOf(a, pair);
      if (asked > max) throw refuse("addition_qty_exceeded", `You can add at most ${max} × "${a.name}" here.`, { ...extra, max });
      // Without the words nobody can make it: the baker does not know what to write.
      const text = child.text?.trim() ?? "";
      if (a.capture === "text" && !a.capture_optional && !text) throw refuse("addition_text_required", `"${a.name}" needs the text to use before the order can be placed.`, extra);
      const lv = a.link_type === "variant" ? variant(a.link_id) : undefined;
      const linked = a.link_type === "variant" ? product(lv?.product_id) : a.link_type ? product(a.link_id) : undefined;
      const live = linked && !linked.deleted_at && !lv?.deleted_at ? linked : undefined;
      const real = live && live.kind !== "service" ? live : undefined;
      const childKind = real ? (lv ? "physical" : real.kind === "digital" ? "digital" : "physical") : a.kind === "service" && a.creates_job ? "service" : "addon";
      // One screen protector for each phone, but one gift wrap for all of them.
      const n = a.scales_with_parent ? asked * qty : asked;
      if (real) check(childKind, real, lv, n, where, a.name);
      const at = real && childKind === "physical" ? shelf(real, lv) : undefined;
      const cost = live ? lv?.cost ?? live.cost : null;
      plan.push(priced({
        ...blank, id: randomUUID() as string, parent_line_id: host.id, item_type: "addition", addition_id: a.id, product_id: real?.id ?? null, variant_id: real ? lv?.id ?? null : null, sku: real ? lv?.sku ?? real.sku : null,
        name: a.name, capture_text: text ? cut(text, Math.max(1, a.capture_max)) : null, addition_scales: a.scales_with_parent, line_kind: childKind, qty: n, unit_price: Number(pair.price ?? a.default_price), unit_cost: cost === null ? null : Number(cost), discount: 0,
        qty_reserved: childKind === "physical" ? n : 0, warehouse_id: at?.warehouse_id ?? null, bin_id: at?.bin_id ?? null, job_status: childKind === "service" ? "requested" : null,
      }, rate));
    }
  }
  return keepJobs(plan, old);
}

/** Changing the items must not lose who does the work and when: a job that is still there goes on as it was. */
function keepJobs(plan: PlannedLine[], old: order_lines[]): PlannedLine[] {
  const waiting = old.filter((l) => l.line_kind === "service");
  return plan.map((line) => {
    if (line.line_kind !== "service") return line;
    const at = waiting.findIndex((l) => l.addition_id === line.addition_id && l.product_id === line.product_id);
    if (at < 0) return line;
    const [was] = waiting.splice(at, 1);
    return { ...line, job_status: was.job_status, assigned_to: was.assigned_to, scheduled_at: was.scheduled_at, duration_min: was.duration_min, started_at: was.started_at, completed_at: was.completed_at };
  });
}

/** The lines of an order, written as planned, with what they hold. */
export async function writeLines(tx: Tx, org: string, order: string, plan: PlannedLine[]): Promise<void> {
  await tx.order_lines.createMany({ data: plan.map((line, sort_order) => ({ ...line, organization_id: org, order_id: order, sort_order })) });
  await claim(tx, plan, 1);
}

export const orderOf = async (tx: Tx, org: string, key: string | null | undefined, lock = true) => {
  if (key && lock) await tx.$queryRaw`SELECT id FROM orders WHERE id = ${key} FOR UPDATE`;
  const row = key ? await tx.orders.findFirst({ where: { id: key, organization_id: org } }) : null;
  if (!row) throw missing("This order no longer exists.");
  return row;
};
export const linesOf = (tx: Tx, order: string): Promise<order_lines[]> => tx.order_lines.findMany({ where: { order_id: order }, orderBy: [{ sort_order: "asc" }, { id: "asc" }] });
