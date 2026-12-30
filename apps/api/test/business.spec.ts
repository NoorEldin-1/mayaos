import { AutomationsService } from "../src/business/automations.service";
import { RemindersService } from "../src/business/reminders.service";
import { costOf } from "../src/business/usage.service";
import { parseCsv, parseDay } from "../src/business/support";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { InboundService } from "../src/messaging/inbound.service";
import { act, done, refused, walk } from "./catalog-kit";
import { fake, Harness, startApp } from "./harness";

const answer = (content: object | string) => ({ model: "gpt-4o-mini-2024-07-18", usage: { prompt_tokens: 1000, completion_tokens: 500 }, choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] });
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe("Business sections", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApp();
  });
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
    return h.reset();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    delete process.env.OPENAI_API_KEY;
    await h.app.close();
  });
  type Browser = Awaited<ReturnType<Harness["signedIn"]>>["b"];
  const add = async (b: Browser, resource: string, data: object) => (await b.post(`/api/records/${resource}`, data).expect(201)).body;

  it("keeps workspaces and roles apart", async () => {
    const { b, org } = await h.signedIn();
    const { b: stranger } = await h.signedIn("other@example.com");
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const contact = await add(b, "contacts", { name: "Sara", email: "sara@example.com" });
    await stranger.get(`/api/records/contacts/${contact.id}`).expect(404);
    await stranger.patch(`/api/records/contacts/${contact.id}`, { name: "x" }).expect(404);
    await stranger.del(`/api/records/contacts/${contact.id}`).expect(404);
    expect((await stranger.get("/api/records/contacts").expect(200)).body.total).toBe(0);
    // Linking to a row of another workspace is refused too.
    await stranger.post("/api/records/deals", { title: "Deal", contact_id: contact.id }).expect(422);

    expect((await member.get("/api/records/contacts").expect(200)).body.total).toBe(1);
    for (const secret of ["employees", "invoices", "expenses", "documents", "candidates"]) await member.get(`/api/records/${secret}`).expect(403);
    for (const url of ["/api/finance/summary", "/api/usage", "/api/hr/leaves"]) await member.get(url).expect(403);
    await member.post("/api/records/products", { name: "Cup" }).expect(403);
    await b.get("/api/records/constructor").expect(404);
    await b.get("/api/records/users").expect(404);
  });

  it("follows deals to a forecast and takes contacts from the inbox", async () => {
    const { b, org } = await h.signedIn();
    const card = await h.app.get(IntegrationsService).create(org.id, "messenger", { name: "Page", provider_identifier: "p1", access_token: "t" });
    await h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel: "messenger", contact_id: "77", contact_name: "Omar" } });
    expect((await b.post("/api/sales/import-inbox").expect(200)).body).toEqual({ imported: 1 });
    expect((await b.post("/api/sales/import-inbox").expect(200)).body).toEqual({ imported: 0 });
    const deal = await add(b, "deals", { title: "Website", value: "1000", stage: "proposal", expected_close: day(5) });
    expect(deal.value).toBe(1000);
    expect((await b.get("/api/sales/summary").expect(200)).body).toMatchObject({ open: { count: 1, value: 1000, expected: 600, avg_win: 60, closing_soon: 1 }, forecast: [{ value: 600 }], win_rate: null });
    const won = (await b.patch(`/api/records/deals/${deal.id}`, { stage: "won" }).expect(200)).body;
    expect(won).toMatchObject({ value: 1000, stage: "won", closed_at: expect.any(String) });
    expect((await b.get("/api/sales/summary").expect(200)).body).toMatchObject({ won_this_month: 1000, win_rate: 100 });
  });

  it("moves stock with orders and never sells what is not there", async () => {
    const { b } = await h.signedIn();
    const cup = await add(b, "products", { name: "Cup", price: 12.5, low_stock_at: 2 });
    const contact = await add(b, "contacts", { name: "Sara" });
    await b.post("/api/stock/moves", { product_id: cup.id, quantity: 5, reason: "purchase" }).expect(201);
    await b.post("/api/stock/moves", { product_id: cup.id, quantity: -6, reason: "damage" }).expect(422);
    // Two people sell the last pieces at the same moment.
    const results = await Promise.all([1, 2].map(() => act(b, "order.create", { customerId: contact.id, lines: [{ refId: cup.id, qty: 4 }] })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    const { order } = results.find((r) => r.status === 200)!.body;
    expect(order).toMatchObject({ orderNumber: expect.stringMatching(/^SO-\d{4}-00001$/), total: 50, status: "new", customerName: "Sara" });
    const level = async () => (await b.get("/api/stock").expect(200)).body.levels[0].quantity;
    expect(await level()).toBe(5);
    // Orders have their own way to change; the general one is closed.
    await b.patch(`/api/records/orders/${order.id}`, { notes: "x" }).expect(405);
    await b.del(`/api/records/orders/${order.id}`).expect(405);
    await walk(b, order.id, "shipped");
    expect(await level()).toBe(1);
    expect(await h.db.notifications.count({ where: { type: "stock_low" } })).toBe(1);
    await done(b, "order.cancel", { id: order.id });
    await refused(b, "order.cancel", { id: order.id }, "order_cancelled");
    // What left does not come back by a word: it is received as a return.
    expect(await level()).toBe(1);
    // A service needs no stock, and one bill is enough however often it is asked for.
    const lesson = await add(b, "products", { name: "Lesson", kind: "service", price: 12.5 });
    for (const [customer, name] of [[{ customerId: contact.id }, "Sara"], [{ customer: { name: "Walk-in customer" } }, "Walk-in customer"]] as const) {
      const { order: sold } = await done(b, "order.create", { ...customer, lines: [{ refId: lesson.id, qty: 2 }] });
      const asked = await Promise.all([1, 2, 3].map(() => act(b, "order.createInvoice", { id: sold.id })));
      expect(asked.map((a) => a.status).sort()).toEqual([200, 422, 422]);
      const { invoice } = asked.find((a) => a.status === 200)!.body;
      expect((await b.get(`/api/records/invoices/${invoice.id}`).expect(200)).body).toMatchObject({ customer_name: name, total: 25, status: "draft" });
    }
  });

  it("bills, imports a bank file and matches the payment", async () => {
    const { b } = await h.signedIn();
    await b.put("/api/business-settings", { currency: "EGP", tax_rate: 14 }).expect(200);
    const invoice = await add(b, "invoices", { customer_name: "Nile Co", items: [{ description: "Design", quantity: 3, unit_price: 33.33 }], issued_on: day(-20), due_on: day(-5) });
    expect(invoice).toMatchObject({ number: 1, subtotal: 99.99, tax: 14, total: 113.99, currency: "EGP", status: "draft" });
    await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "paid" }).expect(422);
    await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "sent" }).expect(200);
    await b.patch(`/api/records/invoices/${invoice.id}`, { notes: "x" }).expect(422);
    await b.del(`/api/records/invoices/${invoice.id}`).expect(422);
    expect((await b.get("/api/finance/summary").expect(200)).body).toMatchObject({ outstanding: 113.99, overdue: { count: 1, value: 113.99 } });

    const csv = `Date,Description,Amount\n${day(-1)},"Transfer, Nile",113.99\n${day(-1)},Hosting,-20\n${day(-1)},Hosting,-20\nbad,line,x`;
    expect((await b.post("/api/finance/bank/import", { csv }).expect(200)).body).toEqual({ imported: 3, repeated: 0, skipped: 1 });
    expect((await b.post("/api/finance/bank/import", { csv }).expect(200)).body).toEqual({ imported: 0, repeated: 3, skipped: 1 });
    const { lines } = (await b.get("/api/finance/bank").expect(200)).body;
    const payment = lines.find((l: { amount: number }) => l.amount === 113.99);
    const cost = lines.find((l: { amount: number }) => l.amount === -20);
    expect(payment.suggestion).toMatchObject({ invoice_id: invoice.id });
    await b.post(`/api/finance/bank/${cost.id}/match`, { invoice_id: invoice.id }).expect(422);
    await b.post(`/api/finance/bank/${payment.id}/match`, { invoice_id: invoice.id }).expect(200);
    await b.post(`/api/finance/bank/${cost.id}/match`, { category: "Hosting" }).expect(200);
    expect((await b.get(`/api/records/invoices/${invoice.id}`).expect(200)).body.status).toBe("paid");
    const { months } = (await b.get("/api/finance/summary").expect(200)).body;
    expect(months.reduce((s: number, m: { profit: number }) => s + m.profit, 0)).toBeCloseTo(93.99);
    await b.post(`/api/finance/bank/${payment.id}/unmatch`).expect(200);
    expect((await b.get(`/api/records/invoices/${invoice.id}`).expect(200)).body.status).toBe("sent");
  });

  it("handles leave, shifts, payroll and hiring", async () => {
    const { b, org } = await h.signedIn();
    const { b: member, user } = await h.signedIn("member@example.com", "USER", org.id);
    await member.post("/api/hr/me/leaves", { kind: "annual", from_date: day(3), to_date: day(4) }).expect(404);
    const employee = await add(b, "employees", { name: "Mona", user_id: user.id, salary: 1000, leave_days: 3 });
    // Dates of one year only, so the balance does not depend on when this runs.
    const year = new Date().getUTCFullYear();
    // More than there is left is said, and left to whoever decides.
    const long = (await member.post("/api/hr/me/leaves", { kind: "annual", from_date: `${year}-05-01`, to_date: `${year}-05-04` }).expect(201)).body;
    expect(long).toMatchObject({ status: "pending", balance_warning: true });
    await b.post(`/api/hr/leaves/${long.id}/decide`, { status: "rejected", note: "Too long" }).expect(200);
    const leave = (await member.post("/api/hr/me/leaves", { kind: "annual", from_date: `${year}-06-01`, to_date: `${year}-06-02` }).expect(201)).body;
    expect(leave.balance_warning).toBe(false);
    await member.post(`/api/hr/leaves/${leave.id}/decide`, { status: "approved" }).expect(403);
    await b.post(`/api/hr/leaves/${leave.id}/decide`, { status: "approved" }).expect(200);
    await b.post(`/api/hr/leaves/${leave.id}/decide`, { status: "rejected" }).expect(422);
    expect((await member.get("/api/hr/me").expect(200)).body).toMatchObject({ used: 2, employee: { name: "Mona" } });
    expect((await member.get("/api/hr/me").expect(200)).body.employee.salary).toBeUndefined();

    const shift = { employee_id: employee.id, starts_at: `${year}-06-10T09:00:00Z`, ends_at: `${year}-06-10T17:00:00Z` };
    await add(b, "shifts", shift);
    await b.post("/api/records/shifts", { ...shift, starts_at: `${year}-06-10T16:00:00Z`, ends_at: `${year}-06-10T20:00:00Z` }).expect(422);
    await b.post("/api/records/shifts", { ...shift, starts_at: `${year}-06-02T09:00:00Z`, ends_at: `${year}-06-02T17:00:00Z` }).expect(422);
    expect((await member.get(`/api/time/shifts?from=${year}-06-08`).expect(200)).body).toMatchObject({ shifts: [{ employee_id: employee.id }], employees: [{ name: "Mona" }] });

    const month = day(0).slice(0, 7);
    expect((await b.post("/api/hr/payroll", { month }).expect(200)).body).toEqual({ amount: 1000, employees: 1, currency: "USD" });
    await b.post("/api/hr/payroll", { month }).expect(422);

    const job = await add(b, "jobs", { title: "Designer" });
    const candidate = await add(b, "candidates", { job_id: job.id, name: "Ali", resume: "Five years of design" });
    const calls = fake(() => answer({ score: 140, summary: "Good", strengths: ["design"], gaps: "none", questions: [] }));
    expect((await b.post(`/api/hr/candidates/${candidate.id}/screen`, {}).expect(200)).body).toMatchObject({ score: 100, assessment: { strengths: ["design"], gaps: [] } });
    expect(JSON.stringify(calls[0].body)).not.toContain("Ali");
    await b.post(`/api/hr/candidates/${candidate.id}/hire`).expect(200);
    await b.post(`/api/hr/candidates/${candidate.id}/hire`).expect(422);
  });

  it("opens for the first time from many requests at once", async () => {
    const { b, org } = await h.signedIn();
    const answers = await Promise.all(["business-settings", "sales/summary", "finance/summary", "operations", "business-settings", "sales/summary", "finance/summary", "usage"].map((path) => b.get(`/api/${path}`)));
    expect(answers.map((r) => r.status)).toEqual(answers.map(() => 200));
    expect(await h.db.business_settings.count({ where: { organization_id: org.id } })).toBe(1);
  });

  it("runs one timer per person and keeps hours private", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    await b.post("/api/time/start", { project: "A" }).expect(201);
    await b.post("/api/time/start", { project: "B" }).expect(201);
    expect(await h.db.time_entries.count({ where: { organization_id: org.id, ended_at: null } })).toBe(1);
    await b.post("/api/time/stop").expect(200);
    await member.post("/api/time/entries", { started_at: `${day(-1)}T09:00:00Z`, ended_at: `${day(-1)}T10:30:00Z`, project: "A" }).expect(201);
    expect((await member.get("/api/time/entries").expect(200)).body).toMatchObject({ entries: [{ minutes: 90 }], by_project: [{ name: "A", minutes: 90 }] });
    expect((await b.get("/api/time/entries").expect(200)).body.entries).toHaveLength(3);
  });

  it("reviews a contract and warns before it ends, once", async () => {
    const { b, user } = await h.signedIn();
    fake(() => answer({ summary: "ok", risks: [{ level: "extreme", clause: "4", problem: "p", suggestion: "s" }], missing: ["termination"] }));
    const doc = await add(b, "documents", { title: "Lease", content: "The tenant pays.", status: "active", ends_on: day(10) });
    expect((await b.post(`/api/legal/documents/${doc.id}/review`, {}).expect(200)).body).toMatchObject({ risks: [{ level: "medium" }], missing: ["termination"], dates: [] });
    expect((await b.patch(`/api/records/documents/${doc.id}`, { content: "Changed." }).expect(200)).body.review).toBeNull();
    const reminders = h.app.get(RemindersService);
    await reminders.run();
    await reminders.run();
    expect(await h.db.notifications.count({ where: { user_id: user.id, type: "contract_ending" } })).toBe(1);
  });

  it("takes tickets from the public help page and answers honestly", async () => {
    const { b, org } = await h.signedIn();
    const visitor = await h.browser();
    const { slug } = (await b.put("/api/business-settings", { help_enabled: true }).expect(200)).body;
    await add(b, "articles", { title: "Refunds", body: "Within 14 days" });
    await add(b, "articles", { title: "Secret plan", body: "internal", published: false });
    expect((await visitor.get(`/api/public/help/${slug}`).expect(200)).body.articles).toHaveLength(1);
    expect((await visitor.get(`/api/public/help/${slug}?q=secret`).expect(200)).body.articles).toHaveLength(0);
    const ticket = { name: "Sara", email: "sara@example.com", subject: "Where is my order", message: "Please check" };
    expect((await visitor.post(`/api/public/help/${slug}/tickets`, ticket).expect(201)).body).toEqual({ number: 1 });
    for (let i = 0; i < 4; i++) await visitor.post(`/api/public/help/${slug}/tickets`, ticket).expect(201);
    await visitor.post(`/api/public/help/${slug}/tickets`, ticket).expect(429);
    const row = (await b.get("/api/records/tickets?q=1").expect(200)).body.data.find((t: { number: number }) => t.number === 1);
    // No mail server and no conversation: the answer is kept, and nobody claims it was sent.
    expect((await b.post(`/api/support/tickets/${row.id}/reply`, { body: "On its way" }).expect(200)).body.delivered).toBe("none");
    expect((await b.get(`/api/support/tickets/${row.id}`).expect(200)).body).toMatchObject({ ticket: { status: "in_progress", first_reply_at: expect.any(String) }, messages: [{ author: "customer" }, { author: "team" }] });
    await b.patch(`/api/records/tickets/${row.id}`, { status: "solved" }).expect(200);
    expect((await b.get("/api/support/summary").expect(200)).body).toMatchObject({ open: 4, solved_30_days: 1 });
    await b.put("/api/business-settings", { help_enabled: false }).expect(200);
    await visitor.get(`/api/public/help/${slug}`).expect(404);
    expect(await h.db.support_tickets.count({ where: { organization_id: org.id } })).toBe(5);
  });

  it("talks to a caller, then opens a ticket and saves the lead", async () => {
    const { b, org } = await h.signedIn();
    const visitor = await h.browser();
    const { slug } = (await b.put("/api/business-settings", { call_enabled: true, call_transfer: "19000" }).expect(200)).body;
    fake(({ body }) => answer(body.messages[0].content.startsWith("Summarize") ? { summary: "Wants a person", wants: "help" } : { reply: "One moment.", action: "transfer", name: "Omar", phone: "0100" }));
    const call = (await visitor.post(`/api/public/call/${slug}/start`, { language: "en" }).expect(201)).body;
    await visitor.post(`/api/public/calls/${call.id}/say`, { token: "wrong", text: "hi" }).expect(404);
    expect((await visitor.post(`/api/public/calls/${call.id}/say`, { token: call.token, text: "Let me talk to someone" }).expect(200)).body).toEqual({ reply: "One moment.", action: "transfer", transfer_to: "19000" });
    await visitor.post(`/api/public/calls/${call.id}/say`, { token: call.token, text: "hello?" }).expect(422);
    const [saved] = (await b.get("/api/records/calls").expect(200)).body.data;
    expect(saved).toMatchObject({ status: "ended", outcome: "transfer", summary: "Wants a person", caller_name: "Omar" });
    expect(saved.token_hash).toBeUndefined();
    expect(await h.db.support_tickets.findFirst({ where: { organization_id: org.id } })).toMatchObject({ id: saved.ticket_id, priority: "high", channel: "call" });
    expect(await h.db.crm_contacts.findFirst({ where: { organization_id: org.id } })).toMatchObject({ id: saved.contact_id, phone: "0100", source: "call" });
    // Visitors' calls are paid by the workspace, so they count there.
    expect(await h.db.ai_usage.count({ where: { organization_id: org.id, feature: "calls" } })).toBe(2);
  });

  it("keeps talking when the model gives the caller's details without a sentence", async () => {
    const { b, org } = await h.signedIn();
    const { slug } = (await b.put("/api/business-settings", { call_enabled: true, currency: "EGP" }).expect(200)).body;
    const visitor = await h.browser();
    const replies: object[] = [{ name: "Omar", phone: "0100", reply: null }, {}, { reply: " " }, {}, { reply: "Beans cost 100." }];
    const asked = fake(() => answer(replies.shift() ?? {}));
    const call = (await visitor.post(`/api/public/call/${slug}/start`, { language: "ar" }).expect(201)).body;
    const say = async (text: string) => (await visitor.post(`/api/public/calls/${call.id}/say`, { token: call.token, text }).expect(200)).body.reply;
    expect(await say("I am Omar, 0100")).toContain("شكرًا");
    expect(asked).toHaveLength(1);
    expect(await say("hm")).toContain("عذرًا");
    expect(await say("How much?")).toBe("Beans cost 100.");
    expect(asked).toHaveLength(5);
    expect(asked[0].body.messages[1].content).toContain("جنيه مصري");
    expect(await h.db.calls.findFirst({ where: { organization_id: org.id } })).toMatchObject({ caller_name: "Omar", phone: "0100", status: "active" });
  });

  it("answers a customer by itself, once per message", async () => {
    const { b, org } = await h.signedIn();
    await h.app.get(IntegrationsService).create(org.id, "messenger", { name: "Page", provider_identifier: "p9", access_token: "t" });
    const steps = [{ type: "ai_text", prompt: "Answer {{text}}" }, { type: "reply", text: "Hi {{name}}: {{ai_text}}" }, { type: "contact" }, { type: "task", title: "Call {{name}}", due_days: 1 }];
    await b.post("/api/automations", { name: "Bad", trigger: "schedule", config: {}, steps }).expect(422);
    const automation = (await b.post("/api/automations", { name: "Answer", trigger: "message.received", config: { contains: "price, سعر" }, steps, active: true }).expect(201)).body;
    const sent: string[] = [];
    fake(({ path, body }) => {
      if (path.includes("openai")) return answer("It is 10");
      if (body?.message?.text) sent.push(body.message.text);
      return { message_id: `out-${sent.length}`, first_name: "Omar", last_name: "", name: "Omar" };
    });
    const inbound = h.app.get(InboundService);
    const message = (mid: string, text: string) => inbound.process({ object: "page", entry: [{ id: "p9", messaging: [{ sender: { id: "55" }, recipient: { id: "p9" }, timestamp: Date.now(), message: { mid, text } }] }] });
    await message("m1", "good morning");
    await message("m2", "what is the PRICE?");
    await message("m2", "what is the PRICE?");
    const runs = await h.db.automation_runs.findMany({ where: { automation_id: automation.id } });
    expect(runs).toHaveLength(1);
    const service = h.app.get(AutomationsService);
    await Promise.all([service.execute(runs[0].id), service.execute(runs[0].id)]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("It is 10");
    expect((await b.get("/api/automations/runs").expect(200)).body.runs[0]).toMatchObject({ status: "done", log: [{ ok: true }, { ok: true }, { ok: true }, { ok: true }] });
    expect(await h.db.crm_contacts.count({ where: { organization_id: org.id } })).toBe(1);
    expect(await h.db.work_tasks.count({ where: { organization_id: org.id } })).toBe(1);
  });

  it("starts planned automations at the workspace's own hour, once", async () => {
    const { b, org } = await h.signedIn();
    await b.put("/api/business-settings", { timezone: "Asia/Riyadh" }).expect(200);
    await b.put("/api/business-settings", { timezone: "Mars/Base" }).expect(422);
    await b.post("/api/automations", { name: "Morning", trigger: "schedule", config: { hour: 9 }, steps: [{ type: "notify", text: "Hello" }], active: true }).expect(201);
    const service = h.app.get(AutomationsService);
    const count = () => h.db.automation_runs.count({ where: { organization_id: org.id } });
    await service.tick(new Date("2026-06-01T09:00:10Z"));
    expect(await count()).toBe(0);
    await service.tick(new Date("2026-06-01T06:00:10Z"));
    await service.tick(new Date("2026-06-01T06:00:20Z"));
    expect(await count()).toBe(1);
  });

  it("sees a crisis in the reviews", async () => {
    const { b, user } = await h.signedIn();
    const csv = `date,author,rating,text\n${[1, 2, 3].map((i) => `${day(-1)},P${i},1,Very slow delivery ${i}`).join("\n")}\n${day(-1)},Q,5,Great`;
    expect((await b.post("/api/reputation/import", { csv, source: "google" }).expect(200)).body).toEqual({ imported: 4 });
    expect((await b.post("/api/reputation/import", { csv, source: "google" }).expect(200)).body).toEqual({ imported: 0 });
    fake(() => answer({ items: [{ i: 0, sentiment: "furious", topic: "delivery" }] }));
    expect((await b.post("/api/reputation/refresh").expect(200)).body).toEqual({ collected: 0, analyzed: 4 });
    expect((await b.get("/api/reputation/summary").expect(200)).body).toMatchObject({ average: 2, crisis: true, moods: { negative: 3, positive: 1 }, unanswered: 3 });
    expect(await h.db.notifications.count({ where: { user_id: user.id, type: "reputation_crisis" } })).toBe(1);
  });

  it("checks a website and scores it for Google", async () => {
    const { b } = await h.signedIn();
    await b.post("/api/website/audit", { url: "http://127.0.0.1" }).expect(422);
    const html = `<html><head><title>Nile Coffee in Cairo</title><meta content="Fresh coffee roasted every morning in the heart of Cairo since 1990." name="description"><meta name="viewport" content="width=device-width"></head><body><h1>Nile</h1><a href="tel:+20100">Call</a><img src="a.png">${"coffee ".repeat(150)}</body></html>`;
    jest.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("openai")) return new Response(JSON.stringify(answer({ business: "Coffee shop", improvements: ["Add a map"] })));
      return url.endsWith("/robots.txt") ? new Response("User-agent: *") : url.endsWith("/sitemap.xml") ? new Response("no", { status: 404 }) : new Response(html);
    });
    await b.put("/api/google/checklist", { claimed: true, hours: true }).expect(200);
    const score = (await b.post("/api/google/score", { url: "example.com", language: "en" }).expect(200)).body;
    expect(score.parts).toMatchObject({ reviews: { score: 0, average: null }, profile: { score: 22 } });
    expect(score.parts.failed).toEqual(expect.arrayContaining(["sitemap", "alt", "map"]));
    expect(score.parts.failed).not.toEqual(expect.arrayContaining(["title"]));
    expect(score.parts.failed).not.toContain("description");
    expect((await b.get("/api/website/audits").expect(200)).body.audits[0]).toMatchObject({ profile: { business: "Coffee shop" } });
  });

  it("publishes a page whose form brings leads", async () => {
    const { b, org } = await h.signedIn();
    const visitor = await h.browser();
    fake(() => answer({ title: "Nile Coffee", tagline: "Fresh", cta: "Write to us", sections: [{ heading: "Beans", body: "Roasted daily", items: ["Arabica"] }] }));
    const page = (await b.post("/api/website/pages", { brief: "A coffee shop in Cairo", language: "en" }).expect(201)).body;
    await visitor.get(`/api/public/site/${page.slug}`).expect(404);
    await b.patch(`/api/records/pages/${page.id}`, { published: true }).expect(200);
    expect((await visitor.get(`/api/public/site/${page.slug}`).expect(200)).body).toMatchObject({ title: "Nile Coffee", content: { form: true } });
    await visitor.post(`/api/public/site/${page.slug}/leads`, { name: "Sara" }).expect(422);
    await visitor.post(`/api/public/site/${page.slug}/leads`, { name: "Sara", phone: "0100" }).expect(201);
    expect(await h.db.crm_contacts.findFirst({ where: { organization_id: org.id } })).toMatchObject({ name: "Sara", source: "website" });
  });

  it("lets the agent propose, and changes nothing before a yes", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const tool = (name: string, args: object) => ({ model: "gpt-4o-mini", choices: [{ message: { content: null, tool_calls: [{ id: "1", type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
    const script = (...replies: object[]) => fake(() => replies.shift() ?? answer("Confirm please"));
    script(tool("propose_action", { action: "create", resource: "tasks", data: { title: "Call Sara" } }));
    const thread = (await b.post("/api/agent/threads", { message: "Remind me to call Sara" }).expect(201)).body;
    expect(thread.pending).toHaveLength(1);
    expect(await h.db.work_tasks.count({ where: { organization_id: org.id } })).toBe(0);
    await member.post(`/api/agent/threads/${thread.id}/decide`, { accept: true }).expect(404);
    expect((await b.post(`/api/agent/threads/${thread.id}/decide`, { accept: true }).expect(200)).body.messages.at(-1).content).toContain("Call Sara");
    await b.post(`/api/agent/threads/${thread.id}/decide`, { accept: true }).expect(422);
    expect(await h.db.work_tasks.count({ where: { organization_id: org.id } })).toBe(1);

    jest.restoreAllMocks();
    const calls = script(tool("find_records", { resource: "employees" }), tool("propose_action", { action: "create", resource: "invoices", data: {} }));
    expect((await member.post("/api/agent/threads", { message: "Show salaries" }).expect(201)).body.pending).toEqual([]);
    expect(JSON.stringify(calls.at(-1)!.body.messages)).toContain("Insufficient permissions.");
  });

  it("counts AI use and stops at the limit", async () => {
    const { b, org } = await h.signedIn();
    const calls = fake(() => answer({ posts: ["one"] }));
    await b.put("/api/business-settings", { ai_monthly_limit: 1 }).expect(200);
    await b.post("/api/ai/generate-posts", { topic: "coffee" }).expect(200);
    await b.post("/api/ai/generate-posts", { topic: "coffee" }).expect(429);
    expect(calls).toHaveLength(1);
    expect((await b.get("/api/usage").expect(200)).body).toMatchObject({ calls: 1, tokens: 1500, cost: 0.00045, month_calls: 1, monthly_limit: 1, by_feature: [{ name: "content", calls: 1 }] });
    expect(costOf({ model: "unknown-model", input: 5 })).toBeNull();
    expect((await b.get("/api/operations").expect(200)).body).toMatchObject({ attention: expect.any(Array), activity: expect.any(Array), worker_online: false });
    expect(org.id).toBeTruthy();
  });

  it("reads CSV files and dates as people write them", () => {
    expect(parseCsv('a;b\n"x; ""y""";2\n\n')).toEqual([["a", "b"], ['x; "y"', "2"]]);
    expect(parseDay("05/12/2026")?.toISOString().slice(0, 10)).toBe("2026-12-05");
    expect(parseDay("nonsense")).toBeNull();
  });
});
