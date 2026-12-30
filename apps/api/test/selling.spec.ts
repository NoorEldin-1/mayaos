import { BillingService } from "../src/business/billing.service";
import { RemindersService } from "../src/business/reminders.service";
import { following } from "../src/business/resources";
import { openOrder, walk } from "./catalog-kit";
import { Harness, startApp } from "./harness";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe("Sales, finance and stock in depth", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApp();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.app.close());
  type Browser = Awaited<ReturnType<Harness["signedIn"]>>["b"];
  const add = async (b: Browser, resource: string, data: object) => (await b.post(`/api/records/${resource}`, data).expect(201)).body;
  const line = (unit_price: number) => [{ description: "Coffee", quantity: 1, unit_price }];

  it("turns an accepted quote into a won deal and one invoice, once", async () => {
    const { b, org } = await h.signedIn();
    const visitor = await h.browser();
    const contact = await add(b, "contacts", { name: "Sara", email: "sara@example.com" });
    const deal = await add(b, "deals", { title: "Supply", contact_id: contact.id, value: 5 });
    const quote = await add(b, "quotes", { title: "Monthly supply", contact_id: contact.id, deal_id: deal.id, items: line(100), tax_rate: 14, valid_until: day(5) });
    expect(quote).toMatchObject({ number: 1, status: "draft", total: 114, customer_name: "Sara" });
    const { slug } = (await b.post(`/api/sales/quotes/${quote.id}/send`).expect(200)).body;
    await b.patch(`/api/records/quotes/${quote.id}`, { title: "x" }).expect(422);
    // The team looking at its own link does not count as the customer.
    await b.get(`/api/public/quote/${slug}`).expect(200);
    expect((await b.get(`/api/records/quotes/${quote.id}`).expect(200)).body.viewed_at).toBeNull();
    const seen = (await visitor.get(`/api/public/quote/${slug}`).expect(200)).body;
    expect(seen).toMatchObject({ title: "Monthly supply", total: 114, status: "sent", expired: false, business: org.name });
    for (const secret of ["organization_id", "contact_id", "deal_id", "id"]) expect(seen[secret]).toBeUndefined();
    expect((await b.get(`/api/records/quotes/${quote.id}`).expect(200)).body.viewed_at).not.toBeNull();
    await visitor.post(`/api/public/quote/${slug}/accept`, { name: " " }).expect(422);
    const answers = await Promise.all([1, 2, 3].map(() => visitor.post(`/api/public/quote/${slug}/accept`, { name: "Sara Mahmoud" })));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 422, 422]);
    await visitor.post(`/api/public/quote/${slug}/decline`, {}).expect(422);
    expect((await b.get(`/api/records/deals/${deal.id}`).expect(200)).body).toMatchObject({ stage: "won", value: 114 });
    expect((await b.get("/api/records/invoices").expect(200)).body).toMatchObject({ total: 1, data: [{ total: 114, status: "draft", customer_name: "Sara" }] });
    expect((await b.get(`/api/records/contacts/${contact.id}`).expect(200)).body.status).toBe("customer");
    await b.del(`/api/records/quotes/${quote.id}`).expect(422);
    expect((await b.post(`/api/sales/quotes/${quote.id}/copy`).expect(201)).body).toMatchObject({ number: 2, status: "draft", total: 114 });
  });

  it("refuses a quote that ended, and hides drafts and other addresses", async () => {
    const { b } = await h.signedIn();
    const visitor = await h.browser();
    const quote = await add(b, "quotes", { title: "Old", customer_name: "Omar", items: line(10), valid_until: day(1) });
    const { slug } = (await b.post(`/api/sales/quotes/${quote.id}/send`).expect(200)).body;
    await h.db.sales_quotes.update({ where: { id: quote.id }, data: { valid_until: new Date(`${day(-2)}T00:00:00Z`) } });
    expect((await visitor.get(`/api/public/quote/${slug}`).expect(200)).body.expired).toBe(true);
    await visitor.post(`/api/public/quote/${slug}/accept`, { name: "Omar" }).expect(422);
    await visitor.get("/api/public/quote/nothing").expect(404);
    await visitor.get("/api/public/invoice/nothing").expect(404);
  });

  it("shows one customer in every section, and money to admins only", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const contact = await add(b, "contacts", { name: "Sara", phone: "0100", follow_up_on: day(-1) });
    await add(b, "deals", { title: "Supply", contact_id: contact.id, value: 500, expected_close: day(-3) });
    const invoice = await add(b, "invoices", { contact_id: contact.id, items: line(200), tax_rate: 0 });
    await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "sent" }).expect(200);
    await b.post(`/api/finance/invoices/${invoice.id}/payments`, { amount: 50, method: "cash", paid_on: day(0) }).expect((r) => expect(r.status).toBeLessThan(300));
    const page = (await b.get(`/api/sales/contacts/${contact.id}`).expect(200)).body;
    expect(page).toMatchObject({ contact: { name: "Sara" }, deals: [{ title: "Supply" }], money: { paid: 50, left: 150 } });
    expect(page.score.value).toBe(page.score.reasons.reduce((s: number, r: { points: number }) => s + r.points, 0));
    const theirs = (await member.get(`/api/sales/contacts/${contact.id}`).expect(200)).body;
    expect(theirs.money ?? null).toBeNull();
    expect((await b.get("/api/sales/follow-ups").expect(200)).body).toMatchObject({ contacts: [{ name: "Sara" }], late: [{ title: "Supply" }] });
    const stranger = (await h.signedIn("other@example.com")).b;
    await stranger.get(`/api/sales/contacts/${contact.id}`).expect(404);
    expect((await stranger.get("/api/sales/follow-ups").expect(200)).body.contacts).toEqual([]);
  });

  it("calls it today by the clock of the workspace", async () => {
    const { b, org } = await h.signedIn();
    // Fourteen hours ahead or eleven behind: at any moment one of them is not on the day of UTC.
    const timezone = new Date().getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Pacific/Pago_Pago";
    await h.db.business_settings.upsert({ where: { organization_id: org.id }, create: { organization_id: org.id, timezone }, update: { timezone } });
    const theirs = (add: number) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(Date.now() + add * 86_400_000));
    await add(b, "contacts", { name: "Now", follow_up_on: theirs(0) });
    await add(b, "contacts", { name: "Later", follow_up_on: theirs(1) });
    expect((await b.get("/api/sales/follow-ups").expect(200)).body.contacts).toMatchObject([{ name: "Now" }]);
    const { attention } = (await b.get("/api/operations").expect(200)).body;
    expect(attention.find((a: { key: string }) => a.key === "follow_ups")).toMatchObject({ count: 1 });
  });

  it("imports a contact list once and merges people who are here twice", async () => {
    const { b, org } = await h.signedIn();
    const csv = "الاسم,الهاتف,email\nسارة,0100 111 2222,sara@example.com\nOmar,0111,not-an-email\n,0122,x@example.com";
    const first = (await b.post("/api/sales/import", { csv }).expect(200)).body;
    expect(first.imported).toBeGreaterThanOrEqual(1);
    expect((await b.post("/api/sales/import", { csv }).expect(200)).body).toMatchObject({ imported: 0, repeated: first.imported });
    await b.post("/api/sales/import", { csv: "city\nCairo" }).expect(422);
    const sara = (await b.get("/api/records/contacts?q=sara@example.com").expect(200)).body.data[0];
    const twin = await add(b, "contacts", { name: "Sara M", email: "SARA@example.com", company: "Nile" });
    const deal = await add(b, "deals", { title: "Hers", contact_id: twin.id });
    expect((await b.get("/api/sales/duplicates").expect(200)).body.groups).toHaveLength(1);
    await b.post(`/api/sales/contacts/${sara.id}/merge`, { from: sara.id }).expect(422);
    await b.post(`/api/sales/contacts/${sara.id}/merge`, { from: twin.id }).expect(200);
    await b.post(`/api/sales/contacts/${sara.id}/merge`, { from: twin.id }).expect(404);
    expect((await b.get(`/api/records/deals/${deal.id}`).expect(200)).body.contact_id).toBe(sara.id);
    expect((await b.get(`/api/records/contacts/${sara.id}`).expect(200)).body.company).toBe("Nile");
    expect((await b.get("/api/sales/duplicates").expect(200)).body.groups).toHaveLength(0);
    expect(await h.db.crm_contacts.count({ where: { organization_id: org.id, email: { equals: "sara@example.com", mode: "insensitive" } } })).toBe(1);
  });

  it("takes payments in parts and never more than what is left", async () => {
    const { b } = await h.signedIn();
    const visitor = await h.browser();
    const invoice = await add(b, "invoices", { customer_name: "Nile", items: line(100), tax_rate: 0 });
    const pay = (amount: number, paid_on = day(0)) => b.post(`/api/finance/invoices/${invoice.id}/payments`, { amount, method: "cash", paid_on });
    expect((await pay(10)).status).toBe(422);
    await b.post(`/api/finance/invoices/${invoice.id}/share`).expect(422);
    await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "sent" }).expect(200);
    expect((await pay(100.01)).status).toBe(422);
    expect((await pay(0)).status).toBe(422);
    expect((await pay(10, day(3))).status).toBe(422);
    const both = await Promise.all([pay(60), pay(60)]);
    expect(both.map((r) => r.status < 300).sort()).toEqual([false, true]);
    await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "void" }).expect(422);
    expect((await b.get("/api/finance/summary").expect(200)).body.outstanding).toBe(40);
    const { slug } = (await b.post(`/api/finance/invoices/${invoice.id}/share`).expect(200)).body;
    expect((await b.post(`/api/finance/invoices/${invoice.id}/share`).expect(200)).body.slug).toBe(slug);
    expect((await visitor.get(`/api/public/invoice/${slug}`).expect(200)).body).toMatchObject({ paid_amount: 60, total: 100, status: "sent" });
    expect((await pay(40)).status).toBeLessThan(300);
    expect((await b.get(`/api/records/invoices/${invoice.id}`).expect(200)).body).toMatchObject({ status: "paid", paid_amount: 100 });
    const { payments } = (await b.get(`/api/finance/invoices/${invoice.id}/payments`).expect(200)).body;
    expect(payments).toHaveLength(2);
    await b.del(`/api/finance/invoices/${invoice.id}/payments/${payments[0].id}`).expect((r) => expect(r.status).toBeLessThan(300));
    await b.del(`/api/finance/invoices/${invoice.id}/payments/${payments[0].id}`).expect(404);
    expect((await b.get(`/api/records/invoices/${invoice.id}`).expect(200)).body.status).toBe("sent");
  });

  it("repeats invoices and expenses on their day, each date once", async () => {
    const { b, org } = await h.signedIn();
    expect(following(new Date("2026-01-31T00:00:00Z"), "month", 31).toISOString().slice(0, 10)).toBe("2026-02-28");
    expect(following(new Date("2026-02-28T00:00:00Z"), "month", 31).toISOString().slice(0, 10)).toBe("2026-03-31");
    await b.post("/api/records/recurring", { kind: "expense", title: "Rent", every: "month", next_on: day(0) }).expect(422);
    const rent = await add(b, "recurring", { kind: "expense", title: "Rent", category: "Rent", amount: 100, every: "week", next_on: day(0) });
    const plan = await add(b, "recurring", { kind: "invoice", title: "Plan", customer_name: "Nile", items: line(50), tax_rate: 0, every: "month", next_on: day(0), send: true });
    // The server was off for two weeks.
    await h.db.finance_recurring.update({ where: { id: rent.id }, data: { next_on: new Date(`${day(-14)}T00:00:00Z`) } });
    const billing = h.app.get(BillingService);
    await Promise.all([billing.runRecurring(), billing.runRecurring()]);
    await billing.runRecurring();
    expect(await h.db.finance_expenses.count({ where: { organization_id: org.id } })).toBe(3);
    expect((await b.get("/api/records/invoices").expect(200)).body).toMatchObject({ total: 1, data: [{ status: "sent", total: 50, recurring_id: plan.id }] });
    await b.patch(`/api/records/recurring/${rent.id}`, { active: false }).expect(200);
  });

  it("warns once when a category passes its budget, and reports the year", async () => {
    const { b, org, user } = await h.signedIn();
    await add(b, "budgets", { category: "Ads", amount: 100 });
    await b.post("/api/records/budgets", { category: "ads", amount: 5 }).expect(422);
    await add(b, "expenses", { category: "ads", amount: 130, spent_on: day(0) });
    const reminders = h.app.get(RemindersService);
    await reminders.run();
    await reminders.run();
    expect(await h.db.notifications.count({ where: { user_id: user.id, organization_id: org.id, type: "budget_over" } })).toBe(1);
    const contact = await add(b, "contacts", { name: "Nile" });
    const invoice = await add(b, "invoices", { contact_id: contact.id, items: line(300), tax_rate: 0, issued_on: day(0), due_on: day(0) });
    await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "sent" }).expect(200);
    await b.post(`/api/finance/invoices/${invoice.id}/payments`, { amount: 100, method: "bank", paid_on: day(0) }).expect((r) => expect(r.status).toBeLessThan(300));
    const report = (await b.get(`/api/finance/reports?year=${day(0).slice(0, 4)}`).expect(200)).body;
    expect(report).toMatchObject({ income: 100, expenses: 130, profit: -30, budgets: [{ spent: 130, percent: 130 }], debtors: [{ name: "Nile", value: 200 }] });
    expect((await b.get(`/api/finance/statement/${contact.id}`).expect(200)).body).toMatchObject({ balance: 200, lines: [{ billed: 300 }, { paid: 100 }] });
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    for (const url of ["/api/finance/reports", `/api/finance/statement/${contact.id}`, "/api/records/budgets", "/api/records/recurring", "/api/records/suppliers", "/api/records/purchases", "/api/stock/insights"]) await member.get(url).expect(403);
  });

  it("receives a purchase in parts, once each, with its cost", async () => {
    const { b, org } = await h.signedIn();
    const supplier = await add(b, "suppliers", { name: "Roaster" });
    const beans = await add(b, "products", { name: "Beans", price: 100, cost: 50, low_stock_at: 5, supplier_id: supplier.id });
    const lesson = await add(b, "products", { name: "Lesson", kind: "service", price: 1 });
    await b.post("/api/records/purchases", { items: [{ product_id: lesson.id, quantity: 1 }] }).expect(422);
    const purchase = await add(b, "purchases", { supplier_id: supplier.id, items: [{ product_id: beans.id, quantity: 6, cost: 40 }, { product_id: beans.id, quantity: 4, cost: 40 }] });
    expect(purchase).toMatchObject({ number: 1, total: 400, status: "draft", items: [{ quantity: 10 }] });
    const url = `/api/stock/purchases/${purchase.id}`;
    await b.post(`${url}/receive`, {}).expect(422);
    await b.post(`${url}/order`).expect(200);
    await b.post(`${url}/order`).expect(422);
    await b.del(`/api/records/purchases/${purchase.id}`).expect(422);
    await b.post(`${url}/receive`, { items: [{ product_id: beans.id, quantity: 11 }] }).expect(422);
    await b.post(`${url}/receive`, { items: [{ product_id: beans.id, quantity: 0 }] }).expect(422);
    expect((await b.post(`${url}/receive`, { items: [{ product_id: beans.id, quantity: 4 }] }).expect(200)).body.status).toBe("ordered");
    const rest = await Promise.all([1, 2].map(() => b.post(`${url}/receive`, {})));
    expect(rest.map((r) => r.status).sort()).toEqual([200, 422]);
    expect((await b.get("/api/stock").expect(200)).body.levels[0].quantity).toBe(10);
    expect((await b.get(`/api/records/products/${beans.id}`).expect(200)).body.cost).toBe(40);
    const spent = await h.db.finance_expenses.findMany({ where: { organization_id: org.id }, orderBy: { amount: "asc" } });
    expect(spent.map((e) => Number(e.amount))).toEqual([160, 240]);
  });

  it("moves between warehouses, counts the shelf and says what to buy", async () => {
    const { b } = await h.signedIn();
    const beans = await add(b, "products", { name: "Beans", price: 100, cost: 50, low_stock_at: 5 });
    const [shop, store] = [await add(b, "warehouses", { name: "Shop" }), await add(b, "warehouses", { name: "Store" })];
    await b.post("/api/stock/moves", { product_id: beans.id, warehouse_id: shop.id, quantity: 10, reason: "purchase" }).expect(201);
    const transfer = { product_id: beans.id, from: shop.id, to: store.id, quantity: 7 };
    await b.post("/api/stock/transfer", { ...transfer, to: shop.id }).expect(422);
    const twice = await Promise.all([1, 2].map(() => b.post("/api/stock/transfer", transfer)));
    expect(twice.map((r) => r.status).sort()).toEqual([200, 422]);
    expect((await b.post("/api/stock/count", { warehouse_id: store.id, counts: [{ product_id: beans.id, counted: 5 }] }).expect(200)).body).toEqual({ counted: 1, changed: 1, missing: 2, extra: 0 });
    await b.post("/api/stock/count", { warehouse_id: store.id, counts: [] }).expect(422);
    await b.post("/api/stock/count", { warehouse_id: "x", counts: [{ product_id: beans.id, counted: 5 }] }).expect((r) => expect([404, 422]).toContain(r.status));
    const order = await openOrder(b, [{ refId: beans.id, qty: 4 }], { warehouseId: store.id });
    await walk(b, order.id, "shipped");
    // It left the warehouse the order named, not the one with the most.
    expect(await h.db.stock_moves.findMany({ where: { order_id: order.id } })).toMatchObject([{ warehouse_id: store.id, quantity: -4, reason: "stock_out", balance_after: 4 }]);
    // 8 were left and 4 were sold: enough for a month and the level of 5.
    const insights = (await b.get("/api/stock/insights").expect(200)).body;
    expect(insights).toMatchObject({ stock_value: 200, reorder: [{ stock: 4, sold_month: 4, quantity: 5 }], best: [{ units: 4, revenue: 400, profit: 200 }] });
    expect((await b.post("/api/stock/reorder", { items: [{ product_id: beans.id, quantity: 5 }] }).expect(200)).body).toEqual({ purchases: 1 });
    expect((await b.get("/api/stock/insights").expect(200)).body.reorder).toEqual([]);
  });
});
