// Every field of every section gets every kind of wrong value. The answer may be "no", but never a failure of the server.
import { api, day, expect, go, test } from "./kit.mjs";

const REFUSALS = [400, 403, 404, 405, 409, 413, 422, 429];

/** Sends all requests, ten at a time, and returns those that made the server fail or gave no answer. */
const storm = (page, requests) =>
  page.evaluate(async (list) => {
    const token = decodeURIComponent(/(?:^|; )XSRF-TOKEN=([^;]*)/.exec(document.cookie)?.[1] ?? "");
    const failures = [];
    const seen = {};
    const next = async () => {
      for (let r = list.pop(); r; r = list.pop()) {
        const [method, path, body] = r;
        // JSON that JSON.stringify cannot write is given as text.
        const text = typeof body === "string" ? body : JSON.stringify(body);
        const res = await fetch(path, { method, headers: { "Content-Type": "application/json", Accept: "application/json", "X-XSRF-TOKEN": token }, body: method === "GET" ? undefined : text }).catch((e) => ({ status: String(e) }));
        seen[res.status] = (seen[res.status] ?? 0) + 1;
        if (!(res.status < 500)) failures.push(`${res.status} ${method} ${path.slice(0, 120)} ${(text ?? "").slice(0, 160)}`);
      }
    };
    await Promise.all(Array.from({ length: 10 }, next));
    return { failures: [...new Set(failures)], seen };
  }, requests);

const NASTY = [
  null, "", "   ", "\u0000", "a\u0000b", "\ud83d", "x\udc00", "😀".repeat(200), "x".repeat(70_000), "-1", -1, 0, 0.1, 1e15, 1e308, "1e3", "abc", "0x1F", "١٢٣", true, [], {}, [null], [[]], { $gt: "" }, { length: 5 },
  "0001-01-01", "9999-12-31", "2026-02-30", "2026-13-45T99:99", "+275760-09-13T00:00:00Z", "'; DROP TABLE users; --", "<script>alert(1)</script>", "../../etc/passwd", "__proto__", "javascript:alert(1)",
];

test("records: every field, every wrong value", async ({ open }) => {
  test.setTimeout(240_000);
  const page = await open("fuzz");
  for (const s of REFUSALS) page.allowed.add(s);
  await go(page, "/sales");
  const make = (name, body) => api(page, "POST", `/api/records/${name}`, body);
  const contact = await make("contacts", { name: "Base" });
  const deal = await make("deals", { title: "Base", contact_id: contact.id });
  const job = await make("jobs", { title: "Base" });
  const person = await make("employees", { name: "Base" });
  const product = await make("products", { name: "Base", price: 5 });
  const warehouse = await make("warehouses", { name: "Base" });
  const supplier = await make("suppliers", { name: "Base" });
  const project = await make("projects", { name: "Base" });
  const task = await make("tasks", { title: "Base" });
  const document = await make("documents", { title: "Base", content: "x" });
  const BASE = {
    contacts: { name: "x", company: "x", email: "x@example.com", phone: "1", status: "lead", source: "x", notes: "x", follow_up_on: day() },
    deals: { title: "x", contact_id: contact.id, value: 1, stage: "new", expected_close: day(1), owner_id: null, notes: "x", lost_reason: "price" },
    activities: { contact_id: contact.id, deal_id: deal.id, kind: "note", content: "x" },
    tasks: { title: "x", notes: "x", due_at: `${day(1)}T10:00:00Z`, assignee_id: null, employee_id: person.id, status: "todo", priority: "low", project_id: project.id, repeat: "week", checklist: [{ title: "x", done: false }] },
    projects: { name: "x", contact_id: contact.id, budget_hours: 5, rate: 5, status: "active", notes: "x" },
    papers: { employee_id: person.id, title: "x", number: "x", url: "https://example.com", expires_on: day(5) },
    appraisals: { employee_id: person.id, period: "x", scores: { quality: 5 }, good: "x", improve: "x", goals: "x", shared: true },
    macros: { title: "x", body: "x" },
    appointments: { name: "x", phone: "1", email: "x@example.com", topic: "x", starts_at: "2027-01-01T08:00:00Z", ends_at: "2027-01-01T09:00:00Z", status: "cancelled", notes: "x", contact_id: contact.id },
    competitors: { name: "x", website: "https://example.com", rating: 4, reviews: 5 },
    templates: { title: "x", kind: "nda", content: "x" },
    obligations: { document_id: document.id, title: "x", due_on: day(5), done: false },
    shifts: { employee_id: person.id, starts_at: "2027-01-01T08:00:00Z", ends_at: "2027-01-01T09:00:00Z", note: "x" },
    employees: { name: "x", email: "x@example.com", phone: "1", job_title: "x", department: "x", start_date: day(), salary: 1, status: "active", user_id: null, leave_days: 5, employee_role: "lead", external_id: null, onboarding: [{ title: "x", done: true }] },
    referrals: { company: "x", contact: "x", type: "partner", status: "new", referred_by: "x", reward: 5, note: "x" },
    jobs: { title: "x", department: "x", description: "x", status: "open", published: true },
    candidates: { job_id: job.id, name: "x", email: "x@example.com", phone: "1", resume: "x", link: "https://example.com", stage: "applied" },
    products: { name: "x", sku: "x", kind: "physical", price: 1, cost: 1, low_stock_at: 1, description: "x", active: true },
    warehouses: { name: "x", location: "x" },
    invoices: { contact_id: contact.id, customer_name: "x", items: [{ description: "x", quantity: 1, unit_price: 1, discount: 0 }], tax_rate: 14, region: null, tax_inclusive: false, discount_type: "flat", discount_value: 0, currency: "EGP", reference_number: "x", payment_terms: "x", issued_on: day(), due_on: day(5), notes: "x" },
    tax_rates: { region: "x", rate: 5, label: "x" },
    expenses: { spent_on: day(), category: "x", vendor: "x", amount: 1, payment_method: "cash", recurring: false, attachment_url: "https://example.com", notes: "x" },
    quotes: { title: "x", contact_id: contact.id, deal_id: deal.id, customer_name: "x", items: [{ description: "x", quantity: 1, unit_price: 1 }], tax_rate: 14, valid_until: day(5), notes: "x" },
    recurring: { kind: "invoice", title: "x", contact_id: contact.id, customer_name: "x", items: [{ description: "x", quantity: 1, unit_price: 1 }], tax_rate: 14, category: "x", vendor: "x", amount: 1, every: "month", next_on: day(3), ends_on: day(90), send: true, active: true },
    budgets: { category: "Base", amount: 5 },
    suppliers: { name: "x", contact_person: "x", email: "x@example.com", phone: "1", notes: "x" },
    purchases: { supplier_id: supplier.id, warehouse_id: warehouse.id, items: [{ product_id: product.id, quantity: 1, cost: 1 }], expected_on: day(5), notes: "x" },
    documents: { title: "x", kind: "nda", party: "x", content: "x", status: "draft", starts_on: day(), ends_on: day(5), value: 1 },
    articles: { title: "x", body: "x", published: true },
    campaigns: { name: "x", goal: "sales", target: 5, status: "active", budget: 5, starts_on: day(), ends_on: day(5), landing_url: "https://example.com", notes: "x" },
    emails: { name: "x", subject: "x", preview: "x", body: "x", language: "en", campaign_id: null, audience: { status: ["lead"], source: [], campaign_id: null } },
    reviews: { source: "google", author: "x", rating: 5, content: "x", posted_at: day(), url: "https://example.com", reply: "x", replied: false },
  };
  const requests = NASTY.flatMap((value) => [["POST", "/api/records/comments", { task_id: task.id, body: value }], ["POST", "/api/records/comments", { task_id: value, body: "x" }], ["POST", "/api/records/tasks", { title: "x", checklist: [{ title: value, done: value }] }], ["POST", "/api/records/appraisals", { employee_id: person.id, period: "x", scores: { quality: value } }]]);
  for (const [name, base] of Object.entries(BASE)) {
    // Shifts of one person may not overlap, so this one stands apart.
    const { id } = await make(name, name === "shifts" ? { ...base, starts_at: "2027-02-01T08:00:00Z", ends_at: "2027-02-01T09:00:00Z" } : base);
    for (const field of Object.keys(base)) {
      for (const value of NASTY) requests.push(["POST", `/api/records/${name}`, { ...base, [field]: value }], ["PATCH", `/api/records/${name}/${id}`, { [field]: value }]);
      const { [field]: _, ...without } = base;
      requests.push(["POST", `/api/records/${name}`, without]);
    }
    for (const line of ["items"].filter((k) => base[k])) {
      for (const key of Object.keys(base[line][0])) for (const value of NASTY) requests.push(["POST", `/api/records/${name}`, { ...base, [line]: [{ ...base[line][0], [key]: value }] }]);
    }
    for (const body of ["", "{", "null", "[]", "[1]", '"text"', "1", '{"__proto__":{"name":"x"}}', JSON.stringify({ ...base, id, organization_id: "other", created_at: "x" })]) requests.push(["POST", `/api/records/${name}`, body], ["PATCH", `/api/records/${name}/${id}`, body]);
  }
  const { failures, seen } = await storm(page, requests);
  console.log(`${requests.length} requests`, seen);
  expect(failures).toEqual([]);

  // What was accepted must not have spoiled any page that reads it.
  const reads = ["/api/marketing/overview", "/api/marketing/compose", "/api/marketing/planning", "/api/marketing/content", "/api/marketing/campaigns", "/api/marketing/ads", "/api/marketing/email/status", "/api/operations", "/api/sales/summary", "/api/finance/summary", "/api/finance/bank", "/api/finance/reports", "/api/finance/ledger", "/api/collections/cases?status=all", "/api/sales/follow-ups", "/api/sales/performance", "/api/sales/duplicates", `/api/sales/contacts/${contact.id}`, "/api/stock/insights", "/api/stock", "/api/stock/moves", "/api/time/entries", `/api/time/shifts?from=${day()}`, "/api/hr/leaves", "/api/hr/me", "/api/hr/attendance", "/api/hr/payslips", "/api/time/projects", "/api/support/team", "/api/calls/insights", "/api/website/monitors", "/api/google/score", "/api/operations/week", "/api/operations/goals", "/api/operations/waiting/tasks_late", "/api/usage/rows", "/api/agent/memos", "/api/agent/brief", "/api/support/gaps", `/api/legal/documents/${document.id}/more`, "/api/support/summary", "/api/support/dashboard", "/api/support/settings", "/api/reputation/summary", "/api/usage", "/api/automations", "/api/agent/threads", "/api/command-center", "/api/business-intel/dashboard"];
  const after = await storm(page, [...reads, ...Object.keys(BASE).map((n) => `/api/records/${n}?all=1`)].map((p) => ["GET", p]));
  expect(after.failures).toEqual([]);
  for (const place of ["/marketing#compose", "/marketing#strategy", "/marketing#campaigns", "/marketing#ads", "/marketing#email", "/marketing#content", "/marketing#timeline", "/marketing#analytics", "/marketing#overview", "/marketing#notifications", "/sales", "/sales#contacts", "/sales#forecast", "/sales#follow-up", "/sales#quotes", "/sales#performance", "/finance#recurring", "/finance#budgets", "/finance#reports", "/finance#ledger", "/finance#collections", "/finance#settings", "/products#purchases", "/products#insights", "/finance", "/finance#invoices", "/finance#expenses", "/products", "/products#stock", "/products#orders", "/warehouse", "/warehouse#items", "/hr", "/hr#hiring", "/time#tasks", "/time#shifts", "/time#projects", "/time#timesheet", "/hr#attendance", "/hr#payslips", "/hr#papers", "/hr#reviews", "/support#macros", "/call-center#appointments", "/call-center#insights", "/call-center#setup", "/google-scoring#competitors", "/google-scoring#tools", "/reputation-intelligence#ask", "/website#watch", "/operations-hub#goals", "/operations-hub#week", "/ai-agent", "/usage", "/support#team", "/legal-advisor#templates", "/legal-advisor#dates", "/legal-advisor", "/support#articles", "/reputation-intelligence", "/reputation-intelligence#reviews", "/operations-hub", "/command-center"]) {
    await go(page, place);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0);
  }
});

