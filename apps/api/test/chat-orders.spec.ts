import type { Prisma } from "@prisma/client";
import { ActionRegistry, refuse } from "../src/business/actions/registry";
import { ChatContext } from "../src/business/chat/chat-context.service";
import { ChatOrders } from "../src/business/chat/chat-orders.service";
import { Shelf } from "../src/business/chat/shelf";
import { HubAnalyzer } from "../src/business/hub/analyze.service";
import { OrdersService } from "../src/business/orders/orders.service";
import { noCard } from "../src/messaging/messaging";
import { type Browser, chair, done, field, type Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const HOUR = 3_600_000;

describe("ordering in a conversation", () => {
  let h: Harness;
  const env = environment();
  const kit = books(() => h);
  beforeAll(async () => { h = await startApp(); });
  beforeEach(async () => {
    env.start();
    await h.reset();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    await h.app.close();
  });

  const reply = (content = "What name should I use?") => ({ type: "reply_message", parameters: { content } });
  const upsert = (items: object[], customer: object = {}) => ({ type: "order_upsert", parameters: { items, customer } });
  const confirm = (version: number) => ({ type: "order_confirm", parameters: { version } });
  const photo = (name: string) => ({ type: "send_product_image", parameters: { name } });
  const JOHN = { name: "John Smith", address: "12 Main St, Riyadh" };

  /** A workspace that sells in WhatsApp, and a customer who writes there. */
  async function shop(settings: object = {}, contact: Partial<Prisma.conversationsUncheckedCreateInput> = {}) {
    const { org: { id: org }, b } = await h.signedIn();
    const card = await kit.connect(org, "whatsapp");
    await h.db.operations_hub_settings.create({ data: { organization_id: org, is_enabled: true, chat_orders_enabled: true, rate_limit_max_replies: 0, ...settings } });
    const c = await h.db.conversations.create({ data: { organization_id: org, integration_id: card.id, channel: "whatsapp", contact_id: "201055500011", contact_name: "Mona", last_message_at: new Date(), window_expires_at: new Date(Date.now() + HOUR), ...contact } });
    let at = Date.now() - 60_000;
    /** They write this, and the AI answers with these. */
    async function turn(text: string, ...suggested_actions: object[]) {
      const m = await h.db.messages.create({ data: { organization_id: org, conversation_id: c.id, direction: "in", type: "text", body: text, status: "received", created_at: new Date((at += 1000)) } });
      const calls = kit.says({ classification: "Order", criticality_score: 0.1, confidence: 0.95, reply: "", suggested_actions });
      const result = await h.app.get(HubAnalyzer).run({ organizationId: org, conversationId: c.id, messageId: m.id, channel: c.channel, content: text });
      return { rows: (result.actions ?? []) as unknown as Row[], calls, prompt: JSON.stringify(calls.find((x) => x.path.includes("chat/completions"))?.body ?? "") };
    }
    const last = async (): Promise<Row> => (await h.db.messages.findFirstOrThrow({ where: { conversation_id: c.id, direction: "out" }, orderBy: [{ created_at: "desc" }, { id: "desc" }] })) as Row;
    const said = async (): Promise<string> => (await last()).body;
    const draft = async (): Promise<Row> => (await h.db.chat_order_drafts.findFirstOrThrow({ where: { conversation_id: c.id }, orderBy: [{ created_at: "desc" }, { updated_at: "desc" }] })) as Row;
    const facts = () => h.app.get(ChatContext).facts(c);
    const sell = (name: string, over: object = {}) => chair(b, { name, sku: name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 30) || undefined, price: 1200, ...over });
    /** Everything is known, and the summary went out. */
    async function ready(name = "Walnut Desk", item: object = {}): Promise<Row> {
      await turn("I want it", reply(), upsert([{ name, qty: 2, ...item }], JOHN));
      const d = await draft();
      expect(d.status).toBe("confirming");
      return d;
    }
    return { org, b, c, card, turn, last, said, draft, facts, sell, ready };
  }
  const cleaning = (b: Browser) => done(b, "service.create", { input: { name: "Deep Cleaning", type: "onsite", price: 300 } });
  const orders = () => h.db.orders.findMany({ orderBy: { created_at: "asc" } });
  const linesOf = (order_id: string) => h.db.order_lines.findMany({ where: { order_id }, orderBy: [{ sort_order: "asc" }, { id: "asc" }] });
  const stock = (product_id: string, data: Prisma.inventoryUpdateManyMutationInput) => h.db.inventory.updateMany({ where: { product_id }, data });
  const row = (rows: Row[], type: string): Row => rows.find((r) => r.type === type)!;

  describe("putting it together", () => {
    it("writes down what is wanted, at our price and not at the one the AI names", async () => {
      const s = await shop();
      const desk = await s.sell("Walnut Desk");
      await s.turn("two desks", reply(), upsert([{ name: "walnut desk", qty: 2, price: 1, unitPrice: 1 }]));
      expect(await s.draft()).toMatchObject({ status: "collecting", live: 1, customer: { phone: "201055500011", name: null }, lines: [{ status: "ok", refType: "product", refId: desk.id, qty: 2, unitPrice: 1200 }] });
      expect(await s.said()).toBe("What name should I use?");
      expect((await s.facts()).order_draft).toContain("Still needed before the order summary can be sent: customer name; delivery address");
      expect(await orders()).toHaveLength(0);
    });

    it("writes the summary itself, with the tax, and holds the words of the AI back", async () => {
      const s = await shop();
      await s.b.put("/api/business-settings", { currency: "USD", tax_rate: 10 }).expect(200);
      await s.sell("Walnut Desk");
      const { rows } = await s.turn("two desks", reply("That is 5 USD!"), upsert([{ name: "Walnut Desk", qty: 2 }], JOHN));
      expect(row(rows, "reply_message")).toMatchObject({ status: "skipped", detail: expect.stringContaining("the message about the order") });
      const text = await s.said();
      for (const part of ["Here is your order:", "Walnut Desk × 2 — 1,200 USD", "Tax (10%): 240 USD", "Total: 2,640 USD", "John Smith", "12 Main St, Riyadh", "Shall I place this order?"]) expect(text).toContain(part);
      expect(await s.draft()).toMatchObject({ status: "confirming", summary_sent_at: expect.any(Date) });
      const d = await s.draft();
      await s.turn("yes", reply(), confirm(d.version));
      expect(Number((await orders())[0].total)).toBe(2640);
    });

    it("places it on a yes, once, and gives the real number", async () => {
      const s = await shop();
      const desk = await s.sell("Walnut Desk");
      const d = await s.ready();
      const { rows } = await s.turn("yes", reply("Done, number 999!"), confirm(d.version));
      expect(row(rows, "order_confirm")).toMatchObject({ status: "executed", parameters: { version: d.version } });
      const [order] = await orders();
      expect(order).toMatchObject({ source: "chat", customer_name: "John Smith", customer_address: "12 Main St, Riyadh", notes: null });
      expect(Number(order.total)).toBe(2400);
      expect((await h.db.inventory.findFirstOrThrow({ where: { product_id: desk.id } })).reserved_quantity).toBe(2);
      expect(await s.draft()).toMatchObject({ status: "placed", live: null, order_id: order.id });
      expect(await s.said()).toContain(`Your order is confirmed ✅\nOrder number: ${order.order_number}`);
      expect(await h.db.crm_contacts.count()).toBe(1);
      expect((await done(s.b, "order.get", { id: order.id })).order).toMatchObject({ source: "chat", conversationId: s.c.id });

      await s.turn("yes yes", reply(), confirm(d.version + 1));
      expect(await orders()).toHaveLength(1);
      expect(await s.said()).toContain(`already placed ✅ Order number: ${order.order_number}`);
    });

    it("places one order when two say yes at the same moment", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      const d = await s.ready();
      const intakes = await Promise.all([1, 2].map(() => h.db.operations_intake.create({ data: { organization_id: s.org, conversation_id: s.c.id, intake_status: "auto_executed", ai_suggested_actions: [] } })));
      const both = await Promise.all(intakes.map((i) => h.app.get(ChatOrders).run("order_confirm", { version: d.version }, i, s.c)));
      expect(both.map((o) => o.detail.split(" — ")[0]).sort()).toEqual(["already placed", "order placed"]);
      expect(await orders()).toHaveLength(1);
    });

    it("keeps a lead for it, one for all orders of the customer, and also sells without the sales section", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      for (let i = 0; i < 2; i++) await s.turn("yes", reply(), confirm((await s.ready()).version));
      expect(await orders()).toHaveLength(2);
      expect(await h.db.crm_contacts.findMany({ where: { lead_status: { not: null } } })).toMatchObject([{ name: "John Smith" }]);
      await kit.off(s.org, "sales");
      await s.turn("yes", reply(), confirm((await s.ready()).version));
      expect(await orders()).toHaveLength(3);
    });

    it("answers in Arabic", async () => {
      const s = await shop();
      await s.sell("مكتب خشبي", { sku: "AR-1", price: 500 });
      await s.turn("أبغى مكتب خشبي", reply(), upsert([{ name: "مكتب خشبي", qty: 1 }], { name: "أحمد", address: "حي النخيل، الرياض" }));
      const text = await s.said();
      for (const part of ["تفاصيل طلبك:", "الإجمالي: 500 USD", "هل أؤكد الطلب؟"]) expect(text).toContain(part);
      await s.turn("نعم", reply(), confirm((await s.draft()).version));
      expect(await s.said()).toContain("تم تأكيد طلبك");
      expect(await orders()).toHaveLength(1);
    });

    it("needs no address for a service", async () => {
      const s = await shop();
      await cleaning(s.b);
      await s.turn("book a cleaning", reply(), upsert([{ name: "Deep Cleaning", qty: 1 }], { name: "Sara" }));
      const d = await s.draft();
      expect(d.status).toBe("confirming");
      await s.turn("yes", reply(), confirm(d.version));
      const [order] = await orders();
      expect(order).toMatchObject({ kind: "service", status: "requested" });
      expect(await linesOf(order.id)).toMatchObject([{ job_status: "requested" }]);
    });
  });

  describe("a yes to something else", () => {
    it("sends the summary again for an old version", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      const d = await s.ready();
      const { rows } = await s.turn("yes", reply(), confirm(d.version - 1));
      expect(row(rows, "order_confirm").detail).toContain("stale confirmation");
      expect(await s.said()).toContain("Just to be sure — here is the current order:");
      expect(await s.draft()).toMatchObject({ status: "confirming", version: d.version });
      expect(await orders()).toHaveLength(0);
    });

    it("does not let a yes from yesterday place the order of today", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      const d = await s.ready();
      const old = await h.db.operations_intake.create({ data: { organization_id: s.org, conversation_id: s.c.id, intake_status: "pending_approval", ai_suggested_actions: [], created_at: new Date(Date.now() - 24 * HOUR) } });
      const outcome = await h.app.get(ChatOrders).run("order_confirm", { version: d.version }, old, s.c);
      expect(outcome).toMatchObject({ detail: expect.stringContaining("predates"), message: expect.stringContaining("Just to be sure") });
      expect(await orders()).toHaveLength(0);
    });

    it("asks again when the price or the tax changed since", async () => {
      const s = await shop();
      const desk = await s.sell("Walnut Desk");
      const d = await s.ready();
      await h.db.products.update({ where: { id: desk.id }, data: { price: 1500 } });
      await s.turn("yes", reply(), confirm(d.version));
      const text = await s.said();
      expect(text).toContain("Prices were updated for: Walnut Desk");
      expect(text).toContain("Total: 3,000 USD");
      const second = await s.draft();
      expect(second).toMatchObject({ status: "confirming", version: d.version + 1 });
      await s.b.put("/api/business-settings", { currency: "USD", tax_rate: 10 }).expect(200);
      await s.turn("yes", reply(), confirm(second.version));
      expect(await s.said()).toContain("Total: 3,300 USD");
      expect(await orders()).toHaveLength(0);
      await s.turn("yes", reply(), confirm(second.version + 1));
      const [order] = await orders();
      expect(Number((await linesOf(order.id))[0].unit_price)).toBe(1500);
    });

    it("applies a change before the yes that came with it", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      const d = await s.ready();
      await s.turn("yes but make it 5", reply(), confirm(d.version), upsert([{ name: "Walnut Desk", qty: 5 }]));
      expect(await orders()).toHaveLength(0);
      expect(await s.draft()).toMatchObject({ status: "confirming", version: d.version + 1 });
      expect(await s.said()).toContain("Walnut Desk × 5");
      await s.turn("yes", reply(), confirm(d.version + 1));
      expect(await linesOf((await orders())[0].id)).toMatchObject([{ qty: 5 }]);
    });

    it("is patient with other questions, and lets go when they give up", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      const d = await s.ready();
      const { prompt } = await s.turn("when do you open?", reply("We open at nine."));
      for (const part of ["ORDER DRAFT IN PROGRESS", "order_confirm", "Walnut Desk"]) expect(prompt).toContain(part);
      expect(await s.said()).toBe("We open at nine.");
      expect(await s.draft()).toMatchObject({ status: "confirming", version: d.version });
      await s.turn("forget it", reply("No problem, cancelled!"), { type: "order_cancel", parameters: {} });
      expect(await s.draft()).toMatchObject({ status: "cancelled", live: null });
      expect(await s.said()).toBe("No problem, cancelled!");
      const { rows } = await s.turn("yes", reply(), confirm(d.version));
      expect(row(rows, "order_confirm").detail).toBe("nothing to confirm — no active draft");
      expect(await orders()).toHaveLength(0);
    });

    it("forgets an order that lay for a day", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      const d = await s.ready();
      await h.db.chat_order_drafts.update({ where: { id: d.id }, data: { expires_at: new Date(Date.now() - 1000) } });
      expect((await s.facts()).order_draft).toBeUndefined();
      await s.turn("a desk", reply(), upsert([{ name: "Walnut Desk", qty: 1 }]));
      expect(await h.db.chat_order_drafts.findMany({ orderBy: { created_at: "asc" } })).toMatchObject([{ status: "expired", live: null }, { status: "collecting", live: 1 }]);
    });
  });

  describe("what there is", () => {
    it("says how many are left, once, and goes on when they take fewer", async () => {
      const s = await shop();
      await s.sell("Walnut Desk", { balance: 1, minStock: 0 });
      await s.turn("three desks", reply(), upsert([{ name: "Walnut Desk", qty: 3 }], JOHN));
      expect(await s.said()).toContain('Only 1 × "Walnut Desk" available right now (you asked for 3)');
      const { order_draft } = await s.facts();
      expect(order_draft).toContain("customer wants 3 but ONLY 1 AVAILABLE");
      expect(order_draft).toContain("availability: only 1 × Walnut Desk available");
      await s.turn("hmm", reply("Would you like one?"), upsert([], { name: "John Smith" }));
      expect(await s.said()).toBe("Would you like one?");
      await s.turn("one then", reply(), upsert([{ name: "Walnut Desk", qty: 1 }]));
      expect(await s.said()).toContain("Walnut Desk × 1");
      expect((await s.draft()).status).toBe("confirming");
    });

    it("looks again at the moment of the yes", async () => {
      const s = await shop();
      const desk = await s.sell("Walnut Desk");
      const d = await s.ready();
      await stock(desk.id, { quantity: 1 });
      await s.turn("yes", reply(), confirm(d.version));
      expect(await orders()).toHaveLength(0);
      expect(await s.said()).toContain('Only 1 × "Walnut Desk"');
      expect(await s.draft()).toMatchObject({ status: "collecting", lines: [{ status: "short", available: 1 }] });
    });

    it("does not sell what was promised to others, and goes on with the rest", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      const stand = await s.sell("Laptop Stand", { price: 89, balance: 25 });
      await stock(stand.id, { reserved_quantity: 25 });
      await s.ready();
      await s.turn("and a stand", reply(), upsert([{ name: "Laptop Stand", qty: 1 }]));
      const text = await s.said();
      expect(text).toContain('"Laptop Stand" is out of stock right now — I\'ve removed it from the order.');
      expect(text).toContain("Walnut Desk × 2");
      expect(text).not.toContain("Laptop Stand × ");
      await s.turn("yes", reply(), confirm((await s.draft()).version));
      expect(await linesOf((await orders())[0].id)).toHaveLength(1);
    });

    it("knows when all copies of a file are sold", async () => {
      const s = await shop();
      const book = await s.sell("Design Ebook", { kind: "digital", price: 49, balance: undefined, minStock: undefined });
      await h.db.products.update({ where: { id: book.id }, data: { limit_mode: "limited", limit_qty: 2, sold: 2 } });
      await s.turn("the ebook", reply(), upsert([{ name: "Design Ebook", qty: 1 }], { name: "John" }));
      expect(await s.said()).toContain('"Design Ebook" is out of stock right now');
      expect(await orders()).toHaveLength(0);
    });

    it("tells the team when the order itself is refused", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      const d = await s.ready();
      jest.spyOn(h.app.get(OrdersService), "place").mockRejectedValue(refuse("validation_failed", "No."));
      await s.turn("yes", reply(), confirm(d.version));
      expect(await s.said()).toContain("Our team has been notified");
      expect(await kit.told("ops_alert")).toBe(1);
      expect(await s.draft()).toMatchObject({ status: "confirming", live: 1 });
      expect(await orders()).toHaveLength(0);
    });
  });

  describe("which one is meant", () => {
    it("takes the exact name, asks about a vague one, and keeps the answer", async () => {
      const s = await shop();
      await s.sell("iPhone 15");
      const pro = await s.sell("iPhone 15 Pro");
      await s.turn("an iphone 15", reply(), upsert([{ name: "iphone 15", qty: 1 }]));
      expect((await s.draft()).lines).toMatchObject([{ status: "ok", name: "iPhone 15" }]);
      await s.turn("just an iphone", reply(), upsert([{ name: "iphone", qty: 1 }]));
      expect((await s.draft()).lines[1]).toMatchObject({ status: "ambiguous", candidates: [{ name: "iPhone 15" }, { name: "iPhone 15 Pro" }] });
      await s.turn("the pro", reply(), upsert([{ name: "iPhone 15 Pro", qty: 1 }]));
      expect((await s.draft()).lines).toMatchObject([{ status: "ok" }, { status: "ok", refId: pro.id }]);
    });

    it("tells two of one name apart by their price", async () => {
      const s = await shop();
      await s.sell("Studio Headphones", { sku: "AUD-CHEAP", price: 119 });
      const wanted = await s.sell("Studio Headphones", { sku: "AUD-PRO", price: 599 });
      await s.turn("headphones", reply(), upsert([{ name: "Studio Headphones", qty: 1 }]));
      const { prompt } = await s.turn("hmm", reply());
      expect(prompt).toContain("119 USD (sku AUD-CHEAP)");
      await s.turn("the 599 one", reply(), upsert([{ name: "Studio Headphones", sku: "AUD-PRO", qty: 1 }]));
      expect((await s.draft()).lines).toMatchObject([{ status: "ok", refId: wanted.id, unitPrice: 599 }]);
      expect((await s.draft()).lines).toHaveLength(1);
    });

    it("heals a question that answers itself, and can always take a line off", async () => {
      const s = await shop();
      const [a, pro] = [await s.sell("iPhone 15"), await s.sell("iPhone 15 Pro")];
      await s.sell("Walnut Desk");
      const retire = (id: string) => h.db.products.update({ where: { id }, data: { active: false } });
      await s.turn("three iphones and a desk", reply(), upsert([{ name: "iphone", qty: 3 }, { name: "Walnut Desk", qty: 1 }]));
      await retire(pro.id);
      await s.turn("I am John", reply(), upsert([], { name: "John" }));
      expect((await s.draft()).lines[0]).toMatchObject({ status: "ok", name: "iPhone 15", qty: 3 });
      await s.turn("a nokia too", reply(), upsert([{ name: "Nokia 3310", qty: 1 }], { address: "12 Main St" }));
      expect((await s.draft()).lines[2]).toMatchObject({ status: "unavailable", name: "Nokia 3310" });
      expect((await s.facts()).order_draft).toContain("NOT SOLD HERE");
      await retire(a.id);
      await s.turn("forget both", reply(), upsert([{ name: "iphone", qty: 0 }, { name: "Nokia 3310", qty: 0 }]));
      expect(await s.draft()).toMatchObject({ status: "confirming", lines: [{ name: "Walnut Desk" }] });
      await s.turn("and no desk", reply(), upsert([{ name: "Walnut Desk", qty: 0 }]));
      expect(await s.draft()).toMatchObject({ status: "collecting", lines: [] });
    });

    /** A chair in two colours and two sizes, five of each. */
    async function variations(b: Browser, sell: (name: string, over?: object) => Promise<Row>): Promise<Row> {
      const oak = await sell("Oak Chair", { price: 250, balance: 0, minStock: 0 });
      const options = (list: string[][]) => list.map(([value, en]) => ({ value, label: { en, ar: "" }, archived: false }));
      await field(b, { key: "colour", isVariantAxis: true, options: options([["black", "Black"], ["walnut", "Walnut"]]) });
      await field(b, { key: "size", label: { en: "Size", ar: "" }, isVariantAxis: true, options: options([["s", "Small"], ["m", "Medium"]]) });
      await done(b, "variant.generate", { productId: oak.id, axes: [{ fieldKey: "colour", values: ["black", "walnut"] }, { fieldKey: "size", values: ["s", "m"] }] });
      const warehouse = await h.db.warehouses.findFirst();
      await h.db.inventory.updateMany({ where: { variant_id: { not: "" } }, data: { quantity: 5, warehouse_id: warehouse?.id } });
      return oak;
    }

    it("asks for the choices of a variation and then orders exactly that one", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      await variations(s.b, s.sell);
      await s.turn("an oak chair", reply(), upsert([{ name: "Oak Chair", qty: 1 }]));
      expect((await s.draft()).lines).toMatchObject([{ status: "needs_options", missing: ["Colour", "Size"] }]);
      await s.turn("black, medium", reply(), upsert([{ name: "Oak Chair", qty: 1, options: { Colour: "Black", size: "Medium" } }], JOHN));
      const variant = await h.db.product_variants.findFirstOrThrow({ where: { axis_signature: "colour=black|size=m" } });
      const d = await s.draft();
      expect(d).toMatchObject({ status: "confirming", lines: [{ refType: "variant", refId: variant.id }] });
      expect(await s.said()).toContain("Oak Chair — Black / Medium × 1 — 250 USD");
      await s.turn("yes", reply(), confirm(d.version));
      expect(await linesOf((await orders())[0].id)).toMatchObject([{ sku: variant.sku }]);
    });

    it("shows the picture of the product for a colour that has none", async () => {
      const s = await shop();
      const oak = await variations(s.b, s.sell);
      await h.db.products.update({ where: { id: oak.id }, data: { image_url: "https://cdn.test/chair.png" } });
      const variant = await h.db.product_variants.findFirstOrThrow();
      await s.turn("a photo", reply("The black one:"), photo(variant.sku));
      expect((await s.last()).attachments).toMatchObject([{ url: "https://cdn.test/chair.png" }]);
    });
  });

  describe("who is ordering", () => {
    it("knows a customer by their full number and asks only for the address", async () => {
      const s = await shop();
      const sara = await kit.customer(s.org, { name: "Sara Ali", phone: "+20 105 550 0011", email: "sara@example.com" });
      await s.sell("Walnut Desk");
      await s.turn("a desk to 9 Palm Ave", reply(), upsert([{ name: "Walnut Desk", qty: 1 }], { address: "9 Palm Ave" }));
      expect(await s.said()).toContain("Sara Ali");
      await s.turn("yes", reply(), confirm((await s.draft()).version));
      expect(await orders()).toMatchObject([{ contact_id: sara.id }]);
      expect(await h.db.crm_contacts.count()).toBe(1);
    });

    it("never takes one for another because the numbers end alike", async () => {
      const s = await shop({}, { contact_id: "966500011122" });
      await kit.customer(s.org, { name: "Wrong Person", phone: "+1 415 500011122" });
      await s.sell("Walnut Desk");
      await s.turn("a desk", reply(), upsert([{ name: "Walnut Desk", qty: 1 }]));
      expect((await s.draft()).customer).toMatchObject({ customerId: null, name: null, phone: "966500011122" });
    });

    it("does not read the id of Messenger as a phone number", async () => {
      const s = await shop({}, { channel: "messenger", contact_id: "24031966512345678" });
      await kit.customer(s.org, { name: "Phone Owner", phone: "+966 512 345 678" });
      await s.sell("Walnut Desk");
      await s.turn("a desk", reply(), upsert([{ name: "Walnut Desk", qty: 1 }]));
      expect((await s.draft()).customer).toMatchObject({ customerId: null, name: null, phone: null });
    });
  });

  describe("what goes with it", () => {
    async function extra(b: Browser, host: Row, name: string, price: number, over: object = {}): Promise<Row> {
      const { addition } = await done(b, "addition.create", { input: { name, defaultPrice: 99, ...over } });
      const { items } = await done(b, "addition.forItem", { refType: "product", refId: host.id });
      await done(b, "addition.setForItem", { refType: "product", refId: host.id, additions: [...items.map((i: Row) => ({ additionId: i.additionId ?? i.id, price: i.price })), { additionId: addition.id, price }] });
      return addition;
    }
    const phoneWith = (...additions: object[]) => upsert([{ name: "iPhone 16", qty: 1, additions }], JOHN);

    it("is charged at the price it has on that very product", async () => {
      const s = await shop();
      const [phone, headphones] = [await s.sell("iPhone 16", { price: 3000 }), await s.sell("Headphones", { price: 500 })];
      const cover = await extra(s.b, phone, "Protective case", 35);
      await done(s.b, "addition.setForItem", { refType: "product", refId: headphones.id, additions: [{ additionId: cover.id, price: 29 }] });
      const additions = [{ name: "Protective case", qty: 1 }];
      await s.turn("both with a case", reply(), upsert([{ name: "iPhone 16", qty: 1, additions }, { name: "Headphones", qty: 1, additions }], JOHN));
      await s.turn("yes", reply(), confirm((await s.draft()).version));
      const [order] = await orders();
      expect(Number(order.total)).toBe(3564);
      expect((await linesOf(order.id)).filter((l) => l.parent_line_id).map((l) => Number(l.unit_price)).sort()).toEqual([29, 35]);
    });

    it("brings all of them to the order, says free for what is free, and follows the number of phones", async () => {
      const s = await shop();
      const phone = await s.sell("iPhone 16", { price: 800 });
      for (const [name, price] of [["Screen protector", 20], ["Phone case", 35], ["Gift wrap", 0]] as const) await extra(s.b, phone, name, price);
      await s.turn("with all", reply(), phoneWith({ name: "Screen protector", qty: 1 }, { name: "Phone case", qty: 1 }, { name: "Gift wrap", qty: 1 }));
      const text = await s.said();
      expect(text).toContain("+ Gift wrap — free");
      expect(text).toContain("Total: 855 USD");
      await s.turn("make it two", reply(), upsert([{ name: "iPhone 16", qty: 2 }]));
      expect(await s.said()).toContain("Total: 1,710 USD");
      await s.turn("no case", reply(), upsert([{ name: "iPhone 16", qty: 2, additions: [{ name: "Phone case", qty: 0 }] }]));
      expect(await s.said()).toContain("Total: 1,640 USD");
      await s.turn("yes", reply(), confirm((await s.draft()).version));
      const [order] = await orders();
      expect(Number(order.total)).toBe(1640);
      expect(await linesOf(order.id)).toHaveLength(3);
    });

    it("tells the AI what is offered when they name something else", async () => {
      const s = await shop();
      await extra(s.b, await s.sell("iPhone 16", { price: 800 }), "Screen protector", 20);
      await s.turn("with a diamond case", reply(), phoneWith({ name: "Diamond case", qty: 1 }));
      expect(await s.draft()).toMatchObject({ status: "collecting", lines: [{ extras: [{ status: "unavailable" }] }] });
      const { order_draft } = await s.facts();
      expect(order_draft).toContain("NOT AVAILABLE on this item");
      expect(order_draft).toContain("Screen protector");
    });

    it("asks with the words of the business, and puts the answer on the order", async () => {
      const s = await shop();
      await extra(s.b, await s.sell("iPhone 16", { price: 800 }), "Engraving", 10, { capture: "text", captureLabel: { en: "What should we write?", ar: "ماذا نكتب؟" } });
      await s.turn("engraved", reply(), phoneWith({ name: "Engraving", qty: 1 }));
      expect((await s.draft()).status).toBe("collecting");
      const { order_draft } = await s.facts();
      expect(order_draft).toContain("TEXT NEEDED: ask the customer EXACTLY this (in their language): «What should we write?» / «ماذا نكتب؟»");
      expect(order_draft).not.toContain("ask the customer what it should say");
      await s.turn("For Sarah", reply(), phoneWith({ name: "Engraving", qty: 1, text: "For Sarah" }));
      expect(await s.said()).toContain("+ Engraving («For Sarah») — 10 USD");
      await s.turn("yes", reply(), confirm((await s.draft()).version));
      expect((await linesOf((await orders())[0].id))[1]).toMatchObject({ capture_text: "For Sarah" });
    });

    it("asks once for a text they may leave out", async () => {
      const s = await shop();
      await extra(s.b, await s.sell("iPhone 16", { price: 800 }), "Gift wrap", 15, { capture: "text", captureOptional: true, scalesWithParent: false, captureLabel: { en: "Any message?", ar: "" } });
      await s.turn("wrapped", reply(), phoneWith({ name: "Gift wrap", qty: 1 }));
      expect((await s.facts()).order_draft).toContain("OPTIONAL TEXT, not asked yet");
      await s.turn("nothing on it", reply(), phoneWith({ name: "Gift wrap", qty: 1, skipText: true }));
      const text = await s.said();
      expect(text).toContain("+ Gift wrap — 15 USD");
      expect(text).not.toContain("«");
      await s.turn("two phones", reply(), upsert([{ name: "iPhone 16", qty: 2, additions: [{ name: "Gift wrap", qty: 1 }] }]));
      const d = await s.draft();
      expect(d).toMatchObject({ status: "confirming", lines: [{ extras: [{ status: "ok", declined: true, text: null }] }] });
      expect((await s.facts()).order_draft).toContain("customer declined; do not ask again");
      await s.turn("yes", reply(), confirm(d.version));
      const [order] = await orders();
      expect(Number(order.total)).toBe(1615);
      expect((await linesOf(order.id))[1].capture_text).toBeNull();
    });

    it("asks again when its price changed, and can take off what is no longer offered", async () => {
      const s = await shop();
      const guard = await extra(s.b, await s.sell("iPhone 16", { price: 800 }), "Screen protector", 20);
      await s.turn("with a protector", reply(), phoneWith({ name: "Screen protector", qty: 1 }));
      await h.db.catalog_product_additions.updateMany({ data: { price: 30 } });
      await s.turn("yes", reply(), confirm((await s.draft()).version));
      expect(await orders()).toHaveLength(0);
      expect(await s.said()).toContain("Total: 830 USD");
      await done(s.b, "addition.setStatus", { id: guard.id, status: "inactive" });
      await s.turn("drop it", reply(), phoneWith({ name: "Screen protector", qty: 0 }));
      expect(await s.draft()).toMatchObject({ status: "confirming", lines: [{ extras: [] }] });
      await s.turn("yes", reply(), confirm((await s.draft()).version));
      expect(Number((await orders())[0].total)).toBe(800);
    });
  });

  describe("where it was not switched on", () => {
    it("neither offers it nor does it", async () => {
      const s = await shop({ chat_orders_enabled: false });
      await s.sell("Walnut Desk");
      const { rows, prompt } = await s.turn("a desk", reply(), upsert([{ name: "Walnut Desk", qty: 1 }]));
      expect(prompt).not.toContain("order_upsert");
      expect(prompt).toContain("Walnut Desk");
      expect(row(rows, "order_upsert")).toMatchObject({ status: "failed", detail: expect.stringContaining("not enabled"), last_error_class: "permanent" });
      expect(await s.said()).toBe("What name should I use?");
      expect(await h.db.chat_order_drafts.count()).toBe(0);
    });

    it("is off without the products section, and without a business that takes orders", async () => {
      const s = await shop();
      const chat = h.app.get(ChatOrders);
      expect(await chat.enabled(s.org)).toBe(true);
      await s.b.put("/api/business-settings", { currency: "USD" }).expect(200);
      await h.db.business_settings.update({ where: { organization_id: s.org }, data: { catalog: { profile: { takesOrders: false } } } });
      expect(await chat.enabled(s.org)).toBe(false);
      await h.db.business_settings.update({ where: { organization_id: s.org }, data: { catalog: {} } });
      await kit.off(s.org, "products");
      expect(await chat.enabled(s.org)).toBe(false);
      const { rows } = await s.turn("send me a photo", reply("Let me check."), photo("Anything"));
      expect(row(rows, "send_product_image")).toMatchObject({ status: "failed", last_error_class: "permanent" });
      expect(await s.said()).toBe("Let me check.");
    });

    it("sends nothing while the agent only prepares answers", async () => {
      const s = await shop({ auto_reply_enabled: false });
      await s.sell("Walnut Desk");
      await s.turn("a desk", reply(), upsert([{ name: "Walnut Desk", qty: 1 }], JOHN));
      expect(await h.db.messages.count({ where: { direction: "out" } })).toBe(0);
      expect(await h.db.chat_order_drafts.count()).toBe(0);
    });
  });

  describe("a photo", () => {
    const pictured = { image_url: "https://cdn.test/desk.png" };
    const withPicture = async (s: Awaited<ReturnType<typeof shop>>, name = "Walnut Desk", image_url = pictured.image_url) => h.db.products.update({ where: { id: (await s.sell(name)).id }, data: { image_url } });

    it("goes out as an image with the answer under it, and the AI knows that it did", async () => {
      const s = await shop();
      await withPicture(s);
      const { rows, calls, prompt } = await s.turn("a picture of the desk", reply("Here you go!"), photo("Walnut Desk"));
      expect(prompt).toContain("send_product_image");
      expect(prompt).toContain("[photo sent: item]");
      const sent = calls.filter((x) => x.path.endsWith("/messages"));
      expect(sent).toHaveLength(1);
      expect(sent[0].body).toMatchObject({ type: "image", image: { link: pictured.image_url, caption: "Here you go!" } });
      expect(row(rows, "reply_message")).toMatchObject({ status: "skipped", detail: expect.stringContaining("with the photo") });
      expect(row(rows, "send_product_image")).toMatchObject({ status: "executed", detail: expect.stringContaining("photo sent"), parameters: { name: "Walnut Desk", caption: "Here you go!" } });
      expect((await s.turn("and the chair?", reply("300 USD."))).prompt).toContain("[photo sent: Walnut Desk]");
    });

    it("can go out without a word", async () => {
      const s = await shop();
      await withPicture(s);
      await s.turn("a picture", photo("Walnut Desk"));
      expect((await s.last()).attachments).toMatchObject([{ url: pictured.image_url, name: "Walnut Desk" }]);
    });

    it("says plainly that there is none, in their language", async () => {
      const s = await shop();
      await s.sell("Walnut Desk");
      await s.sell("مكتب خشبي", { sku: "AR-1" });
      await withPicture(s, "Paper Desk", "data:image/svg+xml,<svg/>");
      await cleaning(s.b);
      for (const name of ["Walnut Desk", "Paper Desk", "Deep Cleaning"]) {
        await s.turn("a picture", reply("Here is the photo!"), photo(name));
        const m = await s.last();
        expect(m.body).toContain(`there is no photo available for "${name}"`);
        expect(m.attachments ?? []).toEqual([]);
      }
      await s.turn("أبغى صورة المكتب", reply(), photo("مكتب خشبي"));
      expect(await s.said()).toContain("لا تتوفر صورة");
    });

    it("has an address the network can open", async () => {
      const s = await shop();
      await withPicture(s, "Walnut Desk", "/uploads/desk.png");
      await s.turn("a picture", reply("Here!"), photo("Walnut Desk"));
      expect((await s.last()).attachments[0].url).toMatch(/^https?:\/\/.+\/uploads\/desk\.png$/);
    });

    it("lets the AI ask when two have the name, and shows one at a time", async () => {
      const s = await shop();
      for (const sku of ["AUD-1", "AUD-2"]) await s.sell("Studio Headphones", { sku });
      const { rows } = await s.turn("a pic", reply("The 119 or the 599?"), photo("Studio Headphones"));
      expect(row(rows, "send_product_image").detail).toContain("ambiguous");
      expect(await s.said()).toBe("The 119 or the 599?");
      await withPicture(s, "Desk A");
      await withPicture(s, "Desk B");
      const two = await s.turn("both desks", reply("Here!"), photo("Desk A"), photo("Desk B"));
      expect(two.rows.filter((r) => r.type === "send_product_image")).toMatchObject([{ status: "executed" }, { status: "skipped", detail: expect.stringContaining("one photo at a time") }]);
    });

    it("stands back behind an order and behind a ticket", async () => {
      const s = await shop();
      await withPicture(s);
      const first = await s.turn("the desk, and its photo", reply(), upsert([{ name: "Walnut Desk", qty: 1 }], JOHN), photo("Walnut Desk"));
      expect(await s.said()).toContain("Here is your order:");
      expect(row(first.rows, "send_product_image")).toMatchObject({ status: "skipped", detail: expect.stringContaining("about the order") });
      const second = await s.turn("it came broken, and its photo", reply("Sorry!"), { type: "route_to_support", parameters: { summary: "Broken desk" } }, photo("Walnut Desk"));
      expect(row(second.rows, "send_product_image")).toMatchObject({ status: "skipped", detail: expect.stringContaining("ticket"), parameters: { name: "Walnut Desk" } });
      expect((await s.last()).attachments ?? []).toEqual([]);
    });

    it("leaves the answer standing when it could not be sent", async () => {
      const s = await shop();
      await withPicture(s);
      const m = await h.db.messages.create({ data: { organization_id: s.org, conversation_id: s.c.id, direction: "in", type: "text", body: "a picture", status: "received" } });
      const answer = { classification: "Photo", criticality_score: 0.1, confidence: 0.95, reply: "Here you go!", suggested_actions: [photo("Walnut Desk")] };
      fake(({ path, body }) => {
        if (path.includes("facebook") || path.endsWith("/messages")) return body?.type === "image" ? { status: 400, error: { message: "Media download error", code: 131053 } } : { messages: [{ id: "wa1" }] };
        return { model: "gpt-4o-mini", choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 20, completion_tokens: 10 } };
      });
      const { actions } = await h.app.get(HubAnalyzer).run({ organizationId: s.org, conversationId: s.c.id, messageId: m.id, channel: "whatsapp", content: "a picture" });
      expect(row(actions as unknown as Row[], "send_product_image")).toMatchObject({ status: "failed" });
      expect(row(actions as unknown as Row[], "reply_message")).toMatchObject({ status: "executed" });
    });
  });

  describe("where is my order", () => {
    it("shows the orders of this conversation and of the customer we know, in words for customers", async () => {
      const s = await shop();
      await s.sell("Walnut Desk", { balance: 50 });
      await s.turn("yes", reply(), confirm((await s.ready()).version));
      const [mine] = await orders();
      const { customer_orders } = await s.facts();
      expect(customer_orders).toContain(`${mine.order_number} — placed`);
      expect(customer_orders).toContain("2,400 USD — status: received, being prepared — payment: unpaid");
      const set = (data: Prisma.ordersUncheckedUpdateInput) => h.db.orders.update({ where: { id: mine.id }, data });
      for (const [status, words] of [["picking", "being prepared"], ["shipped", "shipped — on its way"]]) {
        await set({ status });
        const text = (await s.facts()).customer_orders!;
        expect(text).toContain(`status: ${words}`);
        expect(text).not.toMatch(/picking|packing/);
      }
      await set({ status: "delivered", delivered_at: new Date("2026-12-24T10:00:00Z") });
      expect((await s.facts()).customer_orders).toContain("delivered on 2026-12-24");

      const desk = await h.db.products.findFirstOrThrow();
      for (let i = 0; i < 3; i++) await done(s.b, "order.create", { customerId: mine.contact_id, lines: [{ refType: "product", refId: desk.id, qty: 1 }] });
      const more = (await s.facts()).customer_orders!;
      expect(more.match(/^• /gm)).toHaveLength(3);
      expect(more).toContain("Earlier orders exist beyond this list");
      expect((await s.turn("where is my order?", reply("On its way."))).prompt).toContain("CUSTOMER ORDERS");
    });

    it("never shows the order of somebody else, whatever number they type", async () => {
      const s = await shop({}, { channel: "messenger", contact_id: "24031201055500011" });
      const desk = await s.sell("Walnut Desk");
      const { order } = await done(s.b, "order.create", { customer: { name: "Omar", phone: "+201055500011" }, lines: [{ refType: "product", refId: desk.id, qty: 1 }] });
      const { prompt } = await s.turn(`where is ${order.orderNumber ?? order.order_number}?`, reply("I will check."));
      expect(prompt).not.toContain("CUSTOMER ORDERS — ");
      expect(prompt).not.toContain("Omar");
      expect(prompt).toContain("NEVER guess a status");
      await kit.off(s.org, "products");
      expect((await s.facts()).customer_orders).toBeUndefined();
      expect(await h.app.get(ChatContext).rules(s.org)).not.toContain("ORDER STATUS");
    });

    it("keeps workspaces apart", async () => {
      const s = await shop();
      const desk = await s.sell("Walnut Desk");
      await done(s.b, "order.create", { customer: { name: "Mona", phone: "+201055500011" }, lines: [{ refType: "product", refId: desk.id, qty: 1 }] });
      expect((await s.facts()).customer_orders).toContain("Walnut Desk");
      const other = await h.signedIn("other@example.com");
      const c = await h.db.conversations.create({ data: { organization_id: other.org.id, integration_id: noCard(other.org.id, "whatsapp"), channel: "whatsapp", contact_id: "201055500011" } });
      expect((await h.app.get(ChatContext).facts(c)).customer_orders).toBeUndefined();
    });
  });

  describe("what about my ticket", () => {
    const ticket = (organization_id: string, number: number, data: Partial<Prisma.support_ticketsUncheckedCreateInput> = {}) =>
      h.db.support_tickets.create({ data: { organization_id, number, subject: `Matter ${number}`, created_at: new Date(Date.UTC(2026, 11, number)), ...data } });

    it("shows theirs in words for customers, and no others", async () => {
      const s = await shop();
      expect((await s.facts()).customer_tickets).toBeUndefined();
      const mona = await kit.customer(s.org, { name: "Mona", phone: "+201055500011" });
      const own = await ticket(s.org, 1, { conversation_id: s.c.id });
      await h.db.support_messages.create({ data: { organization_id: s.org, ticket_id: own.id, author: "customer", body: "The lamp does not work" } });
      await h.db.support_messages.create({ data: { organization_id: s.org, ticket_id: own.id, author: "note", body: "Difficult customer" } });
      await ticket(s.org, 2, { contact_id: mona.id, status: "solved", solved_at: new Date("2026-12-24T10:00:00Z") });
      await ticket(s.org, 3);
      const text = (await s.facts()).customer_tickets!;
      expect(text).toContain("#1 — opened 2026-12-01 — Matter 1 — about: The lamp does not work — status: received — with our team");
      expect(text).toContain("#2 — opened 2026-12-02 — Matter 2 — status: resolved on 2026-12-24");
      for (const secret of ["Matter 3", "Difficult"]) expect(text).not.toContain(secret);
      await ticket(s.org, 4, { contact_id: mona.id });
      await ticket(s.org, 5, { contact_id: mona.id });
      const more = (await s.facts()).customer_tickets!;
      expect(more.match(/^• /gm)).toHaveLength(3);
      expect(more).toContain("Earlier tickets exist beyond this list");
      const { prompt } = await s.turn("any news?", reply("We are on it."));
      expect(prompt).toContain("CUSTOMER TICKETS");
      expect(prompt).toContain("NEVER guess the status or number of a ticket");
      await kit.off(s.org, "support");
      expect((await s.facts()).customer_tickets).toBeUndefined();
    });

    it("never opens the ticket of another person to somebody from Messenger", async () => {
      const s = await shop({}, { channel: "messenger", contact_id: "24031201055500011" });
      const other = await kit.customer(s.org, { phone: "+201055500011" });
      await ticket(s.org, 1, { contact_id: other.id });
      expect((await s.facts()).customer_tickets).toBeUndefined();
    });

    it("adds a message to the ticket it is about, only when that is theirs", async () => {
      const s = await shop();
      const mona = await kit.customer(s.org, { name: "Mona", phone: "+201055500011" });
      const own = await ticket(s.org, 1, { contact_id: mona.id });
      const foreign = await ticket(s.org, 2);
      const route = (parameters: object) => ({ type: "route_to_support", parameters: { summary: "The lamp", ...parameters } });
      await s.turn("still broken", route({ ticket: "#1" }));
      expect(await h.db.support_messages.findMany()).toMatchObject([{ ticket_id: own.id, body: "still broken" }]);
      await s.turn("about ticket 2", route({ ticket: 2 }));
      expect(await h.db.support_messages.count({ where: { ticket_id: foreign.id } })).toBe(0);
      expect(await h.db.support_tickets.count()).toBe(3);
      await s.turn("something else", route({ new_ticket: true }));
      expect(await h.db.support_tickets.count()).toBe(4);
    });
  });

  it("reads the catalog in the words of the customer", async () => {
    const s = await shop();
    await s.sell("Walnut Desk");
    const shelf = await Shelf.open(h.db as never, s.org);
    let lines = await shelf.merge([], { name: "WALNUT DESK", qty: "3" });
    expect(lines).toMatchObject([{ status: "ok", qty: 3 }]);
    lines = await shelf.merge(lines, { sku: "walnut-desk", qty: 5000 });
    expect(lines).toMatchObject([{ qty: 999 }]);
    expect(await shelf.merge(lines, { qty: 4 })).toEqual(lines);
    for (let i = 0; i < 12; i++) lines = await shelf.merge(lines, { name: `Unknown ${i}`, qty: 1 });
    expect(lines).toHaveLength(10);
    // A percent sign is a letter here, and not every product.
    expect(await shelf.find("%")).toBeNull();
    expect(await h.app.get(ActionRegistry).enabled(s.org, "products")).toBe(true);
  });
});
