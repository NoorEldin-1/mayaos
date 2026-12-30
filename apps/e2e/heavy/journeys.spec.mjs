// Whole trips through several sections, each made three times: by an admin at a desk, and by a manager and by an agent on a phone in Arabic.
// What a role may not do is refused to it, and then the admin does it.
import { act, api, button, day, expect, field, go, job, PHONE, test, walk } from "./kit.mjs";

const RANK = { agent: 0, manager: 1, admin: 2 };
const ACCOUNT = { admin: "trip", manager: "trip-manager", agent: "trip-staff" };
const NAME = { admin: "Admin trip", manager: "Manager trip", agent: "Member trip" };
const run = (page, engine, action, input = {}) => api(page, "POST", `/api/app/${engine}/run`, { action, input });
const until = (what, more) => expect(what).toPass({ timeout: 60_000, intervals: [1000], ...more });

async function cast(open, who) {
  const page = await open(ACCOUNT[who], who === "admin" ? {} : { lang: "ar", ...PHONE });
  page.allowed.add(403);
  await go(page, "/time");
  const boss = who === "admin" ? page : await open("trip");
  if (boss !== page) await go(boss, "/time");
  const as = async (least, call) => {
    if (RANK[who] >= RANK[least]) return call(page);
    await expect(call(page)).rejects.toThrow(/403/);
    return call(boss);
  };
  return { page, boss, as };
}

/** The words stand on that page, and nothing sticks out at the side. */
async function seen(page, path, words) {
  await go(page, path);
  await expect(page.locator("main").getByText(words).filter({ visible: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(1);
}

/** A visitor has the page in front of them before they send anything. */
async function arrives(visitor, path) {
  await go(visitor, path);
  await expect(visitor.getByRole("heading").first()).toBeVisible();
}

let sent = 0;
/** A customer writes on WhatsApp. */
const writes = (from, name, body) => job("meta-webhook", {
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "tripline" }, contacts: [{ wa_id: from, profile: { name } }], messages: [{ id: `wamid.trip${Date.now()}${++sent}`, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body } }] } }] }],
});
const talk = async (page, name) => (await api(page, "GET", "/api/inbox/conversations")).conversations.find((c) => c.contact_name === name);
/** Waits until the customer was answered with these words, and the network took them. */
const answered = (page, name, words) => until(async () => {
  const c = await talk(page, name);
  expect(c, `conversation of ${name}`).toBeTruthy();
  const { messages } = await api(page, "GET", `/api/inbox/conversations/${c.id}/messages`);
  expect(messages.filter((m) => m.direction === "out" && m.status !== "failed").map((m) => m.body).join("\n")).toContain(words);
});

test("the workspace is made ready", async ({ open }) => {
  const page = await open("trip");
  await go(page, "/operations-hub");
  await run(page, "operations-hub", "save_settings", { settings: { is_enabled: true, auto_reply_enabled: true, auto_execute: true, chat_orders_enabled: true, reply_debounce_seconds: 0 }, i_understand_inbound_will_queue: true });
  expect((await api(page, "GET", "/api/operations/hub")).settings).toMatchObject({ is_enabled: true, chat_orders_enabled: true });
  await api(page, "PUT", "/api/business-settings", { review_enabled: true });
  await run(page, "catalog", "product.create", { input: { kind: "physical", name: "Trip mug", sku: "TRIP-1", price: 50, balance: 100 } });
});

