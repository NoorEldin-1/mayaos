import { type Harness, startApp } from "./harness";
import { act, type Browser, category, chair, colour, done, field, places, refused, type Row, tag } from "./catalog-kit";

/** The cases of the reference, on the way a file really takes: over HTTP, with the preview and the import asking the same planner. */
describe("Importing files", () => {
  let h: Harness;
  let b: Browser;
  let org: string;
  beforeAll(async () => void (h = await startApp()));
  beforeEach(async () => {
    await h.reset();
    const me = await h.signedIn("a@example.com");
    [b, org] = [me.b, me.org.id];
  });
  afterAll(() => h.app.close());

  const row = (over: Row = {}): Row => ({ kind: "physical", sku: "PHN-1", name: "Phone", price: "1455", ...over });
  const bring = (rows: Row[], more: object = {}, who = b) => done(who, "product.import", { rows, ...more });
  const look = (rows: Row[], more: object = {}, who = b) => done(who, "product.import", { rows, dryRun: true, ...more });
  const none = (rows: Row[], more: object = {}, who = b) => refused(who, "product.import", { rows, dryRun: true, ...more }, "import_no_valid_rows");
  const list = async (): Promise<Row[]> => (await done(b, "product.list", { perPage: 100 })).items;
  const first = async (): Promise<Row> => (await list())[0];
  const count = () => h.db.products.count({ where: { organization_id: org } });
  const axis = (values = ["red", "blue"], key = "colour") => field(b, { key, label: { en: key, ar: "" }, isVariantAxis: true, options: values.map((value) => ({ value, label: { en: value[0].toUpperCase() + value.slice(1), ar: "" }, archived: false })) });
  const choices = async (key = "colour"): Promise<Row[]> => (await h.db.catalog_fields.findFirstOrThrow({ where: { organization_id: org, field_key: key } })).options as Row[];
  const variants = () => h.db.product_variants.findMany({ where: { organization_id: org, deleted_at: null }, orderBy: { axis_signature: "asc" } });
  const shelf = (variant_id: string) => h.db.inventory.findFirstOrThrow({ where: { organization_id: org, variant_id } });
  const pieces = async (value: string): Promise<number> => { const v = (await variants()).find((x) => x.axis_signature === `colour=${value}`)!; return (await h.db.stock_moves.aggregate({ where: { variant_id: v.id }, _sum: { quantity: true } }))._sum.quantity ?? 0; };
  /** A warehouse that has only one bin. */
  const alone = async (code = "MAIN") => { const p = await places(h, org, code); await h.db.warehouse_bins.delete({ where: { id: p.bin10.id } }); return p; };

  describe("where goods go", () => {
    it("a code of a warehouse and a bin, in any case, place the new product", async () => {
      await places(h, org);
      expect(await bring([row({ warehouseCode: "main", bin: "r2-s9-b1", balance: "10" })])).toMatchObject({ created: 1, errors: 0 });
      expect(await first()).toMatchObject({ warehouseCode: "MAIN", bin: "R2-S9-B1", balance: 10 });
      expect(await h.db.stock_moves.findFirst({ where: { organization_id: org } })).toMatchObject({ quantity: 10, note: "Opening balance", reason: "stock_in" });
    });

    it("an unknown or a closed warehouse is the error of its row, and names the answers", async () => {
      const { warehouse } = await places(h, org);
      expect((await none([row({ warehouseCode: "DEPOT", bin: "X" })])).plan[0]).toMatchObject({ code: "warehouse_unknown", value: "DEPOT", detail: "MAIN" });
      await h.db.warehouses.update({ where: { id: warehouse.id }, data: { status: "inactive" } });
      expect((await none([row({ warehouseCode: "MAIN", bin: "R2-S9-B1" })])).plan[0].code).toBe("warehouse_inactive");
      expect(await count()).toBe(0);
    });

    it("without a bin the only one that has room is taken", async () => {
      const { bin, bin9 } = await alone();
      await bin("R3", { status: "full" });
      await bin("R4", { status: "blocked" });
      await bring([row({ warehouseCode: "MAIN", balance: "5" })]);
      expect(await first()).toMatchObject({ bin: bin9.code, balance: 5 });
    });

    it("between several bins somebody must say which, and none that is full is offered", async () => {
      const { bin9, bin10 } = await places(h, org);
      expect((await none([row({ warehouseCode: "MAIN" })])).plan[0]).toMatchObject({ code: "bin_required", detail: "R2-S9-B1, R2-S10-B1" });
      await h.db.warehouse_bins.updateMany({ where: { id: { in: [bin9.id, bin10.id] } }, data: { status: "full" } });
      expect((await none([row({ warehouseCode: "MAIN" })])).plan[0].code).toBe("warehouse_full");
      const full = (await none([row({ warehouseCode: "MAIN", bin: "R2-S9-B1" })])).plan[0];
      expect(full).toMatchObject({ code: "bin_unusable", why: "full" });
      expect(full.detail).toBeUndefined();
    });

    it("a bin of another warehouse is refused, with those that would do", async () => {
      await places(h, org);
      await alone("DEPOT");
      expect((await none([row({ warehouseCode: "DEPOT", bin: "R2-S9-B1" })])).plan[0]).toMatchObject({ code: "bin_unusable", detail: "DEPOT-R2-S9-B1" });
    });

    it("a product that is here already is never moved or counted again by a file", async () => {
      await places(h, org);
      await bring([row({ warehouseCode: "MAIN", bin: "R2-S9-B1", balance: "4" })]);
      expect(await bring([row({ price: "1500", warehouseCode: "NOWHERE", bin: "X", balance: "99" })])).toMatchObject({ created: 0, updated: 1 });
      expect(await first()).toMatchObject({ price: 1500, warehouseCode: "MAIN", balance: 4 });
    });
  });

  describe("what people type", () => {
    it("money with its sign and thousands with their comma", async () => {
      await bring([row({ price: "1455$", cost: "1300$", balance: "1,200", taxRate: "14%" })]);
      expect(await first()).toMatchObject({ price: 1455, cost: 1300, balance: 1200 });
      for (const [over, code] of [[{ price: "145 5" }, "price_invalid"], [{ price: "" }, "price_invalid"], [{ cost: "cheap" }, "cost_invalid"], [{ balance: "-3" }, "quantity_invalid"], [{ name: "" }, "name_required"]] as const) expect((await none([row({ sku: "N-1", ...over })])).plan[0].code).toBe(code);
    });

    it.each([["inactive", "inactive"], ["Inactive", "inactive"], ["INACTIVE", "inactive"], ["InActive", "inactive"], ["  Inactive ", "inactive"], ["Active", "active"], ["Disabled", "inactive"], ["غير نشط", "inactive"], ["pending", "active"]])("the state %j of a new product", async (typed, status) => {
      await bring([row({ status: typed })]);
      expect((await first()).status).toBe(status);
    });

    it("a state nobody can read, and an empty cell, leave a product as it is", async () => {
      await bring([row({ status: "inactive", description: "Kept" })]);
      await bring([row({ status: "whenever", description: "" })]);
      expect(await first()).toMatchObject({ status: "inactive", description: "Kept" });
    });

    it("a digital product with its type and the way it is delivered", async () => {
      await bring([row({ kind: "Digital", dtype: "E-Book", delivery: "Download Link", deliveryValue: "https://portal.example/c1" })]);
      expect(await first()).toMatchObject({ kind: "digital", dtype: "ebook", delivery: "download_link", deliveryValue: "https://portal.example/c1" });
    });

    it("a unit in the words of people, and one of their own", async () => {
      await bring([row({ uom: "Pieces" }), row({ sku: "PHN-2", uom: "pallet" })]);
      expect((await list()).map((p) => p.uom).sort()).toEqual(["pallet", "unit"]);
    });

    it("fields of the workspace by their type", async () => {
      await done(b, "fields.create", { input: { entityType: "product_physical", type: "number", key: "warranty_months", label: { en: "Warranty", ar: "" } } });
      await done(b, "fields.create", { input: { entityType: "product_physical", type: "boolean", key: "is_fragile", label: { en: "Fragile", ar: "" } } });
      await field(b, { key: "finish", label: { en: "Finish", ar: "" }, options: ["matte", "gloss"].map((value) => ({ value, label: { en: value === "matte" ? "Matte" : "Gloss", ar: "" }, archived: false })) });
      await bring([row({ warranty_months: "24", is_fragile: "Yes", finish: "Matte", unknown: "x" })]);
      expect((await first()).customFields).toEqual({ warranty_months: 24, is_fragile: true, finish: "matte" });
      await bring([row({ warranty_months: "", is_fragile: "NO", finish: "shiny" })]);
      expect((await first()).customFields).toEqual({ warranty_months: 24, is_fragile: false, finish: "matte" });
    });
  });

  describe("categories, tags and add-ons", () => {
    it("a path is followed level by level, in any language and with any arrow", async () => {
      const hardware = await category(b, "Hardware");
      const network = await category(b, "Networking", null, "شبكات");
      await category(b, "Cables", hardware);
      const cables = await category(b, "Cables", network, "كابلات");
      await bring(["Networking › Cables", "networking/cables", "Networking > Cables", "شبكات › كابلات"].map((categoryPath, i) => row({ sku: `C-${i}`, categoryPath })));
      expect((await list()).map((p) => p.categoryId)).toEqual([cables, cables, cables, cables]);
    });

    it("what is missing is an error until somebody agrees to make it, and the preview makes nothing", async () => {
      await category(b, "Phones");
      expect((await none([row({ categoryPath: "Phones / Smart" })])).plan[0]).toMatchObject({ code: "category_unknown", value: "Phones / Smart" });
      expect(await look([row({ categoryPath: "Phones / Smart", tags: "sale|SALE|new-arrival" })], { createMissing: true })).toMatchObject({ created: 1, newCategories: ["Phones › Smart"], newTags: ["sale", "new-arrival"] });
      expect([await h.db.catalog_categories.count(), await h.db.catalog_tags.count(), await count()]).toEqual([1, 0, 0]);
      await bring([1, 2, 3].map((n) => row({ sku: `A-${n}`, categoryPath: "Phones / Smart", tags: "sale|new-arrival" })), { createMissing: true });
      const smart = await h.db.catalog_categories.findFirstOrThrow({ where: { depth: 2 } });
      expect([await h.db.catalog_categories.count(), await h.db.catalog_tags.count()]).toEqual([2, 2]);
      expect((await list()).map((p) => [p.categoryId, p.tags.length])).toEqual(Array(3).fill([smart.id, 2]));
    });

    it("no deeper than the limit, and a refused row leaves nothing behind", async () => {
      expect((await none([row({ categoryPath: "A / B / C / D" })], { createMissing: true })).plan[0]).toMatchObject({ code: "category_unknown", why: "too_deep", detail: "3" });
      const out = await bring([row({ sku: "A-1" }), row({ sku: "A-2", price: "x", categoryPath: "Lost", tags: "lost" })], { createMissing: true });
      expect(out).toMatchObject({ created: 1, errors: 1, newCategories: [], newTags: [] });
      expect(await h.db.catalog_categories.count()).toBe(0);
    });

    it("a separator somebody chose, or none at all", async () => {
      await bring([row({ sku: "A-1", categoryPath: "Cell Phones & Smartphones - Sell iPhone" }), row({ sku: "A-2", categoryPath: "Cell Phones & Smartphones - Sell Samsung" })], { createMissing: true, categorySeparator: " - " });
      expect(await h.db.catalog_categories.count()).toBe(3);
      // It also finds those that are there now.
      expect(await bring([row({ sku: "A-3", categoryPath: "Cell Phones & Smartphones - Sell iPhone" })], { categorySeparator: " - " })).toMatchObject({ created: 1 });
      await bring([row({ sku: "A-4", categoryPath: "T-Shirts / Ready-to-wear" }), row({ sku: "A-5", categoryPath: "T-Shirts" })], { createMissing: true });
      expect(await h.db.catalog_categories.count()).toBe(5);
      await bring([row({ sku: "A-6", categoryPath: "Bags / Purses" })], { createMissing: true, categorySeparator: "__none__" });
      expect((await h.db.catalog_categories.findMany({ where: { depth: 1 } })).map((c) => (c.name as Row).en)).toContain("Bags / Purses");
    });

    it("tags are split where a spreadsheet splits, and nowhere else", async () => {
      for (const name of ["red", "blue", "new-arrival", "Bag of 100, Black"]) await tag(b, name);
      const cells = ["red|blue", "red,blue", "red, blue", "red;blue", "red،blue", "red\nblue"];
      await bring(cells.map((tags, i) => row({ sku: `T-${i}`, tags })));
      expect((await list()).map((p) => p.tags.length)).toEqual(cells.map(() => 2));
      await bring([row({ sku: "W-1", tags: "new-arrival" })]);
      await bring([row({ sku: "W-2", tags: "Bag of 100, Black" })], { listSeparator: "__none__" });
      await bring([row({ sku: "W-3", tags: "red-blue" })], { listSeparator: "-" });
      const by = new Map((await list()).map((p) => [p.sku, p.tags.length]));
      expect(["W-1", "W-2", "W-3"].map((s) => by.get(s))).toEqual([1, 1, 2]);
    });

    it("an unknown tag stops its own row only, and an empty cell clears nothing", async () => {
      const furniture = await category(b, "Furniture");
      const sale = await tag(b, "sale");
      expect(await bring([row({ sku: "A-1", tags: "sale", categoryPath: "Furniture" }), row({ sku: "A-2", tags: "sale|typo" })])).toMatchObject({ created: 1, errors: 1, plan: [{ action: "create" }, { code: "tag_unknown", value: "typo" }] });
      await bring([row({ sku: "A-1", price: "199", tags: "", categoryPath: "" })]);
      expect(await first()).toMatchObject({ price: 199, categoryId: furniture, tags: [sale], customFields: {} });
      expect((await none([row({ tags: Array.from({ length: 21 }, (_, i) => `t${i}`).join("|") })], { createMissing: true })).plan[0]).toMatchObject({ code: "tag_unknown", why: "too_many", detail: "20" });
    });

    it("add-ons with their price are made once, and a known one takes the price of its row", async () => {
      expect((await none([row({ additions: "Gift wrap 25 SAR" })])).plan[0].code).toBe("addition_unknown");
      expect((await none([row({ additions: "Gift wrap" })], { createMissing: true })).plan[0].code).toBe("addition_unknown");
      const out = await bring([row({ sku: "A-1", additions: "Gift wrap 25 SAR|Card 10 EGP" }), row({ sku: "A-2", additions: "gift wrap 30 SAR" }), row({ sku: "A-3", additions: "Gift Wrap" })], { createMissing: true });
      expect(out.newAdditions).toEqual([{ name: "Gift wrap", price: 25 }, { name: "Card", price: 10 }]);
      const ids = new Map((await list()).map((p) => [p.sku, p.id]));
      const offers = await h.db.catalog_product_additions.findMany({ where: { organization_id: org } });
      expect(["A-1", "A-2", "A-3"].map((s) => offers.filter((o) => o.product_id === ids.get(s)).map((o) => (o.price === null ? null : Number(o.price))).sort())).toEqual([[10, 25], [30], [null]]);
    });
  });

  describe("variations from a list on the product", () => {
    it("one for each choice, one for each pair of two, and nothing of it on the product itself", async () => {
      await axis();
      await axis(["s", "m"], "size");
      await bring([row({ colour: "Red|BLUE" }), row({ sku: "PHN-2", colour: "red,blue", size: "s|m" })]);
      const made = await variants();
      expect(made.filter((v) => v.axis_signature.split("|").length === 1).map((v) => v.axis_signature)).toEqual(["colour=blue", "colour=red"]);
      expect(made).toHaveLength(6);
      const phone = (await list()).find((p) => p.sku === "PHN-1")!;
      expect(phone).toMatchObject({ hasVariants: true, customFields: {} });
    });

    it("an unknown choice is an error, or is made with the name as it was typed", async () => {
      await axis(["walnut", "oak"]);
      expect((await none([row({ colour: "red,blue" })])).plan[0]).toMatchObject({ code: "variant_option_unknown", detail: "walnut, oak" });
      expect(await look([row({ colour: "red,blue" })], { createMissing: true })).toMatchObject({ created: 1, newOptions: [{ fieldKey: "colour", values: ["red", "blue"] }] });
      expect((await choices()).map((o) => o.value)).toEqual(["walnut", "oak"]);
      const out = await bring([row({ sku: "A-1", colour: "Red" }), row({ sku: "A-2", colour: "red" }), row({ sku: "A-3", colour: "RED" }), row({ sku: "A-4", colour: "Space Grey" })], { createMissing: true });
      expect(out.newOptions).toEqual([{ fieldKey: "colour", values: ["Red", "Space Grey"] }]);
      expect((await choices()).slice(2)).toEqual([{ value: "red", label: { en: "Red", ar: "" }, archived: false }, { value: "space_grey", label: { en: "Space Grey", ar: "" }, archived: false }]);
      expect(await variants()).toHaveLength(4);
    });

    it("a choice is known by its Arabic name", async () => {
      await field(b, { ...colour(), key: "colour", isVariantAxis: true, options: [{ value: "walnut", label: { en: "Walnut", ar: "جوز" }, archived: false }] });
      expect((await bring([row({ colour: "جوز" })], { createMissing: true })).newOptions).toEqual([]);
      expect((await variants())[0].axis_signature).toBe("colour=walnut");
    });

    it("no more than the limit, before anything is written", async () => {
      await axis();
      expect((await none([row({ colour: Array.from({ length: 101 }, (_, i) => `c${i}`).join("|") })], { createMissing: true })).plan[0]).toMatchObject({ code: "variant_limit_exceeded", detail: "100" });
      expect(await choices()).toHaveLength(2);
    });

    it("another file adds and never removes, and a digital product has none", async () => {
      await axis(["red", "blue", "green"]);
      await bring([row({ colour: "red|blue" }), row({ kind: "digital", sku: "DGT-1", colour: "red|blue" })]);
      expect(await variants()).toHaveLength(2);
      await bring([row({ colour: "red|green" })]);
      expect((await variants()).map((v) => v.axis_signature)).toEqual(["colour=blue", "colour=green", "colour=red"]);
    });
  });

  describe("variations with a row of their own", () => {
    const cell = (value: string, balance: string, over: Row = {}): Row => ({ variantOf: "PHN-1", colour: value, balance, ...over });
    beforeEach(() => axis(["red", "blue", "green"]));

    it("each has its own pieces, code and price, also when it stands above its product", async () => {
      expect(await bring([cell("red", "5", { sku: "PHN-1-R" }), cell("blue", "8", { price: "1599" }), row()])).toMatchObject({ created: 3, errors: 0 });
      const [blue, red] = await variants();
      expect([red.sku, red.price, Number(blue.price), blue.sku.startsWith("PHN-1-")]).toEqual(["PHN-1-R", null, 1599, true]);
      expect([await pieces("red"), await pieces("blue")]).toEqual([5, 8]);
      expect(await h.db.stock_moves.count({ where: { organization_id: org, note: "Opening balance" } })).toBe(2);
      expect((await first()).hasVariants).toBe(true);
    });

    it("its row counts more than the list on the product", async () => {
      await bring([row({ colour: "red,blue,green" }), cell("red", "5"), cell("blue", "8")]);
      expect([await pieces("red"), await pieces("blue"), await pieces("green")]).toEqual([5, 8, 0]);
      expect(await variants()).toHaveLength(3);
    });

    it("a second file finds it by what it is, and changes its price but not its pieces", async () => {
      await bring([row(), cell("red", "5")]);
      expect(await bring([row(), cell("red", "999", { price: "1599" })])).toMatchObject({ created: 0, updated: 2 });
      expect((await variants()).map((v) => Number(v.price))).toEqual([1599]);
      expect(await pieces("red")).toBe(5);
    });

    it("one that was deleted comes back as itself", async () => {
      await bring([row(), cell("red", "5")]);
      const [{ id }] = await variants();
      await h.db.product_variants.update({ where: { id }, data: { deleted_at: new Date() } });
      await bring([cell("red", "2")]);
      expect((await variants()).map((v) => v.id)).toEqual([id]);
    });

    it("each wrong row says why, and the others go in", async () => {
      await alone();
      const out = await bring([
        row(), row({ sku: "DGT-9", kind: "digital" }), cell("red", "5", { warehouseCode: "MAIN", bin: "R2-S9-B1" }), cell("purple", "9"), cell("red,blue", "1"), { variantOf: "PHN-1", balance: "5" }, cell("blue", "1", { variantOf: "NOPE" }), cell("blue", "1", { variantOf: "DGT-9" }),
        cell("blue", "1", { warehouseCode: "MAIN", bin: "NOPE" }), cell("red", "7"), cell("green", "1", { sku: "PHN-1" }), cell("blue", "8"),
      ]);
      expect(out.plan.map((p: Row) => p.code ?? "")).toEqual(["", "", "", "variant_option_unknown", "variant_needs_one_option", "variant_axis_required", "parent_unknown", "parent_not_variable", "bin_unusable", "sku_duplicate_in_file", "sku_duplicate_in_file", ""]);
      expect(out.plan[3].detail).toBe("red, blue, green");
      expect(out.plan[9].why).toBe("variation");
      expect((await variants()).map((v) => v.axis_signature)).toEqual(["colour=blue", "colour=red"]);
      const red = (await variants())[1];
      expect((await shelf(red.id)).bin_id).not.toBeNull();
    });

    it("is refused with its product, and may ask for a new choice", async () => {
      expect((await none([row({ name: "" }), cell("red", "5")])).plan.map((p: Row) => p.code)).toEqual(["name_required", "parent_unknown"]);
      await bring([row(), cell("purple", "5")], { createMissing: true });
      expect(await pieces("purple")).toBe(5);
      expect(await h.db.catalog_fields.count({ where: { organization_id: org, field_key: "variantOf" } })).toBe(0);
    });
  });

  it("the file that people really have goes in whole", async () => {
    await axis(["walnut", "oak"]);
    const { warehouse } = await places(h, org);
    const like = { cost: "1300$", categoryPath: "Cell Phones & Smartphones - Sell iPhone", warehouseCode: "MAIN", tags: "sellphones,tellcome,iphone", colour: "red,blue" };
    const rows = [{ ...like, name: "iphone", status: "active", price: "1455$", description: "16 ram,512 rom", bin: "R2-S9-B1", balance: "24" }, { ...like, name: "iphone 15", status: "Inactive", price: "950$", bin: "R2-S10-B1", balance: "1" }];
    expect(await bring(rows, { createMissing: true, categorySeparator: " - " })).toMatchObject({ created: 2, errors: 0 });
    const by = new Map((await list()).map((p) => [p.name, p]));
    expect(by.get("iphone 15")!.status).toBe("inactive");
    expect(by.get("iphone")).toMatchObject({ price: 1455, balance: 24, warehouseId: warehouse.id });
    expect(by.get("iphone")!.sku).toMatch(/^GEN-\d{4}$/);
    expect(by.get("iphone")!.categoryId).not.toBeNull();
    expect([await h.db.catalog_tags.count(), (await variants()).length, (await choices()).length]).toEqual([3, 4, 4]);
  });

  describe("codes", () => {
    it("a code twice in a file, and one that a variation has", async () => {
      await axis();
      await bring([row(), { variantOf: "PHN-1", colour: "red", sku: "TAKEN" }]);
      expect((await look([row({ sku: "N-1" }), row({ sku: "n-1" }), row({ sku: "taken" })])).plan.map((p: Row) => p.code ?? "")).toEqual(["", "sku_duplicate_in_file", "sku_taken"]);
    });

    it("a deleted product is brought up to date and stays deleted", async () => {
      const { id } = await chair(b, { sku: "PHN-1", balance: 0 });
      await done(b, "product.delete", { id });
      expect((await bring([row({ price: "9" })])).plan[0]).toMatchObject({ action: "update", deleted: true });
      expect(await list()).toEqual([]);
      expect(Number((await h.db.products.findUniqueOrThrow({ where: { id } })).price)).toBe(9);
    });
  });

  describe("services", () => {
    const serve = (rows: Row[], more: object = {}) => done(b, "service.import", { rows, ...more });
    const all = async (): Promise<Map<string, Row>> => new Map((await done(b, "service.list")).items.map((s: Row) => [s.name, s]));
    const session = () => done(b, "service.create", { input: { type: "time", name: "Strategy Session", price: 800, durationMin: 90, maxAttendees: 8, platform: "zoom" } });

    it("are found by their name, and a file with only prices changes only prices", async () => {
      await session();
      expect(await serve([{ name: "strategy session", price: "950" }])).toMatchObject({ updated: 1, created: 0 });
      const kept = { type: "time", cat: "online", durationMin: 90, maxAttendees: 8, platform: "zoom" };
      expect([...(await all()).values()][0]).toMatchObject({ price: 950, ...kept });
      await serve([{ name: "Strategy Session", price: "960", type: "", durationMin: "ninety", maxAttendees: "", platform: "" }]);
      expect([...(await all()).values()][0]).toMatchObject({ price: 960, ...kept });
    });

    it("have the details of their type", async () => {
      expect(await serve([
        { name: "Consultation", type: "time", price: "500", durationMin: "45", maxAttendees: "3", platform: "MS Teams" }, { name: "Cleanup", type: "task", price: "300", taskType: "Migration", platform: "zoom" }, { name: "Fitting", type: "In person", price: "120", location: "x".repeat(400), availableTime: "Sun-Thu 9-5" },
        { name: "Survey", type: "onsite", price: "400", clientLocationRequired: "yes", status: "inactive" }, { name: "Survey 2", type: "onsite", price: "400", clientLocationRequired: "no" }, { name: "Odd", type: "time", price: "1", durationMin: "-30", maxAttendees: "0", platform: "Skype" }, { name: "Bad", type: "telepathy", price: "1" }, { name: "SURVEY", price: "1" },
      ])).toMatchObject({ created: 6, errors: 2, plan: [{}, {}, {}, {}, {}, {}, { code: "service_type_invalid", detail: "time, task, instore, onsite" }, { code: "sku_duplicate_in_file", why: "name" }] });
      const by = await all();
      expect(by.get("Consultation")).toMatchObject({ durationMin: 45, maxAttendees: 3, platform: "teams", cat: "online" });
      expect(by.get("Cleanup")).toMatchObject({ taskType: "Migration" });
      expect(await h.db.products.findFirst({ where: { name: "Cleanup" } })).toMatchObject({ platform: null, duration_min: null });
      expect([by.get("Fitting")!.location.length, by.get("Fitting")!.availableTime]).toEqual([255, "Sun-Thu 9-5"]);
      expect([by.get("Survey")!.clientLocationRequired, by.get("Survey 2")!.clientLocationRequired, by.get("Survey")!.status]).toEqual([true, false, "inactive"]);
      expect(by.get("Odd")).toMatchObject({ durationMin: 1, maxAttendees: 1 });
    });

    it("of another type keep nothing of the old one", async () => {
      await session();
      await serve([{ name: "Strategy Session", price: "800", type: "task", taskType: "Advisory" }]);
      expect(await h.db.products.findFirst({ where: { name: "Strategy Session" } })).toMatchObject({ service_type: "task", task_type: "Advisory", duration_min: null, platform: null });
    });

    it("carry categories and tags too", async () => {
      const [training, remote] = [await category(b, "Training"), await tag(b, "remote")];
      await serve([{ name: "Onboarding", type: "task", price: "500", categoryPath: "Training", tags: "remote" }]);
      expect((await all()).get("Onboarding")).toMatchObject({ categoryId: training, tags: [remote], cat: "online" });
    });
  });

  describe("who may, and how much", () => {
    it("a member may bring in rows, tags and add-ons, but not change the structure", async () => {
      await axis();
      const { b: member } = await h.signedIn("m@example.com", "USER", org);
      const out = await look([row({ sku: "A-1", categoryPath: "Phones" }), row({ sku: "A-2", tags: "clearance" }), row({ sku: "A-3", colour: "pink" })], { createMissing: true }, member);
      expect(out).toMatchObject({ newCategories: [], newTags: ["clearance"], newOptions: [], plan: [{ code: "category_unknown" }, { action: "create" }, { code: "variant_option_unknown" }] });
    });

    it("too many rows, no rows, and a file nobody else sees", async () => {
      expect(await refused(b, "product.import", { rows: Array.from({ length: 5001 }, () => ({ name: "Y", price: "1" })) }, "import_too_many_rows")).toMatchObject({ max: 5000 });
      await refused(b, "product.import", { rows: [] }, "import_no_valid_rows");
      const { b: stranger } = await h.signedIn("b@example.com");
      await bring([row()]);
      expect((await done(stranger, "product.list")).total).toBe(0);
      expect(await bring([row()], {}, stranger)).toMatchObject({ created: 1 });
    });

    it("5000 rows go in at once, in a time somebody will wait", async () => {
      await axis();
      const rows = Array.from({ length: 5000 }, (_, i) => row({ sku: `BIG-${i}`, name: `Product ${i}`, balance: "3", categoryPath: `Group ${i % 20} / Part ${i % 100}`, tags: `t${i % 15}|sale`, ...(i % 50 ? {} : { colour: "red|blue" }) }));
      const from = Date.now();
      expect(await look(rows, { createMissing: true })).toMatchObject({ created: 5000, errors: 0 });
      const looked = Date.now();
      expect(await bring(rows, { createMissing: true })).toMatchObject({ created: 5000, errors: 0 });
      const saved = Date.now();
      expect(await bring(rows, { createMissing: true })).toMatchObject({ updated: 5000, newTags: [], newCategories: [] });
      console.log(`5000 rows: checked in ${looked - from} ms, saved in ${saved - looked} ms, updated in ${Date.now() - saved} ms`);
      expect(await count()).toBe(5000);
      expect(await variants()).toHaveLength(200);
      expect((await h.db.stock_moves.aggregate({ where: { organization_id: org }, _sum: { quantity: true } }))._sum.quantity).toBe(15000);
      expect(saved - from).toBeLessThan(60_000);
    }, 180_000);
  });

  describe("once, and remembered", () => {
    const columns = [{ header: "اسم المنتج", key: "", field: "name", guessed: "name", source: "name" }, { header: "Unit Price", field: "price", guessed: "price", source: "name" }, { header: "Mystery", field: "description", guessed: "", source: "none" }, { header: "Internal note", field: "", guessed: "", source: "none" }];
    const known = async (entity = "product"): Promise<Map<string, Row>> => new Map((await done(b, "import.mappings", { entity })).items.map((m: Row) => [m.key, m]));

    it("the same key gives the same answer and writes nothing twice", async () => {
      const send = () => act(b, "product.import", { rows: [row({ sku: "" })], idempotencyKey: "k-1" });
      const answers = await Promise.all([send(), send()]);
      expect(answers.map((a) => a.status)).toEqual([200, 200]);
      expect(answers[0].body).toEqual(answers[1].body);
      expect((await send()).body).toEqual(answers[0].body);
      expect(await count()).toBe(1);
      expect(await bring([row({ sku: "" })], { idempotencyKey: "k-2" })).toMatchObject({ created: 1 });
      expect(await count()).toBe(2);
    });

    it("what was confirmed is remembered, with what was guessed, and a preview remembers nothing", async () => {
      await look([row()], { columns });
      expect((await known()).size).toBe(0);
      await bring([row()], { columns });
      const kept = await known();
      expect(kept.size).toBe(4);
      expect(kept.get("mystery")).toMatchObject({ field: "description", header: "Mystery", confirmations: 1 });
      expect(kept.get("internalnote")).toMatchObject({ field: null, header: "Internal note" });
      expect((await known("service")).size).toBe(0);
      expect((await act(b, "import.mappings", { entity: "orders" })).status).toBe(422);
      expect(await h.db.bulk_import_runs.findFirstOrThrow({ where: { organization_id: org } })).toMatchObject({ entity: "product", inserted: 1, updated: 0, failed: 0, guessed_right: 3 });
      const { b: stranger } = await h.signedIn("b@example.com");
      expect((await done(stranger, "import.mappings", { entity: "product" })).items).toEqual([]);
    });

    it("the last word wins, and can be forgotten", async () => {
      await bring([row()], { columns: [{ header: "Ref", field: "sku" }] });
      await bring([row()], { columns: [{ header: "REF", field: "barcode" }] });
      expect((await known()).get("ref")).toMatchObject({ field: "barcode", header: "REF", confirmations: 2 });
      expect(await done(b, "import.forgetMapping", { entity: "product", key: "ref" })).toEqual({ forgotten: true });
      expect(await done(b, "import.forgetMapping", { entity: "product", key: "ref" })).toEqual({ forgotten: false });
    });

    it("columns nobody can read stop nothing and are not kept", async () => {
      expect(await bring([row()], { columns: ["not-an-array", { header: "No field" }, { key: "", field: "name" }, null] })).toMatchObject({ created: 1 });
      expect((await known()).size).toBe(0);
    });
  });

  describe("people who may buy", () => {
    const sell = (action: string, input: object = {}, who = b) => who.post("/api/app/sales/run", { action, input });
    const people = async (rows: Row[], more: object = {}): Promise<Row> => { const r = await sell("import_leads", { rows, ...more }); if (r.status !== 200) throw new Error(JSON.stringify(r.body)); return r.body; };
    const sara = { name: "Sara Ali", company: "Nile", email: "Sara@Example.com", phone: "01001234567", industry: "Food", source: "referral", notes: "Asked", score: "82" };

    it("become leads with a number, a score and a history, and with a deal when they have a value", async () => {
      expect(await people([sara, { name: "Omar", phone: "01112223334", value: "5,000", stage: "عرض سعر" }], { dryRun: true })).toMatchObject({ created: 2, skipped: 0 });
      expect(await h.db.crm_contacts.count()).toBe(0);
      const out = await people([sara, { name: "Omar", phone: "01112223334", value: "5,000", stage: "عرض سعر" }]);
      expect(out).toMatchObject({ created: 2, updated: 0, errors: 0, unscored: [{ name: "Omar" }] });
      const who = await h.db.crm_contacts.findFirstOrThrow({ where: { name: "Sara Ali" } });
      expect(who).toMatchObject({ email: "sara@example.com", score: 82, classification: "hot", lead_status: "new", source: "referral" });
      expect(who.lead_number).toBeGreaterThan(0);
      expect(await h.db.crm_activities.count({ where: { contact_id: who.id, kind: "created" } })).toBe(1);
      expect(await h.db.crm_deals.findMany({ where: { organization_id: org } })).toMatchObject([{ title: "Omar", stage: "proposal" }]);
    });

    it("are skipped when they are here, or fill what is empty when somebody asks for it", async () => {
      await people([{ name: "Sara", email: "sara@example.com" }]);
      expect((await sell("import_leads", { rows: [sara], dryRun: true })).body).toMatchObject({ created: 0, skipped: 1, errors: 0, plan: [{ action: "skip", code: "lead_known" }] });
      expect(await people([sara], { skipDuplicates: false })).toMatchObject({ created: 0, updated: 1 });
      expect(await h.db.crm_contacts.findMany({ where: { organization_id: org } })).toMatchObject([{ name: "Sara", company: "Nile", phone: "01001234567", score: 82 }]);
    });

    it("say what is wrong with each row", async () => {
      const out = await people([sara, { name: "" }, { name: "A" }, { name: "B", email: "nope" }, { name: "C", phone: "0100000001", score: "101" }, { name: "D", phone: "0100000002", value: "lots" }, { name: "E", phone: "0100000003", stage: "limbo" }, { name: "F", phone: "+20 100 123 4567" }]);
      expect(out.plan.map((p: Row) => p.code ?? "")).toEqual(["", "name_required", "contact_required", "email_invalid", "score_invalid", "value_invalid", "stage_unknown", "lead_duplicate_in_file"]);
      expect((await sell("import_leads", { rows: [{ name: "" }] })).body).toMatchObject({ reason_code: "import_no_valid_rows", errors: 1 });
    });

    it("start nothing: no message, no automation, no AI", async () => {
      const before = await h.db.automation_runs.count();
      await people([sara]);
      expect(await h.db.automation_runs.count()).toBe(before);
    });

    it("have a memory of their own, and one key is one file", async () => {
      const send = () => people([sara], { idempotencyKey: "L", columns: [{ header: "Client", field: "name", guessed: "name" }] });
      expect(await send()).toEqual(await send());
      expect(await h.db.crm_contacts.count()).toBe(1);
      expect((await sell("import.mappings")).body.items).toMatchObject([{ key: "client", field: "name" }]);
      expect((await sell("import.forgetMapping", { key: "client" })).body).toEqual({ forgotten: true });
    });
  });
});
