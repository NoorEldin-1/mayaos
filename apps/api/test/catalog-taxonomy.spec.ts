import { additionKey, parseAddition } from "../src/business/catalog/addition-text";
import { LIMITS } from "../src/business/catalog/core";
import { type Browser, category, chair, done, field, openOrder, refused, type Row, tag } from "./catalog-kit";
import { type Harness, startApp } from "./harness";

describe("Catalog: categories, tags and add-ons", () => {
  let h: Harness;
  const usual = { ...LIMITS };
  beforeAll(async () => void (h = await startApp()));
  beforeEach(() => h.reset());
  afterEach(() => void Object.assign(LIMITS, usual));
  afterAll(() => h.app.close());

  const tree = async (b: Browser) => {
    const furniture = await category(b, "Furniture", null, "أثاث");
    const seating = await category(b, "Seating", furniture, "مقاعد");
    return { furniture, seating, task: await category(b, "Task Chairs", seating) };
  };
  const byId = (items: Row[]): Record<string, Row> => Object.fromEntries(items.map((c) => [c.id, c]));

  describe("categories", () => {
    it("know their level and their place, up to three levels", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { furniture, seating, task } = await tree(b);
      const meeting = await category(b, "Meeting Chairs", seating);
      const hardware = await category(b, "Hardware");
      const { items } = await done(b, "category.list");
      expect(items.map((c: Row) => [c.id, c.depth, c.order])).toEqual([[furniture, 1, 0], [seating, 2, 0], [task, 3, 0], [meeting, 3, 1], [hardware, 1, 1]]);
      expect(await refused(b, "category.create", { parentId: task, name: { en: "Mesh" } }, "category_too_deep")).toMatchObject({ max: 3 });
      await refused(b, "category.create", { parentId: null, name: { en: "  ", ar: "أثاث" } }, "validation_failed");
      await refused(b, "category.create", { parentId: "gone", name: { en: "X" } }, "not_found");
    });

    it("beside each other have different names, in both languages", async () => {
      const { b } = await h.signedIn("a@example.com");
      const furniture = await category(b, "Furniture");
      const seating = await category(b, "Seating", furniture, "Majlis");
      const tables = await category(b, "Tables", furniture);
      for (const [parentId, en] of [[furniture, "SEATING"], [furniture, "majlis"], [null, "furniture"]]) await refused(b, "category.create", { parentId, name: { en } }, "category_name_duplicate");
      const hardware = await category(b, "Hardware");
      await category(b, "Seating", hardware);
      await refused(b, "category.update", { id: tables, name: { en: "Seating" } }, "category_name_duplicate");
      expect((await done(b, "category.update", { id: seating, name: { en: "Seating", ar: "مقاعد" } })).category.name.ar).toBe("مقاعد");
      await refused(b, "category.move", { id: seating, parentId: hardware }, "category_name_duplicate");
      await done(b, "category.delete", { id: seating });
      await category(b, "Seating", furniture);
    });

    it("made twice at the same moment are made once", async () => {
      const { b } = await h.signedIn("a@example.com");
      const all = await Promise.all([1, 2, 3].map(() => b.post("/api/app/catalog/run", { action: "category.create", input: { parentId: null, name: { en: "Shoes" } } })));
      expect(all.map((r) => r.status).sort()).toEqual([200, 422, 422]);
    });

    it("move with everything under them, never into themselves", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { furniture, seating, task } = await tree(b);
      const hardware = await category(b, "Hardware");
      const fixings = await category(b, "Fixings", hardware);
      for (const parentId of [furniture, seating]) await refused(b, "category.move", { id: furniture, parentId }, "category_cycle");
      expect(await refused(b, "category.move", { id: seating, parentId: fixings }, "category_too_deep")).toMatchObject({ max: 3 });
      const items = byId((await done(b, "category.move", { id: seating, parentId: null })).items);
      expect([items[seating].depth, items[task].depth, items[seating].parentId]).toEqual([1, 2, null]);
      const sorted = byId((await done(b, "category.reorder", { parentId: null, ids: [seating, task, furniture] })).items);
      expect([sorted[seating].order, sorted[furniture].order, sorted[task].parentId]).toEqual([0, 2, seating]);
    });

    it("are deleted only when somebody said where their products go", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { furniture } = await tree(b);
      expect(await refused(b, "category.delete", { id: furniture }, "category_has_children")).toMatchObject({ childCount: 1 });
      const [networking, hardware] = [await category(b, "Networking"), await category(b, "Hardware")];
      const { id } = await chair(b, { sku: "NET-1", categoryId: networking });
      await chair(b, { sku: "NET-2", categoryId: networking });
      expect(await refused(b, "category.delete", { id: networking }, "category_has_products")).toMatchObject({ productCount: 2 });
      await refused(b, "category.delete", { id: networking, reassignTo: networking }, "validation_failed");
      const filed = async () => (await done(b, "product.get", { id })).product.categoryId;
      expect(await done(b, "category.delete", { id: networking, reassignTo: hardware })).toMatchObject({ movedCount: 2 });
      expect(await filed()).toBe(hardware);
      expect(await done(b, "category.delete", { id: hardware, reassignTo: null })).toMatchObject({ movedCount: 2 });
      expect(await filed()).toBeNull();
      expect(await done(b, "category.delete", { id: await category(b, "Seasonal") })).toMatchObject({ movedCount: 0 });
      const manager = (await h.signedIn("m@example.com", "MANAGER", org.id)).b;
      for (const [action, input] of [["category.create", { name: { en: "X" } }], ["category.update", { id: furniture, name: { en: "X" } }], ["category.move", { id: furniture }], ["category.reorder", { ids: [] }], ["category.delete", { id: furniture }]] as const) await refused(manager, action, input, "permission_denied");
      await done(manager, "category.list");
    });
  });

  describe("tags", () => {
    it("are one word each, whoever writes it", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const clearance = await tag(b, "Clearance");
      await refused(b, "tag.create", { name: "clearance" }, "tag_name_duplicate");
      const fragile = await tag((await h.signedIn("m@example.com", "USER", org.id)).b, "fragile");
      await refused((await h.signedIn("n@example.com", "MANAGER", org.id)).b, "tag.rename", { id: fragile, name: "x" }, "permission_denied");
      await refused(b, "tag.rename", { id: fragile, name: "CLEARANCE" }, "tag_name_duplicate");
      expect((await done(b, "tag.rename", { id: clearance, name: "CLEARANCE" })).tag.name).toBe("CLEARANCE");
      LIMITS.tags = 2;
      expect(await refused(b, "tag.create", { name: "three" }, "tag_limit_reached")).toMatchObject({ max: 2 });
      const { id } = await chair(b, { tags: [clearance] });
      await chair(b, { sku: "C-2", tags: [clearance] });
      await done(b, "product.delete", { id });
      expect((await done(b, "tag.list", { q: "clear" })).items).toEqual([{ id: clearance, name: "CLEARANCE", usageCount: 1 }]);
      expect((await done(b, "product.restore", { id })).product.tags).toEqual([clearance]);
    });

    it("become one, or go, and say how many records that touched", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [from, into] = [await tag(b, "Clearance sale"), await tag(b, "clearance")];
      const both = await chair(b, { sku: "C-1", tags: [from, into] });
      const old = await chair(b, { sku: "C-2", tags: [from] });
      await refused(b, "tag.merge", { fromId: from, intoId: from }, "validation_failed");
      expect(await done(b, "tag.merge", { fromId: from, intoId: into })).toMatchObject({ movedCount: 2, tag: { usageCount: 2 } });
      for (const { id } of [both, old]) expect((await done(b, "product.get", { id })).product.tags).toEqual([into]);
      expect(await done(b, "tag.delete", { id: into })).toMatchObject({ removedFrom: 2 });
      expect(await h.db.catalog_taggables.count()).toBe(0);
    });
  });

  describe("filing", () => {
    it("is kept when it is not mentioned, and cleared when it is emptied", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [filed, mark] = [await category(b, "Training"), await tag(b, "remote")];
      const product = await chair(b, { categoryId: filed, tags: [mark, mark] });
      const { service } = await done(b, "service.create", { input: { name: "Workshop", type: "task", taskType: "setup", price: 5, categoryId: filed, tags: [mark] } });
      for (const [action, key, id, base] of [["product.update", "product", product.id, {}], ["service.update", "service", service.id, { type: "task", taskType: "setup" }]] as const) {
        expect((await done(b, action, { id, input: { ...base, name: "Renamed" } }))[key]).toMatchObject({ name: "Renamed", categoryId: filed, tags: [mark] });
        expect((await done(b, action, { id, input: { ...base, categoryId: null, tags: [] } }))[key]).toMatchObject({ categoryId: null, tags: [] });
      }
    });

    it("refuses what does not exist, and writes nothing then", async () => {
      const { b } = await h.signedIn("a@example.com");
      const foreign = await category((await h.signedIn("b@example.com")).b, "Foreign");
      for (const input of [{ categoryId: "gone" }, { categoryId: foreign }, { tags: ["typo"] }]) await refused(b, "product.create", { input: { name: "Chair", price: 1, ...input } }, "not_found");
      LIMITS.recordTags = 1;
      const tags = [await tag(b, "a"), await tag(b, "b")];
      expect(await refused(b, "product.create", { input: { name: "Chair", price: 1, tags } }, "tag_limit_reached")).toMatchObject({ max: 1 });
      expect((await done(b, "product.list")).total).toBe(0);
    });

    it("filters a list by a category with all under it, and by every tag asked for", async () => {
      const { b } = await h.signedIn("a@example.com");
      const { furniture, seating, task } = await tree(b);
      const networking = await category(b, "Networking");
      const [sale, fragile] = [await tag(b, "sale"), await tag(b, "fragile")];
      await chair(b, { sku: "C-1", categoryId: task, tags: [sale, fragile], cost: 10, balance: 3 });
      await chair(b, { sku: "C-2", categoryId: seating, tags: [sale], cost: 20, balance: 2 });
      await chair(b, { sku: "N-1", categoryId: networking, tags: [fragile], cost: 5, balance: 4 });
      await chair(b, { sku: "M-1", cost: 1, balance: 1 });
      const list = (input: object) => done(b, "product.list", { sort: "sku", dir: "asc", ...input });
      const skus = async (input: object) => (await list(input)).items.map((p: Row) => p.sku);
      expect(await skus({ categoryId: furniture })).toEqual(["C-1", "C-2"]);
      expect(await skus({ categoryId: furniture, includeDescendants: null })).toEqual(["C-1", "C-2"]);
      expect(await skus({ categoryId: furniture, includeDescendants: false })).toEqual([]);
      expect(await skus({ tags: [sale, fragile] })).toEqual(["C-1"]);
      expect(await skus({ categoryId: furniture, tags: [sale] })).toEqual(["C-1", "C-2"]);
      expect(await skus({ categoryId: "gone" })).toEqual([]);
      expect(await skus({ tags: ["gone"] })).toEqual([]);
      expect(await skus({ tags: [] })).toHaveLength(4);
      const page = await list({ categoryId: furniture, perPage: 1 });
      expect([page.items.length, page.total]).toEqual([1, 2]);
      const parts = Object.fromEntries(page.kpis.byCategory.map((x: Row) => [x.categoryId, x]));
      expect(parts[furniture]).toMatchObject({ count: 2, value: 70 });
      expect(parts[networking]).toMatchObject({ count: 1, value: 20 });
      expect(page.kpis.byCategory.reduce((s: number, x: Row) => s + x.count, 0)).toBe(page.kpis.totalSkus);
      const own = byId((await done(b, "category.list")).items);
      expect([own[furniture].productCount, own[seating].productCount]).toEqual([0, 1]);
      await done(b, "service.create", { input: { name: "Assembly", type: "onsite", price: 1, categoryId: task } });
      const services = await done(b, "service.list", { categoryId: furniture });
      expect(services.total).toBe(1);
      expect(services.kpis.byCategory.find((x: Row) => x.categoryId === furniture)).toMatchObject({ count: 1, value: null });
    });
  });

  describe("add-ons", () => {
    it("are read from words, and never guessed", () => {
      expect(additionKey("  شنطة   الظهر ")).toBe(additionKey("شنطة ظهر"));
      expect(additionKey("Gift  WRAP")).toBe("gift wrap");
      expect(additionKey("الو")).toBe("الو");
      const cases: [string, object | null][] = [["Screen guard 25 SAR", { name: "Screen guard", price: 25 }], ["جراب حماية ٣٥ ريال", { name: "جراب حماية", price: 35 }], ["25 ريال تغليف", { name: "تغليف", price: 25 }], ["Case - 12,5 SR", { name: "Case", price: 12.5 }], ["Just a name", null], ["", null], ["25 SAR", null]];
      for (const [raw, out] of cases) expect([raw, parseAddition(raw)]).toEqual([raw, out]);
    });

    const add = async (b: Browser, name = "Screen protector", over: object = {}): Promise<string> => (await done(b, "addition.create", { input: { name, defaultPrice: 20, ...over } })).addition.id;
    const offer = (b: Browser, refId: string, additions: object[]) => done(b, "addition.setForItem", { refType: "product", refId, additions });
    const offers = async (b: Browser, refId: string, refType = "product"): Promise<Row[]> => (await done(b, "addition.forItem", { refType, refId })).items;

    it("have one name each, and ask the customer what they need to know", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const id = await add(b, "Gift wrap", { kind: "service", capture: "text", captureOptional: true, captureLabel: { en: "Any message?", ar: "" } });
      expect(await refused(b, "addition.create", { input: { name: "GIFT WRAP" } }, "validation_failed")).toMatchObject({ field: "name" });
      const phone = await chair(b);
      await offer(b, phone.id, [{ additionId: id }]);
      expect(await offers(b, phone.id)).toMatchObject([{ captureOptional: true, capture: "text" }]);
      await done(b, "addition.update", { id, input: { capture: "none" } });
      expect((await done(b, "addition.list")).items).toMatchObject([{ id, capture: "none", captureOptional: false, usageCount: 1, defaultPrice: 20 }]);
      const member = (await h.signedIn("m@example.com", "USER", org.id)).b;
      await add(member, "Case");
      for (const action of ["addition.update", "addition.delete"]) await refused(member, action, { id, input: { name: "X" } }, "permission_denied");
    });

    it("cost what this product says, or their usual price", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [phone, headset] = [await chair(b, { sku: "P" }), await chair(b, { sku: "H" })];
      const [guard, wrap] = [await add(b), await add(b, "Gift wrap")];
      await offer(b, phone.id, [{ additionId: guard, price: null }, { additionId: wrap, price: 0 }]);
      await offer(b, headset.id, [{ additionId: guard, price: 29 }]);
      for (const id of [guard, wrap]) await done(b, "addition.update", { id, input: { defaultPrice: 26 } });
      expect(await offers(b, phone.id)).toMatchObject([{ price: 26, priceInherited: true }, { price: 0, priceInherited: false }]);
      expect(await offers(b, headset.id)).toMatchObject([{ price: 29 }]);
      expect((await offer(b, phone.id, [{ additionId: wrap, price: 5 }])).items).toMatchObject([{ name: "Gift wrap", price: 5 }]);
      await done(b, "addition.setStatus", { id: guard, status: "inactive" });
      expect(await offers(b, headset.id)).toEqual([]);
      expect(await h.db.catalog_product_additions.count({ where: { product_id: headset.id } })).toBe(1);
    });

    it("are not offered twice, unknown, or on themselves", async () => {
      const { b } = await h.signedIn("a@example.com");
      const phone = await chair(b);
      const id = await add(b);
      const self = await add(b, "The phone itself", { linkType: "product", linkId: phone.id });
      const set = (additions: object[]) => ({ refType: "product", refId: phone.id, additions });
      await refused(b, "addition.setForItem", set([{ additionId: self }]), "validation_failed");
      await refused(b, "addition.setForItem", set([{ additionId: id }, { additionId: id }]), "validation_failed");
      await refused(b, "addition.setForItem", set([{ additionId: "gone" }]), "not_found");
      expect(await h.db.catalog_product_additions.count()).toBe(0);
    });

    it("of a product are offered with its variations", async () => {
      const { b } = await h.signedIn("a@example.com");
      const phone = await chair(b);
      await field(b, { key: "colour", isVariantAxis: true });
      const { variant } = await done(b, "variant.create", { productId: phone.id, input: { options: { colour: "black" } } });
      await offer(b, phone.id, [{ additionId: await add(b), price: 25 }]);
      expect(await offers(b, variant.id, "variant")).toMatchObject([{ price: 25 }]);
    });

    it("become one without a product losing or doubling its offer", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [one, two, three] = [await chair(b, { sku: "1" }), await chair(b, { sku: "2" }), await chair(b, { sku: "3" })];
      const [wrong, right] = [await add(b), await add(b, "Screen Protector Pro")];
      await offer(b, one.id, [{ additionId: wrong, price: 25 }]);
      await offer(b, two.id, [{ additionId: right, price: 30 }]);
      await offer(b, three.id, [{ additionId: wrong, price: 25 }, { additionId: right, price: 31 }]);
      expect(await done(b, "addition.merge", { fromId: wrong, intoId: right })).toMatchObject({ movedCount: 2 });
      expect(await offers(b, one.id)).toMatchObject([{ name: "Screen Protector Pro", price: 25 }]);
      expect(await offers(b, three.id)).toMatchObject([{ price: 31 }]);
      expect((await done(b, "addition.list")).items).toMatchObject([{ usageCount: 3 }]);
    });

    it("on an open order stay; the others go with their offers, and can come back", async () => {
      const { b } = await h.signedIn("a@example.com");
      const phone = await chair(b);
      const id = await add(b);
      await offer(b, phone.id, [{ additionId: id }]);
      const order = await openOrder(b, [{ product_id: phone.id, quantity: 1 }]);
      await h.db.orders.update({ where: { id: order.id }, data: { items: [...order.items, { addition_id: id, name: "Screen protector", quantity: 1, price: 20 }] } });
      expect(await refused(b, "addition.delete", { id }, "addition_in_use")).toMatchObject({ openCount: 1 });
      await h.db.orders.update({ where: { id: order.id }, data: { status: "cancelled" } });
      await done(b, "addition.delete", { id });
      expect(await h.db.catalog_product_additions.count()).toBe(0);
      expect((await done(b, "addition.restore", { id })).addition).toMatchObject({ id, usageCount: 0 });
    });
  });
});