for (const who of ["admin", "manager", "agent"]) {
  const phone = (n) => `20105550${RANK[who]}0${n}0`;

  test(`${who}: a message becomes an approved lead, an offer, an invoice and a customer`, async ({ open }) => {
    test.setTimeout(180_000);
    const { page, boss, as } = await cast(open, who);
    const name = `Yearly ${who}`;
    writes(phone(1), name, "I am interested in the yearly plan");
    let waiting;
    await until(async () => {
      const c = await talk(page, name);
      expect(c).toBeTruthy();
      waiting = (await api(page, "GET", "/api/operations/hub")).approvals.find((a) => a.conversation_id === c.id);
      expect(waiting).toMatchObject({ tag: "new_lead", reason: "criticality" });
    });
    await seen(page, "/operations-hub#approvals", name);
    const find = async () => (await run(page, "sales", "search_leads", { q: name })).leads;
    expect(await find()).toHaveLength(0);
    const decided = await as("manager", (p) => run(p, "operations-hub", "decide", { intake_id: waiting.id, decision: "approve", decision_token: `yes-${who}` }));
    expect(decided).toMatchObject({ status: "executed", actions: expect.arrayContaining([expect.objectContaining({ type: "create_lead", status: "executed" })]) });
    const [lead] = await find();
    expect(lead).toMatchObject({ name, status: "new" });
    await seen(page, "/sales#leads", name);

    const { deal_id, customer_id } = await run(page, "sales", "convert_lead", { lead_id: lead.lead_id, product: `Plan of ${name}`, value: 900 });
    const offer = await run(page, "sales", "generate_proposal", { deal_id, customer_id, product: "Yearly plan", needs: "Beans every week" });
    expect(offer.proposal_id).toBeTruthy();
    const bill = await run(page, "sales", "convert_proposal_to_invoice", { proposal_id: offer.proposal_id });
    // Pressed twice it is still one invoice.
    expect(await run(page, "sales", "convert_proposal_to_invoice", { proposal_id: offer.proposal_id })).toMatchObject({ invoice_id: bill.invoice_id, idempotent: true });
    await as("admin", (p) => api(p, "POST", `/api/finance/invoices/${bill.invoice_id}/status`, { status: "sent" }));
    const { total } = await api(boss, "GET", `/api/records/invoices/${bill.invoice_id}`);
    // Ten bags at ninety, and the tax.
    expect(Number(total)).toBe(1026);
    const paid = await as("admin", (p) => run(p, "finance", "record_payment", { invoice_id: bill.invoice_id, amount: Number(total), payment_method: "cash" }));
    expect(paid).toMatchObject({ invoice_status: "paid", remaining_balance: 0 });
    const customers = (await run(page, "sales", "list_customers", { q: name, lifecycle: "customer" })).items;
    expect(customers).toHaveLength(1);
    expect(await run(page, "sales", "get_deal_detail", { deal_id })).toMatchObject({ payment_status: "paid" });
    await seen(page, "/sales#contacts", name);
    await seen(boss, "/finance#invoices", name);
  });

  test(`${who}: an order from the chat is delivered, billed, paid and rated`, async ({ open }) => {
    test.setTimeout(180_000);
    const { page, boss, as } = await cast(open, who);
    const name = `Buyer ${who}`;
    const before = (await act(page, "order.list")).items.map((o) => o.id);
    writes(phone(2), name, "I want to buy 2 Trip mug");
    await answered(page, name, "Trip mug × 2");
    // So far it is only a draft in the conversation.
    expect((await act(page, "order.list")).items).toHaveLength(before.length);
    writes(phone(2), name, "yes, place it");
    let id;
    await until(async () => {
      id = (await act(page, "order.list")).items.find((o) => !before.includes(o.id))?.id;
      expect(id).toBeTruthy();
    });
    const { order } = await act(page, "order.get", { id });
    await answered(page, name, order.orderNumber);
    await seen(page, "/products#orders", order.orderNumber);
    await walk(page, id, "delivered");
    const { invoice } = await act(page, "order.createInvoice", { id, send: true });
    expect(invoice).toMatchObject({ status: "sent", total: 114 });
    await as("admin", (p) => run(p, "finance", "record_payment", { invoice_id: invoice.id, amount: 114, payment_method: "cash" }));
    const done = (await act(page, "order.get", { id })).order;
    expect(done).toMatchObject({ status: "delivered", paymentStatus: "paid" });
    await seen(page, `/products?order=${id}#orders`, order.orderNumber);

    const { slug } = await api(boss, "GET", "/api/business-settings");
    const visitor = await open(null, { ip: `10.47.${RANK[who]}.1`, ...PHONE });
    await arrives(visitor, `/review/${slug}`);
    await api(visitor, "POST", `/api/public/review/${slug}`, { name, rating: 5, message: `The mugs of ${who} came quickly` });
    await seen(page, "/reputation-intelligence#reviews", `The mugs of ${who} came quickly`);
  });

  test(`${who}: an angry complaint is escalated, answered, solved, badly rated and escalated again`, async ({ open }) => {
    test.setTimeout(180_000);
    const { page, as } = await cast(open, who);
    const name = `Upset ${who}`;
    writes(phone(3), name, "My order is ruined and I am furious");
    const ticket = async () => (await api(page, "GET", `/api/records/tickets?q=${encodeURIComponent(name)}`)).data[0];
    await until(async () => expect(await ticket()).toMatchObject({ status: "escalated", contact_name: name }));
    const { id, number } = await ticket();
    // The customer is told the real number.
    await answered(page, name, `#${number}`);
    await seen(page, "/support", name);
    page.allowed.add(422);
    await expect(run(page, "support", "send_reply", { ticket_id: id, message: "We send a new one today." })).rejects.toThrow(/requires_approval/);
    await run(page, "support", "send_reply", { ticket_id: id, message: "We send a new one today.", approved: true });
    await answered(page, name, "We send a new one today.");
    await as("manager", (p) => run(p, "support", "resolve_session", { ticket_id: id, satisfaction_score: 4, resolution_note: "Sent again" }));
    expect((await ticket()).status).toBe("solved");
    const { rate_slug } = await api(page, "POST", `/api/support/tickets/${id}/ask-rating`);
    const visitor = await open(null, { ip: `10.47.${RANK[who]}.2`, ...PHONE });
    await arrives(visitor, `/rate/${rate_slug}`);
    await api(visitor, "POST", `/api/public/rate/${rate_slug}`, { rating: 1, note: "Too late" });
    expect(await run(page, "support", "csat_followup", { ticket_id: id, satisfaction_score: 1 })).toEqual({ action: "escalated" });
    expect(await ticket()).toMatchObject({ status: "escalated", rating: 1, rating_note: "Too late" });
    await seen(page, `/support?ticket=${id}`, "We send a new one today.");
  });

  test(`${who}: a late invoice becomes a case, is reminded, promised, split, paid and closed`, async ({ open }) => {
    const { page, boss, as } = await cast(open, who);
    const name = `Debtor ${who}`;
    const contact = await api(page, "POST", "/api/records/contacts", { name, phone: `+${phone(4)}` });
    const { id: invoice_id } = await as("admin", (p) => run(p, "finance", "create_invoice", { customer_id: contact.id, items: [{ description: "Beans", quantity: 1, unit_price: 500 }], tax_rate: 0, invoice_date: day(-20), due_date: day(-6) }));
    await api(boss, "POST", `/api/finance/invoices/${invoice_id}/status`, { status: "sent" });
    await as("admin", (p) => run(p, "finance", "mark_overdue"));
    const all = await as("manager", (p) => api(p, "GET", "/api/collections/cases"));
    const found = all.cases.find((c) => c.invoice_id === invoice_id);
    expect(found).toMatchObject({ status: "pending", outstanding: 500, days_overdue: 6 });
    const case_id = found.id;
    const collect = (action, input = {}) => as("manager", (p) => run(p, "collections", action, { case_id, ...input }));
    if (who !== "agent") await seen(page, "/finance#collections", name);
    expect(await collect("risk_score")).toMatchObject({ risk_level: "high" });
    await collect("generate_reminder", { force: true });
    await collect("record_promise_to_pay", { promise_date: day(5), promise_amount: 500 });
    const plan = await collect("create_collection_plan", { count: 2, frequency: "weekly", first_due_date: day(5) });
    expect(plan.installments).toHaveLength(2);
    const pay = () => as("admin", (p) => run(p, "finance", "record_payment", { invoice_id, amount: 250, payment_method: "cash", plan_id: plan.plan_id }));
    expect(await pay()).toMatchObject({ remaining_balance: 250, plan_complete: false });
    expect(await pay()).toMatchObject({ invoice_status: "paid", plan_complete: true });
    const { cases } = await api(boss, "GET", "/api/collections/cases?status=all");
    expect(cases.find((c) => c.id === case_id)).toMatchObject({ status: "paid", outstanding: 0 });
    const { logs, promises } = await api(boss, "GET", `/api/collections/cases/${case_id}`);
    expect(promises).toMatchObject([{ status: "kept" }]);
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["ai_risk_score", "promise_recorded", "plan_created", "payment_received"]));
  });

  test(`${who}: a meeting becomes tasks, hours and a report`, async ({ open }) => {
    const { page, as } = await cast(open, who);
    const title = `Weekly of ${who}`;
    const { meeting } = await as("manager", (p) => run(p, "operations-hub", "schedule_meeting", { title, date: day(), start_time: "09:00", end_time: "10:00" }));
    const tasks = async () => (await api(page, "GET", "/api/records/tasks?q=Book%20the%20courier")).data;
    const before = (await tasks()).map((t) => t.id);
    const read = await as("manager", (p) => run(p, "operations-hub", "intake_meeting", { meeting_id: meeting, transcript: "We agreed to deliver on Sunday. Somebody books the courier." }));
    expect(read).toMatchObject({ status: "completed", decisions: ["Deliver on Sunday"] });
    expect(read.tasks_created).toHaveLength(1);
    const task = (await tasks()).find((t) => !before.includes(t.id));
    expect(task).toMatchObject({ meeting_id: meeting, status: "todo", priority: "high" });
    await seen(page, "/operations-hub#meetings", title);
    await seen(page, "/time#tasks", "Book the courier");
    expect(await run(page, "time", "log_time", { task_id: task.id, minutes: 90, category: "billable" })).toMatchObject({ minutes: 90, name: "Book the courier" });
    await api(page, "PATCH", `/api/records/tasks/${task.id}`, { status: "done" });
    const stats = await run(page, "time", "get_stats", { days: 7 });
    expect(JSON.stringify(stats.by_employee)).toContain(NAME[who]);
    expect(await as("admin", (p) => run(p, "time", "generate_time_report"))).toMatchObject({ status: "ok", report_id: expect.any(String) });
  });

  test(`${who}: a content plan is scheduled, published, measured and judged`, async ({ open }) => {
    test.setTimeout(180_000);
    const { page } = await cast(open, who);
    const market = (action, input) => run(page, "marketing", action, input);
    const { plan_id } = await market("generate_content_plan", { campaign_name: `Month of ${who}`, topic: "Why the first cup of the day matters", objective: "engagement", platforms: ["facebook"], frequency: "3x_week", duration: "1_week" });
    let posts;
    await until(async () => {
      const now = await market("get_plan", { plan_id });
      posts = now.posts;
      expect(now.plan.status).not.toBe("generating");
      expect(posts.map((p) => p.generated)).toEqual([true, true, true]);
    });
    expect(await market("schedule_plan", { plan_id })).toMatchObject({ scheduled: 3 });
    const [first] = posts;
    // Its hour comes now.
    await market("schedule_post", { post_id: first.id, scheduled_at: new Date(Date.now() - 1000).toISOString() });
    job("publish-due");
    let live;
    await until(async () => {
      live = (await market("get_plan", { plan_id })).posts.find((p) => p.id === first.id);
      expect(live.state).toBe("PUBLISHED");
    });
    expect(live.release_id).toMatch(/^trippage_/);
    expect(await market("sync_insights", { platform: "facebook", post_ids: [live.release_id] })).toMatchObject({ synced: 1, counts: { leading: 1 } });
    await seen(page, "/marketing#content", first.content.slice(0, 20));
  });

  test(`${who}: a paid order sets off a flow with two branches that meet again`, async ({ open }) => {
    test.setTimeout(180_000);
    const { page, boss, as } = await cast(open, who);
    const flow = `Paid ${who}`;
    const line = (source, target, sourceHandle) => ({ source, target, ...(sourceHandle ? { sourceHandle } : {}) });
    const step = (key, tool, inputs) => ({ key, type: "action", tool, inputs });
    const { flow_id } = await as("admin", (p) => run(p, "smart-automations", "create_flow", {
      name: flow, trigger_type: "event", trigger_config: { event: "order.paid" }, is_test_mode: false,
      graph: {
        nodes: [
          { key: "trigger", type: "trigger" }, { key: "split", type: "router" }, step("pack", "ops.create_task", { task_title: `Thank {{trigger.customer}} for {{trigger.order_number}}` }),
          step("lead", "sales.create_lead", { name: `Again ${who}`, phone: `+${phone(6)}` }), step("join", "ops.create_task", { task_title: `Call {{nodes.lead.lead_number}} of ${who}` }),
        ],
        edges: [line("trigger", "split"), line("split", "pack", "b1"), line("split", "lead", "b2"), line("pack", "join"), line("lead", "join")],
      },
    }));
    await run(boss, "smart-automations", "toggle_flow", { flow_id, enabled: true });
    const product = (await api(page, "GET", "/api/records/products?q=Trip%20mug")).data[0];
    const { order } = await act(page, "order.create", { customer: { name: `Payer ${who}`, phone: `+${phone(5)}` }, lines: [{ refType: "product", refId: product.id, qty: 1 }] });
    await act(page, "order.setPayment", { id: order.id, paymentStatus: "paid" });
    await until(async () => {
      const mine = (await api(boss, "GET", "/api/automations/runs")).runs.filter((r) => r.automation_id === flow_id);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ status: "success", error: null });
      expect(mine[0].log.map((l) => l.key).sort()).toEqual(["join", "lead", "pack"]);
    });
    await run(boss, "smart-automations", "toggle_flow", { flow_id, enabled: false });
    await seen(page, "/time#tasks", `Thank Payer ${who} for ${order.orderNumber}`);
    const [lead] = (await run(page, "sales", "search_leads", { q: `Again ${who}` })).leads;
    await seen(page, "/time#tasks", `Call ${lead.lead_number} of ${who}`);
  });

  test(`${who}: the agent works in three sections after one yes`, async ({ open }) => {
    const { page } = await cast(open, who);
    const [name, ar] = [`Week${who}`, who !== "admin"];
    await go(page, "/ai-agent");
    await field(page, ar ? "رسالتك" : "Your message").fill(`Start the week with ${name}`);
    await button(page, ar ? "إرسال" : "Send").click();
    const yes = button(page, ar ? "تنفيذ الخطة" : "Run the plan");
    await expect(yes).toBeVisible({ timeout: 30_000 });
    const made = async () => [
      (await run(page, "sales", "search_leads", { q: name })).leads.length, (await api(page, "GET", `/api/records/tasks?q=${name}`)).data.length, (await api(page, "GET", `/api/records/tickets?q=${name}`)).data.length,
    ];
    // Nothing happens before the yes.
    expect(await made()).toEqual([0, 0, 0]);
    await yes.click();
    await expect(page.getByRole("link", { name: ar ? "فتح القسم" : "Open the section" })).toHaveCount(3, { timeout: 30_000 });
    expect(await made()).toEqual([1, 1, 1]);
    await seen(page, "/sales#leads", name);
    await seen(page, "/support", name);
  });
}
