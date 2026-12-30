import { type Harness, startApp } from "./harness";
import { act, type Browser, chair, done, openOrder, places, refused, type Row } from "./catalog-kit";

describe("Catalog: products, services, stock and warehouses", () => {
  let h: Harness;
  beforeAll(async () => void (h = await startApp()));
  beforeEach(() => h.reset());
  afterAll(() => h.app.close());

  const course = { kind: "digital", name: "Course", sku: "", price: 99, limit: { mode: "unlimited" }, delivery: "download_link", access: { mode: "fixed", period: "lifetime" } };
  const list = async (b: Browser, input: object = {}): Promise<Row> => done(b, "product.list", input);
  const sar = (id: string) => h.db.business_settings.upsert({ where: { organization_id: id }, create: { organization_id: id, currency: "SAR" }, update: { currency: "SAR" } });

  describe("products", () => {
    it("are made with their place, their stock and their price, and are counted", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      await sar(org.id);
      const { warehouse, bin9 } = await places(h, org.id);
      const made = await chair(b, { warehouseId: warehouse.id, binId: bin9.id });
      expect(made).toMatchObject({ sku: "CHR-001", kind: "physical", balance: 10, warehouseCode: "MAIN", bin: "R2-S9-B1", stockStatus: "in_stock", currency: "SAR", hasVariants: false, customFields: {}, tags: [], categoryId: null });
      expect(await list(b)).toMatchObject({ total: 1, kpis: { totalSkus: 1, physicalCount: 1, inventoryValue: 1200, currency: "SAR" } });
      expect((await h.db.warehouse_bins.findUniqueOrThrow({ where: { id: bin9.id } })).current_count).toBe(1);
      const line = await h.db.activity_log.findFirst({ where: { organization_id: org.id, action: "product.create" } });
      expect(line).toMatchObject({ entity_id: made.id, label: "Oak Chair" });
    });

    it("say nothing about their worth while no cost is known", async () => {
      const { b } = await h.signedIn("a@example.com");
      await chair(b, { cost: null });
      expect((await list(b)).kpis.inventoryValue).toBeNull();
    });

    it("get a code of their own, and no two share one", async () => {
      const { b } = await h.signedIn("a@example.com");
      const first = await chair(b, { sku: "" });
      expect(first.sku).toMatch(/^GEN-\d{4}$/);
      expect((await chair(b, { sku: "", name: "Second" })).sku).not.toBe(first.sku);
      await refused(b, "product.create", { input: { kind: "physical", name: "Clash", sku: first.sku.toLowerCase(), price: 1 } }, "sku_duplicate");
      expect((await done(b, "product.create", { input: course })).product.sku).toMatch(/^DGT-\d{4}$/);
      expect((await list(b)).total).toBe(3);
    });

    it("made at the same moment never get the same code", async () => {
      const { b } = await h.signedIn("a@example.com");
      const blank = await Promise.all(Array.from({ length: 6 }, (_, i) => chair(b, { sku: "", name: `Chair ${i}` })));
      expect(new Set(blank.map((p) => p.sku)).size).toBe(6);
      const same = await Promise.all([1, 2, 3].map(() => act(b, "product.create", { input: { name: "Desk", sku: "DSK-1", price: 1 } })));
      expect(same.map((r) => r.status).sort()).toEqual([200, 422, 422]);
      expect(await h.db.products.count({ where: { sku: "DSK-1" } })).toBe(1);
    });

    it("keep their code when they are deleted, and come back with it", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { id } = await chair(b);
      expect(await done(b, "product.delete", { id })).toEqual({ id, name: "Oak Chair" });
      expect(await done(b, "product.checkSku", { sku: "CHR-001" })).toEqual({ available: false });
      await refused(b, "product.create", { input: { name: "Reuse", sku: "CHR-001", price: 1 } }, "sku_duplicate");
      expect((await list(b)).total).toBe(0);
      await b.get(`/api/records/products/${id}`).expect(404);
      await refused(b, "product.get", { id }, "not_found");
      expect((await done(b, "product.restore", { id })).product).toMatchObject({ sku: "CHR-001", balance: 10, stockStatus: "in_stock" });
      expect((await list(b)).total).toBe(1);
      expect(await done(b, "product.checkSku", { sku: "CHR-001", excludeId: id })).toEqual({ available: true });
    });

    it("change only by what was sent, and never their balance", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { id } = await chair(b, { description: "Solid", barcode: "123" });
      expect((await done(b, "product.update", { id, input: { name: "Renamed", balance: 999, price: 300, barcode: "" } })).product).toMatchObject({ name: "Renamed", balance: 10, price: 300, barcode: null, description: "Solid", cost: 120 });
      await refused(b, "product.update", { id, input: { name: "" } }, "validation_failed");
    });

    it("taken out of sale and put back show the right state", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { id } = await chair(b);
      expect((await done(b, "product.setStatus", { id, status: "inactive" })).product).toMatchObject({ status: "inactive", stockStatus: "discontinued" });
      expect((await done(b, "product.setStatus", { id, status: "active" })).product).toMatchObject({ status: "active", stockStatus: "in_stock" });
    });

    it("that are digital have a limit that cannot fall below what was sold", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { product } = await done(b, "product.create", { input: { ...course, sku: "CRS-1", limit: { mode: "limited", qty: 50 }, delivery: "sending_code", deliveryValue: "typed", access: { mode: "subscription", autoRenew: true } } });
      expect(product).toMatchObject({ deliveryValue: "AUTO-CODE", access: { mode: "subscription", autoRenew: true }, limit: { mode: "limited", qty: 50 } });
      await h.db.products.update({ where: { id: product.id }, data: { sold: 12 } });
      expect(await refused(b, "product.update", { id: product.id, input: { limit: { mode: "limited", qty: 5 } } }, "digital_limit_exceeded")).toMatchObject({ sold: 12 });
    });

    it("are found, filtered and sorted", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      // Pieces with no place of their own lie in the first warehouse.
      const first = await places(h, org.id);
      const { warehouse, bin9 } = await places(h, org.id, "SHOP");
      await chair(b, { warehouseId: warehouse.id, binId: bin9.id, barcode: "777" });
      await chair(b, { name: "Lamp 50%", sku: "LMP-1", balance: 2, price: 10 });
      await done(b, "product.create", { input: { ...course, sku: "CRS-1", dtype: "course", status: "inactive" } });
      const names = async (input: object) => (await list(b, input)).items.map((p: Row) => p.name);
      expect(await names({ kind: "digital" })).toEqual(["Course"]);
      expect(await names({ status: "active", sort: "price", dir: "asc" })).toEqual(["Lamp 50%", "Oak Chair"]);
      expect(await names({ stockStatus: "low_stock" })).toEqual(["Lamp 50%"]);
      expect(await names({ warehouseId: warehouse.id })).toEqual(["Oak Chair"]);
      expect(await names({ warehouseId: first.warehouse.id })).toEqual(["Lamp 50%"]);
      expect(await names({ dtype: "course" })).toEqual(["Course"]);
      expect(await names({ dtype: "ebook" })).toEqual([]);
      expect(await names({ q: "777" })).toEqual(["Oak Chair"]);
      expect(await names({ q: "50%" })).toEqual(["Lamp 50%"]);
      for (const sort of ["__proto__", "constructor"]) expect((await names({ sort })).length).toBe((await names({})).length);
      expect(await names({ sort: "name", dir: "asc", perPage: 1, page: 2 })).toEqual(["Lamp 50%"]);
    });
  });

  describe("deleting", () => {
    it("is refused while an open order needs the product", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { id } = await chair(b);
      const order = await openOrder(b, [{ refId: id, qty: 2 }]);
      expect(await refused(b, "product.delete", { id }, "product_in_use")).toMatchObject({ openCount: 1, orderNumber: order.orderNumber });
      await b.del(`/api/records/products/${id}`).expect(422);
      expect((await done(b, "product.get", { id })).product.stockStatus).toBe("in_stock");
      await done(b, "order.cancel", { id: order.id });
      await done(b, "product.delete", { id });
      expect((await done(b, "order.get", { id: order.id })).order.lines[0].name).toBe("Oak Chair");
      const { service } = await done(b, "service.create", { input: { name: "Setup", type: "task", taskType: "Install", price: 300 } });
      await openOrder(b, [{ refType: "service", refId: service.id }]);
      await refused(b, "service.delete", { id: service.id }, "product_in_use");
    });

    it("everything asks how many first, and leaves what is on an order", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      for (const sku of ["A-1", "A-2"]) await chair(b, { sku });
      const desk = await chair(b, { sku: "A-3", name: "Walnut Desk" });
      const order = await openOrder(b, [{ refId: desk.id, qty: 2 }]);
      const other = await h.signedIn("b@example.com");
      await chair(other.b);
      const alive = () => h.db.products.count({ where: { organization_id: org.id, deleted_at: null } });

      expect(await done(b, "product.deleteAll", { dryRun: true })).toEqual({ dryRun: true, total: 3, deleted: 0, skippedCount: 1, skipped: [{ id: desk.id, name: "Walnut Desk", orderNumber: order.orderNumber }] });
      expect(await refused(b, "product.deleteAll", { confirm: 1 }, "catalog_changed")).toMatchObject({ count: 3 });
      await refused(b, "product.deleteAll", {}, "catalog_changed");
      expect(await alive()).toBe(3);
      for (const role of ["USER", "MANAGER"] as const) await refused((await h.signedIn(`${role.toLowerCase()}@example.com`, role, org.id)).b, "product.deleteAll", { confirm: 3 }, "permission_denied");
      expect(await done(b, "product.deleteAll", { confirm: 3 })).toMatchObject({ deleted: 2, skippedCount: 1 });
      expect(await alive()).toBe(1);
      expect(await done(b, "product.deleteAll", { confirm: 1 })).toMatchObject({ deleted: 0, skippedCount: 1 });
      expect((await list(other.b)).total).toBe(1);
      const empty = await h.signedIn("c@example.com");
      expect(await done(empty.b, "product.deleteAll", { confirm: 0 })).toMatchObject({ total: 0, deleted: 0 });
    });
  });

  describe("stock", () => {
    it("moves the way each reason says, and every move keeps the balance after it", async () => {
      const { user, b } = await h.signedIn("a@example.com");
      const { id } = await chair(b);
      const move = async (reason: string, qty: number) => (await done(b, "product.adjustStock", { id, reason, qty })).movement;
      expect(await move("stock_in", 5)).toMatchObject({ type: "inbound", qtyDelta: 5, balanceAfter: 15, userName: user.name });
      expect(await move("stock_out", 3)).toMatchObject({ type: "outbound", qtyDelta: -3, balanceAfter: 12 });
      expect(await move("damaged", 2)).toMatchObject({ type: "adjustment", qtyDelta: -2 });
      expect(await move("return", 4)).toMatchObject({ type: "return", qtyDelta: 4 });
      expect(await move("correction", -4)).toMatchObject({ type: "adjustment", qtyDelta: -4, balanceAfter: 10 });
      const { product, movements } = await done(b, "product.get", { id });
      expect(product.balance).toBe(10);
      expect(movements.map((m: Row) => m.balanceAfter)).toEqual([10, 14, 10, 12, 15, 10]);
      expect(movements.at(-1).note).toBe("Opening balance");
      expect(await refused(b, "product.adjustStock", { id, reason: "stock_out", qty: 99 }, "insufficient_stock")).toMatchObject({ balance: 10 });
      await refused(b, "product.adjustStock", { id, reason: "correction", qty: 0 }, "validation_failed");
    });

    it("never goes below zero, whoever takes the last piece first", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { id } = await chair(b, { balance: 1 });
      const all = await Promise.all([1, 2, 3].map(() => act(b, "product.adjustStock", { id, reason: "stock_out", qty: 1 })));
      expect(all.map((r) => r.status).sort()).toEqual([200, 422, 422]);
      const { warehouse_id } = await h.db.stock_moves.findFirstOrThrow({ where: { product_id: id } });
      // Not even by a line written past every check.
      await expect(h.db.stock_moves.create({ data: { organization_id: org.id, product_id: id, warehouse_id, quantity: -1, reason: "sale" } })).rejects.toThrow();
      expect((await done(b, "product.get", { id })).product).toMatchObject({ balance: 0, stockStatus: "out_of_stock" });
    });

    it("warns the team once, when the line is crossed", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { id } = await chair(b);
      for (const qty of [6, 1, 1]) await done(b, "product.adjustStock", { id, reason: "stock_out", qty });
      expect(await h.db.notifications.count({ where: { organization_id: org.id, content: { contains: "Low stock: Oak Chair" } } })).toBe(1);
    });

    it("moved to another shelf changes the place and not the number", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { warehouse, bin9, bin10 } = await places(h, org.id);
      const { id } = await chair(b, { warehouseId: warehouse.id, binId: bin9.id });
      const moved = await done(b, "product.move", { id, warehouseId: warehouse.id, binId: bin10.id });
      expect(moved.movement).toMatchObject({ type: "transfer", qtyDelta: 0, fromBin: "R2-S9-B1", toBin: "R2-S10-B1" });
      expect(moved.product.balance).toBe(10);
      const count = async (bin: string) => (await h.db.warehouse_bins.findUniqueOrThrow({ where: { id: bin } })).current_count;
      expect([await count(bin9.id), await count(bin10.id)]).toEqual([0, 1]);
      const far = await places(h, org.id, "FAR");
      await done(b, "product.move", { id, warehouseId: far.warehouse.id, binId: far.bin9.id });
      const rows = (await done(b, "warehouse.list", { sort: "code" })).items;
      expect(rows.map((w: Row) => [w.code, w.totalQty])).toEqual([["FAR", 10], ["MAIN", 0]]);
      expect((await done(b, "product.get", { id })).product.balance).toBe(10);
    });

    it("is not put where it cannot lie", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const main = await places(h, org.id);
      const other = await places(h, org.id, "OTH");
      const at = (warehouseId: string, binId?: string) => ({ input: { name: "Chair", price: 1, warehouseId, binId } });
      await refused(b, "product.create", at(main.warehouse.id, other.bin9.id), "bin_not_in_warehouse");
      await refused(b, "product.create", at(main.warehouse.id), "validation_failed");
      const full = await other.bin("F-1-1", { status: "full" });
      await refused(b, "product.create", at(other.warehouse.id, full.id), "bin_full");
      await h.db.warehouses.update({ where: { id: other.warehouse.id }, data: { status: "maintenance" } });
      await refused(b, "product.create", at(other.warehouse.id, other.bin9.id), "warehouse_inactive");
      expect((await list(b)).total).toBe(0);
    });
  });

  describe("services", () => {
    it("know from their type whether they are online, and keep nothing of an old type", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const mona = await h.db.hr_employees.create({ data: { organization_id: org.id, name: "Mona" } });
      const { service } = await done(b, "service.create", { input: { name: "Consultation", type: "time", price: 300, durationMin: 45, maxAttendees: 2, platform: "zoom", employeeId: mona.id, cat: "offline" } });
      expect(service).toMatchObject({ cat: "online", durationMin: 45, employeeName: "Mona", platform: "zoom" });
      const after = (await done(b, "service.update", { id: service.id, input: { type: "instore", location: "Riyadh Branch", availableTime: "9-5" } })).service;
      expect(after).toMatchObject({ cat: "offline", location: "Riyadh Branch", name: "Consultation" });
      expect(after).not.toHaveProperty("platform");
      expect((await done(b, "service.list")).kpis).toMatchObject({ totalServices: 1, offlineCount: 1, onlineCount: 0 });
    });

    it("need what their type needs", async () => {
      const { b } = await h.signedIn("a@example.com");
      for (const [type, name] of [["time", "durationMin"], ["task", "taskType"], ["instore", "location"]]) expect(await refused(b, "service.create", { input: { name: "Bad", type, price: 1 } }, "validation_failed")).toMatchObject({ field: name });
      await done(b, "service.create", { input: { name: "Visit", type: "onsite", price: 1 } });
    });

    it("and products do not answer for each other", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { service } = await done(b, "service.create", { input: { name: "Visit", type: "onsite", price: 1 } });
      const { id } = await chair(b);
      await refused(b, "product.get", { id: service.id }, "not_found");
      await refused(b, "service.get", { id }, "not_found");
      expect((await list(b)).total).toBe(1);
      expect((await done(b, "service.setStatus", { id: service.id, status: "inactive" })).service.status).toBe("inactive");
      await done(b, "service.delete", { id: service.id });
      expect((await done(b, "service.list")).total).toBe(0);
    });
  });

  describe("warehouses", () => {
    const bins = (warehouse_id: string) => h.db.warehouse_bins.findMany({ where: { warehouse_id } });

    it("come with a place to put things, and are not deleted while something is there", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const mona = await h.db.hr_employees.create({ data: { organization_id: org.id, name: "Mona" } });
      const { warehouse } = await done(b, "warehouse.create", { input: { name: "North", code: "nor", address: "12 King Rd", managerId: mona.id, status: "active" } });
      expect(warehouse).toMatchObject({ code: "NOR", address: "12 King Rd", managerName: "Mona", skuCount: 0 });
      await refused(b, "warehouse.create", { input: { name: "Dup", code: "NOR" } }, "warehouse_code_duplicate");
      const [bin, ...more] = await bins(warehouse.id);
      expect(more).toEqual([]);
      // A limit nobody chose must not become one.
      expect(bin).toMatchObject({ code: "NOR-A1", status: "available", capacity: 0 });
      const { id } = await chair(b, { warehouseId: warehouse.id, binId: bin.id });
      expect(await done(b, "warehouse.list")).toMatchObject({ items: [{ skuCount: 1, totalQty: 10 }], kpis: { warehouseCount: 1, physicalSkus: 1 } });
      expect(await refused(b, "warehouse.delete", { id: warehouse.id }, "warehouse_has_stock")).toMatchObject({ skuCount: 1, totalQty: 10 });
      await b.del(`/api/records/warehouses/${warehouse.id}`).expect(422);
      const other = await places(h, org.id);
      await done(b, "product.move", { id, warehouseId: other.warehouse.id, binId: other.bin9.id });
      await done(b, "warehouse.delete", { id: warehouse.id });
      expect(await bins(warehouse.id)).toEqual([]);
      expect(await h.db.stock_moves.count({ where: { product_id: id } })).toBeGreaterThan(1);
    });

    it("step over a place code that is taken, and use a zone that is there", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const other = await places(h, org.id, "OTH");
      await other.bin("NEW-A1");
      const { warehouse } = await done(b, "warehouse.create", { input: { name: "New", code: "NEW" } });
      expect((await bins(warehouse.id)).map((x) => x.code)).toEqual(["NEW-A2"]);
      // The short form gives a code and a place too.
      const short = (await b.post("/api/records/warehouses", { name: "Shop" }).expect(201)).body;
      expect(short.code).toMatch(/^WH\d+$/);
      expect(await bins(short.id)).toHaveLength(1);
    });

    it("list their goods in the order somebody walks past them, and tell what moved", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { warehouse, bin9, bin10 } = await places(h, org.id);
      const first = await chair(b, { sku: "A-1", warehouseId: warehouse.id, binId: bin10.id });
      await chair(b, { sku: "A-2", name: "Second", warehouseId: warehouse.id, binId: bin9.id });
      const detail = await done(b, "warehouse.stockDetail", { id: warehouse.id });
      expect(detail.items.map((r: Row) => r.bin)).toEqual(["R2-S9-B1", "R2-S10-B1"]);
      expect(detail).toMatchObject({ total: 2, warehouse: { totalQty: 20 } });
      expect((await done(b, "warehouse.stockDetail", { id: warehouse.id, q: "second" })).total).toBe(1);
      await done(b, "product.adjustStock", { id: first.id, reason: "stock_out", qty: 4, note: "Sample" });
      const moves = (input: object) => done(b, "warehouse.movements", input);
      expect(await moves({ id: warehouse.id })).toMatchObject({ total: 3, items: [{ qtyDelta: -4, note: "Sample", fromWarehouseCode: "MAIN" }, {}, {}] });
      expect((await moves({ productId: first.id })).total).toBe(2);
      expect((await moves({ type: "outbound" })).total).toBe(1);
      const today = new Date().toISOString().slice(0, 10);
      expect((await moves({ from: today, to: today })).total).toBe(3);
      expect((await moves({ to: "2020-01-01" })).total).toBe(0);
      await refused(b, "warehouse.movements", { from: "soon" }, "validation_failed");
    });
  });

  describe("the rest of the system", () => {
    it("keeps the short form of a product under the same rules", async () => {
      const { b } = await h.signedIn("a@example.com");
      const add = (data: object) => b.post("/api/records/products", data);
      const cup = (await add({ name: "Cup", kind: "product", price: 5, low_stock_at: 2 }).expect(201)).body;
      expect(cup).toMatchObject({ kind: "physical", sku: expect.stringMatching(/^GEN-/) });
      await add({ name: "Clash", sku: cup.sku }).expect(422);
      await b.patch(`/api/records/products/${cup.id}`, { kind: "service" }).expect(422);
      await b.patch(`/api/records/products/${cup.id}`, { sku: "CUP-1", low_stock_at: 4, active: false }).expect(200);
      expect((await done(b, "product.get", { id: cup.id })).product).toMatchObject({ sku: "CUP-1", minStock: 4, status: "inactive", stockStatus: "discontinued" });
      expect((await b.get("/api/records/products?kind=product").expect(200)).body.data).toHaveLength(1);
      await b.del(`/api/records/products/${cup.id}`).expect(200);
      expect((await b.get("/api/records/products").expect(200)).body.data).toEqual([]);
      await add({ name: "Again", sku: "CUP-1" }).expect(422);
      expect((await add({ name: "Lesson", kind: "service" }).expect(201)).body.sku).toBeNull();
    });

    it("gives the screens their lists, and takes a picture but no other file", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      await done(b, "warehouse.create", { input: { name: "Main", code: "MAIN" } });
      expect((await b.get("/api/catalog/options").expect(200)).body).toMatchObject({ warehouses: [{ code: "MAIN", bins: [{ code: "MAIN-A1" }] }], profile: { sellsPhysical: true, takesOrders: true }, invoicing: { autoInvoice: "never", autoSend: false, financeEnabled: true } });
      expect((await done(b, "invoicing.update", { autoInvoice: "when_paid" })).invoicing).toEqual({ autoInvoice: "when_paid", autoSend: false, financeEnabled: true });
      expect((await done(b, "invoicing.update", { autoSend: true })).invoicing).toMatchObject({ autoInvoice: "when_paid", autoSend: true });
      await act(b, "invoicing.update", { autoInvoice: "sometimes" }).expect(422);
      const send = (name: string, type: string, body: Buffer) => b.agent.post("/api/catalog/media").set("X-XSRF-TOKEN", b.token).attach("file", body, { filename: name, contentType: type });
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
      expect((await send("chair.png", "image/png", png).expect(201)).body).toMatchObject({ id: expect.any(String), url: expect.stringContaining("/storage/media/") });
      expect((await send("notes.pdf", "application/pdf", Buffer.from("x")).expect(422)).body).toMatchObject({ reason_code: "image_invalid_type" });
      expect((await send("big.png", "image/png", Buffer.alloc(5 * 1024 * 1024 + 1)).expect(422)).body).toMatchObject({ reason_code: "image_too_large" });
      const off = (module: string) => h.db.workspace_modules.create({ data: { organization_id: org.id, module, enabled: false } });
      await off("warehouse");
      expect((await b.get("/api/catalog/options").expect(200)).body.profile.sellsPhysical).toBe(false);
      await refused(b, "warehouse.list", {}, "module_disabled");
      await off("products");
      await refused(b, "product.list", {}, "module_disabled");
      await b.get("/api/catalog/options").expect(403);
    });

    it("never shows or changes what belongs to another workspace", async () => {
      const mine = await h.signedIn("a@example.com");
      const { id } = await chair(mine.b);
      const { b } = await h.signedIn("b@example.com");
      for (const [action, input] of [["product.get", {}], ["product.update", { input: { name: "Hijack" } }], ["product.delete", {}], ["product.setStatus", { status: "inactive" }], ["product.adjustStock", { reason: "stock_in", qty: 1 }]] as const) await refused(b, action, { id, ...input }, "not_found");
      expect(await list(b)).toMatchObject({ total: 0, kpis: { totalSkus: 0 } });
      await refused(b, "product.nuke", {}, "UNKNOWN_ACTION");
    });
  });
});
