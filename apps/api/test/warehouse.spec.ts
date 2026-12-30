import { ActionRegistry } from "../src/business/actions/registry";
import { WarehouseAutopilot } from "../src/business/warehouse/autopilot.service";
import { WarehouseAi } from "../src/business/warehouse/warehouse-ai.service";
import { type Browser, chair, done as catalog, field, openOrder, places, type Row } from "./catalog-kit";
import { fake, type Harness, startApp } from "./harness";

const KEYS = ["OPENAI_API_KEY", "SEND_ENABLED", "SEND_ALLOWLIST", "SEND_QUIET_START", "SEND_QUIET_END", "AI_TENANT_DAILY_USD_CAP"];
const day = (n = 0) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe("The warehouse", () => {
  let h: Harness;
  const before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  beforeAll(async () => { h = await startApp(); });
  beforeEach(async () => {
    await h.reset();
    for (const key of KEYS) delete process.env[key];
    Object.assign(process.env, { OPENAI_API_KEY: "test", SEND_QUIET_START: "0", SEND_QUIET_END: "0" });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    for (const key of KEYS) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    await h.app.close();
  });

  const act = (b: Browser, action: string, input: object = {}) => b.post("/api/app/warehouse/run", { action, input });
  const done = async (b: Browser, action: string, input: object = {}): Promise<Row> => {
    const res = await act(b, action, input);
    if (res.status !== 200) throw new Error(`${action} answered ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body;
  };
  const refused = async (b: Browser, action: string, input: object, code: string): Promise<Row> => {
    const { body } = await act(b, action, input);
    expect([action, body.reason_code]).toEqual([action, code]);
    return body;
  };
  const item = async (b: Browser, sku: string, quantity: number, over: object = {}): Promise<string> => (await done(b, "create_item", { sku, product_name: `Item ${sku}`, quantity, reorder_point: 2, ...over })).item_id;
  const shelf = (id: string) => h.db.inventory.findUniqueOrThrow({ where: { id } });
  const moves = (type?: string) => h.db.stock_moves.findMany({ where: { counterpart: false, note: { not: "Opening balance" }, ...(type ? { type } : {}) }, orderBy: { seq: "asc" } });
  const says = (content: unknown) =>
    fake(() => {
      if (content === null) return { status: 500, error: { message: "down" } };
      return { model: "gpt-4o-mini", choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage: { prompt_tokens: 20, completion_tokens: 10 } };
    });
  const off = (organization_id: string, module: string) => h.db.workspace_modules.upsert({ where: { organization_id_module: { organization_id, module } }, create: { organization_id, module, enabled: false }, update: { enabled: false } });
  const told = (type: string) => h.db.notifications.count({ where: { type } });

  describe("at a glance", () => {
    it("adds up the stock, its value and the days", async () => {
      const { b } = await h.signedIn("a@example.com", "USER");
      await item(b, "A", 5, { reorder_point: 10, unit_cost: 10 });
      await item(b, "B", 100, { reorder_point: 10, unit_cost: 2 });
      await item(b, "C", 0);
      await done(b, "receive", { sku: "A", amount: 1 });
      await done(b, "ship", { sku: "A", amount: 1 });
      const board = await done(b, "get_dashboard");
      expect(board).toMatchObject({ total_skus: 3, total_stock: 105, stock_value: 250, low_stock: 1, out_of_stock: 1, warehouses: 1, pending_shipments: 0, open_purchase_orders: 0 });
      expect(board.recent_activity.map((a: Row) => a.action)).toEqual(["ship", "receive", "create_item", "create_item", "create_item"]);
      const seen = await done(b, "get_analytics", { days: 7 });
      expect(seen.movement_series).toHaveLength(7);
      expect(seen.movement_series[6]).toEqual({ date: expect.any(String), inbound: 106, outbound: 1 });
      expect(seen.movement_series[0]).toMatchObject({ inbound: 0, outbound: 0 });
      expect(seen).toMatchObject({ by_status: { low_stock: 1, in_stock: 1, out_of_stock: 1 }, by_category: [{ category: "Uncategorized", skus: 3, units: 105 }] });
      for (const [days, length] of [[0, 1], [999, 90], [undefined, 14]] as const) expect((await done(b, "get_analytics", { days })).movement_series).toHaveLength(length);
    });

    it("lists what lies there, filtered, searched and in pages", async () => {
      const { b, org } = await h.signedIn();
      await item(b, "LOW", 2, { reorder_point: 10 });
      const ok = await item(b, "OK", 99, { reorder_point: 10, category: "Audio", batch_number: "B7", expiry_date: "2030-01-31" });
      await item(b, "50%", 9);
      expect(await done(b, "inventory_list", { low_stock: true })).toMatchObject({ total: 1, items: [{ sku: "LOW", status: "low_stock" }] });
      expect(await done(b, "inventory_list", { search: "ok" })).toMatchObject({ total: 1, items: [{ item_id: ok, name: "Item OK", category: "Audio", batch_number: "B7", expiry_date: "2030-01-31", reorder_quantity: 50, warehouse: "Main" }] });
      expect((await done(b, "inventory_list", { search: "%" })).total).toBe(1);
      expect((await done(b, "inventory_list", { status: "in_stock" })).total).toBe(2);
      // A word that is no status filters nothing.
      expect((await done(b, "inventory_list", { status: "wat" })).total).toBe(3);
      const second = await done(b, "inventory_list", { per_page: 2, page: 2 });
      expect([second.items.length, second.total, second.per_page]).toEqual([1, 3, 2]);
      expect((await done(b, "inventory_list", { per_page: 999 })).per_page).toBe(100);
      const other = await h.signedIn("other@example.com");
      expect((await done(other.b, "inventory_list")).total).toBe(0);
      expect((await done(b, "inventory_list", { warehouse_id: (await places(h, org.id, "FAR")).warehouse.id })).total).toBe(0);
    });

    it("shows each variation with its own number", async () => {
      const { b } = await h.signedIn();
      const product = await chair(b, { balance: 0, minStock: 0 });
      await field(b, { key: "colour", isVariantAxis: true });
      const rows = (await catalog(b, "variant.generate", { productId: product.id, axes: [{ fieldKey: "colour", values: ["walnut", "black"] }] })).items as Row[];
      await done(b, "receive", { sku: rows[0].sku, amount: 4 });
      const all = await done(b, "inventory_list", { search: rows[0].sku });
      expect(all.items).toMatchObject([{ variant_id: rows[0].id, quantity: 4, name: "Oak Chair (Walnut)" }]);
      // The name belongs to the product, the price to the variation.
      await done(b, "inventory_update", { item_id: all.items[0].item_id, product_name: "Other", unit_cost: 7 });
      expect(await h.db.products.findUnique({ where: { id: product.id } })).toMatchObject({ name: "Oak Chair" });
      expect(Number((await h.db.product_variants.findUniqueOrThrow({ where: { id: rows[0].id } })).cost)).toBe(7);
    });
  });

  describe("its places", () => {
    it("are made, changed, and never share a code", async () => {
      const { b } = await h.signedIn("a@example.com", "USER");
      await refused(b, "warehouse_upsert", { name: "Main" }, "MISSING_FIELDS");
      const made = await done(b, "warehouse_upsert", { name: "Main", code: "main", capacity: 100, location: "Cairo" });
      expect(made.created).toBe(true);
      // A warehouse without a bin could take nothing.
      expect(await h.db.warehouse_bins.count({ where: { warehouse_id: made.warehouse_id } })).toBe(1);
      await refused(b, "warehouse_upsert", { name: "Other", code: "MAIN" }, "DUPLICATE_CODE");
      expect(await done(b, "warehouse_upsert", { warehouse_id: made.warehouse_id, status: "maintenance" })).toMatchObject({ created: false });
      expect(await h.db.warehouses.findUnique({ where: { id: made.warehouse_id } })).toMatchObject({ status: "maintenance", name: "Main", code: "MAIN", capacity: 100, location: "Cairo" });
      await refused(b, "warehouse_upsert", { warehouse_id: "x", name: "A", code: "B" }, "WAREHOUSE_NOT_FOUND");

      await refused(b, "zone_upsert", { name: "Z" }, "WAREHOUSE_NOT_FOUND");
      await refused(b, "zone_upsert", { warehouse_id: made.warehouse_id }, "MISSING_NAME");
      await refused(b, "zone_upsert", { warehouse_id: made.warehouse_id, zone_id: "x", name: "Z" }, "ZONE_NOT_FOUND");
      const zone = await done(b, "zone_upsert", { warehouse_id: made.warehouse_id, name: "Z", type: "picking" });
      await refused(b, "bin_upsert", { code: "B-1" }, "ZONE_NOT_FOUND");
      await refused(b, "bin_upsert", { zone_id: zone.zone_id }, "MISSING_CODE");
      await refused(b, "bin_upsert", { zone_id: zone.zone_id, bin_id: "x", code: "B-1" }, "BIN_NOT_FOUND");
      const bin = await done(b, "bin_upsert", { zone_id: zone.zone_id, code: "B-1" });
      expect([zone.created, bin.created]).toEqual([true, true]);
      await refused(b, "bin_upsert", { zone_id: zone.zone_id, code: "B-1" }, "DUPLICATE_CODE");

      const [tree] = (await done(b, "warehouse_structure")).structure;
      expect(tree).toMatchObject({ code: "MAIN", units: 0, utilization: 0 });
      expect(tree.zones.find((z: Row) => z.zone_id === zone.zone_id)).toMatchObject({ type: "picking", bins: [{ code: "B-1", capacity: 100, status: "available" }] });
      expect(await done(b, "warehouse_list")).toMatchObject({ count: 1, warehouses: [{ zones_count: 2, bins_count: 2 }] });
    });

    it("keep what lies in them where it is", async () => {
      const { b, org } = await h.signedIn();
      const [near, far] = [await places(h, org.id), await places(h, org.id, "FAR")];
      const zone = near.bin9.zone_id;
      const id = await item(b, "S", 5, { warehouse_id: near.warehouse.id, bin_id: near.bin9.id });
      const { zone_id } = await done(b, "zone_upsert", { warehouse_id: far.warehouse.id, name: "Other" });
      await refused(b, "bin_upsert", { zone_id, bin_id: near.bin9.id }, "validation_failed");
      await refused(b, "zone_upsert", { zone_id: zone, warehouse_id: far.warehouse.id }, "validation_failed");
      // One product, and now room for one.
      await done(b, "bin_upsert", { zone_id: zone, bin_id: near.bin9.id, capacity: 1 });
      expect(await h.db.warehouse_bins.findUnique({ where: { id: near.bin9.id } })).toMatchObject({ status: "full", current_count: 1 });
      await done(b, "bin_upsert", { zone_id: zone, bin_id: near.bin9.id, capacity: 5 });
      expect(await h.db.warehouse_bins.findUnique({ where: { id: near.bin9.id } })).toMatchObject({ status: "available" });
      expect(await shelf(id)).toMatchObject({ bin_id: near.bin9.id });
    });
  });

  describe("its items", () => {
    it("get a place of their own on an empty workspace, and the next one shares it", async () => {
      const { b } = await h.signedIn("a@example.com", "USER");
      const made = await done(b, "create_item", { sku: "NEW-1", product_name: "Widget", quantity: 3, unit_cost: 4.5 });
      expect(made.item_status).toBe("low_stock");
      expect(await shelf(made.item_id)).toMatchObject({ quantity: 3, reorder_point: 10, warehouse_id: expect.any(String), bin_id: expect.any(String) });
      await item(b, "NEW-2", 0);
      expect([await h.db.warehouses.count(), await h.db.warehouse_zones.count(), await h.db.warehouse_bins.count(), await h.db.inventory.count(), await h.db.products.count()]).toEqual([1, 1, 1, 2, 2]);
      await refused(b, "create_item", { product_name: "No code" }, "VALIDATION");
      await refused(b, "create_item", { sku: "X" }, "VALIDATION");
      await refused(b, "create_item", { sku: "new-1", product_name: "Second" }, "DUPLICATE_SKU");
      expect(await h.db.inventory.count()).toBe(2);
    });

    it("come in and go out, and the ledger says who, how many and what was left", async () => {
      const { b, user } = await h.signedIn();
      const id = await item(b, "S", 5, { reorder_point: 10 });
      expect(await done(b, "receive", { sku: "s", amount: 10 })).toMatchObject({ quantity: 15, moved: 10, item_status: "in_stock" });
      expect(await done(b, "receive", { item_id: id, quantity: 1, reason: "Found one" })).toMatchObject({ quantity: 16 });
      expect(await moves()).toMatchObject([{ type: "inbound", quantity: 10, balance_after: 15, user_name: user.name, note: "stock received" }, { quantity: 1, balance_after: 16, note: "Found one" }]);
      await refused(b, "receive", { sku: "NOPE", amount: 5 }, "ITEM_NOT_FOUND");
      for (const amount of [0, -4, undefined]) await refused(b, "receive", { sku: "S", amount }, "VALIDATION");
      expect(await done(b, "ship", { sku: "S", amount: 3 })).toMatchObject({ quantity: 13, moved: 3 });
      // More than there is: only what is there, and never below nothing.
      expect(await done(b, "ship", { sku: "S", amount: 999 })).toMatchObject({ quantity: 0, moved: 13, item_status: "out_of_stock" });
      await refused(b, "ship", { sku: "S", amount: 1 }, "OUT_OF_STOCK");
      expect((await moves("outbound")).map((m) => m.quantity)).toEqual([-3, -13]);
      expect(await told("stock_low")).toBe(1);
    });

    it("that an order holds are not shipped by hand", async () => {
      const { b } = await h.signedIn();
      const id = await item(b, "S", 10);
      await openOrder(b, [{ refId: (await shelf(id)).product_id, qty: 6 }]);
      expect(await done(b, "ship", { sku: "S", amount: 10 })).toMatchObject({ moved: 4, quantity: 6 });
      expect(await shelf(id)).toMatchObject({ quantity: 6, reserved_quantity: 6 });
      await refused(b, "ship", { sku: "S", amount: 1 }, "OUT_OF_STOCK");
    });

    it("can be shipped by two people at once without going below nothing", async () => {
      const { b } = await h.signedIn();
      const id = await item(b, "S", 5);
      const both = await Promise.all([1, 2].map(() => act(b, "ship", { sku: "S", amount: 5 })));
      expect(both.map((r) => r.status).sort()).toEqual([200, 422]);
      expect((await shelf(id)).quantity).toBe(0);
    });

    it("are saved by their code: made once, then brought up to date", async () => {
      const { b } = await h.signedIn();
      await refused(b, "inventory_upsert", { product_name: "P" }, "MISSING_SKU");
      await refused(b, "inventory_upsert", { sku: "SKU1" }, "MISSING_PRODUCT_NAME");
      expect(await done(b, "inventory_upsert", { sku: "SKU1", product_name: "P", quantity: 5, reorder_point: 10, unit_cost: 3 })).toMatchObject({ created: true, item_status: "low_stock" });
      expect(await done(b, "inventory_upsert", { sku: "SKU1", quantity: 100, category: "" })).toMatchObject({ created: false, item_status: "in_stock" });
      expect(await h.db.inventory.count()).toBe(1);
      expect((await done(b, "inventory_list")).items).toMatchObject([{ name: "P", quantity: 100, reorder_point: 10, unit_cost: 3 }]);
      expect(await h.db.stock_moves.findMany({ orderBy: { seq: "asc" } })).toMatchObject([{ type: "inbound", quantity: 5, balance_after: 5 }, { type: "adjustment", quantity: 95, balance_after: 100, note: "Inventory upsert" }]);
    });

    it("are corrected with a reason, never below nothing, and set aside and back", async () => {
      const { b, user } = await h.signedIn();
      const id = await item(b, "S", 20, { description: "Old", batch_number: "B1" });
      expect(await done(b, "inventory_update", { item_id: id, quantity_delta: -8, reason: "shrinkage", expiry_date: "2031-02-03" })).toMatchObject({ quantity: 12 });
      expect(await moves("adjustment")).toMatchObject([{ quantity: -8, balance_after: 12, note: "shrinkage", user_name: user.name }]);
      await refused(b, "inventory_update", { item_id: id, quantity_delta: -100 }, "NEGATIVE_STOCK");
      await refused(b, "inventory_update", { item_id: id, quantity: -1 }, "NEGATIVE_STOCK");
      await refused(b, "inventory_update", { item_id: "x", quantity: 1 }, "ITEM_NOT_FOUND");
      expect(await moves()).toHaveLength(1);
      expect(await done(b, "inventory_update", { item_id: id, product_name: "New", description: null, reorder_point: 30, quantity: 12 })).toMatchObject({ item_status: "low_stock", name: "New" });
      expect(await h.db.products.findFirst()).toMatchObject({ name: "New", description: null, low_stock_at: 30 });
      expect(await shelf(id)).toMatchObject({ batch_number: "B1", expiry_date: new Date("2031-02-03") });
      expect((await done(b, "inventory_update", { item_id: id, quarantine: true })).item_status).toBe("quarantine");
      await done(b, "receive", { item_id: id, amount: 90 });
      expect((await shelf(id)).status).toBe("quarantine");
      expect((await done(b, "inventory_update", { item_id: id, quarantine: false })).item_status).toBe("in_stock");
    });

    it("come from a list, where a bad row stops nobody", async () => {
      const { b } = await h.signedIn();
      await refused(b, "bulk_import", { rows: [] }, "NO_ROWS");
      const out = await done(b, "bulk_import", { rows: [
        { sku: "A", product_name: "Alpha", quantity: 10, role: "USER", organization_id: "x" }, { sku: "A", product_name: "Alpha v2", quantity: 20 }, { sku: "", product_name: "Bad" }, "text", { sku: "B", product_name: "B", quantity: "many" },
        { sku: "C", product_name: "C", warehouse_id: "nowhere" }, { sku: "D", product_name: "D", category: "Audio" },
      ] });
      expect(out).toEqual({ imported: 2, updated: 1, errors: [{ row: 2, reason: "missing sku or product_name" }, { row: 3, reason: "missing sku or product_name" }, { row: 4, reason: "invalid quantity" }, { row: 5, reason: "not_found" }] });
      expect((await h.db.products.findMany({ orderBy: { name: "asc" } })).map((p) => p.name)).toEqual(["Alpha v2", "D"]);
      // An admin may name a new category.
      expect(await h.db.catalog_categories.count()).toBe(1);
    });

    it("are filed by an ordinary member only under the categories there are", async () => {
      const { b, org } = await h.signedIn();
      const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
      await refused(member, "create_item", { sku: "A", product_name: "A", category: "Audio" }, "CATEGORY_NOT_FOUND");
      expect(await h.db.products.count()).toBe(0);
      await item(b, "B", 1, { category: "Audio" });
      await item(member, "C", 1, { category: "audio" });
      expect(await h.db.catalog_categories.count()).toBe(1);
    });

    it("move whole or in part, and never more than there are", async () => {
      const { b, org } = await h.signedIn();
      const [near, far] = [await places(h, org.id), await places(h, org.id, "FAR")];
      const id = await item(b, "S", 50, { warehouse_id: near.warehouse.id, bin_id: near.bin9.id });
      const to = { item_id: id, destination_warehouse_id: far.warehouse.id };
      await refused(b, "stock_transfer", { ...to, item_id: "x", quantity: 1 }, "ITEM_NOT_FOUND");
      for (const quantity of [0, -1, 999]) await refused(b, "stock_transfer", { ...to, quantity }, "INVALID_QUANTITY");
      await refused(b, "stock_transfer", { item_id: id, quantity: 1 }, "MISSING_DESTINATION");
      await refused(b, "stock_transfer", { item_id: id, quantity: 50, destination_bin_id: near.bin9.id }, "validation_failed");
      expect((await done(b, "stock_transfer", { ...to, quantity: 30 })).movement_id).toEqual(expect.any(String));
      const levels = async () => Object.fromEntries((await h.db.stock_moves.groupBy({ by: ["warehouse_id"], _sum: { quantity: true } })).map((r) => [r.warehouse_id, r._sum.quantity]));
      expect(await levels()).toEqual({ [near.warehouse.id]: 20, [far.warehouse.id]: 30 });
      // The rest is still at home, and nothing was gained or lost.
      expect(await shelf(id)).toMatchObject({ quantity: 50, warehouse_id: near.warehouse.id });
      await refused(b, "stock_transfer", { ...to, quantity: 21 }, "INVALID_QUANTITY");
      await done(b, "stock_transfer", { ...to, quantity: 20, destination_bin_id: far.bin10.id });
      expect(await shelf(id)).toMatchObject({ quantity: 50, warehouse_id: far.warehouse.id, bin_id: far.bin10.id });
      expect((await levels())[far.warehouse.id]).toBe(50);
    });
  });

  describe("shipments", () => {
    const go = async (b: Browser, shipment_id: string, ...steps: string[]) => { for (const new_status of steps) await done(b, "shipment_status", { shipment_id, new_status }); };

    it("bring goods in once, with what the way cost", async () => {
      const { b, org } = await h.signedIn();
      const id = await item(b, "S1", 5);
      const far = await places(h, org.id, "FAR");
      await refused(b, "shipment_upsert", { carrier: "DHL" }, "INVALID_TYPE");
      await refused(b, "shipment_upsert", { type: "inbound", items: [{ sku: "NOPE", quantity: 1 }] }, "ITEM_NOT_FOUND");
      expect(await h.db.shipments.count()).toBe(0);
      const made = await done(b, "shipment_upsert", { type: "inbound", carrier: "DHL", shipping_cost: 25, warehouse_id: far.warehouse.id, items: [{ item_id: id, quantity: 10 }] });
      expect(made).toMatchObject({ created: true, number: 1 });
      expect(await done(b, "shipment_list", { type: "inbound" })).toMatchObject({ total: 1, shipments: [{ items_count: 1, status: "draft", next: ["pending", "cancelled"], items: [{ sku: "S1", quantity: 10, received_quantity: 0 }] }] });
      expect((await done(b, "shipment_list", { type: "outbound" })).total).toBe(0);
      expect(await refused(b, "shipment_status", { shipment_id: made.shipment_id, new_status: "completed" }, "INVALID_TRANSITION")).toMatchObject({ from: "draft" });
      await refused(b, "shipment_status", { shipment_id: "x", new_status: "pending" }, "SHIPMENT_NOT_FOUND");
      await done(b, "shipment_upsert", { shipment_id: made.shipment_id, tracking_number: "T-9" });
      await go(b, made.shipment_id, "pending", "in_transit", "arrived", "processing");
      const last = await Promise.all([1, 2].map(() => act(b, "shipment_status", { shipment_id: made.shipment_id, new_status: "completed" })));
      expect(last.map((r) => r.status).sort()).toEqual([200, 422]);
      expect((await shelf(id)).quantity).toBe(15);
      expect(await moves("inbound")).toMatchObject([{ quantity: 10, warehouse_id: far.warehouse.id, reference_type: "shipment", reference_id: made.shipment_id, note: "Shipment T-9" }]);
      expect(await h.db.finance_expenses.findMany()).toMatchObject([{ category: "Shipping", vendor: "DHL" }]);
      await refused(b, "shipment_upsert", { shipment_id: made.shipment_id, carrier: "Other" }, "SHIPMENT_CLOSED");
    });

    it("take out only what no order holds, and write what really left", async () => {
      const { b, org } = await h.signedIn();
      await off(org.id, "finance");
      const id = await item(b, "S", 5);
      await openOrder(b, [{ refId: (await shelf(id)).product_id, qty: 2 }]);
      const { shipment_id } = await done(b, "shipment_upsert", { type: "outbound", shipping_cost: 9, items: [{ item_id: id, quantity: 10 }] });
      await go(b, shipment_id, "pending", "in_transit", "arrived", "processing", "completed");
      expect(await shelf(id)).toMatchObject({ quantity: 2, reserved_quantity: 2 });
      expect(await moves("outbound")).toMatchObject([{ quantity: -3, balance_after: 2 }]);
      expect((await done(b, "shipment_list", { status: "completed" })).shipments[0].items).toMatchObject([{ received_quantity: 3, status: "partial" }]);
      // The books are switched off, so nothing is written in them.
      expect(await h.db.finance_expenses.count()).toBe(0);
    });

    it("that are called off move nothing", async () => {
      const { b } = await h.signedIn();
      const id = await item(b, "S", 5);
      const { shipment_id } = await done(b, "shipment_upsert", { type: "outbound", items: [{ item_id: id, quantity: 5 }] });
      await go(b, shipment_id, "cancelled");
      expect((await shelf(id)).quantity).toBe(5);
      await refused(b, "shipment_status", { shipment_id, new_status: "pending" }, "INVALID_TRANSITION");
    });
  });

  describe("purchases", () => {
    it("go from an idea to the shelf, one step at a time", async () => {
      const { b, org } = await h.signedIn();
      const id = await item(b, "S", 0);
      const { product_id } = await shelf(id);
      const buy = async () => (await b.post("/api/records/purchases", { items: [{ product_id, quantity: 20, cost: 5 }] })).body;
      const po = await buy();
      const step = (action: string, po_id = po.id) => done(b, "purchase_order_action", { po_id, action });
      await refused(b, "purchase_order_action", { po_id: "x", action: "approve" }, "PO_NOT_FOUND");
      await refused(b, "purchase_order_action", { po_id: po.id, action: "constructor" }, "INVALID_ACTION");
      await refused(b, "purchase_order_action", { po_id: po.id, action: "mark_received" }, "INVALID_TRANSITION");
      expect(await step("approve")).toMatchObject({ po_status: "approved" });
      await b.patch(`/api/records/purchases/${po.id}`, { notes: "x" }).expect(422);
      expect((await step("mark_ordered")).po_status).toBe("ordered");
      expect((await step("mark_received")).po_status).toBe("received");
      expect((await shelf(id)).quantity).toBe(20);
      expect(await moves("inbound")).toMatchObject([{ quantity: 20, balance_after: 20, reference_type: "purchase_order", reference_id: po.id }]);
      expect(Number((await h.db.finance_expenses.findFirstOrThrow()).amount)).toBe(100);
      await refused(b, "purchase_order_action", { po_id: po.id, action: "approve" }, "INVALID_TRANSITION");
      expect((await step("reject", (await buy()).id)).po_status).toBe("cancelled");
      expect(await done(b, "purchase_orders_list", { status: "received" })).toMatchObject({ total: 1, purchase_orders: [{ po_id: po.id, total_cost: 100, items_count: 1, created_by: "manual" }] });
      const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
      for (const action of ["purchase_orders_list", "purchase_order_action", "autopilot_settings_update", "automation_engine"]) await act(member, action).expect(403);
    });

    it("know which variation was bought", async () => {
      const { b } = await h.signedIn();
      const product = await chair(b, { balance: 0, minStock: 0 });
      await field(b, { key: "colour", isVariantAxis: true });
      const [walnut, black] = (await catalog(b, "variant.generate", { productId: product.id, axes: [{ fieldKey: "colour", values: ["walnut", "black"] }] })).items as Row[];
      const line = { product_id: product.id, quantity: 3, cost: 9 };
      await b.post("/api/records/purchases", { items: [line] }).expect(422);
      await b.post("/api/records/purchases", { items: [{ ...line, variant_id: "x" }] }).expect(422);
      const po = (await b.post("/api/records/purchases", { items: [{ ...line, variant_id: walnut.id }, { ...line, variant_id: black.id }, { ...line, variant_id: walnut.id }] }).expect(201)).body;
      expect(po.items).toMatchObject([{ variant_id: walnut.id, quantity: 6, name: "Oak Chair (Walnut)", sku: walnut.sku }, { variant_id: black.id, quantity: 3 }]);
      await b.post(`/api/stock/purchases/${po.id}/order`).expect(200);
      await b.post(`/api/stock/purchases/${po.id}/receive`, { items: [{ product_id: product.id, variant_id: walnut.id, quantity: 7 }] }).expect(422);
      expect((await b.post(`/api/stock/purchases/${po.id}/receive`, { items: [{ product_id: product.id, variant_id: walnut.id, quantity: 6 }] }).expect(200)).body.status).toBe("ordered");
      const stock = async (variant_id: string) => (await h.db.inventory.findUniqueOrThrow({ where: { product_id_variant_id: { product_id: product.id, variant_id } } })).quantity;
      expect([await stock(walnut.id), await stock(black.id)]).toEqual([6, 0]);
      expect(Number((await h.db.product_variants.findUniqueOrThrow({ where: { id: walnut.id } })).cost)).toBe(9);
      await h.db.inventory.updateMany({ where: { variant_id: black.id }, data: { reorder_point: 5 } });
      const { reorder } = (await b.get("/api/stock/insights").expect(200)).body;
      expect(reorder).toMatchObject([{ id: `${product.id}:${black.id}`, name: "Oak Chair (Black)", incoming: 3, quantity: 3 }]);
      await b.post("/api/stock/reorder", { items: [{ product_id: product.id, variant_id: black.id, quantity: 3 }] }).expect(200);
      expect((await b.get("/api/stock/insights").expect(200)).body.reorder).toEqual([]);
    });
  });

  describe("the autopilot", () => {
    const pilot = () => h.app.get(WarehouseAutopilot);

    it("is off until somebody switches it on, and keeps its limits in range", async () => {
      const { b, org } = await h.signedIn();
      expect((await done(b, "autopilot_settings_get")).settings).toMatchObject({ mode: "off", expiry_alert_days: 7, briefing_time: "08:00", last_run_at: null });
      await refused(b, "autopilot_settings_update", { mode: "wat" }, "INVALID_MODE");
      expect(await done(b, "autopilot_settings_update", { mode: "autopilot", expiry_alert_days: 999, redistribute_threshold: 400, min_confidence_to_execute: -2, max_actions_per_hour: -5, briefing_channels: ["email", "pigeon"] })).toMatchObject({ mode: "autopilot" });
      expect((await done(b, "autopilot_settings_get")).settings).toMatchObject({ mode: "autopilot", expiry_alert_days: 365, redistribute_threshold: 100, min_confidence_to_execute: 0, max_actions_per_hour: 0, briefing_channels: ["email"], auto_reorder_enabled: true });
      await act(b, "autopilot_settings_update", { briefing_time: "25:00" }).expect(422);
      await done(b, "autopilot_settings_update", { mode: "off" });
      await item(b, "X", 1, { reorder_point: 10 });
      expect(await done(b, "automation_engine")).toMatchObject({ skipped: true });
      await pilot().tick();
      expect([await h.db.purchase_orders.count(), await h.db.notifications.count({ where: { organization_id: org.id } })]).toEqual([0, 0]);
    });

    it("knows how fast things sell and how long they last", async () => {
      const { b } = await h.signedIn();
      const [fast, slow] = [await item(b, "V", 160), await item(b, "W", 5)];
      await done(b, "ship", { sku: "V", amount: 60 });
      expect((await done(b, "calculate_velocity")).updated).toBe(2);
      expect(await shelf(fast)).toMatchObject({ velocity_score: 2, days_of_stock: 50 });
      expect(await shelf(slow)).toMatchObject({ velocity_score: 0, days_of_stock: null });
      expect((await done(b, "get_analytics")).top_movers).toMatchObject([{ sku: "V", velocity_score: 2, days_of_stock: 50 }]);
    });

    it("finds what expires, and sets it aside only with the full autopilot", async () => {
      const { b } = await h.signedIn();
      const old = await item(b, "E1", 10, { expiry_date: day(-1) });
      await item(b, "E2", 10, { expiry_date: day(2) });
      await item(b, "E3", 10, { expiry_date: day(6) });
      await item(b, "E4", 10, { expiry_date: day(20) });
      await done(b, "autopilot_settings_update", { mode: "semi_auto" });
      const seen = await done(b, "expiry_scan");
      expect(seen).toMatchObject({ count: 3, quarantined: 0 });
      expect(seen.expiring.map((e: Row) => [e.sku, e.severity])).toEqual([["E1", "expired"], ["E2", "critical"], ["E3", "warning"]]);
      expect((await done(b, "expiry_scan", { alert_days: 30 })).count).toBe(4);
      await done(b, "autopilot_settings_update", { mode: "autopilot" });
      expect((await done(b, "expiry_scan")).quarantined).toBe(1);
      expect((await shelf(old)).status).toBe("quarantine");
      expect((await done(b, "expiry_scan")).quarantined).toBe(0);
    });

    it("suggests one purchase for each supplier, and none twice", async () => {
      const { b, org } = await h.signedIn();
      const supplier = await h.db.suppliers.create({ data: { organization_id: org.id, name: "Roaster" } });
      const [a] = [await item(b, "R1", 2, { reorder_point: 10, reorder_quantity: 20, unit_cost: 3 }), await item(b, "R2", 0, { reorder_point: 3, reorder_quantity: 0, unit_cost: 1 }), await item(b, "R3", 9, { reorder_point: 0 })];
      await h.db.products.update({ where: { id: (await shelf(a)).product_id }, data: { supplier_id: supplier.id } });
      await done(b, "autopilot_settings_update", { mode: "semi_auto" });
      expect(await done(b, "automation_engine")).toMatchObject({ skipped: false, reorder_po_created: true, reorder_items: 2, velocity_updated: 3 });
      const made = await h.db.purchase_orders.findMany({ orderBy: { total: "desc" } });
      expect(made.map((p) => [Number(p.total), p.status, p.created_by, p.supplier_id, p.urgency])).toEqual([[60, "ai_suggested", "ai_autopilot", supplier.id, "medium"], [10, "ai_suggested", "ai_autopilot", null, "critical"]]);
      expect(await told("warehouse_reorder")).toBe(1);
      expect(await done(b, "automation_engine")).toMatchObject({ reorder_po_created: false, reorder_items: 0 });
      expect(await h.db.purchase_orders.count()).toBe(2);
      // A suggestion can be changed before it is approved, and is not ordered before that.
      await b.patch(`/api/records/purchases/${made[0].id}`, { notes: "Ask for less" }).expect(200);
      await b.post(`/api/stock/purchases/${made[0].id}/order`).expect(422);
      await done(b, "purchase_order_action", { po_id: made[0].id, action: "approve" });
      await b.post(`/api/stock/purchases/${made[0].id}/order`).expect(200);
    });

    it("runs by the clock where it is on, and approves by itself only with the full autopilot", async () => {
      const [one, two] = [await h.signedIn("a@example.com"), await h.signedIn("b@example.com")];
      for (const { b } of [one, two]) {
        await item(b, "J", 1, { reorder_point: 10 });
        await done(b, "autopilot_settings_update", { mode: "autopilot" });
      }
      await off(two.org.id, "warehouse");
      await pilot().tick();
      expect(await h.db.purchase_orders.findMany()).toMatchObject([{ organization_id: one.org.id, status: "approved" }]);
      expect((await h.db.warehouse_autopilot_settings.findUniqueOrThrow({ where: { organization_id: one.org.id } })).last_run_at).not.toBeNull();
    });

    it("says once a day that one warehouse is full and another has room", async () => {
      const { b, org } = await h.signedIn();
      const [near] = [await places(h, org.id), await places(h, org.id, "FAR")];
      await h.db.warehouses.updateMany({ data: { capacity: 10 } });
      await item(b, "S", 9, { warehouse_id: near.warehouse.id, bin_id: near.bin9.id });
      await done(b, "autopilot_settings_update", { mode: "semi_auto" });
      expect((await done(b, "automation_engine")).redistribute_alert).toBe(true);
      await done(b, "automation_engine");
      expect(await told("warehouse_redistribution")).toBe(1);
    });

    it("tells the team, and outside only through the gate", async () => {
      process.env.SEND_ENABLED = "false";
      const { b } = await h.signedIn();
      await refused(b, "notify_channels", {}, "MISSING_MESSAGE");
      const out = await done(b, "notify_channels", { message: "Low stock on SKU-1", channels: ["whatsapp", "pigeon"], recipient: "201000000000" });
      expect(out).toMatchObject({ in_app: true, sent: [], blocked: ["whatsapp:send_disabled"] });
      expect(await told("warehouse_alert")).toBe(1);
      expect(await done(b, "notify_channels", { message: "Hi", channels: ["whatsapp"] })).toMatchObject({ sent: [], blocked: [] });
    });
  });

  describe("the AI", () => {
    it("reads the stock in four ways, and says when it failed", async () => {
      const { b } = await h.signedIn("a@example.com", "USER");
      await item(b, "A", 1, { reorder_point: 5 });
      const calls = says({ summary: "Steady", predictions: [{ sku: "A", predicted_demand: 50, confidence: 8 }, "junk"], recommendations: ["restock A"] });
      expect(await done(b, "ai_analysis", { analysis_type: "demand_prediction", language: "ar" })).toMatchObject({ analysis_type: "demand_prediction", ai_failure: false, summary: "Steady", result: { predictions: [{ sku: "A", predicted_demand: 50, confidence: 1 }] }, recommendations: ["restock A"] });
      expect(JSON.stringify(calls[0].body)).toContain("Arabic");
      expect(JSON.stringify(calls[0].body)).toContain("low_stock");
      jest.restoreAllMocks();
      says({ risk_score: 900, summary: "x", anomalies: [{ type: "loss", description: "d", severity: "high" }], overall_efficiency: -4, suggestions: ["s"], reorder_list: [{ sku: "A", quantity: 3, reason: "r" }], total_estimated_cost: 12.346 });
      expect((await done(b, "ai_analysis", { analysis_type: "anomaly_detection" })).result).toEqual({ risk_score: 100, anomalies: [{ type: "loss", description: "d", severity: "high" }] });
      expect((await done(b, "ai_analysis", { analysis_type: "space_optimization" })).result).toEqual({ overall_efficiency: 0, suggestions: ["s"] });
      expect((await done(b, "ai_analysis", { analysis_type: "reorder_suggestions" })).result).toMatchObject({ reorder_list: [{ sku: "A", quantity: 3 }], total_estimated_cost: 12.35 });
      expect((await done(b, "ai_analysis", { analysis_type: "wat" })).analysis_type).toBe("demand_prediction");
      jest.restoreAllMocks();
      says(null);
      expect(await done(b, "ai_analysis", { analysis_type: "anomaly_detection" })).toMatchObject({ ai_failure: true, ai_error: expect.anything(), summary: null });
    });

    it("answers questions about what is there", async () => {
      const { b } = await h.signedIn("a@example.com", "USER");
      await refused(b, "ai_chat", {}, "MISSING_MESSAGE");
      says("You have 2 items below the level.");
      expect(await done(b, "ai_chat", { message: "What is low?" })).toMatchObject({ reply: "You have 2 items below the level.", ai_failure: false });
    });

    it("stops when the money for today is spent", async () => {
      process.env.AI_TENANT_DAILY_USD_CAP = "0.0000001";
      const { b } = await h.signedIn();
      const calls = says("x");
      await act(b, "ai_chat", { message: "a" });
      const spent = calls.length;
      await act(b, "ai_chat", { message: "b" }).expect(429);
      expect(calls).toHaveLength(spent);
    });

    it("gives a bin to what has none, by what really lies there", async () => {
      const { b, org } = await h.signedIn();
      const near = await places(h, org.id);
      const id = await item(b, "D1", 5);
      const free = () => h.db.inventory.update({ where: { id }, data: { bin_id: null, warehouse_id: null } });
      await free();
      await h.db.warehouse_bins.update({ where: { id: near.bin9.id }, data: { current_count: 9 } });
      const calls = says({ assignments: [{ sku: "D1", bin_code: near.bin9.code }, { sku: "NOPE", bin_code: near.bin9.code }] });
      expect(await done(b, "smart_bin_assign", { dry_run: true })).toMatchObject({ applied: 0, assignments: [{ sku: "D1" }, {}] });
      expect((await shelf(id)).bin_id).toBeNull();
      expect(await done(b, "smart_bin_assign")).toMatchObject({ applied: 1, ai_failure: false });
      expect(await shelf(id)).toMatchObject({ bin_id: near.bin9.id, warehouse_id: near.warehouse.id });
      expect((await h.db.warehouse_bins.findUniqueOrThrow({ where: { id: near.bin9.id } })).current_count).toBe(1);
      const asked = calls.length;
      expect(await done(b, "smart_bin_assign")).toMatchObject({ applied: 0, note: "no unbinned items" });
      expect(calls).toHaveLength(asked);
      // Room for one, and one lies there.
      const other = await item(b, "D2", 5, { warehouse_id: near.warehouse.id, bin_id: near.bin10.id });
      await h.db.warehouse_bins.update({ where: { id: near.bin9.id }, data: { capacity: 1, current_count: 0, status: "available" } });
      await h.db.inventory.update({ where: { id: other }, data: { bin_id: null } });
      jest.restoreAllMocks();
      says({ assignments: [{ sku: "D2", bin_code: near.bin9.code }] });
      expect((await done(b, "smart_bin_assign")).applied).toBe(0);
      expect((await shelf(other)).bin_id).toBeNull();
    });

    const CARE = {
      health_score: 72, summary: "Attention needed", critical_issues: ["SKU-1 is out"],
      actions: [{ type: "alert", confidence: 0.9, reason: "critical stockout" }, { type: "reorder", confidence: 0.95, reason: "restock" }, { type: "alert", confidence: 0.4, reason: "maybe" }, { type: "expiry_warning", confidence: 0.9, reason: "old milk", sku: "M" }],
    };
    it("may warn by itself, and nothing else", async () => {
      const { b } = await h.signedIn();
      const milk = await item(b, "M", 5);
      says(CARE);
      const out = await done(b, "ai_auto_manage");
      expect(out).toMatchObject({ ai_failure: false, health_score: 72, critical_issues: ["SKU-1 is out"] });
      expect(out.executed.map((a: Row) => a.type)).toEqual(["alert", "expiry_warning"]);
      expect(out.recommendations).toMatchObject([{ type: "reorder", executed: false }, { type: "alert", executed: false }]);
      expect([await told("warehouse_alert"), await h.db.purchase_orders.count(), (await shelf(milk)).status]).toEqual([1, 0, "in_stock"]);
      expect((await done(b, "autopilot_settings_get")).settings.last_health_score).toBe(72);
      await done(b, "autopilot_settings_update", { mode: "autopilot", max_notifications_per_day: 4 });
      expect((await done(b, "ai_auto_manage")).executed).toHaveLength(2);
      expect((await shelf(milk)).status).toBe("quarantine");
      // Four were sent today, and that is the limit.
      expect((await done(b, "ai_auto_manage")).executed).toHaveLength(0);
    });

    it("writes one report in the morning, and tries again when it failed", async () => {
      const { b } = await h.signedIn();
      says(null);
      expect(await done(b, "daily_briefing")).toMatchObject({ skipped: false, ai_failure: true });
      jest.restoreAllMocks();
      says({ health_score: 80, summary: "All good", highlights: ["x"], action_items: ["y"], risks: ["z"] });
      expect(await done(b, "daily_briefing")).toMatchObject({ skipped: false, dispatched: true, health_score: 80, highlights: ["x"], action_items: ["y"], risks: ["z"] });
      expect(await done(b, "daily_briefing")).toEqual({ skipped: true, reason: "cooldown" });
      expect(await told("warehouse_briefing")).toBe(1);
    });

    it("writes it by the clock only where it was asked for, at the hour of the workspace", async () => {
      const { b, org } = await h.signedIn();
      const calls = says({ health_score: 80, summary: "All good" });
      const ai = h.app.get(WarehouseAi);
      await h.db.business_settings.upsert({ where: { organization_id: org.id }, create: { organization_id: org.id, timezone: "UTC" }, update: { timezone: "UTC" } });
      const at = (time: string) => new Date(`${day()}T${time}:00Z`);
      await ai.tick(at("08:10"));
      await done(b, "autopilot_settings_update", { mode: "semi_auto" });
      await ai.tick(at("07:50"));
      await ai.tick(at("13:00"));
      expect(calls).toHaveLength(0);
      await ai.tick(at("08:10"));
      await ai.tick(at("08:40"));
      expect([calls.length, await told("warehouse_briefing")]).toEqual([1, 1]);
      await done(b, "autopilot_settings_update", { daily_briefing_enabled: false });
      await h.db.activity_log.deleteMany({});
      await ai.tick(at("09:10"));
      expect(calls).toHaveLength(1);
    });
  });

  it("is closed where the section is off, and refuses what it does not know", async () => {
    const { b, org } = await h.signedIn();
    await refused(b, "teleport_stock", {}, "UNKNOWN_ACTION");
    await off(org.id, "warehouse");
    await act(b, "get_dashboard").expect(403);
    expect(h.app.get(ActionRegistry).keys().filter((k) => k.startsWith("Warehouse:")).length).toBe(38);
  });
});
