import { ensureFields } from "../src/business/catalog/fields";
import { LIMITS } from "../src/business/catalog/core";
import { SHOWN_TYPES, TEMPLATE } from "../src/business/catalog/template";
import { classify, convertible, store } from "../src/business/catalog/values";
import { act, type Browser, chair, done, field, openOrder, places, refused, type Row } from "./catalog-kit";
import { type Harness, startApp } from "./harness";

describe("Catalog: fields and variations", () => {
  let h: Harness;
  const usual = { ...LIMITS };
  beforeAll(async () => void (h = await startApp()));
  beforeEach(() => h.reset());
  afterEach(() => void Object.assign(LIMITS, usual));
  afterAll(() => h.app.close());

  const text = (key: string, over: object = {}) => ({ key, type: "text", options: null, ...over });
  const custom = async (b: Browser, sku: string, customFields: object) => chair(b, { sku, customFields });

  it("knows which change of type is safe", () => {
    const cases: [string, string, string][] = [
      ["text", "text", "safe"], ["number", "textarea", "safe"], ["multi_select", "text", "safe"], ["number", "decimal", "safe"], ["decimal", "currency", "safe"], ["select", "multi_select", "safe"],
      ["text", "number", "checked"], ["text", "date", "checked"], ["text", "select", "checked"], ["text", "url", "checked"], ["text", "email", "checked"], ["textarea", "currency", "checked"], ["select", "number", "checked"], ["select", "date", "checked"],
      ["multi_select", "select", "unsafe"], ["text", "boolean", "unsafe"], ["number", "boolean", "unsafe"], ["date", "number", "unsafe"], ["image", "text", "unsafe"], ["text", "image", "unsafe"], ["reference", "select", "unsafe"], ["select", "reference", "unsafe"],
      ["category", "text", "unsafe"], ["tags", "multi_select", "unsafe"], ["text", "tags", "unsafe"], ["category", "category", "safe"],
    ];
    for (const [from, to, how] of cases) expect([from, to, classify(from, to)]).toEqual([from, to, how]);
    const yes: [unknown, string][] = [[null, "number"], ["", "date"], ["12", "number"], ["12.5", "decimal"], ["-3", "currency"], ["2026-08-04", "date"], ["a@b.co", "email"], ["https://x.io", "url"], ["YES", "boolean"], ["0", "boolean"], ["ce", "select"]];
    const no: [unknown, string][] = [["twelve", "number"], ["12 kg", "number"], ["   ", "number"], ["not a date", "date"], ["a@b", "email"], ["x.io", "url"], ["maybe", "boolean"], [["ce", "rohs"], "select"]];
    for (const [raw, to] of yes) expect([raw, to, convertible(raw, to)]).toEqual([raw, to, true]);
    for (const [raw, to] of no) expect([raw, to, convertible(raw, to)]).toEqual([raw, to, false]);
    expect(store("multi_select", ["walnut", "black"])).toMatchObject({ value_text: "|walnut|black|", value_json: ["walnut", "black"] });
  });

  describe("fields", () => {
    it("start from one template, and a second look changes nothing", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { items } = await done(b, "fields.list");
      expect([...new Set(items.map((f: Row) => f.entityType))].sort()).toEqual([...SHOWN_TYPES].sort());
      expect(items.find((f: Row) => f.key === "name")).toMatchObject({ tier: "system", label: { en: "", ar: "" } });
      const of = (entity: string) => Object.fromEntries(items.filter((f: Row) => f.entityType === entity).map((f: Row) => [f.key, f]));
      const [physical, service] = [of("product_physical"), of("service")];
      expect(physical).toMatchObject({ stockStatus: { readOnly: true }, status: { defaultValue: "active" }, taxRate: { validation: { min: 0, max: 100, precision: 2 } }, warehouseId: { optionSource: "warehouses", linkedWith: ["binId"] }, binId: { linkedWith: ["warehouseId"] }, barcode: { linkedWith: [], knowledgeIndexed: false }, categoryId: { type: "category", tier: "core" }, tags: { type: "tags" }, description: { aiEnrichable: true } });
      expect(service).toMatchObject({ platform: { showWhen: { key: "type", equals: ["time"] } }, taskType: { showWhen: { equals: ["task"] } }, location: { showWhen: { equals: ["instore"] } }, clientLocationRequired: { showWhen: { equals: ["onsite"] } }, cat: { readOnly: true } });
      expect(items.filter((f: Row) => f.entityType === "product_physical" && f.group === "basics").map((f: Row) => f.key)).toEqual(["name", "sku", "kind", "status", "description", "imageUrl", "categoryId", "tags"]);

      const total = Object.values(TEMPLATE).flat().length;
      const count = () => h.db.catalog_fields.count({ where: { organization_id: org.id } });
      expect(await count()).toBe(total);
      await done(b, "fields.update", { id: physical.cost.id, input: { visible: false, label: { en: "COGS", ar: "" } } });
      await h.db.business_settings.update({ where: { organization_id: org.id }, data: { catalog: { field_schema_version: 0 } } });
      await ensureFields(h.db, org.id);
      expect(await count()).toBe(total);
      expect(await h.db.catalog_fields.findUniqueOrThrow({ where: { id: physical.cost.id } })).toMatchObject({ visible: false, label: { en: "COGS" } });
    });

    it("get a key from their name, in either language, and keep it", async () => {
      const { b } = await h.signedIn("a@example.com");
      expect(await field(b, { label: { en: "Lead Time (days)", ar: "" } })).toMatchObject({ key: "lead_time_days", tier: "custom", group: "custom", readOnly: false, isVariantAxis: false });
      expect((await field(b, { label: { en: "", ar: "بلد المنشأ" } })).key).toBe("بلد_المنشأ");
      const { id } = await field(b, { key: "colour" });
      await refused(b, "fields.create", { input: { entityType: "product_physical", type: "text", key: "colour", label: { en: "X" } } }, "field_key_duplicate");
      await refused(b, "fields.update", { id, input: { key: "color" } }, "field_key_immutable");
      await done(b, "fields.delete", { id });
      expect(await done(b, "fields.checkKey", { entityType: "product_physical", key: "colour" })).toEqual({ available: false });
      expect(await done(b, "fields.checkKey", { entityType: "service", key: "colour" })).toEqual({ available: true });
      await refused(b, "fields.create", { input: { entityType: "product_physical", type: "text", key: "a b", label: { en: "X" } } }, "validation_failed");
      await refused(b, "fields.create", { input: { entityType: "product_physical", type: "text", label: { en: "" } } }, "validation_failed");
      expect(await refused(b, "fields.create", { input: { entityType: "product_physical", type: "select", label: { en: "Size" }, options: [] } }, "invalid_field_options")).toMatchObject({ reason: "empty" });
    });

    it("of the platform are changed only as far as they allow", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { items } = await done(b, "fields.list", { entityType: "product_physical" });
      const id = (key: string) => items.find((f: Row) => f.key === key).id;
      const shown = async (key: string) => (await h.db.catalog_fields.findUniqueOrThrow({ where: { id: id(key) } })).visible;
      expect(await refused(b, "fields.update", { id: id("sku"), input: { visible: false } }, "field_locked")).toMatchObject({ tier: "system" });
      await refused(b, "fields.update", { id: id("cost"), input: { type: "text" } }, "field_locked");
      await refused(b, "fields.update", { id: id("status"), input: { isVariantAxis: true } }, "field_locked");
      await refused(b, "fields.delete", { id: id("cost") }, "field_locked");
      await done(b, "fields.update", { id: id("barcode"), input: { visible: false } });
      expect([await shown("barcode"), await shown("binId")]).toEqual([false, true]);
      // A place without its warehouse is a form nobody can send.
      await done(b, "fields.update", { id: id("binId"), visible: false });
      expect(await shown("warehouseId")).toBe(false);
      await done(b, "fields.update", { id: id("warehouseId"), visible: true });
      expect(await shown("binId")).toBe(true);
      const member = await h.signedIn("m@example.com", "USER", org.id);
      await refused(member.b, "fields.create", { input: { entityType: "service", type: "text", label: { en: "X" } } }, "permission_denied");
      await chair(member.b);
    });

    it("have a limit that a restore respects, and an order that can be repeated", async () => {
      const { b } = await h.signedIn("a@example.com");
      LIMITS.fields = 3;
      const [a, x, c] = [await field(b, text("a")), await field(b, text("b")), await field(b, text("c"))];
      expect(await refused(b, "fields.create", { input: { entityType: "product_physical", type: "text", label: { en: "D" } } }, "field_limit_reached")).toMatchObject({ max: 3, entityType: "product_physical" });
      for (let i = 0; i < 2; i++) expect((await done(b, "fields.reorder", { entityType: "product_physical", group: "custom", ids: [c.id, a.id, x.id] })).items.map((f: Row) => f.key)).toEqual(["c", "a", "b"]);
      await done(b, "fields.delete", { id: a.id });
      await field(b, text("d"));
      await refused(b, "fields.restore", { id: a.id }, "field_limit_reached");
    });

    it("change type only when every value survives", async () => {
      const { b } = await h.signedIn("a@example.com");
      const weight = await field(b, text("weight"));
      await custom(b, "P-1", { weight: "12.5" });
      const heavy = await custom(b, "P-2", { weight: "heavy" });
      expect(await done(b, "fields.usage", { id: weight.id, targetType: "decimal" })).toEqual({ populatedCount: 2, convertible: 1, unconvertible: 1, samples: ["heavy"], conversion: "checked" });
      expect(await refused(b, "fields.update", { id: weight.id, input: { type: "decimal" } }, "field_type_change_unsafe")).toMatchObject({ unconvertible: 1, samples: ["heavy"] });
      expect((await h.db.catalog_fields.findUniqueOrThrow({ where: { id: weight.id } })).type).toBe("text");
      await done(b, "product.update", { id: heavy.id, input: { customFields: { weight: "3" } } });
      expect((await done(b, "fields.update", { id: weight.id, input: { type: "decimal" } })).field.type).toBe("decimal");
      expect((await done(b, "product.get", { id: heavy.id })).product.customFields.weight).toBe(3);
      const certs = await field(b, { key: "certs", type: "multi_select" });
      await custom(b, "P-3", { certs: ["walnut", "black"] });
      await refused(b, "fields.update", { id: certs.id, input: { type: "select" } }, "field_type_change_unsafe");
    });

    it("keep every type of value, and what is hidden or put away", async () => {
      const { b } = await h.signedIn("a@example.com");
      const values: [string, string, unknown, unknown][] = [["weight", "decimal", "12.5", 12.5], ["warranty", "number", "24", 24], ["fee", "currency", "9.99", 9.99], ["fragile", "boolean", true, true], ["launch", "date", "2026-08-05", "2026-08-05"], ["sheet", "url", "https://x.io/a", "https://x.io/a"], ["mail", "email", "a@b.co", "a@b.co"], ["care", "textarea", "Wipe clean", "Wipe clean"]];
      const ids: Record<string, string> = {};
      for (const [key, type] of values) ids[key] = (await field(b, { key, type, options: null })).id;
      ids.certs = (await field(b, { key: "certs", type: "multi_select" })).id;
      const { id, customFields } = await custom(b, "P-1", { ...Object.fromEntries(values.map(([key, , raw]) => [key, raw])), certs: ["walnut", "black"], unknown: "x" });
      const kept = { ...Object.fromEntries(values.map(([key, , , value]) => [key, value])), certs: ["walnut", "black"] };
      expect(customFields).toEqual(kept);
      await done(b, "fields.update", { id: ids.care, input: { visible: false } });
      const saved = (await done(b, "product.update", { id, input: { name: "Renamed", customFields: { weight: null } } })).product.customFields;
      expect(saved).toEqual({ ...kept, weight: null });
      await done(b, "fields.delete", { id: ids.care });
      await done(b, "fields.restore", { id: ids.care });
      expect((await done(b, "product.get", { id })).product.customFields.care).toBe("Wipe clean");
    });

    it("filter and search the list, only where they were meant to", async () => {
      const { b } = await h.signedIn("a@example.com");
      await field(b, { key: "colour" });
      await field(b, { key: "certs", type: "multi_select" });
      await field(b, text("material", { isSearchable: true }));
      await field(b, text("note"));
      await custom(b, "P-1", { colour: "walnut", certs: ["walnut", "black"], material: "reclaimed teak", note: "secret sauce" });
      await custom(b, "P-2", { colour: "black", certs: ["black"], material: "pine" });
      const total = async (input: object) => (await done(b, "product.list", input)).total;
      expect(await total({ custom: { colour: "walnut" } })).toBe(1);
      expect(await total({ custom: { certs: "black" } })).toBe(2);
      expect(await total({ custom: { certs: "bla" } })).toBe(0);
      expect([await total({ q: "teak" }), await total({ q: "secret" })]).toEqual([1, 0]);
      expect((await done(b, "product.list", { custom: { colour: "walnut" } })).kpis.totalSkus).toBe(2);
    });

    it("belong to one workspace", async () => {
      const mine = await field((await h.signedIn("a@example.com")).b, { key: "colour" });
      const { b } = await h.signedIn("b@example.com");
      await refused(b, "fields.update", { id: mine.id, input: { visible: false } }, "not_found");
      await refused(b, "fields.usage", { id: mine.id }, "not_found");
      await field(b, { key: "colour" });
    });
  });

  describe("variations", () => {
    const AXES = [{ fieldKey: "colour", values: ["walnut", "black"] }, { fieldKey: "size", values: ["s", "m"] }];
    const one = [{ fieldKey: "colour", values: ["walnut"] }];
    const option = (value: string) => ({ value, label: { en: value.toUpperCase(), ar: "" }, archived: false });
    /** A product that can differ by colour and size. */
    async function shirt(b: Browser): Promise<string> {
      const { id } = await chair(b, { balance: 0, minStock: 0 });
      await field(b, { key: "colour", isVariantAxis: true });
      await field(b, { key: "size", isVariantAxis: true, options: ["s", "m", "l"].map(option) });
      return id;
    }
    const make = async (b: Browser, productId: string, axes: object[] = AXES, over: object = {}): Promise<Row[]> => (await done(b, "variant.generate", { productId, axes, ...over })).items;
    const alive = () => h.db.product_variants.count({ where: { deleted_at: null } });
    const marked = async (id: string) => (await h.db.products.findUniqueOrThrow({ where: { id } })).has_variants;

    it("are looked at before they are made", async () => {
      const { b } = await h.signedIn("a@example.com");
      const productId = await shirt(b);
      const plan = await done(b, "variant.plan", { productId, axes: AXES });
      expect(plan).toMatchObject({ total: 4, toCreate: 4 });
      expect(plan.cells.map((c: Row) => c.signature)).toEqual(["colour=walnut|size=s", "colour=walnut|size=m", "colour=black|size=s", "colour=black|size=m"]);
      expect(plan.cells.map((c: Row) => c.sku)).toEqual(["CHR-001-WALN-S", "CHR-001-WALN-M", "CHR-001-BLAC-S", "CHR-001-BLAC-M"]);
      expect((await h.db.products.findUniqueOrThrow({ where: { id: productId } })).variant_axes).toBeNull();
      expect((await done(b, "variant.setAxes", { productId, axes: AXES })).product.variantAxes).toEqual(AXES);
      await h.db.catalog_fields.updateMany({ where: { field_key: "size" }, data: { is_variant_axis: false } });
      expect((await done(b, "variant.plan", { productId })).total).toBe(2);
      await field(b, { key: "finish", isVariantAxis: true, options: [option("مطفي")] });
      expect((await done(b, "variant.plan", { productId, axes: [{ fieldKey: "finish", values: ["مطفي"] }] })).cells[0].sku).toBe("CHR-001-OPT1");
    });

    it("each have their own stock, and follow the price of the product until they get one", async () => {
      const { b } = await h.signedIn("a@example.com");
      const productId = await shirt(b);
      const rows = await make(b, productId);
      expect(rows).toHaveLength(4);
      expect(rows[0]).toMatchObject({ label: "Walnut / S", options: { colour: "walnut", size: "s" }, price: null, effectivePrice: 250, balance: 0 });
      expect(await h.db.inventory.count()).toBe(5);
      expect(await marked(productId)).toBe(true);
      const moved = await done(b, "variant.adjustStock", { id: rows[0].id, reason: "stock_in", qty: 7 });
      expect(moved).toMatchObject({ variant: { balance: 7 }, movement: { type: "inbound", qtyDelta: 7, balanceAfter: 7 } });
      expect((await done(b, "product.get", { id: productId })).product.balance).toBe(0);
      expect(await refused(b, "variant.adjustStock", { id: rows[0].id, reason: "stock_out", qty: 99 }, "insufficient_stock")).toMatchObject({ balance: 7 });
      const change = async (input: object) => (await done(b, "variant.update", { id: rows[0].id, input })).variant;
      expect(await change({ price: 320, sku: "CHR-001-CUSTOM", status: "inactive" })).toMatchObject({ price: 320, effectivePrice: 320, sku: "CHR-001-CUSTOM", stockStatus: "discontinued" });
      expect(await change({ price: null, cost: 200, status: "active" })).toMatchObject({ price: null, effectivePrice: 250 });
      expect((await done(b, "product.list")).kpis).toMatchObject({ totalSkus: 1, inventoryValue: 1400 });
      await refused(b, "product.create", { input: { name: "Impostor", sku: rows[1].sku, price: 1 } }, "sku_duplicate");
      expect(await done(b, "product.checkSku", { sku: rows[1].sku })).toEqual({ available: false });
      expect(await done(b, "product.checkSku", { sku: rows[1].sku, excludeVariantId: rows[1].id })).toEqual({ available: true });
    });

    it("are only added to, whatever is chosen later", async () => {
      const { b } = await h.signedIn("a@example.com");
      const productId = await shirt(b);
      await make(b, productId);
      expect(await make(b, productId, [AXES[0], { fieldKey: "size", values: ["s", "m", "l"] }])).toHaveLength(2);
      expect(await make(b, productId, one)).toHaveLength(1);
      expect(await alive()).toBe(7);
      await refused(b, "variant.create", { productId, input: { options: { colour: "walnut", size: "s" } } }, "validation_failed");
      expect(await alive()).toBe(7);
    });

    it("come back as themselves after they were deleted", async () => {
      const { b } = await h.signedIn("a@example.com");
      const productId = await shirt(b);
      const [only] = await make(b, productId, one, { balance: 5 });
      await done(b, "variant.delete", { id: only.id });
      expect(await marked(productId)).toBe(false);
      const [back] = await make(b, productId, one);
      expect(back).toMatchObject({ id: only.id, sku: only.sku, balance: 5 });
      expect(await marked(productId)).toBe(true);
    });

    it("have a limit, all at once and one by one", async () => {
      const { b } = await h.signedIn("a@example.com");
      const productId = await shirt(b);
      LIMITS.variants = 3;
      expect(await refused(b, "variant.generate", { productId, axes: AXES }, "validation_failed")).toMatchObject({ size: 4, max: 3 });
      expect(await alive()).toBe(0);
      LIMITS.variants = 2;
      const add = (options: object) => ({ productId, input: { options } });
      await done(b, "variant.create", add({ colour: "walnut", size: "s" }));
      await done(b, "variant.create", add({ colour: "walnut", size: "m" }));
      expect(await refused(b, "variant.create", add({ colour: "black", size: "s" }), "validation_failed")).toMatchObject({ max: 2 });
      await refused(b, "variant.create", add({}), "variant_axis_required");
      expect(await refused(b, "variant.create", add({ taste: "sweet" }), "validation_failed")).toMatchObject({ keys: ["taste"] });
      await refused(b, "variant.create", add({ colour: "purple" }), "validation_failed");
    });

    it("are not for what has no shelf", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { product } = await done(b, "product.create", { input: { kind: "digital", name: "Course", price: 99 } });
      for (const action of ["variant.plan", "variant.generate"]) await refused(b, action, { productId: product.id, axes: one }, "variants_not_supported");
      await refused(b, "variant.create", { productId: product.id, input: { options: { colour: "walnut" } } }, "variants_not_supported");
    });

    it("lie beside the product, if there is room for all of them", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { warehouse, bin9, bin } = await places(h, org.id);
      const productId = await shirt(b);
      const small = await bin("SMALL", { capacity: 2 });
      expect(await refused(b, "variant.generate", { productId, axes: AXES, warehouseId: warehouse.id, binId: small.id }, "bin_full")).toMatchObject({ available: 2, needed: 4 });
      expect(await alive()).toBe(0);
      await done(b, "product.update", { id: productId, input: { warehouseId: warehouse.id, binId: bin9.id } });
      const rows = await make(b, productId, AXES, { balance: 10 });
      for (const v of rows) expect(v).toMatchObject({ warehouseCode: "MAIN", bin: "R2-S9-B1", balance: 10 });
      expect(await h.db.stock_moves.count({ where: { note: "Opening balance", variant_id: { not: "" } } })).toBe(4);
      const shelf = (await done(b, "warehouse.stockDetail", { id: warehouse.id })).items.filter((r: Row) => r.variantId);
      expect(new Set(shelf.map((r: Row) => r.variantId)).size).toBe(4);
      expect(shelf.find((r: Row) => r.variantId === rows[0].id).variantOptions).toEqual({ colour: "walnut", size: "s" });
      expect((await done(b, "warehouse.movements", { variantId: rows[0].id })).items).toMatchObject([{ productName: "Oak Chair", variantOptions: { colour: "walnut", size: "s" } }]);
      const other = await places(h, org.id, "OTH");
      const put = (warehouseId: string, binId?: string) => ({ id: rows[0].id, input: { warehouseId, binId } });
      await refused(b, "variant.update", put(other.warehouse.id, bin9.id), "bin_not_in_warehouse");
      // Its own full place does not refuse it.
      await h.db.warehouse_bins.update({ where: { id: bin9.id }, data: { capacity: 1 } });
      await done(b, "variant.update", put(warehouse.id, bin9.id));
      expect((await done(b, "variant.move", { id: rows[0].id, warehouseId: other.warehouse.id, binId: other.bin9.id })).variant).toMatchObject({ warehouseCode: "OTH", balance: 10 });
      await h.db.warehouses.update({ where: { id: warehouse.id }, data: { status: "maintenance" } });
      await refused(b, "variant.update", put(warehouse.id), "warehouse_inactive");
    });

    it("are found, and changed many at a time", async () => {
      const { b } = await h.signedIn("a@example.com");
      const productId = await shirt(b);
      const rows = await make(b, productId);
      const find = (input: object = {}) => done(b, "variant.list", { productId, ...input });
      const page = await find({ perPage: 3 });
      expect([page.total, page.items.length]).toEqual([4, 3]);
      expect((await find({ q: "walnut" })).total).toBe(2);
      await done(b, "variant.update", { id: rows[0].id, input: { price: 999, status: "inactive" } });
      expect((await find({ status: "inactive" })).total).toBe(1);
      expect(await done(b, "variant.bulkUpdate", { productId, input: { price: 300, minStock: 4 } })).toEqual({ updated: 4 });
      for (const v of (await find()).items) expect(v).toMatchObject({ price: 300, minStock: 4 });
      expect(await done(b, "variant.bulkUpdate", { productId, ids: [rows[0].id], price: null })).toEqual({ updated: 1 });
      expect((await done(b, "variant.get", { id: rows[0].id })).variant).toMatchObject({ price: null, effectivePrice: 250, status: "inactive" });
      await refused(b, "variant.bulkUpdate", { productId, input: {} }, "validation_failed");
      // One bad value, and none of them change.
      await act(b, "variant.bulkUpdate", { productId, input: { price: -5, minStock: 9 } }).expect(422);
      expect((await find()).items.every((v: Row) => v.minStock === 4)).toBe(true);
    });

    it("protect their field and their product while they are used", async () => {
      const { b } = await h.signedIn("a@example.com");
      const productId = await shirt(b);
      const rows = await make(b, productId, AXES, { balance: 3 });
      const colours = (await done(b, "fields.list", { entityType: "product_physical" })).items.find((f: Row) => f.key === "colour");
      const without = { options: [option("walnut"), { ...option("black"), archived: true }] };
      expect(await refused(b, "fields.update", { id: colours.id, input: without }, "field_in_use")).toMatchObject({ populatedCount: 2 });
      await refused(b, "fields.update", { id: colours.id, input: { isVariantAxis: false } }, "field_in_use");

      await b.post("/api/records/orders", { items: [{ product_id: productId, quantity: 1 }] }).expect(422);
      const order = await openOrder(b, [{ product_id: productId, variant_id: rows[0].id, quantity: 2 }]);
      expect(order.items).toEqual([{ product_id: productId, variant_id: rows[0].id, name: "Oak Chair (Walnut / S)", quantity: 2, price: 250 }]);
      await refused(b, "product.delete", { id: productId }, "product_in_use");
      await refused(b, "variant.delete", { id: rows[0].id }, "product_in_use");
      await b.post(`/api/stock/orders/${order.id}/confirm`).expect(200);
      const left = async (i: number) => (await done(b, "variant.get", { id: rows[i].id })).variant.balance;
      expect([await left(0), await left(1)]).toEqual([1, 3]);
      const more = await openOrder(b, [{ product_id: productId, variant_id: rows[0].id, quantity: 2 }]);
      expect((await b.post(`/api/stock/orders/${more.id}/confirm`).expect(422)).body.message).toContain("Walnut / S");
      await b.post(`/api/stock/orders/${order.id}/cancel`).expect(200);
      expect(await left(0)).toBe(3);
    });

    it("go and come back with their product, except what went before it", async () => {
      const { b } = await h.signedIn("a@example.com");
      const id = await shirt(b);
      const rows = await make(b, id);
      await done(b, "variant.delete", { id: rows[0].id });
      await done(b, "product.delete", { id });
      expect(await alive()).toBe(0);
      expect(await h.db.inventory.count({ where: { status: { not: "discontinued" } } })).toBe(0);
      expect((await done(b, "product.restore", { id })).product.hasVariants).toBe(true);
      expect(await alive()).toBe(3);
    });

    it("stop being a choice when the field becomes something else", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { id, isVariantAxis } = await field(b, { key: "colour", isVariantAxis: true });
      expect(isVariantAxis).toBe(true);
      expect((await done(b, "fields.update", { id, input: { type: "text" } })).field).toMatchObject({ type: "text", isVariantAxis: false });
      expect((await field(b, { key: "certs", type: "multi_select", isVariantAxis: true })).isVariantAxis).toBe(false);
    });
  });
});
