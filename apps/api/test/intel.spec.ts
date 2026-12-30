import { AiSpine } from "../src/ai/spine.service";
import { change } from "../src/business/intel/command.service";
import { grounded } from "../src/business/intel/numbers";
import type { Browser, Row } from "./catalog-kit";
import { books, day, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

let h: Harness;
const env = environment();
const { runner, customer, invoice, says, off } = books(() => h);
const { act, done, refused } = runner("business-intel");

beforeAll(async () => {
  env.start();
  h = await startApp();
});
beforeEach(() => h.reset());
afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.ELEVENLABS_API_KEY;
});
afterAll(async () => {
  env.end();
  await h.app.close();
});

const pay = (organization_id: string, invoice_id: string, amount: number, on = day()) => h.db.finance_payments.create({ data: { organization_id, invoice_id, amount, currency: "USD", paid_on: new Date(on), method: "cash" } });
const spend = (organization_id: string, amount: number) => h.db.finance_expenses.create({ data: { organization_id, amount, category: "other", spent_on: new Date(day()) } });
const deal = (organization_id: string, value: number, stage: string, data: object = {}) => h.db.crm_deals.create({ data: { organization_id, title: "Deal", value, stage, ...data } });
const intake = (organization_id: string, data: object = {}) => h.db.operations_intake.create({ data: { organization_id, intake_status: "pending_approval", ai_suggested_actions: [{ type: "create_task", parameters: { title: "Call back" } }], ...data } });
/** Income 1000, costs 300, one open deal of 2000 and one won of 5000, one lost. */
async function year(org: string) {
  const paid = await invoice(org, 1000, { status: "paid", paid_amount: 1000, paid_on: new Date(day()) });
  await pay(org, paid.id, 1000);
  await spend(org, 300);
  await deal(org, 2000, "qualified", { probability: 0.5 });
  await deal(org, 5000, "won", { probability: 1, closed_at: new Date() });
  await deal(org, 900, "lost", { closed_at: new Date() });
}

describe("numbers the AI wrote", () => {
  const read = (data: unknown, text: string) => { const g = grounded(data); return [g.read(text), g.left_out()]; };

  it("stay when they are in the data, however they are written", () => {
    expect(read({ income: 1250.5, rate: 40 }, "You earned 1,250.5 this month. That is 1.3k. The rate is 40%.")).toEqual(["You earned 1,250.5 this month. That is 1.3k. The rate is 40%.", 0]);
    expect(read({ income: 5000 }, "الدخل ٥٬٠٠٠ جنيه. أي ٥ آلاف.")).toEqual(["الدخل ٥٬٠٠٠ جنيه. أي ٥ آلاف.", 0]);
    expect(read({ a: 1 }, "Call the first 3 customers.")).toEqual(["Call the first 3 customers.", 0]);
  });

  it("go with their sentence when nobody counted them", () => {
    expect(read({ income: 1000 }, "Income is 1000. It will grow by 25%. Call them.")).toEqual(["Income is 1000. Call them.", 1]);
    expect(read({ income: 1000 }, "الدخل 9000 جنيه.")).toEqual(["", 1]);
  });
});