test("lists: wrong pages, searches, filters and ids", async ({ open }) => {
  const page = await open("fuzz");
  for (const s of REFUSALS) page.allowed.add(s);
  await go(page, "/sales");
  const names = ["contacts", "deals", "tasks", "orders", "invoices", "tickets", "calls", "pages", "reviews"];
  const queries = [
    "page=-1", "page=0", "page=abc", "page=1e99", "page=99999999999999999999999", "page=1&page=2", "page[]=1", "page[a]=1", "all=", "all=0", "q=%25", "q=_", "q=%5C", "q=%5C%5C%25", "q='", "q=%00", "q=a%00b", "q=%F0%9F", "q=%E0%A4%A",
    `q=${"x".repeat(5000)}`, "q[]=a", "q[contains]=a", "status=%00", "status=nothing", "status[]=lead", "status[not]=lead", "stage[in][]=new", "contact_id=1", "active=true", "active=maybe", "published=x", "replied=x", "organization_id=x", "__proto__[x]=1",
  ];
  const ids = ["%00", "x", "..%2F..", "%F0%9F", "%E0%A4%A", "null", "1'--", "x".repeat(3000)];
  const requests = names.flatMap((n) => [...queries.map((q) => ["GET", `/api/records/${n}?${q}`]), ...ids.flatMap((id) => [["GET", `/api/records/${n}/${id}`], ["PATCH", `/api/records/${n}/${id}`, {}], ["DELETE", `/api/records/${n}/${id}`, {}]])]);
  for (const n of ["__proto__", "constructor", "users", "%00", "toString"]) requests.push(["GET", `/api/records/${n}`], ["POST", `/api/records/${n}`, { name: "x" }]);
  for (const v of ["", "abc", "0026-01-01", "9999-12-31", "2026-02-30", "%00"]) requests.push(["GET", `/api/time/entries?from=${v}&to=${v}`], ["GET", `/api/time/entries?from[]=${v}`], ["GET", `/api/time/shifts?from=${v}`], ["GET", `/api/time/shifts?from[]=${v}`]);
  for (const v of ["", "abc", "2026-02-30", "9999-12-31", "%00"]) requests.push(["GET", `/api/marketing/overview?days=${v}`], ["GET", `/api/marketing/overview?days[]=${v}`]);
  for (const q of queries) requests.push(["GET", `/api/marketing/content?${q}`]);
  for (const id of ids) requests.push(["GET", `/go/${id}`], ["GET", `/e/${id}/0`], ["GET", `/api/marketing/shared/${id}`], ["GET", `/api/public/email/${id}`], ["GET", `/api/marketing/campaigns/${id}`], ["GET", `/api/marketing/email/${id}`]);
  for (const v of ["-1", "abc", "1e9", "99999999999999999999", "%00"]) requests.push(["GET", `/api/usage?days=${v}`], ["GET", `/api/usage?days[]=${v}`]);
  const { failures, seen } = await storm(page, requests);
  console.log(`${requests.length} requests`, seen);
  expect(failures).toEqual([]);
});

