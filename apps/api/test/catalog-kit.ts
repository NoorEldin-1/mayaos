import type { Harness } from "./harness";

export type Browser = Awaited<ReturnType<Harness["signedIn"]>>["b"];
export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Runs the actions of the catalog, the warehouses and the orders the way the screens do. */
export const act = (b: Browser, action: string, input: object = {}) => b.post(`/api/app/${action.startsWith("warehouse.") ? "warehouse" : /^(order|procedure)\./.test(action) ? "orders" : "catalog"}/run`, { action, input });
export const done = async (b: Browser, action: string, input: object = {}): Promise<Row> => {
  const res = await act(b, action, input);
  if (res.status !== 200) throw new Error(`${action} answered ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body;
};
export const refused = async (b: Browser, action: string, input: object, code: string): Promise<Row> => {
  const { body } = await act(b, action, input);
  expect([action, body.reason_code]).toEqual([action, code]);
  return body;
};
export const chair = async (b: Browser, over: object = {}): Promise<Row> => (await done(b, "product.create", { input: { kind: "physical", name: "Oak Chair", sku: "CHR-001", price: 250, cost: 120, balance: 10, minStock: 3, ...over } })).product;
export const colour = (over: object = {}) => ({ entityType: "product_physical", type: "select", label: { en: "Colour", ar: "اللون" }, options: ["walnut", "black"].map((value) => ({ value, label: { en: value, ar: "" }, archived: false })), ...over });
export const field = async (b: Browser, over: object = {}): Promise<Row> => (await done(b, "fields.create", { input: colour(over) })).field;
export const category = async (b: Browser, en: string, parentId: string | null = null, ar = ""): Promise<string> => (await done(b, "category.create", { parentId, name: { en, ar } })).category.id;
export const tag = async (b: Browser, name: string): Promise<string> => (await done(b, "tag.create", { name })).tag.id;

/** A warehouse with one zone and two bins, whose codes sort differently as words and as places. */
export async function places(h: Harness, organization_id: string, code = "MAIN") {
  const warehouse = await h.db.warehouses.create({ data: { organization_id, name: code, code } });
  const zone = await h.db.warehouse_zones.create({ data: { organization_id, warehouse_id: warehouse.id, name: "Storage" } });
  const bin = (c: string, data: object = {}) => h.db.warehouse_bins.create({ data: { organization_id, warehouse_id: warehouse.id, zone_id: zone.id, code: c, capacity: 10, ...data } });
  const prefix = code === "MAIN" ? "" : `${code}-`;
  return { warehouse, bin, bin9: await bin(`${prefix}R2-S9-B1`), bin10: await bin(`${prefix}R2-S10-B1`) };
}
/** An order that still waits, with these on it. */
export const openOrder = async (b: Browser, lines: object[], over: object = {}): Promise<Row> => (await done(b, "order.create", { customer: { name: "Sara" }, lines, ...over })).order;
/** Takes an order through its stages, claiming each, until it stands at that one. */
export async function walk(b: Browser, id: string, to: string): Promise<Row> {
  const stage: Record<string, string> = { picking: "picking", packing: "packing", packed: "shipping", shipped: "delivery" };
  for (;;) {
    let { order } = await done(b, "order.get", { id });
    if (order.status === to) return order;
    const wanted = order.status === "new" ? "picking" : stage[order.status];
    if (!order.assignments.some((a: Row) => a.stage === wanted)) order = (await done(b, "procedure.claim", { id, stage: wanted })).order;
    if (order.status === to) return order;
    await done(b, "order.advance", { id });
  }
}