test("the change of a line is the last five days beside the five before", () => {
  expect(change([0, 0, 0, 0, 10, 0, 0, 0, 0, 15])).toBe(50);
  expect(change([0, 0, 0, 0, 0, 1, 1, 1, 1, 1])).toBeNull();
  expect(change([4, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe(-100);
});

describe("Business intelligence", () => {
  it("counts the whole business and lets the AI explain it", async () => {
    const { b, org } = await h.signedIn();
    await year(org.id);
    const calls = says({ summary: "You kept 700. Next month brings 9999.", insights: ["The pipeline holds 2000", "You will win 73% of them"], recommendations: ["Call the open deal"] });
    const r = await done(b, "generate_insights", { language: "en" });
    expect(r.snapshot.finance).toMatchObject({ income: 1000, expenses: 300, net: 700, total_invoices: 1 });
    expect(r.snapshot.sales).toMatchObject({ pipeline_value: 2000, weighted_pipeline: 6000, open_deals: 1, won_deals: 1, win_rate_pct: 50 });
    // What it made up is not passed on.
    expect(r).toMatchObject({ summary: "You kept 700.", insights: ["The pipeline holds 2000"], recommendations: ["Call the open deal"], left_out: 2, ai_failure: false });
    expect(calls).toHaveLength(1);
    expect(calls[0].body.model).toContain("mini");
    expect(await h.db.ai_usage.findFirstOrThrow({ where: { organization_id: org.id } })).toMatchObject({ skill: "generate_insights" });
  });

  it("still gives the numbers when the AI is down", async () => {
    const { b, org } = await h.signedIn();
    await year(org.id);
    says(null);
    expect(await done(b, "generate_insights")).toMatchObject({ status: "ok", summary: "", insights: [], ai_failure: true, ai_error: expect.any(String), snapshot: { finance: { net: 700 } } });
    expect(await done(b, "generate_report")).toMatchObject({ executive_summary: "", ai_failure: true, snapshot: { finance: { net: 700 } } });
    expect(await done(b, "ask_assistant", { question: "How are we doing?" })).toMatchObject({ answer: "", ai_failure: true });
  });

  it("writes a report with each day and the best customers", async () => {
    const { b, org } = await h.signedIn();
    await year(org.id);
    await customer(org.id, { name: "Best Buyer", total_spend: 1000 });
    says({ executive_summary: "Income was 1000.", highlights: ["Best Buyer spent 1000"], risks: ["One deal carries it"], recommendations: [] });
    const r = await done(b, "generate_report", { report_type: "quarterly", days: 7 });
    expect(r).toMatchObject({ report_type: "quarterly", executive_summary: "Income was 1000.", risks: ["One deal carries it"], top_customers: [{ name: "Best Buyer", spend: 1000 }] });
    expect(r.revenue_trend).toHaveLength(7);
    expect(r.revenue_trend.at(-1)).toEqual({ date: day(), revenue: 1000 });
    expect((await done(b, "generate_report", { report_type: "gossip" })).report_type).toBe("executive_summary");
  });

  it("answers a question from the numbers and says where they are from", async () => {
    const { b, org } = await h.signedIn();
    await year(org.id);
    await refused(b, "ask_assistant", { question: "  " }, "MISSING_QUESTION");
    await refused(b, "ask_assistant", {}, "MISSING_QUESTION");
    const calls = says("You kept 700.");
    const r = await done(b, "ask_assistant", { question: "What did we keep?" });
    expect(r).toMatchObject({ answer: "You kept 700.", ai_failure: false });
    expect(r.data_sources).toEqual(expect.arrayContaining(["finance", "sales"]));
    expect(JSON.stringify(calls[0].body.messages)).toContain('\\"net\\":700');
    says("You kept 123456.");
    expect(await done(b, "ask_assistant", { question: "What did we keep?" })).toMatchObject({ answer: "", ai_failure: true, ai_error: "unfounded_numbers", left_out: 1 });
  });

  it("shows money and staff only to those who may see them, and nothing of others", async () => {
    const { b, org } = await h.signedIn();
    await year(org.id);
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const { b: stranger } = await h.signedIn("other@example.com");
    says({ summary: "Fine" });
    const mine = (await member.get("/api/business-intel/dashboard").expect(200)).body;
    expect(mine.snapshot).toMatchObject({ finance: {}, hr: {}, time: {}, ai: {}, collections: {}, sales: { pipeline_value: 2000 } });
    expect(mine).toMatchObject({ revenue_trend: [], top_customers: [] });
    expect((await stranger.get("/api/business-intel/dashboard").expect(200)).body.snapshot).toMatchObject({ finance: { income: 0 }, sales: { pipeline_value: 0, win_rate_pct: null } });
    await off(org.id, "finance");
    expect((await b.get("/api/business-intel/dashboard").expect(200)).body.snapshot.finance).toEqual({});
    await off(org.id, "business-intel");
    await b.get("/api/business-intel/dashboard").expect(403);
    await act(b, "generate_insights").expect(403);
    expect((await act(b, "guess")).body.reason_code).toBe("UNKNOWN_ACTION");
  });
});

describe("The command center", () => {
  const page = async (b: Browser): Promise<Row> => (await b.get("/api/command-center").expect(200)).body;
  const by = (rows: Row[], key: string): Row => rows.find((r) => r.key === key)!;

  it("shows the whole workspace at once", async () => {
    const { b, org } = await h.signedIn();
    await year(org.id);
    await invoice(org.id, 400, { due_on: new Date(day(-3)) });
    await invoice(org.id, 100);
    await b.post("/api/records/tasks", { title: "Call" }).expect(201);
    await intake(org.id, { subject: "Wants a refund", criticality_score: 0.9, confidence_score: 0.6 });
    await intake(org.id, { intake_status: "approved" });
    const r = await page(b);
    expect(by(r.kpis, "revenue")).toMatchObject({ value: 1000, more: 1 });
    expect(by(r.kpis, "revenue").spark).toHaveLength(10);
    expect(by(r.kpis, "revenue").spark.at(-1)).toBe(1000);
    expect(by(r.kpis, "pipeline")).toMatchObject({ value: 2000, change: null });
    expect(by(r.kpis, "deals")).toMatchObject({ value: 1, more: 1 });
    expect(by(r.kpis, "tasks").value).toBe(1);
    expect(by(r.pulse, "collections").value).toBe(500);
    expect(by(r.modules, "finance")).toEqual({ key: "finance", href: "/finance", value: 500 });
    expect(by(r.agents, "finance").value).toBe(1);
    expect(r).toMatchObject({ currency: "USD", waiting: 1, intakes: [{ title: "Wants a refund", criticality: 0.9, confidence: 0.6 }], facts: { revenue: 1000, owed: 500, late: 1, late_sum: 400 }, intel: true });
    expect(r.activity.length).toBeGreaterThan(0);
  });

  it("names a suggestion without a subject by what it would do, and drops it once decided", async () => {
    const { b, org } = await h.signedIn();
    const row = await intake(org.id);
    expect((await page(b)).intakes).toMatchObject([{ id: row.id, title: "Call back" }]);
    await runner("operations-hub").done(b, "decide", { intake_id: row.id, decision: "reject", decision_token: `${row.id}:reject` });
    expect(await page(b)).toMatchObject({ waiting: 0, intakes: [] });
  });

  it("works for a workspace in which nothing happened yet", async () => {
    const { b } = await h.signedIn();
    const r = await page(b);
    expect(r).toMatchObject({ waiting: 0, intakes: [], activity: [], facts: { revenue: 0, owed: 0, late: 0, tickets: 0 } });
    for (const k of r.kpis) expect(k).toMatchObject({ value: 0, change: null });
  });

  it("leaves out what is off, what is not theirs and what belongs to others", async () => {
    const { b, org } = await h.signedIn();
    await year(org.id);
    await intake(org.id);
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const { b: stranger } = await h.signedIn("other@example.com");
    const theirs = await page(member);
    expect(theirs.kpis.map((k: Row) => k.key)).toEqual(["pipeline", "deals", "tasks"]);
    expect(theirs.modules.map((m: Row) => m.key)).not.toEqual(expect.arrayContaining(["finance"]));
    expect(theirs.facts).toMatchObject({ revenue: null, owed: null, late: 0 });
    expect(JSON.stringify(theirs.pulse)).not.toContain("collections");
    expect(await page(stranger)).toMatchObject({ waiting: 0, facts: { revenue: 0 } });
    for (const m of ["operations-hub", "sales", "finance", "business-intel"]) await off(org.id, m);
    const less = await page(b);
    expect(less).toMatchObject({ waiting: 0, intakes: [], intel: false });
    expect(less.kpis.map((k: Row) => k.key)).toEqual(["tasks"]);
    expect(less.agents.map((a: Row) => a.key)).toEqual(["support"]);
  });
});

describe("Talking with the agent", () => {
  const hear = (b: Browser, type = "audio/webm;codecs=opus", bytes = Buffer.from("sound")) => b.agent.post("/api/agent/transcribe").set("X-XSRF-TOKEN", b.token).attach("audio", bytes, { filename: "voice", contentType: type });

  it("writes down what was said", async () => {
    const { b, org } = await h.signedIn();
    const calls = fake(() => ({ text: "How many deals are open?" }));
    expect((await hear(b).expect(200)).body).toEqual({ status: "ok", text: "How many deals are open?" });
    expect(calls[0].path).toContain("/audio/transcriptions");
    expect(await h.db.ai_usage.findFirstOrThrow({ where: { organization_id: org.id } })).toMatchObject({ skill: "transcribe" });
  });

  it("takes silence for silence, and says when it did not work", async () => {
    const { b } = await h.signedIn();
    fake(() => ({ text: "  " }));
    expect((await hear(b).expect(200)).body.text).toBe("");
    jest.restoreAllMocks();
    fake(() => ({ status: 500 }));
    expect((await hear(b).expect(422)).body.reason_code).toBe("transcribe_failed");
    await hear(b, "text/plain").expect(422);
    await hear(b, "audio/webm", Buffer.alloc(0)).expect(422);
    await b.post("/api/agent/transcribe").expect(422);
  });

  it("answers with a sound, or says that the browser has to speak", async () => {
    const { b, org } = await h.signedIn();
    process.env.ELEVENLABS_API_KEY = "el";
    const calls: string[] = [];
    jest.spyOn(global, "fetch").mockImplementation(async (url) => { calls.push(String(url)); return new Response(Buffer.from([1, 2, 3])); });
    const res = await b.post("/api/agent/speak", { text: "Hello" }).buffer(true).parse((r, end) => { const all: Buffer[] = []; r.on("data", (d: Buffer) => all.push(d)); r.on("end", () => end(null, Buffer.concat(all))); }).expect(200);
    expect(res.headers).toMatchObject({ "content-type": "audio/mpeg", "cache-control": "no-store" });
    expect([...(res.body as Buffer)]).toEqual([1, 2, 3]);
    expect(calls).toEqual([expect.stringContaining("elevenlabs")]);
    expect(await h.db.ai_usage.findFirstOrThrow({ where: { organization_id: org.id } })).toMatchObject({ skill: "speak" });
    jest.restoreAllMocks();
    const silent = jest.spyOn(h.app.get(AiSpine), "speak").mockResolvedValue(null);
    expect((await b.post("/api/agent/speak", { text: "Hello" }).expect(502)).body.reason_code).toBe("tts_failed");
    silent.mockClear();
    await b.post("/api/agent/speak", { text: "  " }).expect(422);
    await b.post("/api/agent/speak", { text: "x".repeat(4001) }).expect(422);
    expect(silent).not.toHaveBeenCalled();
  });

  it("is closed where the agent is off, and to visitors", async () => {
    const { b, org } = await h.signedIn();
    await off(org.id, "agent");
    const calls = fake(() => ({ text: "x" }));
    await hear(b).expect(403);
    await b.post("/api/agent/speak", { text: "Hello" }).expect(403);
    await (await h.browser()).post("/api/agent/speak", { text: "Hello" }).expect(401);
    expect(calls).toHaveLength(0);
  });

  it("stops somebody who sends without end", async () => {
    const { b } = await h.signedIn();
    jest.spyOn(h.app.get(AiSpine), "speak").mockResolvedValue(Buffer.from("s"));
    for (let i = 0; i < 60; i++) await b.post("/api/agent/speak", { text: "Hi" }).expect(200);
    await b.post("/api/agent/speak", { text: "Hi" }).expect(429);
  });
});