test("actions: every button's request with wrong data", async ({ open }) => {
  test.setTimeout(300_000);
  const page = await open("fuzz");
  for (const s of REFUSALS) page.allowed.add(s);
  await go(page, "/sales");
  const make = (name, body) => api(page, "POST", `/api/records/${name}`, body);
  const person = await make("employees", { name: "Target" });
  const product = await make("products", { name: "Target" });
  const invoice = await make("invoices", { customer_name: "Target", items: [{ description: "x", quantity: 1, unit_price: 1 }] });
  const ticket = await api(page, "POST", "/api/support/tickets", { subject: "Target" });
  await api(page, "POST", "/api/finance/bank/import", { csv: `date,text,amount\n${day()},TARGET,-5` });
  const line = (await api(page, "GET", "/api/finance/bank")).lines[0];
  const sent = await make("invoices", { customer_name: "Target", items: [{ description: "x", quantity: 1, unit_price: 1e9 }] });
  await api(page, "POST", `/api/finance/invoices/${sent.id}/status`, { status: "sent" });
  const [here, there] = [await make("warehouses", { name: "Here" }), await make("warehouses", { name: "There" })];
  const purchase = await make("purchases", { items: [{ product_id: product.id, quantity: 1e6, cost: 1 }] });
  await api(page, "POST", `/api/stock/purchases/${purchase.id}/order`);
  const [one, two] = [await make("contacts", { name: "One" }), await make("contacts", { name: "Two" })];
  const employee = await make("employees", { name: "Paid", salary: 100 });
  await api(page, "POST", "/api/hr/payslips/prepare", { month: "2026-10" });
  const slip = (await api(page, "GET", "/api/hr/payslips?month=2026-10")).payslips.find((p) => p.employee_id === employee.id);
  const project = await make("projects", { name: "Target", rate: 5 });
  const paper = await make("documents", { title: "Target", content: "x" });
  const other = await api(page, "POST", "/api/support/tickets", { subject: "Other" });
  const step = { type: "notify", text: "x" };
  const campaign = await make("campaigns", { name: "Target" });
  const email = await make("emails", { name: "x", subject: "x", body: "x" });
  const report = await api(page, "POST", "/api/marketing/reports", { from: day(-6), to: day() });
  const chat = (await api(page, "GET", "/api/inbox/conversations")).conversations[0];
  const ACTIONS = [
    ["POST", "/api/stock/moves", { product_id: product.id, warehouse_id: null, quantity: 1, reason: "purchase", note: "x" }],
    ["POST", "/api/time/start", { description: "x", project: "x", billable: true }],
    ["POST", "/api/time/entries", { description: "x", project: "x", billable: true, started_at: `${day()}T08:00:00Z`, ended_at: `${day()}T09:00:00Z` }],
    ["POST", "/api/hr/leaves", { employee_id: person.id, kind: "sick", from_date: day(30), to_date: day(31), reason: "x" }],
    ["POST", "/api/hr/me/leaves", { kind: "sick", from_date: day(30), to_date: day(31), reason: "x" }],
    ["POST", "/api/hr/employees", { name: "x", email: "x@example.com", grant_access: false, access_role: "agent" }],
    ["POST", `/api/hr/employees/${person.id}/access`, { access_role: "agent" }],
    ["POST", "/api/hr/payroll", { month: "2026-11" }],
    ["POST", "/api/hr/attendance", { employee_id: person.id, in_at: `${day(-1)}T08:00:00Z`, out_at: `${day(-1)}T09:00:00Z` }],
    ["POST", "/api/hr/payslips/prepare", { month: "2026-09" }],
    ["PATCH", `/api/hr/payslips/${slip.id}`, { lines: [{ kind: "bonus", label: "x", amount: 1 }] }],
    ["POST", "/api/hr/onboarding/standard", { steps: ["x"] }],
    ["POST", "/api/time/shifts/copy", { from: `${day()}T00:00:00Z` }],
    ["POST", `/api/time/projects/${project.id}/invoice`, { x: 1 }],
    ["POST", `/api/legal/documents/${paper.id}/renew`, { ends_on: day(9) }],
    ["POST", `/api/support/tickets/${ticket.id}/merge`, { from: other.id }],
    ["POST", `/api/support/tickets/${ticket.id}/article`, { language: "en" }],
    ["POST", `/api/finance/invoices/${invoice.id}/status`, { status: "void" }],
    ["POST", "/api/finance/bank/import", { csv: `date,text,amount\n${day()},x,1` }],
    ["POST", `/api/finance/bank/${line.id}/match`, { invoice_id: null, expense_id: null, category: null }],
    ["POST", `/api/finance/invoices/${sent.id}/payments`, { amount: 1, method: "cash", note: "x", paid_on: day() }],
    ["POST", "/api/stock/transfer", { product_id: product.id, from: here.id, to: there.id, quantity: 1, note: "x" }],
    ["POST", "/api/stock/count", { warehouse_id: here.id, counts: [{ product_id: product.id, counted: 1 }] }],
    ["POST", `/api/stock/purchases/${purchase.id}/receive`, { items: [{ product_id: product.id, quantity: 1 }], expense: true }],
    ["POST", "/api/stock/reorder", { items: [{ product_id: product.id, quantity: 1 }] }],
    ["POST", "/api/sales/import", { csv: "name\nx" }],
    ["POST", `/api/sales/contacts/${one.id}/merge`, { from: two.id }],
    ["POST", "/api/reputation/import", { csv: "text\nx", source: "google" }],
    ["POST", "/api/support/tickets", { subject: "x", body: "x", priority: "low", contact_name: "x", contact_email: "x@example.com", contact_id: null, conversation_id: null }],
    ["PATCH", `/api/records/tickets/${ticket.id}`, { subject: "x", status: "open", priority: "low", assignee_id: null, tags: ["x"] }],
    ["POST", `/api/support/tickets/${ticket.id}/reply`, { body: "x", note: true }],
    ["POST", "/api/automations", { name: "x", trigger: "lead.created", config: { contains: "x", hour: 1, weekday: 1 }, steps: [step], active: false }],
    ["POST", "/api/automations", { name: "x", trigger: "lead.created", config: { conditions: [{ field: "name", op: "filled" }] }, steps: [step], active: false }],
    ["POST", "/api/automations/preview", { config: {}, steps: [step], sample: { name: "x", amount: 1 } }],
    ["PUT", "/api/operations/goals", { month: "2026-12", metric: "calls", target: 1 }],
    ["POST", "/api/connectors/slack", { webhook_url: "https://hooks.slack.com/services/x" }],
    ["POST", "/api/connectors/stripe", { secret_key: "x" }],
    ["POST", "/api/agent/memos", { kind: "note", text: "x", shared: false }],
    ["PATCH", "/api/agent/settings", { confirm_risky: true }],
    ["POST", "/api/agent/speak", { text: "x" }],
    ["POST", "/api/app/business-intel/run", { action: "generate_insights", input: { language: "en" } }],
    ["POST", "/api/app/business-intel/run", { action: "generate_report", input: { report_type: "detailed", days: 30, language: "en" } }],
    ["POST", "/api/app/business-intel/run", { action: "ask_assistant", input: { question: "x", language: "en" } }],
    ["POST", "/api/agent/stream", { message: "x", language: "en", thread_id: "x", plan_mode: false, page: { path: "/x", entity: { type: "deal", id: "1", label: "x" } } }],
    ["POST", "/api/agent/threads/x/actions/x", { accept: true }],
    ["PUT", "/api/business-settings", { ai_monthly_budget: 100, ai_person_limit: 1000, digest_enabled: true }],
    ["PUT", "/api/google/checklist", { claimed: true, phone: true }],
    ["PUT", "/api/business-settings", { currency: "EGP", tax_rate: 14, country: "x", timezone: "UTC", about: "x", help_enabled: true, call_enabled: true, call_greeting: "x", call_instructions: "x", call_transfer: "1", ai_monthly_limit: 100, sla_hours: { urgent: 1, high: 2, normal: 3, low: 4 }, call_hours: { 1: ["09:00", "17:00"] }, booking_minutes: 30, review_enabled: true, review_links: { google: "https://example.com" }, business_info: { city: "x" } }],
    ["PUT", "/api/business-settings", { call_hours: null }],
    ["POST", "/api/google/tasks", { items: [{ key: "x", title: "x" }] }],
    ["POST", "/api/google/posts", { topic: "x", language: "en" }],
    ["POST", "/api/website/monitors", { url: "http://127.0.0.1" }],
    ["POST", "/api/marketing/content/bulk", { ids: ["x"], action: "campaign", campaign_id: campaign.id }],
    ["POST", "/api/marketing/content/x/copy", { integration_ids: ["x"] }],
    ["PUT", `/api/marketing/campaigns/${campaign.id}/ads`, { ids: ["x"] }],
    ["POST", "/api/marketing/reports", { title: "x", from: day(-6), to: day() }],
    ["PUT", "/api/marketing/reports/schedule", { every: "week" }],
    ["POST", `/api/marketing/reports/${report.id}/share`, { on: true }],
    ["POST", `/api/marketing/reports/${report.id}/summary`, { language: "en" }],
    ["POST", "/api/marketing/email/audience", { status: ["lead"], source: ["x"], campaign_id: campaign.id }],
    ["POST", "/api/marketing/email/preview", { subject: "x", preview: "x", body: "[x](https://example.com)", language: "en" }],
    ["POST", "/api/marketing/email/write", { brief: "xxx", language: "en" }],
    ["POST", `/api/marketing/email/${email.id}/send`, { at: `${day(2)}T10:00:00Z` }],
    ["PUT", "/api/inbox/agent", { mode: "off", hours: "always", max_replies: 3, channels: ["whatsapp"], tone: "x", instructions: "x", handoff_message: "x", open_ticket: true }],
    ["POST", "/api/inbox/agent/try", { text: "x" }],
    ["PATCH", `/api/inbox/conversations/${chat.id}/agent`, { paused: false }],
    ["POST", `/api/inbox/conversations/${chat.id}/insights`, { language: "en" }],
    ["POST", `/api/inbox/conversations/${chat.id}/template`, { name: "x", language: "en", values: ["x"] }],
  ];
  const requests = ACTIONS.flatMap(([method, path, base]) => [
    ...Object.keys(base).flatMap((field) => NASTY.map((value) => [method, path, { ...base, [field]: value }])),
    ...["", "{", "null", "[]", '"x"'].map((body) => [method, path, body]),
  ]);
  for (const s of [{ type: "nothing" }, { type: "ai_text" }, { type: "post", integration_id: "x", content: "x", publish: true, use_image: true }, { type: "reply", text: "x" }, { type: "label", label: "x" }, { type: "task", title: "x", assignee_id: "x", due_days: 1 }, { type: "task", title: "x", due_days: 1e9 }, null, "x"]) requests.push(["POST", "/api/automations", { name: "x", trigger: "lead.created", config: {}, steps: [s] }]);
  requests.push(["POST", "/api/automations", { name: "x", trigger: "lead.created", config: {}, steps: Array(11).fill(step) }]);
  for (const v of NASTY) {
    for (const s of [{ type: "wait", minutes: v }, { type: "webhook", url: v }, { type: "deal", title: "x", value: v }, { type: "only_if", condition: v }, { type: "only_if", condition: { field: v, op: "more", value: v } }]) requests.push(["POST", "/api/automations/preview", { config: { conditions: v }, steps: [s], sample: { name: v, amount: v } }]);
    requests.push(["POST", "/api/automations", { name: "x", trigger: "lead.created", config: { conditions: [{ field: "text", op: "contains", value: v }] }, steps: [step], active: false }]);
    if (typeof v !== "string" || (v.isWellFormed() && v.length < 1000)) requests.push(["GET", `/api/operations/goals?month=${encodeURIComponent(String(v))}`], ["GET", `/api/operations/waiting/${encodeURIComponent(String(v)) || "x"}`]);
  }
  for (const id of ["x", "%00"]) for (const path of [`finance/invoices/${id}/status`, `finance/bank/${id}/match`, `finance/bank/${id}/unmatch`, `hr/leaves/${id}/decide`, `hr/candidates/${id}/hire`, `automations/${id}/run`, `automations/runs/${id}/retry`, `automations/${id}/active`, `support/tickets/${id}/reply`, `support/tickets/${id}/merge`, `support/tickets/${id}/ask-rating`, `time/projects/${id}/invoice`, `legal/documents/${id}/send`, `legal/documents/${id}/withdraw`, `legal/documents/${id}/renew`]) requests.push(["POST", `/api/${path}`, { status: "sent", active: true, body: "x" }]);
  const money = await make("invoices", { contact_id: one.id, items: [{ description: "x", quantity: 1, unit_price: 100 }], tax_rate: 0, issued_on: day(-9), due_on: day(-5) });
  const desk = (engine, action, input) => api(page, "POST", `/api/app/${engine}/run`, { action, input });
  await api(page, "POST", `/api/finance/invoices/${money.id}/status`, { status: "sent" });
  await desk("finance", "mark_overdue", {});
  const late = (await api(page, "GET", "/api/collections/cases")).cases.find((c) => c.invoice_id === money.id);
  const billed = [{ description: "x", quantity: 1, unit_price: 1, discount: 0 }];
  const { post_id } = await desk("marketing", "create_post", { caption: "Fuzz" });
  const slot = { headline: "x", primary_text: "x", description: "x", cta: "SHOP_NOW", angle: "urgency", image_url: "https://example.com/x.png", link_url: "https://example.com", image_prompt: "x" };
  const planned = { name: "x", product: "x", objective: "SALES", platform: "facebook", budget_daily: 5, ads: [slot, slot, slot] };
  const { campaigns: [{ campaign_id, ads: [{ ad_id }] }] } = await desk("marketing", "build_campaign", planned);
  const about0 = { topic: "x", platform: "x", goal: "x", pillar_id: "x", cta_id: "x", hook_angle: "x" };
  const DESK = [
    ["marketing", "generate_content", { ...about0, post_type: "post", persist: false }], ["marketing", "generate_image", { ...about0, style: "x", lighting: "x", color_palette: "x", composition: "x", post_id }], ["marketing", "generate_carousel", { ...about0, style: "x", slide_count: 3 }],
    ["marketing", "generate_batch", { topic: "x", platform: "x", goal: "x", count: 1, content_type: "posts", with_images: false, style: "x", slide_count: 3 }], ["marketing", "generate_batch", { items: [{ topic: "x" }] }],
    ["marketing", "save_branding", { logo_path: null, primary_color: "x", handle: "x" }], ["marketing", "create_post", { caption: "x", platform: "x", post_type: "x", topic: "x", cta: "x", hashtags: ["x"], media_id: null, media_ids: [], integration_id: "x" }],
    ["marketing", "generate_plan", { name: "x", topic: "x", objective: "x", platforms: ["facebook"], frequency: "x", duration_days: 7, tone: "x", visual_style: "x", pillar_ids: ["x"] }], ["marketing", "generate_content_plan", { campaign_name: "xxx", topic: "x".repeat(12), objective: "sales", frequency: "weekly", duration: "1_week", platforms: ["x"], tone: "x", visual_style: "x", pillar_ids: ["x"], schedule: false }],
    ["marketing", "generate_plan_content", { plan_id: "x", scope: "week", week_index: 0, post_id: "x" }], ["marketing", "get_plan", { plan_id: "x" }], ["marketing", "schedule_plan", { plan_id: "x" }], ["marketing", "delete_plan", { plan_id: "x" }],
    ["marketing", "update_post", { post_id, caption: "x", platform: "x", post_type: "x", topic: "x", cta: "x", hashtags: ["x"], variations: ["x"], media_ids: [], integration_id: "x" }], ["marketing", "schedule_post", { post_id, scheduled_at: `${day(2)}T10:00:00Z` }], ["marketing", "publish_post", { post_id: "x", platform: "x" }], ["marketing", "delete_post", { post_id: "x" }],
    ["marketing", "build_campaign", { ...planned, topic: "x", duration_days: 3, auto_optimize: false, optimization_check_days: 3, budget_shift_threshold: 0.4, boost_leading_posts: true, priority: "low", description: "x", tags: ["x"], audience: "x", start_date: day(1), end_date: day(3), ad_account_id: "act_1", target_age_min: 20, target_age_max: 40, target_genders: "men", target_countries: ["EG"], landing_url: "https://example.com", conversion_type: "website", idempotency_key: "x" }],
    ["marketing", "generate_campaign_ads", { name: "x", objective: "SALES", platform: "facebook", description: "x", target_countries: "EG", count: 1 }], ["marketing", "publish_campaign", { campaign_id, activate: false, countries: ["EG"] }], ["marketing", "boost_post", { post_id, budget_daily: 1, duration_days: 1, ad_account_id: "1", countries: "EG", age_min: 20, age_max: 40 }],
    ["marketing", "update_ad", { ad_id, headline: "x", primary_text: "x", caption: "x", description: "x", cta: "x", link_url: "x" }], ["marketing", "update_ad_set", { campaign_id, budget_daily: 1, start_date: day(1), end_date: day(3) }], ["marketing", "pause_ad", { ad_id }], ["marketing", "activate_ad", { ad_id }], ["marketing", "delete_ad", { ad_id: "x" }],
    ["marketing", "pause_campaign", { campaign_id }], ["marketing", "delete_campaign", { campaign_id: "x", force: false }], ["marketing", "set_ad_account", { ad_account_id: "x" }],
    ["finance", "create_invoice", { customer_id: null, customer_name: "x", deal_id: null, items: billed, tax_rate: 5, region: null, tax_inclusive: false, discount_type: "flat", discount_value: 0, currency: "EGP", reference_number: "x", payment_terms: "x", invoice_date: day(), due_date: day(3), notes: "x", skip_credit_check: true }],
    ["finance", "update_invoice", { invoice_id: invoice.id, items: billed, due_date: day(3), notes: "x", discount_type: "percent", discount_value: 1 }],
    ["finance", "create_quick_invoice", { customer_name: "x", total: 1, status: "draft", due_date: day() }],
    ["finance", "record_payment", { invoice_id: money.id, amount: 0.01, payment_method: "cash", payment_date: day(), reference: "x", notes: "x", plan_id: null, allow_overpayment: false }],
    ["finance", "reconcile_payment", { amount: 1, reference: "x", gateway: "x", customer_id: null, auto_apply_threshold: 1 }],
    ["finance", "create_payment_plan", { invoice_id: money.id, count: 2, frequency: "weekly", first_due_date: day(3), installments: null }],
    ["finance", "create_recurring_invoice", { customer_id: null, customer_name: "x", title: "x", items: billed, interval: "monthly", start_date: day(3), end_date: day(40), region: null, tax_rate: 5, notes: "x" }],
    ["finance", "issue_credit_note", { invoice_id: money.id, amount: 1, reason: "x", refund_method: "cash", notes: "x" }], ["finance", "record_expense", { amount: 1, category: "x", vendor: "x", payment_method: "x", attachment_url: "https://example.com", recurring: false, date: day(), notes: "x" }],
    ["finance", "apply_tax_rules", { items: billed, tax_rate: 5, region: "x", tax_inclusive: true, discount_type: "flat", discount_value: 1 }], ["finance", "check_credit_limit", { customer_id: one.id, amount: 1, override: false }],
    ["finance", "get_revenue_report", { period: "month", year: 2026, month: 1, date_range: { from: day(-3), to: day() } }], ["finance", "forecast_cashflow", { horizon_days: 30 }], ["finance", "detect_finance_anomaly", { window_days: 30 }], ["finance", "escalate_to_ops", { invoice_id: money.id, notes: "x" }],
    ["collections", "record_promise_to_pay", { case_id: late.id, promise_date: day(3), promise_amount: 1, notes: "x" }], ["collections", "handle_dispute", { case_id: late.id, reason: "x", resolved: false }], ["collections", "create_collection_plan", { case_id: late.id, count: 2, frequency: "monthly" }],
    ["collections", "prioritize_worklist", { assignee_id: null, limit: 5 }], ["collections", "measure_recovery_attribution", { window_days: 5 }], ["collections", "propose_settlement", { case_id: null, max_discount_pct: 5, expires_days: 5 }],
  ];
  for (const [engine, action, input] of DESK) for (const key of Object.keys(input)) for (const value of NASTY) requests.push(["POST", `/api/app/${engine}/run`, { action, input: { ...input, [key]: value } }]);
  for (const value of NASTY) for (const key of Object.keys(billed[0])) requests.push(["POST", "/api/app/finance/run", { action: "create_invoice", input: { customer_name: "x", items: [{ ...billed[0], [key]: value }] } }]);
  const run = (action, input) => requests.push(["POST", "/api/app/orders/run", { action, input }]);
  await api(page, "POST", "/api/stock/moves", { product_id: product.id, warehouse_id: here.id, quantity: 1e5, reason: "purchase" });
  const item = { refType: "product", refId: product.id, qty: 1, unitPrice: 1, discount: 0, additions: [] };
  const ORDER = { customer: { name: "x", phone: "1", email: "x@example.com", address: "x" }, lines: [item], taxRate: 14, paymentMethod: "cash", warehouseId: here.id, notes: "x" };
  const { order } = await api(page, "POST", "/api/app/orders/run", { action: "order.create", input: ORDER });
  const FLOOR = {
    "order.list": { q: "x", scope: "all", status: "new", paymentStatus: "paid", sort: "total", dir: "asc", page: 1, perPage: 10 }, "order.get": { id: order.id }, "order.labels": { id: order.id }, "order.update": { id: order.id, customer: ORDER.customer, taxRate: 1, notes: "x" },
    "order.setLines": { id: order.id, lines: [item] }, "order.setPayment": { id: order.id, paymentStatus: "partial", amount: 1, method: "cash" }, "order.setParcels": { id: order.id, count: 1 }, "order.advance": { id: order.id, to: "packing", override: true }, "order.cancel": { id: "x", reason: "x" },
    "order.createInvoice": { id: "x", send: false }, "procedure.claim": { id: order.id, stage: "picking" }, "procedure.release": { id: order.id, stage: "picking" }, "procedure.scan": { code: "x" }, "procedure.assign": { lineId: "x", assigneeId: null, scheduledAt: null, durationMin: 1 }, "procedure.advanceJob": { lineId: "x", to: "scheduled" }, "procedure.setGrants": { userId: "x", stages: ["picking"] },
  };
  const thing = await api(page, "POST", "/api/app/warehouse/run", { action: "create_item", input: { sku: "FUZZ", product_name: "Fuzz", quantity: 1000 } });
  const about = { product_name: "x", category: "x", description: "x", unit_cost: 1, unit_price: 1, reorder_point: 1, reorder_quantity: 1, expiry_date: day(5), batch_number: "x" };
  const SHELF = {
    get_analytics: { days: 7 }, inventory_list: { status: "in_stock", warehouse_id: here.id, low_stock: false, search: "x", page: 1, per_page: 10 }, warehouse_upsert: { warehouse_id: there.id, name: "There", code: "THERE", location: "x", capacity: 1, status: "active" }, zone_upsert: { warehouse_id: there.id, zone_id: "x", name: "x", type: "storage", capacity: 1 },
    bin_upsert: { zone_id: "x", bin_id: "x", code: "x", capacity: 1, status: "available" }, create_item: { sku: "FUZZ", warehouse_id: here.id, bin_id: "x", quantity: 1, ...about }, inventory_upsert: { sku: "FUZZ", warehouse_id: here.id, quantity: 1000, ...about }, inventory_update: { item_id: thing.item_id, quantity: 1000, quantity_delta: 0, reason: "x", quarantine: false, ...about },
    receive: { sku: "FUZZ", item_id: thing.item_id, amount: 1, quantity: 1, reason: "x" }, ship: { sku: "FUZZ", item_id: thing.item_id, amount: 1, quantity: 1, reason: "x" }, bulk_import: { rows: [{ sku: "FUZZ", product_name: "x" }] }, stock_transfer: { item_id: thing.item_id, quantity: 1, destination_warehouse_id: there.id, destination_bin_id: null, reason: "x" },
    shipment_list: { page: 1, per_page: 10, status: "draft", type: "inbound" }, shipment_upsert: { shipment_id: null, type: "inbound", warehouse_id: here.id, tracking_number: "x", carrier: "x", customer_id: null, expected_date: day(3), shipping_cost: 1, notes: "x", items: [{ sku: "FUZZ", quantity: 1 }] }, shipment_status: { shipment_id: "x", new_status: "pending" },
    purchase_orders_list: { page: 1, per_page: 10, status: "draft" }, purchase_order_action: { po_id: "x", action: "approve" }, expiry_scan: { alert_days: 7 }, ai_chat: { message: "x", language: "en" }, notify_channels: { message: "x", title: "x", channels: ["email"], recipient: null },
    autopilot_settings_update: { mode: "off", auto_reorder_enabled: true, redistribute_threshold: 90, expiry_alert_days: 7, min_confidence_to_execute: 0.7, max_actions_per_hour: 5, max_notifications_per_day: 5, briefing_time: "08:00", briefing_channels: ["email"] },
  };
  const shelf = (action, input) => requests.push(["POST", "/api/app/warehouse/run", { action, input }]);
  for (const v of NASTY) {
    for (const [action, input] of Object.entries(SHELF)) for (const key of Object.keys(input)) shelf(action, { ...input, [key]: v });
    for (const key of ["sku", "product_name", "quantity", "expiry_date"]) shelf("bulk_import", { rows: [{ sku: "FUZZ", product_name: "x", [key]: v }] });
    for (const key of ["item_id", "sku", "quantity"]) shelf("shipment_upsert", { ...SHELF.shipment_upsert, items: [{ sku: "FUZZ", quantity: 1, [key]: v }] });
  }
  for (const v of NASTY) {
    for (const key of [...Object.keys(ORDER), "customerId"]) run("order.create", { ...ORDER, [key]: v });
    for (const key of Object.keys(ORDER.customer)) run("order.create", { ...ORDER, customer: { ...ORDER.customer, [key]: v } });
    for (const key of Object.keys(item)) run("order.create", { ...ORDER, lines: [{ ...item, [key]: v }] });
    for (const [action, input] of Object.entries(FLOOR)) for (const key of Object.keys(input)) run(action, { ...input, [key]: v });
  }
  // Somebody written down by hand has no address, so nothing leaves the inbox.
  const hand = await api(page, "POST", "/api/app/operations-hub/run", { action: "create_conversation", input: { contact_name: "Fuzz", content: "x" } });
  const about1 = { conversation_id: hand.conversation_id };
  const OMNI = {
    create_conversation: { contact_name: "x", channel: "web", content: "x" }, send_message: { ...about1, content: "x", attachments: [{ url: "https://example.com/a.png" }], template: "x" }, send_email: { to: "x", subject: "x", body: "x", content: "x" },
    send_whatsapp: { to: "1", contact_name: "x", template: "x", language: "en", body: "x", values: ["x"], account_id: "x" }, send_channel: { channel: "telegram", to: "x", body: "x" }, list_whatsapp_templates: { account_id: "x" }, draft_reply: { conversation_id: "x" },
    close_conversation: about1, reopen_conversation: about1, toggle_conversation_ai: { ...about1, ai_enabled: true }, set_ai_autoreply: { enabled: false }, reset_omni_conversations: { confirm: true, confirmation_token: "x" },
    decide: { intake_id: "x", decision: "approve", decision_token: "x", note: "x" }, revert_decision: { intake_id: "x", note: "x" }, retry_action: { intake_id: "x", force: true, include_pending: true, action_indices: [0] }, get_dashboard: { as_of: day() }, get_analytics: { window: "7d", bucket: "day", series: ["intake"] },
    analyze_chunk: { ...about1, channel: "x", content: "x", chunk_key: "x", last_user_input: "x", user_input_history: ["x"] }, save_settings: { settings: { ops_mode: "strict" }, i_understand_inbound_will_queue: true },
  };
  for (const v of NASTY) {
    for (const [action, input] of Object.entries(OMNI)) for (const key of Object.keys(input)) requests.push(["POST", "/api/app/operations-hub/run", { action, input: { ...input, [key]: v } }]);
    for (const key of ["url", "name", "mime", "type", "size"]) requests.push(["POST", "/api/app/operations-hub/run", { action: "send_message", input: { ...about1, content: "x", attachments: [{ url: "https://example.com/a.png", [key]: v }] } }]);
    for (const key of ["name", "language", "values", "components"]) requests.push(["POST", "/api/app/operations-hub/run", { action: "send_message", input: { ...about1, content: "x", template: { name: "x", [key]: v } } }]);
    // Not the switch itself: with it on, the other requests would ask the AI.
    for (const key of ["auto_execute", "confidence_threshold", "ops_mode", "enabled_channels", "routing_config", "blocked_reply_patterns", "ai_instructions", "omni_support_mode", "max_reply_chars", "pending_expiry_minutes", "nothing"]) requests.push(["POST", "/api/app/operations-hub/run", { action: "save_settings", input: { settings: { [key]: v } } }]);
    requests.push(["PATCH", `/api/inbox/conversations/${chat.id}/assign`, { user_id: v }], ["POST", "/api/inbox/repair", { dry_run: v }]);
    if (typeof v !== "string" || (v.isWellFormed() && v.length < 1000)) for (const key of ["account", "search", "status", "assignee", "sentiment", "channel", "labels[]"]) requests.push(["GET", `/api/inbox/conversations?${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`]);
  }
  // Where the AI would be asked for each of them, the words themselves are left alone.
  const written = await api(page, "POST", "/api/support/tickets", { subject: "Nasty", contact_name: "x" });
  const HELP = {
    create_ticket: { customer_name: "x", customer_phone: "1", customer_email: "x", subject: "x", priority: "low", category: "x", channel: "web", assigned_to: null, message: "x" }, update_ticket: { ticket_id: written.id, subject: "x", priority: "low", category: "x", channel: "web", ticket_status: "open", assigned_to: null },
    delete_ticket: { ticket_id: "x" }, send_reply: { ticket_id: written.id, message: "x", approved: true, attachments: [{ url: "https://example.com/a.png" }] }, process_follow_up: { ticket_id: "x", message_content: "x", sender_name: "x" }, resolve_session: { ticket_id: "x", session_id: "x", satisfaction_score: 5, resolution_note: "x" },
    csat_followup: { ticket_id: "x", session_id: "x", satisfaction_score: 5, threshold: 3 }, get_dashboard: { days: 5 }, save_sla_policy: { policy: { priority: "low", first_response_target: 5, resolution_target: 5 } }, check_sla: { include_details: true }, predict_sla_risk: { threshold_pct: 0.5 },
    triage_score: { ticket_id: written.id, contact_id: "x", classification: { sentiment: "angry", priority: "low" } }, detect_duplicate: { ticket_id: written.id, contact_id: "x", message_content: "x", similarity_threshold: 0.5 }, suggest_agent_reply: { ticket_id: "x", tone: "x" }, summarize_for_handoff: { ticket_id: "x", assignee_id: "x" },
    auto_clarify: { message_content: "x", ai_confidence: 1, classification: { ai_confidence: 1 }, attempt: 9, confidence_min: 0, max_clarify_attempts: 0 }, create_ticket_direct: { message_content: "", channel: "web", customer_name: "x" }, capture_knowledge_gap: { question: "", category: "x" },
  };
  const helpdesk = (action, input) => requests.push(["POST", "/api/app/support/run", { action, input }]);
  for (const v of NASTY) {
    for (const [action, input] of Object.entries(HELP)) for (const key of Object.keys(input)) if (!["message_content", "question"].includes(key) || action === "detect_duplicate") helpdesk(action, { ...input, [key]: v });
    for (const key of ["is_enabled", "response_mode", "enabled_channels", "max_auto_replies_per_conversation", "kb_confidence_threshold", "auto_close_resolved_hours", "csat_threshold", "csat_enabled", "ai_instructions", "nothing"]) helpdesk("save_settings", { settings: { [key]: v } });
    for (const key of ["priority", "first_response_target", "resolution_target", "policy_name"]) helpdesk("save_sla_policy", { policy: { ...HELP.save_sla_policy.policy, [key]: v } });
    for (const key of ["contact_phone", "category", "channel", "assignee_id"]) requests.push(["POST", "/api/support/tickets", { subject: "x", [key]: v }]);
    for (const key of ["category", "channel"]) requests.push(["PATCH", `/api/records/tickets/${written.id}`, { [key]: v }]);
  }
  const auto = (action, input) => api(page, "POST", "/api/app/smart-automations/run", { action, input });
  const node = { key: "a", type: "action", tool: "ops.create_task", inputs: { task_title: "x" }, config: {}, position: { x: 1, y: 1 } };
  const wire = { source: "trigger", target: "a", sourceHandle: "b1", targetHandle: "x", condition: { field: "x", operator: "eq", value: 1 } };
  const drawing = (n = node, e = wire) => ({ nodes: [{ key: "trigger", type: "trigger" }, n], edges: [e] });
  const FLOW = { name: "Fuzz", description: "x", trigger_type: "manual", trigger_config: {}, graph: drawing(), enabled: false, is_test_mode: true, webhook_require_signature: false };
  const { flow_id } = await auto("create_flow", FLOW);
  const hooked = (await auto("create_flow", { ...FLOW, trigger_type: "webhook", enabled: true })).flow;
  const RULE = { name: "Fuzz", description: "x", trigger_type: "manual", trigger_config: { frequency: "daily" }, conditions: [{ type: "keyword", value: "x" }], action_type: "notify", action_config: { title: "x", content: "x" }, enabled: false, is_test_mode: true };
  const { automation_id } = await auto("create_rule", RULE);
  const said = { automation_id, content: "x", contact_name: "x", recipient: "x", channel: "x", amount: 1, days_overdue: 1 };
  const DRAWN = {
    list_flows: { x: 1 }, get_flow: { flow_id }, get_run: { run_id: "x" }, create_flow: { ...FLOW, steps: [{ key: "a", tool: "ops.create_task", inputs: {} }] }, update_flow: { flow_id, ...FLOW }, toggle_flow: { flow_id, enabled: false }, delete_flow: { flow_id: "x" }, run_flow: { flow_id: "x" }, replay_run: { run_id: "x" },
    ai_build_flow: { prompt: "" }, ai_configure_node: { tool: "x", hint: "", upstream_outputs: ["x"] }, get_rule: { automation_id }, get_activity_log: { limit: 5, status: "failed" }, create_rule: RULE, update_rule: { automation_id, ...RULE }, toggle_rule: { automation_id, enabled: false }, delete_rule: { automation_id: "x" }, execute_automation: { ...said, dry_run: true }, test_run: said,
  };
  for (const v of NASTY) {
    const drawn = (action, input) => requests.push(["POST", "/api/app/smart-automations/run", { action, input }]);
    for (const [action, input] of Object.entries(DRAWN)) for (const key of Object.keys(input)) if (key !== "prompt") drawn(action, { ...input, [key]: v });
    for (const key of Object.keys(node)) drawn("create_flow", { ...FLOW, graph: drawing({ ...node, [key]: v }) });
    for (const key of Object.keys(wire)) drawn("create_flow", { ...FLOW, graph: drawing(node, { ...wire, [key]: v }) });
    for (const key of ["field", "operator", "value", "op", "rules", "type"]) drawn("create_flow", { ...FLOW, graph: drawing(node, { ...wire, condition: { ...wire.condition, [key]: v } }) });
    for (const type of ["router", "filter", "transform", "iterator", "aggregator"]) for (const config of [v, { source: v, max: v, mode: v, field: v, condition: v, branches: v }]) drawn("create_flow", { ...FLOW, graph: drawing({ ...node, type, inputs: v, config }) });
    for (const key of ["frequency", "time", "day_of_week", "day_of_month", "timezone"]) drawn("update_flow", { flow_id, trigger_type: "scheduled", trigger_config: { [key]: v } });
    drawn("update_flow", { flow_id, trigger_type: "event", trigger_config: { event: v } });
    for (const part of [{ conditions: [{ type: "keyword", value: v }] }, { conditions: [{ type: v }] }, { action_config: { title: v, content: v, channel: v, priority: v } }]) drawn("update_rule", { automation_id, ...part });
    // Few, because an address takes a limited number of calls in an hour.
    requests.push(["POST", new URL(hooked.webhook_url).pathname, v], ["POST", new URL(hooked.webhook_url).pathname, { msg: v }]);
    if (typeof v === "string" && v.trim() && v.isWellFormed() && v.length < 1000 && !v.includes("..")) requests.push(["POST", `/api/webhooks/automation/${encodeURIComponent(v)}`, {}]);
  }
  const { failures, seen } = await storm(page, requests);
  console.log(`${requests.length} requests`, seen);
  expect(failures).toEqual([]);
  for (const place of ["/inbox", "/smart-automations", "/smart-automations#rules", "/smart-automations#runs", "/products#orders", "/products#procedures", "/warehouse", "/warehouse#items", "/warehouse#places", "/warehouse#shipments", "/warehouse#autopilot"]) {
    await go(page, place);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0);
  }
  // The requests above used up this person's AI minutes.
  const colleague = await open("fuzz-staff");
  colleague.allowed.add(422);
  await go(colleague, "/website");
  // Addresses that must not make the server read its own files or network.
  for (const url of ["file:///etc/passwd", "http://localhost:4000", "http://169.254.169.254/latest", "http://[::1]/", "javascript:alert(1)", "http://0x7f000001/", "http://user:pass@127.0.0.1", "ftp://example.com", "http://"]) {
    const answer = await api(colleague, "POST", "/api/website/audit", { url }).then(() => "read", (e) => e.message);
    expect(answer, url).toContain("422 ");
  }
  await go(page, "/operations-hub");
  await expect(page.getByRole("heading", { name: "What happened" })).toBeVisible();
  await go(page, "/smart-automations");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

// The actions that only the screens use get the same in wrong-values.spec.ts of the API.
test("every action open to other programs, each field with wrong values", async ({ open }) => {
  test.setTimeout(420_000);
  const page = await open("fuzz");
  for (const s of [...REFUSALS, 402]) page.allowed.add(s);
  await go(page, "/sales");
  // The API describes itself, so a new action is in this list from its first day.
  const { paths } = await api(page, "GET", "/api/v1/openapi.json");
  const requests = [];
  const seen = new Set();
  let turn = 0;
  for (const [path, { post }] of Object.entries(paths)) {
    const [, engine] = /^\/api\/v1\/([^/]+)\/run$/.exec(path) ?? [];
    for (const { properties } of (engine && post.requestBody.content["application/json"].schema.oneOf) || []) {
      const [action, fields] = [properties.action.const, Object.keys(properties.input?.properties ?? {})];
      seen.add(`${engine}:${action}`);
      const to = (input) => requests.push(["POST", `/api/app/${engine}/run`, { action, input }]);
      to({});
      // Six of the wrong values for each field, other ones each time, and one request with all fields wrong.
      for (const field of fields) for (let i = 0; i < 6; i++) to({ [field]: NASTY[turn++ % NASTY.length] });
      to(Object.fromEntries(fields.map((f) => [f, NASTY[turn++ % NASTY.length]])));
    }
  }
  expect(seen.size).toBeGreaterThan(150);
  const { failures, seen: answers } = await storm(page, requests);
  console.log(`${seen.size} actions, ${requests.length} requests`, answers);
  expect(failures).toEqual([]);
  for (const place of ["/operations-hub", "/products", "/warehouse", "/hr", "/legal-advisor", "/website", "/google-scoring", "/reputation-intelligence", "/smart-automations", "/finance", "/support", "/time", "/marketing", "/command-center"]) {
    await go(page, place);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0);
  }
});

