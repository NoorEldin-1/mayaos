import { AutomationsService } from "../src/business/automations.service";
import { OperationsService } from "../src/business/operations.service";
import { fake, Harness, startApp } from "./harness";

const answer = (content: unknown) => ({ model: "gpt-4o-mini-2024-07-18", usage: { prompt_tokens: 1000, completion_tokens: 500 }, choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] });
const tool = (name: string, args: object) => ({ model: "gpt-4o-mini", choices: [{ message: { content: null, tool_calls: [{ id: "1", type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });

describe("Automations, operations, usage and the agent in depth", () => {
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
  const automate = async (b: Browser, trigger: string, steps: object[], config: object = {}) => (await b.post("/api/automations", { name: trigger, trigger, config, steps, active: true }).expect(201)).body;
  const told = (type: string) => h.db.notifications.count({ where: { type } });
  const execute = (id: string) => h.app.get(AutomationsService).execute(id);

  it("starts only when every condition holds", async () => {
    const { b } = await h.signedIn();
    const steps = [{ type: "notify", text: "{{name}}" }];
    for (const conditions of [[{ field: "amount", op: "more", value: "lots" }], [{ field: "text", op: "contains", value: " " }], [{ field: "secret", op: "filled" }], Array(6).fill({ field: "name", op: "filled" })]) {
      await b.post("/api/automations", { name: "x", trigger: "deal.won", config: { conditions }, steps }).expect(422);
    }
    await automate(b, "deal.won", steps, { conditions: [{ field: "amount", op: "more", value: "1000" }, { field: "title", op: "not_contains", value: "test, تجربة" }] });
    for (const [title, value] of [["Small", 1000], ["Test deal", 5000], ["Large", 1000.5]] as const) await add(b, "deals", { title, value, stage: "won" });
    const runs = await h.db.automation_runs.findMany();
    expect(runs).toHaveLength(1);
    expect(runs[0].data).toMatchObject({ title: "Large", amount: 1000.5 });
  });

  it("waits, goes on once with the steps it started with, and is cancelled when turned off", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const steps = [{ type: "contact" }, { type: "deal", title: "Deal with {{name}}", value: "{{amount}}" }, { type: "wait", minutes: 60 }, { type: "task", title: "Call {{name}}", due_days: 0 }];
    const row = await automate(b, "manual", steps);
    const run = await h.db.automation_runs.create({ data: { organization_id: org.id, automation_id: row.id, data: { name: "Sara", amount: "1,250.50" } } });
    await execute(run.id);
    expect(await h.db.crm_deals.findFirst()).toMatchObject({ title: "Deal with Sara", contact_id: (await h.db.crm_contacts.findFirst())!.id });
    expect(Number((await h.db.crm_deals.findFirst())!.value)).toBe(1250.5);
    expect((await b.get("/api/automations/runs").expect(200)).body.runs[0]).toMatchObject({ status: "waiting", log: [{}, {}, { type: "wait", detail: "60" }] });
    expect((await member.get("/api/automations").expect(200)).body.automations[0].steps).toEqual(steps.map(({ type }) => ({ type })));
    await execute(run.id);
    expect(await h.db.work_tasks.count()).toBe(0);
    await b.put(`/api/automations/${row.id}`, { name: "Other", trigger: "manual", config: {}, steps: [{ type: "notify", text: "changed" }], active: true }).expect(200);
    await h.db.automation_runs.update({ where: { id: run.id }, data: { resume_at: new Date() } });
    await Promise.all([execute(run.id), execute(run.id)]);
    expect((await h.db.work_tasks.findMany()).map((t) => t.title)).toEqual(["Call Sara"]);
    expect(await h.db.crm_contacts.count()).toBe(1);
    expect(await h.db.automation_runs.findUnique({ where: { id: run.id } })).toMatchObject({ status: "done", resume_at: null });

    const second = await h.db.automation_runs.create({ data: { organization_id: org.id, automation_id: row.id, status: "waiting", resume_at: new Date(Date.now() + 1e6) } });
    const third = await h.db.automation_runs.create({ data: { organization_id: org.id, automation_id: row.id, status: "waiting", resume_at: new Date(Date.now() + 1e6) } });
    await member.post(`/api/automations/runs/${second.id}/cancel`).expect(403);
    await (await h.signedIn("other@example.com")).b.post(`/api/automations/runs/${second.id}/cancel`).expect(422);
    await b.post(`/api/automations/runs/${second.id}/cancel`).expect(200);
    await b.post(`/api/automations/runs/${second.id}/cancel`).expect(422);
    await b.post(`/api/automations/${row.id}/active`, { active: false }).expect(200);
    expect(await h.db.automation_runs.findUnique({ where: { id: third.id } })).toMatchObject({ status: "cancelled" });
  });

  it("stops quietly at a condition, sends to another system, and never to an inner address", async () => {
    const { b, org } = await h.signedIn();
    const calls = fake(({ path }) => (path.startsWith("hooks.broken") ? { status: 500 } : {}));
    const run = async (steps: object[]) => {
      const row = await automate(b, "manual", steps);
      const { id } = await h.db.automation_runs.create({ data: { organization_id: org.id, automation_id: row.id, data: { name: "Sara", amount: 5 } } });
      await execute(id);
      return h.db.automation_runs.findUniqueOrThrow({ where: { id } });
    };
    const stop = await run([{ type: "only_if", condition: { field: "amount", op: "more", value: "10" } }, { type: "notify", text: "x" }]);
    expect(stop).toMatchObject({ status: "done", log: [{ type: "only_if", ok: true, stopped: true }] });
    expect(await told("automation")).toBe(0);
    expect(await run([{ type: "webhook", url: "https://example.com/hook?key=1" }])).toMatchObject({ status: "done", log: [{ detail: "example.com" }] });
    expect(calls[0].body).toEqual({ automation: "manual", event: { name: "Sara", amount: 5 } });
    expect(await run([{ type: "webhook", url: "http://127.0.0.1:6379/" }])).toMatchObject({ status: "failed" });
    expect(calls).toHaveLength(1);
    await b.post("/api/automations", { name: "x", trigger: "manual", config: {}, steps: [{ type: "webhook", url: "file:///etc/passwd" }] }).expect(422);
  });

  it("shows what would happen and does nothing", async () => {
    const { b } = await h.signedIn();
    const calls = fake(() => answer("x"));
    const steps = [{ type: "ai_text", prompt: "Thank {{name}}" }, { type: "deal", title: "{{name}}", value: "{{amount}}" }, { type: "only_if", condition: { field: "amount", op: "less", value: "10" } }, { type: "notify", text: "Done" }];
    const sample = { name: "Sara", amount: 50 };
    const seen = (await b.post("/api/automations/preview", { config: { conditions: [{ field: "name", op: "equals", value: "sara" }] }, steps, sample }).expect(200)).body;
    expect(seen).toEqual({ starts: true, steps: [{ type: "ai_text", text: "Thank Sara", skipped: false }, { type: "deal", text: "Sara · 50", skipped: false }, { type: "only_if", text: "", skipped: false }, { type: "notify", text: "Done", skipped: true }] });
    expect((await b.post("/api/automations/preview", { config: { contains: "price" }, steps, sample }).expect(200)).body.starts).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await h.db.crm_deals.count()).toBe(0);
  });

  it("starts on the new events, each once", async () => {
    const { b } = await h.signedIn();
    for (const t of ["deal.lost", "invoice.paid", "ticket.solved", "appointment.booked"]) await automate(b, t, [{ type: "notify", text: "x" }]);
    const deal = await add(b, "deals", { title: "Gone" });
    for (let i = 0; i < 2; i++) await b.patch(`/api/records/deals/${deal.id}`, { stage: "lost", lost_reason: "price" }).expect(200);
    const invoice = await add(b, "invoices", { customer_name: "Sara", items: [{ description: "x", quantity: 1, unit_price: 100 }], issued_on: "2026-01-01", due_on: "2026-01-10" });
    await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "sent" }).expect(200);
    for (const amount of [40, 60]) await b.post(`/api/finance/invoices/${invoice.id}/payments`, { amount, paid_on: "2026-01-02" }).expect(201);
    const ticket = (await b.post("/api/support/tickets", { subject: "Help" }).expect(201)).body;
    for (const status of ["solved", "closed"]) await b.patch(`/api/records/tickets/${ticket.id}`, { status }).expect(200);
    await b.put("/api/business-settings", { timezone: "Africa/Cairo" }).expect(200);
    await add(b, "appointments", { name: "Omar", starts_at: "2027-01-05T08:00:00Z", ends_at: "2027-01-05T09:00:00Z" });
    const names = Object.fromEntries((await h.db.automations.findMany()).map((a) => [a.id, a.trigger]));
    const runs = (await h.db.automation_runs.findMany()).map((r) => [names[r.automation_id], (r.data as { title: string }).title]).sort();
    expect(runs).toEqual([["appointment.booked", "2027-01-05 10:00"], ["deal.lost", "Gone"], ["invoice.paid", `#${invoice.number}`], ["ticket.solved", "Help"]]);
  });

  it("stops at the budget and at a person's own limit, and warns the admins once each", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    fake(() => answer({ posts: ["one"] }));
    const ask = (who: Browser) => who.post("/api/ai/generate-posts", { topic: "coffee" });
    await b.put("/api/business-settings", { ai_person_limit: 1 }).expect(200);
    await ask(member).expect(200);
    expect((await ask(member).expect(429)).body.message).toContain("You reached");
    await ask(b).expect(200);
    // One request costs 0.00045 dollars; the smallest budget is a cent.
    await h.db.ai_usage.updateMany({ data: { cost: 0.0045 } });
    await b.put("/api/business-settings", { ai_person_limit: null, ai_monthly_budget: 0.01 }).expect(200);
    await ask(b).expect(200);
    await ask(b).expect(200);
    expect(await told("ai_limit")).toBe(1);
    await h.db.ai_usage.updateMany({ data: { cost: 0.0045 } });
    expect((await ask(b).expect(429)).body.message).toContain("budget");
    const usage = (await b.get("/api/usage").expect(200)).body;
    expect(usage).toMatchObject({ monthly_budget: 0.01, person_limit: null, month_cost: 0.018 });
    expect(usage.forecast.calls).toBeGreaterThanOrEqual(4);
    await b.put("/api/business-settings", { ai_monthly_budget: null, ai_monthly_limit: 5 }).expect(200);
    await ask(b).expect(200);
    expect(await told("ai_limit")).toBe(2);
    await ask(b).expect(429);
    const { rows } = (await b.get("/api/usage/rows?days=7").expect(200)).body;
    expect(rows.reduce((s: number, r: { requests: number }) => s + r.requests, 0)).toBe(5);
    await member.get("/api/usage/rows").expect(403);
  });

  it("scores the sections, opens what waits, and hides money from the team", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const invoice = await add(b, "invoices", { customer_name: "Sara", items: [{ description: "x", quantity: 1, unit_price: 100 }], issued_on: "2026-01-01", due_on: "2026-01-10" });
    await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "sent" }).expect(200);
    await add(b, "tasks", { title: "Late one", due_at: "2026-01-01T00:00:00Z" });
    const { health } = (await b.get("/api/operations").expect(200)).body;
    const of = (name: string) => health.find((x: { section: string }) => x.section === name);
    expect(of("finance")).toMatchObject({ score: 80, reasons: [{ key: "invoices_late", count: 1, points: 20 }] });
    expect(of("time")).toMatchObject({ score: 92 });
    expect(of("legal")).toMatchObject({ score: null, reasons: [] });
    expect((await b.get("/api/operations/waiting/invoices_late").expect(200)).body.rows).toMatchObject([{ label: `#${invoice.number} Sara` }]);
    expect((await b.get("/api/operations/waiting/tasks_late").expect(200)).body.rows).toMatchObject([{ label: "Late one" }]);
    expect((await member.get("/api/operations").expect(200)).body.health.map((x: { section: string }) => x.section)).not.toContain("finance");
    await member.get("/api/operations/waiting/invoices_late").expect(404);
    await b.get("/api/operations/waiting/constructor").expect(404);
  });

  it("counts goals and the week from the real work", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const month = new Date().toISOString().slice(0, 7);
    const goal = (body: object) => b.put("/api/operations/goals", { month, ...body });
    await goal({ metric: "new_contacts", target: 0 }).expect(422);
    await goal({ metric: "secrets", target: 1 }).expect(422);
    await member.put("/api/operations/goals", { month, metric: "new_contacts", target: 1 }).expect(403);
    await Promise.all([1, 2, 3].map(() => goal({ metric: "new_contacts", target: 4 })));
    await goal({ metric: "income", target: 1000 }).expect(200);
    await add(b, "contacts", { name: "Sara" });
    const { goals } = (await b.get("/api/operations/goals").expect(200)).body;
    expect(goals).toHaveLength(2);
    expect(goals).toEqual(expect.arrayContaining([{ metric: "new_contacts", target: 4, actual: 1 }, { metric: "income", target: 1000, actual: 0 }]));
    expect((await member.get("/api/operations/goals").expect(200)).body.goals).toHaveLength(1);
    expect((await goal({ metric: "income", target: null }).expect(200)).body.goals).toHaveLength(1);
    await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Old", created_at: new Date(Date.now() - 10 * 86_400_000) } });
    const { metrics } = (await b.get("/api/operations/week").expect(200)).body;
    expect(metrics).toContainEqual({ metric: "new_contacts", now: 1, before: 1 });
    expect((await member.get("/api/operations/week").expect(200)).body.metrics.map((m: { metric: string }) => m.metric)).not.toContain("income");
  });

  it("sends the numbers of the week once, on Monday morning", async () => {
    const { b } = await h.signedIn();
    const quiet = (await h.signedIn("quiet@example.com")).b;
    for (const x of [b, quiet]) await x.put("/api/business-settings", { timezone: "Africa/Cairo" }).expect(200);
    await add(b, "contacts", { name: "Sara" });
    const operations = h.app.get(OperationsService);
    const monday = new Date();
    monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7));
    const at = (hour: number) => new Date(monday.setUTCHours(hour, 0, 0, 0));
    await h.db.crm_contacts.updateMany({ data: { created_at: new Date(at(1).getTime() - 86_400_000) } });
    await operations.digest(at(3));
    expect(await told("weekly_digest")).toBe(0);
    await Promise.all([operations.digest(at(8)), operations.digest(at(8))]);
    await operations.digest(at(9));
    expect(await told("weekly_digest")).toBe(1);
    expect((await h.db.notifications.findFirst({ where: { type: "weekly_digest" } }))!.content).toContain("new contacts: 1");
  });

  it("lets the agent read reports and customers with the rights of the person", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const contact = await add(b, "contacts", { name: "Sara", phone: "0100" });
    const script = (...replies: object[]) => fake(() => replies.shift() ?? answer("Fine"));
    const ask = async (who: Browser, ...replies: object[]) => {
      const calls = script(...replies);
      await who.post("/api/agent/threads", { message: "Tell me", language: "en" }).expect(201);
      const seen = JSON.stringify(calls.at(-1)!.body.messages.filter((m: { role: string }) => m.role === "tool"));
      jest.restoreAllMocks();
      return seen;
    };
    for (const name of ["sales", "sales_performance", "follow_ups", "support", "calls", "reputation", "week", "goals", "finance", "finance_year", "stock", "projects"]) expect(await ask(b, tool("report", { name }))).not.toContain("error");
    expect(await ask(member, tool("report", { name: "finance" }))).toContain("Insufficient permissions.");
    expect(await ask(b, tool("report", { name: "constructor" }))).toContain("Unknown report.");
    expect(await ask(b, tool("customer_file", { id: contact.id }))).toContain("reachable");
    const file = await ask(member, tool("customer_file", { id: contact.id }));
    expect(file).toContain('\\"money\\":null');
    expect(await ask((await h.signedIn("other@example.com")).b, tool("customer_file", { id: contact.id }))).toContain("error");
  });

  it("remembers after a yes, keeps notes apart, and uses them later", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const replies: object[] = [tool("propose_action", { action: "remember", data: { text: "We close on Fridays" } })];
    const calls = fake(() => replies.shift() ?? answer("Fine"));
    const thread = (await b.post("/api/agent/threads", { message: "Remember that we close on Fridays" }).expect(201)).body;
    expect((await b.get("/api/agent/memos").expect(200)).body.notes).toEqual([]);
    await b.post(`/api/agent/threads/${thread.id}/decide`, { accept: true }).expect(200);
    const [note] = (await b.get("/api/agent/memos").expect(200)).body.notes;
    expect(note).toMatchObject({ text: "We close on Fridays", shared: false, mine: true });
    await b.post("/api/agent/threads", { message: "Hi" }).expect(201);
    expect(calls.at(-1)!.body.messages[0].content).toContain("We close on Fridays");
    await member.post("/api/agent/threads", { message: "Hi" }).expect(201);
    expect(calls.at(-1)!.body.messages[0].content).not.toContain("We close on Fridays");
    await member.post("/api/agent/memos", { kind: "note", text: "x", shared: true }).expect(403);
    const shared = (await b.post("/api/agent/memos", { kind: "prompt", text: "Who owes us?", shared: true }).expect(201)).body;
    expect((await member.get("/api/agent/memos").expect(200)).body).toMatchObject({ notes: [], prompts: [{ text: "Who owes us?", mine: false }] });
    await member.del(`/api/agent/memos/${shared.id}`).expect(404);
    await member.del(`/api/agent/memos/${note.id}`).expect(404);
    await b.del(`/api/agent/memos/${shared.id}`).expect(200);
  });

  it("writes the brief once a day and keeps it", async () => {
    const { b, org, user } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const calls = fake(() => answer("- One late task"));
    await add(b, "tasks", { title: "Send the offer", assignee_id: user.id, due_at: "2026-01-01T00:00:00Z" });
    expect((await b.get("/api/agent/brief?language=en").expect(200)).body.brief).toBeNull();
    expect((await b.post("/api/agent/brief", { language: "en" }).expect(200)).body.brief.text).toBe("- One late task");
    expect(calls[0].body.messages[1].content).toContain("Send the offer");
    expect((await b.get("/api/agent/brief?language=en").expect(200)).body.brief.text).toBe("- One late task");
    expect((await member.get("/api/agent/brief?language=en").expect(200)).body.brief).toBeNull();
    await member.post("/api/agent/brief", { language: "en" }).expect(200);
    expect(calls.at(-1)!.body.messages[1].content).not.toContain("income");
  });
});
