import { readFileSync } from "node:fs";
import { join } from "node:path";
import { autoAdvances, kindOf, nextJob, nextOf, pathTo, projectJobs, scannable, stageFor } from "../src/business/orders/status";
import { act, type Browser, chair, done, openOrder, refused, type Row, walk } from "./catalog-kit";
import { type Harness, startApp } from "./harness";

describe("The way of an order", () => {
  it("goes one step at a time, goods and work each in their own words", () => {
    const steps = (kind: string, from: string) => {
      const seen = [];
      for (let s: string | null = from; s; s = nextOf({ kind, status: s })) seen.push(s);
      return seen;
    };
    for (const kind of ["physical", "digital", "mixed"]) expect(steps(kind, "new")).toEqual(["new", "picking", "packing", "packed", "shipped", "delivered"]);
    expect(steps("service", "requested")).toEqual(["requested", "scheduled", "in_progress", "completed"]);
    expect([nextOf({ kind: "physical", status: "cancelled" }), nextOf({ kind: "physical", status: "requested" }), nextJob("completed"), nextJob(null), nextJob("cancelled")]).toEqual([null, null, null, null, null]);
  });

  it("jumps through every step between, and never back", () => {
    expect(pathTo({ kind: "physical", status: "picking" }, "shipped")).toEqual(["packing", "packed", "shipped"]);
    for (const [status, to] of [["shipped", "picking"], ["picking", "picking"], ["picking", "completed"], ["cancelled", "shipped"]]) expect(pathTo({ kind: "physical", status }, to)).toEqual([]);
  });

  it("knows whose step it is, and which can be scanned", () => {
    expect([["new", "picking"], ["picking", "packing"], ["packing", "packed"], ["packed", "shipped"], ["shipped", "delivered"]].map(([a, b]) => [stageFor(a, b), scannable(a, b), autoAdvances(a, b)])).toEqual([
      ["picking", false, false], ["picking", true, false], ["packing", true, true], ["shipping", true, true], ["delivery", true, false],
    ]);
    expect([stageFor("new", "shipped"), scannable("new", "packing")]).toEqual([null, false]);
  });

  it("of work alone is wherever its jobs are", () => {
    for (const [jobs, status] of [[["requested"], "requested"], [["scheduled", "requested"], "requested"], [["scheduled", "completed"], "scheduled"], [["in_progress", "requested"], "in_progress"], [["completed", "cancelled"], "completed"], [["cancelled"], "cancelled"], [[], "requested"]] as const) expect(projectJobs([...jobs])).toBe(status);
    expect([["physical"], ["digital"], ["physical", "digital"], ["service"], ["service", "physical"], ["service", "addon"], ["physical", "addon"]].map(kindOf)).toEqual(["physical", "digital", "physical", "service", "mixed", "service", "physical"]);
  });
});