test("the rooms of the platform and what needs no account, with wrong values", async ({ open }) => {
  test.setTimeout(240_000);
  const page = await open("boss");
  for (const s of [...REFUSALS, 402]) page.allowed.add(s);
  await go(page, "/admin");
  const WRITES = [
    ["POST", "/api/admin/tenants", { name: "x", owner_name: "x", owner_email: "x@example.com", plan: "FREE" }], ["PATCH", "/api/admin/tenants/x", { subscription_tier: "PRO", suspended: false, seat_limit: 5 }], ["POST", "/api/admin/plans", { key: "x", name: "x", price: 5, modules: [] }],
    ["PUT", "/api/admin/plans/x", { name: "x", price: 5 }], ["PUT", "/api/admin/settings", { nothing: 1 }], ["PUT", "/api/admin/ai-routes/x", { model: "x" }], ["PATCH", "/api/admin/ai-providers/x", { active: false }], ["PATCH", "/api/admin/licenses/x", { seats: 5, modules: [], limits: {}, valid_until: day(9), notes: "x" }],
    ["POST", "/api/admin/licenses/x/status", { status: "active", reason: "x" }], ["POST", "/api/admin/licenses/x/extend", { days: 5 }], ["POST", "/api/admin/licenses/x/bonus", { amount: 5 }], ["POST", "/api/admin/license-keys", { plan: "PRO", days: 5, count: 1 }], ["POST", "/api/admin/license-keys/x/status", { status: "active" }],
    ["PATCH", "/api/admin/libraries/x", { system_sales: "x" }], ["POST", "/api/admin/libraries/x/restore", { version: 1 }], ["POST", "/api/admin/connections/x/revoke", { reason: "x" }], ["POST", "/api/v1/licensing/activate", { key: "x", domain: "x" }],
    ["POST", "/api/public/evaluate", { answers: {}, problem: "x", language: "en" }], ["POST", "/api/rum", { nav: "x", conn: "x", metrics: [{ name: "LCP", value: 1, path: "/" }] }],
  ];
  const reads = ["activity", "tenants", "licenses", "license-keys", "connections", "libraries"].flatMap((room) => ["page=-1", "page=abc", "page[]=1", "q=%00", "q[a]=1", "from=abc", "status=%F0%9F", `q=${"x".repeat(3000)}`].map((q) => ["GET", `/api/admin/${room}?${q}`]));
  const requests = [...reads, ...WRITES.flatMap(([method, path, body]) => [...["", "{", "null", "[]"].map((raw) => [method, path, raw]), ...Object.keys(body).flatMap((key) => NASTY.map((value) => [method, path, { ...body, [key]: value }]))])];
  const { failures, seen } = await storm(page, requests);
  console.log(`${requests.length} requests`, seen);
  expect(failures).toEqual([]);
  await go(page, "/admin");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("public pages: wrong data from strangers", async ({ open }) => {
  const page = await open("fuzz");
  await go(page, "/support");
  const { slug } = await api(page, "PUT", "/api/business-settings", { help_enabled: true, call_enabled: true, review_enabled: true, booking_minutes: 30, call_hours: null });
  const job = await api(page, "POST", "/api/records/jobs", { title: "Public", published: true });
  const paper = await api(page, "POST", "/api/records/documents", { title: "Public", content: "x" }).then((d) => api(page, "POST", `/api/legal/documents/${d.id}/send`));
  const solved = await api(page, "POST", "/api/support/tickets", { subject: "Public" });
  await api(page, "PATCH", `/api/records/tickets/${solved.id}`, { status: "solved" });
  const { rate_slug } = await api(page, "POST", `/api/support/tickets/${solved.id}/ask-rating`);
  const visitor = await open(null, { ip: "203.0.113.88" });
  for (const s of [...REFUSALS, 401, 419]) visitor.allowed.add(s);
  await visitor.goto(`/help/${slug}`);
  await expect(visitor.getByRole("heading", { level: 1 })).toBeVisible();
  const ticket = { name: "x", email: "x@example.com", subject: "x", message: "x" };
  const requests = [
    ...Object.keys(ticket).flatMap((field) => NASTY.map((value) => ["POST", `/api/public/help/${slug}/tickets`, { ...ticket, [field]: value }])),
    ...NASTY.map((value) => ["POST", `/api/public/call/${slug}/start`, { language: value }]),
    ...NASTY.flatMap((value) => [["POST", "/api/public/calls/x/say", { token: value, text: "x" }], ["POST", "/api/public/calls/%00/end", { token: value }]]),
    ...["", "%00", "%25", "_", "%5C", "%F0%9F", "x".repeat(5000)].flatMap((q) => [["GET", `/api/public/help/${slug}?q=${q}`], ["GET", `/api/public/help/${slug}?q[]=${q}`], ["GET", `/api/public/help/${slug}?q[a]=${q}`], ["GET", `/api/public/site/${q || "x"}`]]),
    ...NASTY.flatMap((v) => [["POST", `/api/public/call/${slug}/book`, { name: "x", phone: "0100000000", at: v }], ["POST", `/api/public/call/${slug}/callback`, { name: v, phone: "0100000000", topic: v }], ["POST", `/api/public/call/${slug}/callback`, { name: "x", phone: v }], ["POST", `/api/public/review/${slug}`, { rating: v, message: "x" }], ["POST", `/api/public/review/${slug}`, { rating: 5, message: v, name: v, email: v, reply: v }]]),
    ...NASTY.flatMap((v) => [["POST", `/api/public/help/${slug}/missed`, { q: v }], ["POST", `/api/public/job/${job.slug}/apply`, { name: v, email: "x@example.com", resume: "x" }], ["POST", `/api/public/job/${job.slug}/apply`, { name: "x", email: v, resume: v, phone: v, link: v }], ["POST", `/api/public/contract/${paper.slug}/sign`, { name: v, agree: v, mark: v }], ["POST", `/api/public/contract/${paper.slug}/sign`, { name: "x", agree: true, mark: v }], ["POST", `/api/public/rate/${rate_slug}`, { rating: v, note: v }]]),
    ...["contract", "job", "rate", "quote", "invoice", "review", "call"].flatMap((p) => ["%00", "x", "null", "%F0%9F", "x".repeat(3000)].map((s) => ["GET", `/api/public/${p}/${s}`])),
    // Nothing of the workspace itself is open to strangers.
  ];
  const { failures, seen } = await storm(visitor, requests);
  console.log(`${requests.length} requests`, seen);
  expect(failures).toEqual([]);
  const closed = await visitor.evaluate(async () => Promise.all(["/api/records/contacts", "/api/operations", "/api/finance/summary", "/api/business-settings", "/api/agent/threads"].map(async (p) => (await fetch(p, { headers: { Accept: "application/json" } })).status)));
  expect(closed).toEqual([401, 401, 401, 401, 401]);
});
