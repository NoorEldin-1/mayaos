import type { Prisma } from "@prisma/client";
import { ActionRegistry } from "../src/business/actions/registry";
import { CatalogGrounding, termsOf } from "../src/business/knowledge/catalog-grounding";
import { noCard } from "../src/messaging/messaging";
import { books, environment } from "./finance-kit";
import { type Harness, startApp } from "./harness";

describe("what the AI knows about the catalog", () => {
  let h: Harness;
  let org: string;
  let count = 0;
  const env = environment();
  const kit = books(() => h);
  beforeAll(async () => { h = await startApp(); });
  beforeEach(async () => {
    env.start();
    await h.reset();
    org = (await h.signedIn()).org.id;
  });
  afterAll(async () => {
    env.end();
    await h.app.close();
  });

  type Data = Partial<Prisma.productsUncheckedCreateInput>;
  /** Many at once, each with so many pieces. Null means that nobody ever counted it. */
  async function fill(rows: (Data & { name: string })[], quantity: number | null = 5): Promise<string[]> {
    const data = rows.map((r) => ({ id: `p${String(++count).padStart(5, "0")}`, organization_id: org, sku: `SKU-${count}`, price: 1200, ...r }));
    await h.db.products.createMany({ data: data as Prisma.productsCreateManyInput[] });
    if (quantity !== null) await h.db.inventory.createMany({ data: data.map((d) => ({ organization_id: org, product_id: d.id, quantity })) });
    return data.map((d) => d.id);
  }
  const product = async (name: string, data: Data = {}, quantity: number | null = 10) => (await fill([{ name, ...data }], quantity))[0];
  const service = (name: string, data: Data = {}) => product(name, { kind: "service", price: 300, duration_min: 45, service_cat: "offline", sku: null, ...data }, null);
  const many = (n: number, name: (i: number) => string, data: Data = {}) => fill(Array.from({ length: n }, (_, i) => ({ name: name(i + 1), ...data })));
  const chairs = (n = 32) => many(n, (i) => `Bulk Chair ${i}`);
  const block = (message: string, conversation?: string) => h.app.get(CatalogGrounding).block(org, message, conversation);
  const field = (field_key: string, data: Partial<Prisma.catalog_fieldsUncheckedCreateInput> = {}) =>
    h.db.catalog_fields.create({ data: { organization_id: org, entity_type: "product_physical", field_key, tier: "custom", type: "text", label: { en: field_key, ar: "" }, knowledge_indexed: true, ...data } });
  const value = (f: { id: string; field_key: string }, ids: string[], value_text: string) =>
    h.db.catalog_field_values.createMany({ data: ids.map((entity_id) => ({ organization_id: org, field_id: f.id, field_key: f.field_key, entity_type: "product_physical", entity_id, value_text })) });
  const option = (v: string, en: string, ar = "") => ({ value: v, label: { en, ar }, archived: false });
  const category = (en: string, ar = "", parent_id: string | null = null) => h.db.catalog_categories.create({ data: { organization_id: org, name: { en, ar }, parent_id } as Prisma.catalog_categoriesUncheckedCreateInput });
  async function tagged(name: string, ids: string[]) {
    const tag = await h.db.catalog_tags.create({ data: { organization_id: org, name, name_key: name.toLowerCase() } as Prisma.catalog_tagsUncheckedCreateInput });
    await h.db.catalog_taggables.createMany({ data: ids.map((product_id) => ({ tag_id: tag.id, product_id, organization_id: org })) });
  }
  /** The first of these stands above the second. */
  const above = (text: string, first: string, second: string) => {
    expect(text).toContain(first);
    const [a, b] = [text.indexOf(first), text.indexOf(second)];
    expect([first, second, b < 0 || a < b]).toEqual([first, second, true]);
  };

  it("picks the words that can name something", () => {
    const cases: [string, string[]][] = [
      ["How much is the Walnut desk?", ["walnut", "desk"]], ["عندكم الكرسي؟", ["كرسي"]], ["العسل", ["عسل"]], ["pixel 8a", ["pixel", "8a"]], ["is it on", []], ["كم سعر الكرسي؟", ["كرسي"]],
    ];
    for (const [text, out] of cases) expect([text, termsOf(text)]).toEqual([text, out]);
    expect(termsOf(Array.from({ length: 40 }, (_, i) => `word${i}`).join(" "))).toHaveLength(12);
  });

  describe("a small catalog", () => {
    it("goes along whole, without what only the team may know", async () => {
      await product("Walnut Desk", { cost: 777.77 }, 4321);
      await service("Deep Cleaning");
      await product("Retired Lamp", { active: false });
      await product("Deleted Lamp", { deleted_at: new Date() });
      const text = await block("hello");
      expect(text).toContain("COMPLETE");
      expect(text).toContain("• Walnut Desk — 1,200 USD — available");
      expect(text).toContain("• Deep Cleaning (service) — 300 USD — 45 min — in person");
      expect(text).toContain("what is not listed is not offered");
      expect(text).toContain("never deny it and never invent it");
      for (const secret of ["777", "4321", "4,321", "Lamp"]) expect(text).not.toContain(secret);
    });

    it("says whether there is any, never how many", async () => {
      await product("Office Chair", {}, 0);
      const [held, old, kept] = [await product("Laptop Stand", {}, 25), await product("Old Stool"), await product("Broken Shelf")];
      await product("Design Ebook", { kind: "digital", price: 49 }, null);
      const set = (product_id: string, data: Prisma.inventoryUpdateManyMutationInput) => h.db.inventory.updateMany({ where: { product_id }, data });
      await set(held, { reserved_quantity: 25 });
      await set(old, { status: "discontinued" });
      await set(kept, { status: "quarantine" });
      const text = await block("hello");
      for (const line of ["Office Chair — 1,200 USD — out of stock", "Laptop Stand — 1,200 USD — out of stock", "Old Stool — 1,200 USD — no longer available", "Broken Shelf — 1,200 USD — unavailable", "Design Ebook — 49 USD — available"]) expect(text).toContain(line);
      expect(text).not.toContain("25");
      await set(held, { reserved_quantity: 24 });
      expect(await block("hello")).toContain("Laptop Stand — 1,200 USD — available");
    });

    it("tells the range of prices and the choices of a product with variations", async () => {
      await field("size", { type: "select", label: { en: "Size", ar: "المقاس" }, is_variant_axis: true, knowledge_indexed: false, options: [option("s", "Small", "صغير"), option("l", "Large", "كبير")] });
      const cake = await product("Chocolate Cake", { price: 100, has_variants: true, variant_axes: [{ fieldKey: "size", values: ["s", "l"] }] }, null);
      const variants = [["CC-S", 60, "s", 0], ["CC-L", null, "l", 3]] as const;
      for (const [sku, price, size, quantity] of variants) {
        const v = await h.db.product_variants.create({ data: { organization_id: org, product_id: cake, sku, price, cost: 33.33, axis_signature: `size=${size}` } });
        await h.db.inventory.create({ data: { organization_id: org, product_id: cake, variant_id: v.id, quantity } });
      }
      for (let i = 0; i < 6; i++) await product(`Lamp ${i}`);
      const plain = await block("hello there");
      expect(plain).toContain("• Chocolate Cake — 60–100 USD — available — Options — Size: Small / Large");
      expect(plain).not.toContain("33.33");
      // Asked about, each one is listed.
      const near = await block("how much is the chocolate cake");
      expect(near).toContain("- Small — 60 USD — out of stock");
      expect(near).toMatch(/- Large — 100 USD(\n|$)/);
      expect(await block("بكم الكيك")).toContain("المقاس: صغير / كبير");
    });

    it("tells the details that were marked for it, in the language of the customer", async () => {
      const cake = await product("Lemon Cake", { price: 150 });
      await value(await field("serves", { label: { en: "Enough for", ar: "تكفي" } }), [cake], "10 to 12 people");
      await value(await field("finish", { type: "select", label: { en: "Finish", ar: "اللمسة" }, options: [option("matte", "Matte", "مطفي")] }), [cake], "matte");
      await value(await field("supplier_note", { knowledge_indexed: false }), [cake], "reorder from Ahmed");
      await value(await field("old_note", { deleted_at: new Date() }), [cake], "zzz-archived");
      const text = await block("lemon cake?");
      expect(text).toContain("Enough for: 10 to 12 people");
      expect(text).toContain("Finish: Matte");
      for (const secret of ["Ahmed", "reorder", "zzz-archived"]) expect(text).not.toContain(secret);
      expect(await block("ما هي لمسة الكيك؟")).toContain("اللمسة: مطفي");
    });

    it("marks what can be added, with its price and the question of the business", async () => {
      const phone = await product("iPhone 16", { price: 800 });
      const offer = async (name: string, price: number, data: Partial<Prisma.catalog_additionsUncheckedCreateInput> = {}) => {
        const a = await h.db.catalog_additions.create({ data: { organization_id: org, name, name_key: name.toLowerCase(), default_price: 99, ...data } });
        await h.db.catalog_product_additions.create({ data: { organization_id: org, addition_id: a.id, product_id: phone, price } });
      };
      await offer("Screen protector", 25);
      await offer("Gift wrap", 0, { capture: "text", capture_label: { en: "Which colour?", ar: "ما هو اللون؟" } });
      await offer("Card", 5, { capture: "text", capture_optional: true });
      await offer("Gone", 5, { active: false });
      const text = await block("iPhone 16");
      expect(text).toContain("Add-ons — Screen protector +25 USD · Gift wrap FREE (needs text — ask: «Which colour?») · Card +5 USD (optional text)");
      expect(text).not.toContain("Gone");
      expect(await block("ايفون iPhone 16")).toContain("ask: «ما هو اللون؟»");
    });

    it("says more about what they name", async () => {
      const long = "hand-finished hardwood ".repeat(7);
      await product("Alpha Lamp", { description: `${long}tail-alpha` });
      await product("Beta Lamp", { description: `${long}tail-beta` });
      const text = await block("how tall is the alpha lamp?");
      expect(text).toContain("tail-alpha");
      expect(text).toContain("Beta Lamp");
      expect(text).not.toContain("tail-beta");
    });

    it("leaves descriptions out before it leaves a product out", async () => {
      await many(28, (i) => `Grand Ornamental Display Cabinet Model ${i}`, { description: "very fine hand-crafted hardwood with oiled finish ".repeat(4) });
      const text = await block("hello");
      expect(text.length).toBeLessThan(4700);
      for (let i = 1; i <= 28; i++) expect(text).toContain(`Cabinet Model ${i} — 1,200 USD — available`);
      expect(text).toContain("COMPLETE");
      expect(text).not.toContain("more items not shown");
    });

    it("does not call a list complete that had to be cut", async () => {
      await many(30, (i) => `${"Very long name of a cabinet ".repeat(5)}${i}`);
      const text = await block("hello");
      expect(text).toMatch(/\(\+\d+ more items not shown\)$/);
      expect(text).toContain("NOT the full catalog");
      expect(text).not.toContain("COMPLETE");
    });

    it("is silent without the section, without a catalog, and about what the business does not sell", async () => {
      expect(await block("desk?")).toBe("");
      await product("Hidden Widget");
      await service("Deep Cleaning");
      await h.db.business_settings.upsert({ where: { organization_id: org }, create: { organization_id: org, catalog: { profile: { sellsProducts: false } } }, update: { catalog: { profile: { sellsProducts: false } } } });
      const text = await block("what do you offer?");
      expect(text).toContain("Deep Cleaning");
      expect(text).not.toContain("Hidden Widget");
      await kit.off(org, "products");
      expect(await block("cleaning?")).toBe("");
    });

    it("never keeps the customer waiting for its own mistake", async () => {
      await product("Desk");
      const broken = jest.spyOn(h.app.get(ActionRegistry), "enabled").mockRejectedValue(new Error("down"));
      expect(await block("desk?")).toBe("");
      broken.mockRestore();
    });
  });

  describe("a large catalog", () => {
    it("shows only what was asked for, also when it was named a little earlier", async () => {
      await chairs();
      await product("Walnut Desk");
      const text = await block("do you have a walnut desk?");
      expect(text).toContain("• Walnut Desk");
      expect(text).toContain("NOT the full catalog");
      expect(text).not.toContain("Bulk Chair");
      const c = await h.db.conversations.create({ data: { organization_id: org, integration_id: noCard(org, "whatsapp"), channel: "whatsapp", contact_id: "20111" } });
      await h.db.messages.create({ data: { organization_id: org, conversation_id: c.id, direction: "in", type: "text", body: "how much is the walnut desk?" } });
      expect(await block("and how much is it?", c.id)).toContain("• Walnut Desk");
    });

    it("understands the Arabic article", async () => {
      await chairs();
      await product("مصباح مكتب", { description: "يوضع بجانب الكرسي" });
      await product("كرسي مكتب");
      await product("عسل سدر");
      above(await block("كم سعر الكرسي؟"), "كرسي مكتب", "مصباح مكتب");
      expect(await block("عندكم العسل؟")).toContain("عسل سدر");
    });

    it("finds by category with all below it, by tag, and by a detail or the label of a choice", async () => {
      await chairs();
      const top = await category("Furniture", "أثاث");
      const below = await category("Seats", "", top.id);
      await product("Zeta Piece", { category_id: top.id });
      await product("Eta Piece", { category_id: below.id });
      const furniture = await block("what furniture do you have?");
      for (const name of ["Zeta Piece", "Eta Piece"]) expect(furniture).toContain(name);
      await tagged("Clearance", [await product("Theta Piece")]);
      expect(await block("anything on clearance?")).toContain("Theta Piece");
      await value(await field("addition_3"), [await product("Party Cake")], "graduation cap 10 SAR");
      expect(await block("do you have a graduation cap?")).toContain("addition_3: graduation cap 10 SAR");
      await value(await field("colour", { type: "select", label: { en: "Colour", ar: "اللون" }, options: [option("dark_grey", "Dark Grey", "رمادي")] }), [await product("Desk 9")], "dark_grey");
      const grey = await block("عندكم مكتب رمادي؟");
      expect(grey).toContain("Desk 9");
      expect(grey).toContain("اللون: رمادي");
    });

    it("puts first what carries most of their words", async () => {
      await chairs();
      await many(12, (i) => `Pro Gadget ${i}`);
      await product("Alpha Pro Phone");
      above(await block("alpha pro phone price?"), "Alpha Pro Phone", "Pro Gadget");
      await fill([{ name: "Pixel 7a" }, { name: "Pixel 8a" }, { name: "Pixel 9a" }]);
      const pixel = await block("how much is the pixel 8a?");
      for (const other of ["Pixel 7a", "Pixel 9a"]) above(pixel, "Pixel 8a", other);
    });

    it("puts a name above a detail", async () => {
      await chairs();
      await value(await field("bundle"), [await product("Quantum Phone")], "fast charger included");
      await product("Fast Charger 65W");
      above(await block("do you sell a fast charger?"), "Fast Charger 65W", "Quantum Phone");
    });

    it("takes no notice of a word that is on everything", async () => {
      const all = await chairs();
      const warranty = await field("warranty");
      await value(warranty, all, "two year warranty");
      const studio = await product("Studio Headphones");
      await value(warranty, [studio], "one year warranty");
      const text = await block("what warranty do the headphones have?");
      expect(text).toContain("one year warranty");
      expect(text).not.toContain("Bulk Chair");
    });

    it("leaves out a word that names most of the catalog, wherever else it stands", async () => {
      const phones = await many(127, (i) => `Phone ${i}`);
      await many(3, (i) => `Galaxy Phone S${i}`);
      await tagged("phone", phones.slice(0, 5));
      const text = await block("do you have the galaxy phone?");
      for (const name of ["Galaxy Phone S1", "Galaxy Phone S3"]) expect(text).toContain(name);
      expect(text).not.toContain("• Phone 1 —");
      expect(text).toContain("(phone) name MANY items");
    });

    it("still finds the one named so, when the word is in all descriptions", async () => {
      await many(40, (i) => `Phone Model ${i}`, { description: "USB-C charger included in the box" });
      await product("Charger", { price: 25 });
      const text = await block("do you sell a charger?");
      expect(text).toContain("• Charger — 25 USD");
      expect(text).not.toContain("Phone Model");
    });

    it("gives no place to what is not sold any more", async () => {
      const cap = await field("addition_1");
      await value(cap, await many(12, (i) => `Old Cake ${i}`, { deleted_at: new Date() }), "graduation cap topper");
      await tagged("christmas", [...(await many(15, (i) => `Last Season ${i}`, { active: false })), ...(await many(3, (i) => `Festive Box ${i}`))]);
      await chairs();
      await value(cap, [await product("Classic Lemon Cake")], "graduation cap");
      const cake = await block("can I get a graduation topper?");
      expect(cake).toContain("Classic Lemon Cake");
      expect(cake).not.toContain("Old Cake");
      const festive = await block("anything for christmas?");
      expect(festive).toContain("Festive Box 1");
      expect(festive).not.toContain("Last Season");
    });

    it("lets a rare word decide over a common one", async () => {
      await many(60, (i) => `Tee ${i}`, { description: "Pairs well with our hoodie" });
      const notes = await field("notes");
      await value(notes, await many(60, (i) => `Card ${i}`), "birthday wrap available");
      await product("Hoodie Classic");
      await value(notes, [await product("Mystery Box")], "zephyr edition");
      above(await block("do you sell a hoodie?"), "Hoodie Classic", "Tee 1 —");
      above(await block("is the zephyr nice for a birthday?"), "Mystery Box", "Card 1 —");
    });

    it("prefers what is filed under a word to what only mentions it", async () => {
      await many(12, (i) => `Butter Cookie ${i}`, { description: "Crunchy, pairs with our cakes" });
      await many(20, (i) => `Sourdough ${i}`);
      const cakes = await category("Cakes", "كيك");
      await fill(["Black Forest", "Red Velvet", "Tiramisu"].map((name) => ({ name, category_id: cakes.id })));
      const text = await block("what cakes do you have?");
      for (const name of ["Black Forest", "Red Velvet", "Tiramisu"]) above(text, name, "Butter Cookie 1");
    });

    it("counts products, not tags, and gives a word on all descriptions no weight", async () => {
      await chairs(100);
      const items = await many(40, (i) => `Item ${i}`);
      await tagged("birthday", items);
      await tagged("birthday gift", items);
      expect(await block("do you have anything for a birthday?")).toContain("• Item 1");
      await h.reset();
      org = (await h.signedIn()).org.id;
      await many(40, (i) => `Phone ${i}`, { description: "Two year warranty included" });
      const plans = await category("Warranty Plans");
      await many(12, (i) => `Care ${i}`, { category_id: plans.id, description: "Two year warranty included" });
      await tagged("headphones", await fill([{ name: "Studio Headphones A" }, { name: "Studio Headphones B" }]));
      above(await block("what warranty do the headphones have?"), "Studio Headphones A", "Care 1");
    });

    it("knows a full name whose words are all common", async () => {
      await many(25, (i) => `Chocolate Fudge Cake ${i}`);
      await chairs(14);
      await product("Chocolate Cake", { price: 90 });
      expect(await block("how much is the chocolate cake?")).toContain("• Chocolate Cake — 90 USD");
    });

    it("says what it has when nothing fits, and which words fit too much", async () => {
      const all = await chairs();
      await category("Furniture", "أثاث");
      await tagged("staff-discount", all.slice(0, 5));
      const text = await block("qqq zzz nonexistent");
      expect(text).toContain("sells 32 products, in these categories: Furniture / أثاث");
      expect(text).toContain("not found by name — ask which product or service they mean");
      for (const secret of ["Bulk Chair", "staff-discount"]) expect(text).not.toContain(secret);
      const common = await block("how much is a chair?");
      expect(common).toContain("(chair) match MANY items");
      expect(common).not.toContain("not found by name");
    });

    it("ranks services beside products, so that neither hides the other", async () => {
      await many(35, (i) => `Desk ${i}`);
      await many(12, (i) => `Walnut Shelf ${i}`);
      await service("Walnut polishing");
      const text = await block("walnut");
      expect(text).toContain("Walnut polishing (service)");
      expect(text.match(/Walnut Shelf/g)).toHaveLength(10);
    });
  });
});