describe("Orders", () => {
  let h: Harness;
  beforeAll(async () => { h = await startApp(); });
  afterAll(() => h.app.close());
  beforeEach(() => h.reset());

  const shelf = async (product: string) => h.db.inventory.findFirstOrThrow({ where: { product_id: product } });
  const service = async (b: Browser, over: object = {}): Promise<Row> => (await done(b, "service.create", { input: { name: "Assembly", type: "onsite", price: 100, ...over } })).service;
  const digital = (b: Browser, qty: number | null) => chair(b, { kind: "digital", name: "Licence", sku: "LIC", price: 10, balance: undefined, minStock: undefined, limit: qty === null ? { mode: "unlimited" } : { mode: "limited", qty } });
  const addition = async (b: Browser, host: string, name = "Screen protector", over: object = {}, price: number | null = null): Promise<string> => {
    const { id } = (await done(b, "addition.create", { input: { name, defaultPrice: 20, ...over } })).addition;
    const was = (await done(b, "addition.forItem", { refType: "product", refId: host })).items.map((i: Row) => ({ additionId: i.additionId, price: i.priceInherited ? null : i.price }));
    await done(b, "addition.setForItem", { refType: "product", refId: host, additions: [...was, { additionId: id, price }] });
    return id;
  };
  const get = async (b: Browser, id: string): Promise<Row> => (await done(b, "order.get", { id })).order;

  describe("are numbered, priced and kept as they were sold", () => {
    it("with one series for each workspace and year, and no number lost to an order that was refused", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { b: other } = await h.signedIn("b@example.com");
      const goods = await chair(b, { balance: 50 });
      const line = [{ refId: goods.id }];
      const year = new Date().getFullYear();
      const many = await Promise.all([1, 2, 3, 4].map(() => openOrder(b, line)));
      expect(many.map((o) => o.orderNumber).sort()).toEqual([1, 2, 3, 4].map((n) => `SO-${year}-0000${n}`));
      await refused(b, "order.create", { customer: { name: "X" }, lines: [{ refId: goods.id, qty: 999 }] }, "insufficient_stock");
      await h.db.orders.deleteMany({ where: { order_number: `SO-${year}-00004` } });
      expect((await openOrder(b, line)).orderNumber).toBe(`SO-${year}-00005`);
      expect((await openOrder(other, [{ refId: (await chair(other)).id }])).orderNumber).toBe(`SO-${year}-00001`);
      await h.db.order_sequences.updateMany({ where: { organization_id: org.id }, data: { period: "2020" } });
      expect((await act(b, "order.create", { customer: { name: "New year" }, lines: line })).status).not.toBe(500);
    });

    it("adding up to the cent, with the tax on what is left after the discount", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [one, two] = [await chair(b, { price: 33.33 }), await chair(b, { sku: "B", price: 19.99 })];
      const order = await openOrder(b, [{ refId: one.id, qty: 3 }, { refId: two.id, qty: 2, discount: 9.98 }], { taxRate: 14 });
      expect(order.lines.map((l: Row) => [l.net, l.tax, l.gross])).toEqual([[99.99, 14, 113.99], [30, 4.2, 34.2]]);
      expect(order).toMatchObject({ taxRate: 14, total: 148.19, totals: { subtotal: 129.99, discount: 9.98, tax: 18.2, total: 148.19, amountPaid: 0, currency: "USD" }, kind: "physical", itemCount: 5, source: "manual", linesLocked: false });
      const { order: again } = await done(b, "order.update", { id: order.id, taxRate: 5 });
      expect(again.lines.map((l: Row) => l.tax)).toEqual([5, 1.5]);
      expect(again.total).toBe(136.49);
      // The same tax said again prices nothing again.
      expect((await done(b, "order.update", { id: order.id, taxRate: 5 })).order.total).toBe(136.49);
    });

    it("whatever the catalog says later", async () => {
      const { b } = await h.signedIn("a@example.com");
      const goods = await chair(b);
      const order = await openOrder(b, [{ refId: goods.id }, { refId: goods.id, unitPrice: 199.5 }]);
      await done(b, "product.update", { id: goods.id, input: { name: "Pine Chair", price: 999 } });
      await h.db.products.deleteMany({ where: { id: goods.id } });
      expect((await get(b, order.id)).lines).toMatchObject([{ name: "Oak Chair", sku: "CHR-001", unitPrice: 250 }, { unitPrice: 199.5 }]);
      expect((await get(b, order.id)).total).toBe(449.5);
    });

    it("with who bought it and where it goes, without touching the customer", async () => {
      const { b } = await h.signedIn("a@example.com");
      const line = [{ refId: (await chair(b)).id }];
      const contact = await h.db.crm_contacts.create({ data: { organization_id: (await h.db.organizations.findFirstOrThrow()).id, name: "Sara Ali", email: "sara@example.com", phone: "+201001112233" } });
      const order = await openOrder(b, line, { customerId: contact.id, customer: { phone: "+20 100 000 0000", address: "12 Nile St" }, paymentMethod: "cod", notes: "Ring twice" });
      expect(order).toMatchObject({ customerId: contact.id, customerName: "Sara Ali", customerEmail: "sara@example.com", customerPhone: "+20 100 000 0000", customerAddress: "12 Nile St", paymentMethod: "cod", notes: "Ring twice" });
      const change = async (input: object) => (await done(b, "order.update", { id: order.id, ...input })).order;
      // Only what was sent changes, and an empty box empties the field.
      expect(await change({ customer: { email: "work@example.com" } })).toMatchObject({ customerEmail: "work@example.com", customerPhone: "+20 100 000 0000", customerAddress: "12 Nile St" });
      expect(await change({ customer: { phone: "  ", name: "Sara A." }, paymentMethod: null })).toMatchObject({ customerPhone: null, customerName: "Sara A.", customerId: contact.id, paymentMethod: null, notes: "Ring twice" });
      await refused(b, "order.update", { id: order.id, customer: { name: "  " } }, "customer_required");
      expect(await h.db.crm_contacts.findMany()).toMatchObject([{ name: "Sara Ali", email: "sara@example.com", phone: "+201001112233" }]);
      expect((await act(b, "order.update", { id: order.id, paymentMethod: "barter" })).status).toBe(422);
      // A name typed in for the first time becomes somebody; the second time it is them.
      const walkIn = await openOrder(b, line, { customer: { name: "Real Walk-In", phone: "+201112223344" } });
      expect((await openOrder(b, line, { customer: { name: "R. Walk", phone: "01112223344", email: "" } })).customerEmail).toBeNull();
      expect(await h.db.crm_contacts.findUnique({ where: { id: walkIn.customerId } })).toMatchObject({ name: "Real Walk-In" });
    });

    it("refused without a customer, without items, or with something unknown, leaving nothing behind", async () => {
      const { b } = await h.signedIn("a@example.com");
      const goods = await chair(b, { balance: 1 });
      const lines = [{ refId: goods.id }];
      await refused(b, "order.create", { lines }, "customer_required");
      await refused(b, "order.create", { lines, customer: { name: "  " } }, "customer_required");
      await refused(b, "order.create", { lines, customerId: "gone" }, "not_found");
      await refused(b, "order.create", { lines: [], customer: { name: "A" } }, "order_empty");
      expect(await refused(b, "order.create", { lines: [...lines, { refId: "gone" }], customer: { name: "B" } }, "not_found")).toMatchObject({ index: 1 });
      for (let i = 0; i < 3; i++) await refused(b, "order.create", { lines: [{ refId: goods.id, qty: 5 }], customer: { name: `Ghost ${i}` } }, "insufficient_stock");
      expect([await h.db.crm_contacts.count(), await h.db.orders.count(), await h.db.order_lines.count(), await h.db.order_sequences.count(), (await shelf(goods.id)).reserved_quantity]).toEqual([0, 0, 0, 0, 0]);
    });
  });

  describe("hold what is on the shelf", () => {
    it("without moving it, up to what is free, for all their lines together", async () => {
      const { b } = await h.signedIn("a@example.com");
      const goods = await chair(b);
      const moves = await h.db.stock_moves.count();
      const first = await openOrder(b, [{ refId: goods.id, qty: 4 }, { refId: goods.id, qty: 3 }]);
      expect(await shelf(goods.id)).toMatchObject({ quantity: 10, reserved_quantity: 7 });
      expect(await refused(b, "order.create", { customer: { name: "A" }, lines: [{ refId: goods.id, qty: 2 }, { refId: goods.id, qty: 2 }] }, "insufficient_stock")).toMatchObject({ available: 3, needed: 4, index: 1 });
      await openOrder(b, [{ refId: goods.id, qty: 3 }]);
      await done(b, "order.cancel", { id: first.id, reason: "Changed their mind" });
      expect(await shelf(goods.id)).toMatchObject({ quantity: 10, reserved_quantity: 3 });
      expect(await h.db.stock_moves.count()).toBe(moves);
      expect(await get(b, first.id)).toMatchObject({ status: "cancelled", cancelReason: "Changed their mind", nextStatus: null, invoiceable: false });
    });

    it("so the last piece is sold once", async () => {
      const { b } = await h.signedIn("a@example.com");
      const goods = await chair(b, { balance: 1 });
      const other = await chair(b, { sku: "B", balance: 1 });
      // Each names the two in its own order, which must not make them wait for each other for ever.
      const all = await Promise.all([[goods, other], [other, goods], [goods, other], [other, goods]].map((pair) => act(b, "order.create", { customer: { name: "A" }, lines: pair.map((p) => ({ refId: p.id })) })));
      expect(all.map((r) => r.status).sort()).toEqual([200, 422, 422, 422]);
      expect([(await shelf(goods.id)).reserved_quantity, (await shelf(other.id)).reserved_quantity]).toEqual([1, 1]);
    });

    it("and an edit counts what the order holds already", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [goods, other] = [await chair(b), await chair(b, { sku: "B", balance: 5 })];
      const order = await openOrder(b, [{ refId: goods.id, qty: 6 }, { refId: goods.id, qty: 4 }, { refId: other.id, qty: 2 }]);
      const set = (lines: object[]) => done(b, "order.setLines", { id: order.id, lines });
      await set([{ refId: goods.id, qty: 10, discount: 5 }, { refId: other.id, qty: 3 }]);
      expect([(await shelf(goods.id)).reserved_quantity, (await shelf(other.id)).reserved_quantity]).toEqual([10, 3]);
      await refused(b, "order.setLines", { id: order.id, lines: [{ refId: goods.id, qty: 11 }] }, "insufficient_stock");
      const { order: left } = await set([{ refId: goods.id, qty: 2, discount: 5 }]);
      expect(left.lines).toMatchObject([{ qty: 2, discount: 5 }]);
      expect([(await shelf(goods.id)).reserved_quantity, (await shelf(other.id)).reserved_quantity]).toEqual([2, 0]);
      await refused(b, "order.setLines", { id: order.id, lines: [] }, "order_empty");
    });

    it("and copies come out of what may be sold", async () => {
      const { b } = await h.signedIn("a@example.com");
      const licence = await digital(b, 3);
      const sold = async () => (await h.db.products.findUniqueOrThrow({ where: { id: licence.id } })).sold;
      const order = await openOrder(b, [{ refId: licence.id, qty: 3 }]);
      expect([order.kind, order.status, await sold()]).toEqual(["digital", "new", 3]);
      expect(await refused(b, "order.create", { customer: { name: "A" }, lines: [{ refId: licence.id }] }, "digital_limit_exceeded")).toMatchObject({ available: 0, limit: 3 });
      // The order with the last one can still be edited, and gives back what it drops.
      await done(b, "order.setLines", { id: order.id, lines: [{ refId: licence.id, qty: 1 }, { refId: licence.id, qty: 2 }] });
      await refused(b, "order.setLines", { id: order.id, lines: [{ refId: licence.id, qty: 2 }, { refId: licence.id, qty: 2 }] }, "digital_limit_exceeded");
      await done(b, "order.setLines", { id: order.id, lines: [{ refId: licence.id, qty: 1 }] });
      expect(await sold()).toBe(1);
      await done(b, "order.cancel", { id: order.id });
      expect(await sold()).toBe(0);
      const free = await chair(b, { kind: "digital", sku: "FREE", balance: undefined, minStock: undefined, limit: { mode: "unlimited" } });
      await openOrder(b, [{ refId: free.id, qty: 5000 }]);
    });

    it("and work holds nothing, but starts a job", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [goods, work] = [await chair(b), await service(b)];
      const only = await openOrder(b, [{ refType: "service", refId: work.id }]);
      expect(only).toMatchObject({ kind: "service", status: "requested", lines: [{ jobStatus: "requested", qtyReserved: 0 }] });
      expect(await openOrder(b, [{ refType: "service", refId: work.id }, { refId: goods.id }])).toMatchObject({ kind: "mixed", status: "new" });
      // Goods that became work, and the other way round, start again.
      expect((await done(b, "order.setLines", { id: only.id, lines: [{ refId: goods.id }] })).order).toMatchObject({ kind: "physical", status: "new" });
      expect((await done(b, "order.setLines", { id: only.id, lines: [{ refType: "service", refId: work.id }] })).order).toMatchObject({ kind: "service", status: "requested" });
      await refused(b, "order.create", { customer: { name: "A" }, lines: [{ refType: "product", refId: work.id }] }, "not_found");
    });
  });

  describe("carry add-ons", () => {
    it("as lines under their item, at the price of that item, which nobody can type in", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [phone, headset] = [await chair(b, { sku: "P", price: 100 }), await chair(b, { sku: "H", price: 50 })];
      const guard = await addition(b, phone.id, "Guard", {}, 25);
      await done(b, "addition.setForItem", { refType: "product", refId: headset.id, additions: [{ additionId: guard, price: null }] });
      const gift = await addition(b, phone.id, "Gift wrap", { scalesWithParent: false }, 0);
      const order = await openOrder(b, [{ refId: phone.id, qty: 3, additions: [{ additionId: guard, qty: 2, unitPrice: 1 }, { additionId: gift, qty: 1 }] }, { refId: headset.id, additions: [{ additionId: guard }] }]);
      const [host, first, second] = order.lines;
      expect(first).toMatchObject({ refType: "addition", refId: guard, parentLineId: host.id, lineKind: "addon", qty: 6, unitPrice: 25, net: 150, additionScales: true });
      expect(second).toMatchObject({ qty: 1, unitPrice: 0, additionScales: false });
      expect(order.lines[4]).toMatchObject({ unitPrice: 20, qty: 1 });
      expect(order).toMatchObject({ kind: "physical", total: 520, itemCount: 4, contents: "3× Oak Chair, 1× Oak Chair" });
      // Later prices and the end of the add-on change nothing that was sold.
      await done(b, "addition.update", { id: guard, input: { defaultPrice: 99 } });
      await done(b, "addition.setStatus", { id: guard, status: "inactive" });
      expect((await get(b, order.id)).total).toBe(520);
      expect(await refused(b, "order.create", { customer: { name: "A" }, lines: [{ refId: phone.id, additions: [{ additionId: guard }] }] }, "addition_inactive")).toMatchObject({ index: 0, additionIndex: 0, additionName: "Guard" });
      expect((await done(b, "order.setLines", { id: order.id, lines: [{ refId: phone.id, additions: [{ additionId: gift }] }] })).order).toMatchObject({ total: 100, lines: [{}, { name: "Gift wrap" }] });
    });

    it("only where they are offered, as often as allowed, and with the words they need", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [cake, plain] = [await chair(b, { sku: "C" }), await chair(b, { sku: "D" })];
      const words = await addition(b, cake.id, "Writing", { capture: "text", captureMax: 10, maxQty: 2 });
      const maybe = await addition(b, cake.id, "Card", { capture: "text", captureOptional: true });
      const order = (refId: string, additions: object[]) => ({ customer: { name: "A" }, lines: [{ refId, additions }] });
      await refused(b, "order.create", order(plain.id, [{ additionId: words, text: "Hi" }]), "addition_not_offered");
      await refused(b, "order.create", order(cake.id, [{ additionId: "gone" }]), "not_found");
      expect(await refused(b, "order.create", order(cake.id, [{ additionId: words, qty: 3, text: "Hi" }]), "addition_qty_exceeded")).toMatchObject({ max: 2 });
      await refused(b, "order.create", order(cake.id, [{ additionId: words, text: "   " }]), "addition_text_required");
      const { order: made } = await done(b, "order.create", order(cake.id, [{ additionId: words, text: "Happy birthday Sara" }, { additionId: maybe }]));
      expect(made.lines.slice(1)).toMatchObject([{ captureText: "Happy birt" }, { captureText: null }]);
    });

    it("that hold real goods or start a job when they stand for one", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [phone, glass, work] = [await chair(b, { sku: "P" }), await chair(b, { sku: "G", balance: 3, cost: 4 }), await service(b)];
      const guard = await addition(b, phone.id, "Glass", { linkType: "product", linkId: glass.id, maxQty: 9 });
      const fit = await addition(b, phone.id, "Fitting", { kind: "service", createsJob: true, linkType: "service", linkId: work.id });
      const idea = await addition(b, phone.id, "Advice", { kind: "service" });
      const lines = (qty: number) => [{ refId: phone.id, additions: [{ additionId: guard, qty }] }];
      const order = await openOrder(b, lines(2));
      expect([(await shelf(glass.id)).reserved_quantity, order.lines[1].lineKind]).toEqual([2, "physical"]);
      await refused(b, "order.create", { customer: { name: "A" }, lines: lines(2) }, "insufficient_stock");
      expect((await act(b, "product.delete", { id: glass.id })).body).toMatchObject({ reason_code: "product_in_use" });
      await done(b, "order.setLines", { id: order.id, lines: [{ refId: phone.id }] });
      expect((await shelf(glass.id)).reserved_quantity).toBe(0);
      await done(b, "order.setLines", { id: order.id, lines: lines(1) });
      await done(b, "order.cancel", { id: order.id });
      expect((await shelf(glass.id)).reserved_quantity).toBe(0);
      expect(await openOrder(b, [{ refId: phone.id, additions: [{ additionId: idea }] }])).toMatchObject({ kind: "physical" });
      const mixed = await openOrder(b, [{ refId: phone.id, additions: [{ additionId: fit }] }]);
      expect(mixed).toMatchObject({ kind: "mixed", lines: [{}, { lineKind: "service", jobStatus: "requested" }] });
      await walk(b, mixed.id, "shipped");
      await done(b, "procedure.claim", { id: mixed.id, stage: "delivery" });
      expect(await refused(b, "order.advance", { id: mixed.id }, "service_lines_open")).toMatchObject({ openCount: 1 });
    });
  });

  describe("change only while they may", () => {
    it("until the box is closed; a manager can still open it, but nobody once it left", async () => {
      const { org, b: admin } = await h.signedIn("a@example.com");
      const { b } = await h.signedIn("u@example.com", "USER", org.id);
      const goods = await chair(admin);
      const order = await openOrder(b, [{ refId: goods.id }]);
      const set = { id: order.id, lines: [{ refId: goods.id, qty: 2 }] };
      await walk(b, order.id, "packing");
      await done(b, "order.setLines", set);
      expect((await walk(b, order.id, "packed")).linesLocked).toBe(true);
      expect(await refused(b, "order.setLines", set, "order_locked")).toMatchObject({ orderStatus: "packed" });
      await done(admin, "order.setLines", { ...set, lines: [{ refId: goods.id, qty: 3 }] });
      await walk(b, order.id, "shipped");
      await refused(admin, "order.setLines", set, "order_locked");
      expect(await shelf(goods.id)).toMatchObject({ quantity: 7, reserved_quantity: 0 });
      await refused(b, "order.cancel", { id: order.id }, "cancel_after_ship");
      await done(admin, "order.cancel", { id: order.id });
      for (const [action, more] of [["order.cancel", {}], ["order.update", { notes: "x" }], ["order.setLines", { lines: set.lines }], ["order.setPayment", { paymentStatus: "paid" }], ["order.createInvoice", {}], ["order.advance", {}]] as const) await refused(admin, action, { id: order.id, ...more }, "order_cancelled");
      const finished = await openOrder(b, [{ refId: goods.id }]);
      await walk(b, finished.id, "delivered");
      await refused(admin, "order.cancel", { id: finished.id }, "order_already_closed");
    });

    it("only for those here, and say who did what", async () => {
      const { org, user, b } = await h.signedIn("a@example.com");
      const { b: other } = await h.signedIn("b@example.com");
      const goods = await chair(b);
      const order = await openOrder(b, [{ refId: goods.id }]);
      for (const [action, more] of [["order.get", {}], ["order.update", { notes: "x" }], ["order.setLines", { lines: [{ refId: goods.id }] }], ["order.cancel", {}], ["order.setPayment", { paymentStatus: "paid" }], ["order.createInvoice", {}], ["order.advance", {}], ["procedure.claim", { stage: "picking" }], ["procedure.release", { stage: "picking" }], ["order.setParcels", { count: 1 }]] as const) await refused(other, action, { id: order.id, ...more }, "not_found");
      expect((await done(other, "order.list")).total).toBe(0);
      expect((await done(other, "procedure.queue")).kpis.awaitingPick).toBe(0);
      await done(b, "order.setPayment", { id: order.id, paymentStatus: "partial", amount: 50 });
      await done(b, "order.setLines", { id: order.id, lines: [{ refId: goods.id, qty: 2 }] });
      await done(b, "order.cancel", { id: order.id, reason: "No longer needed" });
      const { events } = await get(b, order.id);
      expect(events.map((e: Row) => [e.entryType, e.note])).toEqual([["status", "No longer needed"], ["note", "Items changed"], ["payment", "unpaid → partial"], ["status", "Order placed"]]);
      expect(events[0]).toMatchObject({ fromStatus: "new", toStatus: "cancelled", userName: "User", role: "ADMIN" });
      expect(await h.db.order_events.count({ where: { organization_id: org.id, user_id: user.id } })).toBe(4);
      expect((await act(b, "order.dance")).status).toBeGreaterThanOrEqual(400);
    });

    it("and keep in use what is on them", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [goods, spare, work] = [await chair(b), await chair(b, { sku: "B" }), await service(b)];
      const order = await openOrder(b, [{ refId: goods.id }, { refType: "service", refId: work.id }]);
      expect((await act(b, "product.delete", { id: goods.id })).body).toMatchObject({ reason_code: "product_in_use", openCount: 1, orderNumber: order.orderNumber });
      expect(await shelf(goods.id)).toMatchObject({ quantity: 10, reserved_quantity: 1 });
      expect((await act(b, "service.delete", { id: work.id })).status).toBe(422);
      await done(b, "product.delete", { id: spare.id });
      await done(b, "order.cancel", { id: order.id });
      await done(b, "product.delete", { id: goods.id });
      await done(b, "service.delete", { id: work.id });
    });
  });

  it("are listed by what they are and searched by number and name, while the figures count all", async () => {
    const { b } = await h.signedIn("a@example.com");
    const [goods, work] = [await chair(b, { balance: 99 }), await service(b)];
    const make = (name: string, lines: object[]) => openOrder(b, lines, { customer: { name } });
    const a = await make("Adam 100%", [{ refId: goods.id, qty: 2 }]);
    await make("Basma", [{ refType: "service", refId: work.id }]);
    await make("Carim", [{ refId: goods.id }, { refType: "service", refId: work.id }]);
    const closed = await make("Dina", Array.from({ length: 6 }, () => ({ refId: goods.id })));
    await done(b, "order.cancel", { id: closed.id });
    const names = async (input: object) => (await done(b, "order.list", { sort: "customer", dir: "asc", ...input })).items.map((o: Row) => o.customerName);
    expect(await names({})).toHaveLength(4);
    // Every object has these names, and none of them is a column.
    for (const sort of ["__proto__", "constructor", "toString"]) expect(await names({ sort })).toHaveLength(4);
    expect(await names({ scope: "physical" })).toEqual(["Adam 100%", "Carim"]);
    expect(await names({ scope: "service" })).toEqual(["Basma", "Carim"]);
    expect(await names({ scope: "closed" })).toEqual(["Dina"]);
    expect(await names({ q: "basma" })).toEqual(["Basma"]);
    expect(await names({ q: a.orderNumber.toLowerCase() })).toEqual(["Adam 100%"]);
    expect(await names({ q: "0%" })).toEqual(["Adam 100%"]);
    expect(await names({ status: "requested" })).toEqual(["Basma"]);
    expect(await names({ customerId: a.customerId })).toEqual(["Adam 100%"]);
    const list = await done(b, "order.list", { scope: "closed" });
    expect(list.items[0].contents).toBe(`${Array(4).fill("1× Oak Chair").join(", ")} +2`);
    expect(list.items[0].lines).toBeUndefined();
    expect(list.kpis).toMatchObject({ activeCount: 3, closedCount: 1, unpaidTotal: 950 });
    for (const { id } of (await done(b, "order.list")).items) if (id !== closed.id) await done(b, "order.setPayment", { id, paymentStatus: "paid" });
    expect((await done(b, "order.list", { paymentStatus: "paid" })).total).toBe(3);
    expect((await done(b, "order.list")).kpis.unpaidTotal).toBeNull();
  });

  describe("and their money", () => {
    const pay = (b: Browser, id: string, paymentStatus: string, amount?: number, method?: string) => done(b, "order.setPayment", { id, paymentStatus, amount, method });
    const ledger = async () => (await h.db.finance_payments.findMany({ orderBy: { created_at: "asc" } })).map((p) => Number(p.amount));
    const spend = async () => Number((await h.db.crm_contacts.findFirstOrThrow()).total_spend);
    const invoice = async (b: Browser, id: string): Promise<Row> => (await b.get(`/api/records/invoices/${id}`).expect(200)).body;

    it("is written once for each change, with the customer following it", async () => {
      const { b } = await h.signedIn("a@example.com");
      const order = await openOrder(b, [{ refId: (await chair(b)).id }]);
      const { id } = order;
      await refused(b, "order.setPayment", { id, paymentStatus: "partial" }, "validation_failed");
      expect(await refused(b, "order.setPayment", { id, paymentStatus: "partial", amount: 251 }, "validation_failed")).toMatchObject({ field: "amount", max: 250 });
      expect((await act(b, "order.setPayment", { id, paymentStatus: "maybe" })).status).toBe(422);
      expect((await pay(b, id, "link_sent")).order).toMatchObject({ paymentStatus: "link_sent", totals: { amountPaid: 0 } });
      expect((await pay(b, id, "partial", 62.5, "cash")).order).toMatchObject({ paymentStatus: "partial", paymentMethod: "cash", totals: { amountPaid: 62.5 } });
      expect((await h.db.crm_contacts.findFirstOrThrow()).lifecycle).toBe("prospect");
      await pay(b, id, "paid");
      await pay(b, id, "paid");
      expect([await ledger(), await spend()]).toEqual([[62.5, 187.5], 250]);
      expect(await h.db.finance_payments.findFirstOrThrow()).toMatchObject({ order_id: id, invoice_id: null, method: "cash", note: order.orderNumber });
      expect((await h.db.crm_contacts.findFirstOrThrow()).lifecycle).toBe("customer");
      expect((await pay(b, id, "refunded")).order.totals.amountPaid).toBe(0);
      expect([await ledger(), await spend()]).toEqual([[62.5, 187.5, -250], 0]);
      expect((await h.db.crm_contacts.findFirstOrThrow()).lifecycle).toBe("customer");
    });

    it("is owed again when an order that was paid grows", async () => {
      const { b } = await h.signedIn("a@example.com");
      const goods = await chair(b);
      const { id } = await openOrder(b, [{ refId: goods.id }]);
      await pay(b, id, "paid");
      expect((await done(b, "order.setLines", { id, lines: [{ refId: goods.id, qty: 2 }] })).order).toMatchObject({ paymentStatus: "partial", total: 500, totals: { amountPaid: 250 } });
    });

    it("goes on an invoice with the very figures of the order", async () => {
      const { b } = await h.signedIn("a@example.com");
      const phone = await chair(b, { price: 33.33 });
      const guard = await addition(b, phone.id, "Engraving", { capture: "text" });
      const order = await openOrder(b, [{ refId: phone.id, qty: 3, discount: 5, additions: [{ additionId: guard, text: "S.A." }] }], { taxRate: 14 });
      expect(order.invoiceable).toBe(true);
      const made = await done(b, "order.createInvoice", { id: order.id });
      expect(made).toMatchObject({ invoice: { status: "draft", total: order.total }, sent: null, order: { invoiceNumber: made.invoice.invoiceNumber, invoiceStatus: "draft", invoiceable: false, linesLocked: true } });
      const bill = await invoice(b, made.invoice.id);
      expect(bill).toMatchObject({ order_id: order.id, reference_number: order.orderNumber, customer_name: "Sara", subtotal: order.totals.subtotal, tax: order.totals.tax, total: order.total, tax_rate: 14, paid_amount: 0, deal_id: order.crm.dealId });
      expect(order.crm.dealId).toBeTruthy();
      expect(bill.items).toEqual([{ description: "Oak Chair [CHR-001]", quantity: 3, unit_price: 33.33, discount: 5 }, { description: "↳ Engraving — “S.A.”", quantity: 3, unit_price: 20 }]);
      expect(await refused(b, "order.createInvoice", { id: order.id }, "invoice_exists")).toMatchObject({ invoiceId: bill.id });
      // While the bill stands, neither side can say something else.
      await refused(b, "order.setLines", { id: order.id, lines: [{ refId: phone.id }] }, "order_invoiced");
      await refused(b, "order.update", { id: order.id, taxRate: 5 }, "order_invoiced");
      await done(b, "order.update", { id: order.id, notes: "Still fine", taxRate: 14 });
      expect((await b.patch(`/api/records/invoices/${bill.id}`, { tax_rate: 0 }).expect(422)).body.reason_code).toBe("order_backed_invoice");
      await b.post(`/api/finance/invoices/${bill.id}/status`, { status: "sent" }).expect(200);
      await b.post(`/api/finance/invoices/${bill.id}/status`, { status: "void" }).expect(200);
      expect((await get(b, order.id)).invoiceable).toBe(true);
      await done(b, "order.setLines", { id: order.id, lines: [{ refId: phone.id }] });
      const { invoice: second } = await done(b, "order.createInvoice", { id: order.id, send: true });
      expect([second.status, second.id === bill.id]).toEqual(["sent", false]);
    });

    it("moves between the order and the invoice once, whichever side it came to", async () => {
      const { b } = await h.signedIn("a@example.com");
      const goods = await chair(b);
      const { id } = await openOrder(b, [{ refId: goods.id }]);
      await pay(b, id, "partial", 50);
      const { invoice: bill } = await done(b, "order.createInvoice", { id });
      expect(await invoice(b, bill.id)).toMatchObject({ paid_amount: 50 });
      expect([await ledger(), await spend()]).toEqual([[50], 50]);
      await pay(b, id, "paid");
      expect(await invoice(b, bill.id)).toMatchObject({ paid_amount: 250, status: "paid" });
      expect([await ledger(), await spend()]).toEqual([[50, 200], 250]);
      expect(await refused(b, "order.setPayment", { id, paymentStatus: "unpaid" }, "refund_on_invoice")).toMatchObject({ invoiceId: bill.id });
      const last = await h.db.finance_payments.findFirstOrThrow({ where: { amount: 200 } });
      await b.del(`/api/finance/invoices/${bill.id}/payments/${last.id}`).expect(200);
      expect(await get(b, id)).toMatchObject({ paymentStatus: "partial", totals: { amountPaid: 50 } });
      await b.post(`/api/finance/invoices/${bill.id}/payments`, { amount: 200, paid_on: "2026-01-02", method: "bank" }).expect(201);
      expect(await get(b, id)).toMatchObject({ paymentStatus: "paid", totals: { amountPaid: 250 } });
      expect(await spend()).toBe(250);
    });

    it("comes to both sides at the same moment without either waiting for ever", async () => {
      const { b } = await h.signedIn("a@example.com");
      const goods = await chair(b);
      const { id } = await openOrder(b, [{ refId: goods.id }]);
      const { invoice: bill } = await done(b, "order.createInvoice", { id, send: true });
      const all = await Promise.all([1, 2, 3].flatMap(() => [act(b, "order.setPayment", { id, paymentStatus: "paid" }), b.post(`/api/finance/invoices/${bill.id}/payments`, { amount: 250, paid_on: "2026-01-02", method: "cash" })]));
      expect(all.filter((r) => r.status >= 500)).toEqual([]);
      expect((await ledger()).reduce((s, n) => s + n, 0)).toBe(250);
      expect(await get(b, id)).toMatchObject({ paymentStatus: "paid", totals: { amountPaid: 250 } });
    });

    it("born paid when the order was, and kept when the order is cancelled", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const { b: member } = await h.signedIn("u@example.com", "USER", org.id);
      const goods = await chair(b);
      const make = async () => (await openOrder(b, [{ refId: goods.id }])).id;
      const paid = await make();
      await pay(b, paid, "paid");
      const { invoice: receipt } = await done(b, "order.createInvoice", { id: paid });
      expect(receipt.status).toBe("paid");
      expect([await ledger(), await spend()]).toEqual([[250], 250]);
      expect((await b.del(`/api/records/invoices/${receipt.id}`)).status).toBe(422);
      expect((await done(b, "order.cancel", { id: paid })).order.invoiceStatus).toBe("paid");
      // An unpaid draft goes with its order; one that was sent waits for a manager.
      const draft = await make();
      await done(member, "order.createInvoice", { id: draft });
      expect((await done(member, "order.cancel", { id: draft })).order.invoiceStatus).toBe("void");
      const sent = await make();
      await done(member, "order.createInvoice", { id: sent, send: true });
      expect((await done(member, "order.cancel", { id: sent })).order).toMatchObject({ status: "cancelled", invoiceStatus: "sent" });
      const again = await make();
      await done(b, "order.createInvoice", { id: again, send: true });
      expect((await done(b, "order.cancel", { id: again })).order.invoiceStatus).toBe("void");
    });

    it("needs the Finance section only for the invoice", async () => {
      const { org, b } = await h.signedIn("a@example.com");
      const goods = await chair(b);
      const { id } = await openOrder(b, [{ refId: goods.id }]);
      await done(b, "invoicing.update", { autoInvoice: "when_fulfilled" });
      await h.db.workspace_modules.create({ data: { organization_id: org.id, module: "finance", enabled: false } });
      await refused(b, "order.createInvoice", { id }, "finance_disabled");
      expect((await get(b, id)).invoiceable).toBe(false);
      await pay(b, id, "paid");
      expect(await ledger()).toEqual([250]);
      expect((await walk(b, id, "delivered")).invoiceId).toBeNull();
    });

    it("is billed by itself only when the workspace asked for it, and never twice", async () => {
      const { b } = await h.signedIn("a@example.com");
      const [goods, work] = [await chair(b), await service(b)];
      const make = async (lines: object[] = [{ refId: goods.id }]) => (await openOrder(b, lines)).id;
      const quiet = await make();
      await pay(b, quiet, "paid");
      expect((await walk(b, quiet, "delivered")).invoiceId).toBeNull();

      await done(b, "invoicing.update", { autoInvoice: "when_fulfilled" });
      const one = await make();
      expect((await walk(b, one, "delivered")).invoiceStatus).toBe("draft");
      const byHand = await make();
      const { invoice: mine } = await done(b, "order.createInvoice", { id: byHand });
      expect((await walk(b, byHand, "delivered")).invoiceId).toBe(mine.id);
      const job = await make([{ refType: "service", refId: work.id }]);
      const lineId = (await get(b, job)).lines[0].id;
      await done(b, "procedure.assign", { lineId, scheduledAt: "2027-01-10T10:00:00Z" });
      for (const to of ["in_progress", "completed"]) await done(b, "procedure.advanceJob", { lineId, to });
      expect(await get(b, job)).toMatchObject({ status: "completed", invoiceStatus: "draft" });

      await done(b, "invoicing.update", { autoInvoice: "when_paid", autoSend: true });
      const part = await make();
      expect((await pay(b, part, "partial", 10)).order.invoiceId).toBeNull();
      const before = (await ledger()).length;
      expect((await pay(b, part, "paid")).order).toMatchObject({ invoiceStatus: "paid", paymentStatus: "paid" });
      expect(await ledger()).toHaveLength(before + 1);
    });
  });

  it("can be placed by the assistant, with the same rules", async () => {
    const { b } = await h.signedIn("a@example.com");
    const goods = await chair(b, { balance: 2 });
    const line = await act(b, "order.create", { customer: { name: "From chat" }, lines: [{ refId: goods.id }], source: "chat" });
    expect(line.body.order.source).toBe("chat");
  });

  it("of before keep their numbers, their items and what they held", async () => {
    const { org, b } = await h.signedIn("a@example.com");
    const [goods, work] = [await chair(b), await service(b)];
    const sara = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Sara", phone: "+201001112233" } });
    const item = (id: string, name: string, quantity: number, price: number) => ({ product_id: id, name, quantity, price });
    const bill = await h.db.finance_invoices.create({ data: { organization_id: org.id, number: 9, customer_name: "Sara", contact_id: sara.id, items: [], subtotal: 500, total: 500, paid_amount: 200, currency: "EGP", status: "sent", issued_on: new Date(), due_on: new Date() } });
    await h.db.finance_payments.create({ data: { organization_id: org.id, invoice_id: bill.id, amount: 200, currency: "EGP", paid_on: new Date() } });
    const rows: [string, object[], object][] = [
      ["draft", [item(goods.id, "Oak Chair", 2, 250)], { contact_id: sara.id }], ["confirmed", [item(goods.id, "Old name", 1, 200), item(work.id, "Assembly", 1, 100)], { invoice_id: bill.id, total: 500 }],
      ["fulfilled", [item(work.id, "Assembly", 1, 100)], {}], ["cancelled", [item("gone", "Forgotten", 3, 10)], {}], ["draft", [item(work.id, "Assembly", 1, 100)], {}], ["confirmed", [item(work.id, "Assembly", 1, 100)], {}], ["fulfilled", [], {}],
    ];
    const ids: string[] = [];
    for (const [i, [status, items, more]] of rows.entries()) ids.push((await h.db.orders.create({ data: { organization_id: org.id, number: i + 1, order_number: `old${i}`, status, items: items as never, total: 100, ...more } })).id);
    const file = readFileSync(join(__dirname, "../prisma/migrations/20261230180000_orders/migration.sql"), "utf8");
    const steps = file.slice(file.indexOf("-- The lines of the old orders"), file.indexOf('ALTER TABLE "orders" ALTER COLUMN "order_number" SET NOT NULL')).split(/;\s*\n/).filter((s) => s.trim());
    expect(steps).toHaveLength(7);
    for (const step of steps) await h.db.$executeRawUnsafe(step);
    const now = await Promise.all(ids.map((id) => get(b, id)));
    expect(now.map((o) => [o.orderNumber, o.kind, o.status])).toEqual([["#1", "physical", "new"], ["#2", "mixed", "shipped"], ["#3", "service", "completed"], ["#4", "physical", "cancelled"], ["#5", "service", "requested"], ["#6", "service", "in_progress"], ["#7", "physical", "delivered"]]);
    expect(now[0]).toMatchObject({ customerName: "Sara", customerPhone: "+201001112233", lines: [{ name: "Oak Chair", sku: "CHR-001", qty: 2, net: 500, qtyReserved: 2, qtyShipped: 0 }] });
    expect(now[1]).toMatchObject({ customerName: "Walk-in customer", paymentStatus: "partial", totals: { amountPaid: 200 }, invoiceNumber: "#9", lines: [{ name: "Old name", qtyReserved: 0, qtyShipped: 1 }, { jobStatus: "in_progress" }] });
    expect(now[3].lines).toMatchObject([{ name: "Forgotten", qtyReserved: 0 }]);
    expect(await shelf(goods.id)).toMatchObject({ quantity: 10, reserved_quantity: 2 });
    expect(await h.db.finance_payments.findFirstOrThrow()).toMatchObject({ order_id: ids[1] });
    // They go on in the new way.
    await walk(b, ids[0], "shipped");
    expect(await shelf(goods.id)).toMatchObject({ quantity: 8, reserved_quantity: 0 });
  });
});
