import type { Prisma } from "@prisma/client";
import { RemindersService } from "../src/business/reminders.service";
import type { Browser, Row } from "./catalog-kit";
import { books, day, environment } from "./finance-kit";
import { type Harness, startApp } from "./harness";

describe("Collections", () => {
  let h: Harness;
  const env = environment();
  const { runner, customer, invoice, says, connect, off, told } = books(() => h);
  const { act, done, refused } = runner("collections");
  const finance = runner("finance");
  beforeAll(async () => { h = await startApp(); });
  beforeEach(async () => { await h.reset(); env.start(); });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { env.end(); await h.app.close(); });

  /** Somebody who should have paid a thousand 15 days ago. */
  const late = async (org: string, data: Partial<Prisma.collection_casesUncheckedCreateInput> = {}, total = 1000) => {
    const debtor = await customer(org, { name: "Debtor", preferred_channel: "whatsapp" });
    const bill = await invoice(org, total, { contact_id: debtor.id, customer_name: "Debtor", due_on: new Date(day(-15)), overdue_at: new Date() });
    return h.db.collection_cases.create({ data: { organization_id: org, contact_id: debtor.id, invoice_id: bill.id, outstanding_amount: total, days_overdue: 15, ...data } });
  };
  const fresh = (id: string) => h.db.collection_cases.findUniqueOrThrow({ where: { id } });
  const manager = async () => { const { org } = await h.signedIn("admin@example.com"); return { ...(await h.signedIn("manager@example.com", "MANAGER", org.id)), org }; };
  const logs = (action: string) => h.db.collection_logs.count({ where: { action } });
  const RISK = { risk_score: 82, risk_factors: { payment_history: "poor" }, recommended_action: "escalate", predicted_days_to_pay: 20 };

  describe("the risk", () => {
    it("is asked for once a day", async () => {
      const { b, org } = await manager();
      const { id, contact_id } = await late(org.id);
      const calls = says(RISK);
      expect(await done(b, "risk_score", { case_id: id })).toMatchObject({ risk_score: 82, risk_level: "high", urgency: "high", cached: false, predicted_days_to_pay: 20 });
      expect((await h.db.crm_contacts.findUniqueOrThrow({ where: { id: contact_id! } })).collections_risk_score).toBe(82);
      expect(await done(b, "risk_score", { case_id: id })).toMatchObject({ risk_score: 82, cached: true });
      expect(calls).toHaveLength(1);
      expect(await done(b, "risk_score", { case_id: id, force_rescore: true })).toMatchObject({ cached: false });
      expect(await logs("ai_risk_score")).toBe(2);
    });

    it.each([[39, "low", "low"], [40, "medium", "medium"], [69, "medium", "medium"], [70, "high", "high"], [89, "high", "high"], [95, "critical", "high"], [400, "critical", "high"]])("%i is %s", async (risk_score, risk_level, urgency) => {
      const { b, org } = await manager();
      says({ ...RISK, risk_score });
      expect(await done(b, "risk_score", { case_id: (await late(org.id)).id })).toMatchObject({ risk_level, urgency });
    });

    it("that failed is not remembered", async () => {
      const { b, org } = await manager();
      const { id } = await late(org.id);
      says(null);
      expect(await done(b, "risk_score", { case_id: id })).toMatchObject({ risk_score: 50, ai_failure: true });
      expect(await fresh(id)).toMatchObject({ risk_score: null, risk_scored_at: null });
      jest.restoreAllMocks();
      says(RISK);
      expect(await done(b, "risk_score", { case_id: id })).toMatchObject({ risk_score: 82, cached: false });
    });
  });

  describe("a reminder", () => {
    it("goes out once a day, in the way the customer likes", async () => {
      const { b, org } = await manager();
      await connect(org.id, "whatsapp");
      const { id } = await late(org.id, { case_status: "overdue", risk_score: 80, risk_level: "high" });
      says({ subject: "Overdue", message: "Please pay now", follow_up_days: 3 });
      expect(await done(b, "generate_reminder", { case_id: id })).toMatchObject({ sent: true, tone: "urgent", urgency_level: 4, selected_channel: "whatsapp", message: "Please pay now", follow_up_days: 3 });
      expect(await fresh(id)).toMatchObject({ case_status: "reminder_sent" });
      expect(await done(b, "generate_reminder", { case_id: id })).toMatchObject({ status: "deferred", reason: "already_reminded_today", idempotent: true });
      expect(await logs("reminder_sent")).toBe(1);
      expect(await done(b, "generate_reminder", { case_id: id, force: true })).toMatchObject({ sent: true });
      expect(await done(b, "measure_recovery_attribution")).toMatchObject({ by_channel: { whatsapp: 2 }, recovered_total: 0, best_cadence: "3-day" });
    });

    it("that was held back does not count, and still has words when the AI is down", async () => {
      const { b, org } = await manager();
      const { id } = await late(org.id, { case_status: "overdue", risk_score: 80 });
      says(null);
      process.env.SEND_ENABLED = "false";
      expect(await done(b, "generate_reminder", { case_id: id })).toMatchObject({ sent: false, reason: "send_disabled" });
      expect(await logs("reminder_sent")).toBe(0);
      expect(await fresh(id)).toMatchObject({ case_status: "overdue" });
      delete process.env.SEND_ENABLED;
      await connect(org.id, "whatsapp");
      expect(await done(b, "generate_reminder", { case_id: id })).toMatchObject({ sent: true, ai_failure: true, message: expect.stringContaining("1000.00 USD") });
    });

    it("knows the channels of a customer", async () => {
      const { b, org } = await manager();
      const answer = await done(b, "select_channel", { case_id: (await late(org.id)).id });
      expect(answer.selected_channel).toBe("whatsapp");
      expect(answer.channel_rankings).toHaveLength(4);
    });
  });

  describe("an agreement", () => {
    it("is a promise with a day, and the newest one counts", async () => {
      const { b, org } = await manager();
      const { id } = await late(org.id);
      expect(await done(b, "record_promise_to_pay", { case_id: id, promise_amount: 500 })).toMatchObject({ status: "open", due: day(7), promise_amount: 500 });
      expect(await fresh(id)).toMatchObject({ promise_status: "active" });
      expect(await done(b, "record_promise_to_pay", { case_id: id, promise_date: day(5), promise_amount: 600, notes: "After payroll" })).toMatchObject({ status: "open" });
      expect((await h.db.collection_promises.findMany({ orderBy: { created_at: "asc" } })).map((p) => [Number(p.promise_amount), p.status])).toEqual([[500, "replaced"], [600, "open"]]);
      await refused(b, "record_promise_to_pay", { case_id: id, promise_date: day(-2) }, "invalid_date");
      await refused(b, "record_promise_to_pay", { case_id: id, promise_amount: -1 }, "invalid_amount");
    });

    it("that was not kept puts the case first again", async () => {
      const { b, org } = await manager();
      const broken = await late(org.id, { risk_score: 90, case_status: "reminder_sent" });
      const kept = await late(org.id);
      await late(org.id, { risk_score: 10 });
      for (const { id } of [broken, kept]) await done(b, "record_promise_to_pay", { case_id: id, promise_amount: 400 });
      await h.db.finance_payments.create({ data: { organization_id: org.id, invoice_id: kept.invoice_id, amount: 400, currency: "USD", paid_on: new Date(day()), method: "cash" } });
      await h.db.collection_promises.updateMany({ data: { promise_on: new Date(day(-3)) } });
      const reminders = h.app.get(RemindersService);
      await reminders.run();
      await reminders.run();
      expect(await fresh(broken.id)).toMatchObject({ promise_status: "broken", case_status: "follow_up" });
      expect(await fresh(kept.id)).toMatchObject({ promise_status: "kept", case_status: "pending" });
      expect([await told("promise_broken"), await logs("promise_broken")]).toEqual([1, 1]);
      expect((await done(b, "prioritize_worklist")).worklist[0]).toMatchObject({ case_id: broken.id, broken_promise: true, priority: 1 });
    });

    it("is one offer at a time, never more than was allowed", async () => {
      const { b, org } = await manager();
      const { id } = await late(org.id, { risk_score: 75, risk_level: "high" });
      says({ discount_pct: 15, rationale: "High risk" });
      expect(await done(b, "propose_settlement", { case_id: id, max_discount_pct: 20 })).toMatchObject({ offer_amount: 850, discount_pct: 15, requires_approval: false });
      await refused(b, "propose_settlement", { case_id: id }, "settlement_already_offered");
      // One that ended makes room for the next.
      await h.db.collection_settlements.updateMany({ data: { expires_at: new Date(Date.now() - 1000) } });
      jest.restoreAllMocks();
      says({ discount_pct: 90, rationale: "" });
      expect(await done(b, "propose_settlement", { case_id: id, max_discount_pct: 30 })).toMatchObject({ offer_amount: 700, requires_approval: true });
      expect(await h.db.collection_settlements.count({ where: { status: "active" } })).toBe(1);
      const other = await late(org.id, { risk_level: "high" });
      for (const max_discount_pct of [80, -1]) await refused(b, "propose_settlement", { case_id: other.id, max_discount_pct }, "invalid_discount_pct");
      await refused(b, "propose_settlement", { case_id: (await late(org.id, { risk_level: "low" })).id }, "not_eligible");
    });

    it("is a plan of the invoice itself", async () => {
      const { b, org } = await manager();
      const { id, invoice_id } = await late(org.id);
      expect((await done(b, "create_collection_plan", { case_id: id, count: 2, frequency: "monthly" })).installments).toHaveLength(2);
      expect(await h.db.finance_plans.count({ where: { invoice_id, status: "active" } })).toBe(1);
      await refused(b, "create_collection_plan", { case_id: id, count: 2 }, "plan_already_exists");
    });
  });

  describe("a case", () => {
    it("rests while the bill is disputed", async () => {
      const { b, org } = await manager();
      const { id } = await late(org.id);
      await refused(b, "handle_dispute", { case_id: id, resolved: true }, "not_disputed");
      expect(await done(b, "handle_dispute", { case_id: id, reason: "Wrong amount" })).toMatchObject({ paused: true, status: "disputed" });
      const calls = says({ subject: "x", message: "pay" });
      expect(await done(b, "generate_reminder", { case_id: id })).toMatchObject({ status: "deferred", reason: "disputed" });
      expect(calls).toHaveLength(0);
      expect(await done(b, "handle_dispute", { case_id: id, resolved: true })).toMatchObject({ paused: false, status: "follow_up" });
    });

    it("goes to legal or is written off, but not when the risk is low", async () => {
      const { b, org } = await manager();
      const { id } = await late(org.id);
      expect(await done(b, "escalate_legal", { case_id: id, escalation_type: "legal" })).toMatchObject({ status: "legal", intake_id: expect.any(String) });
      expect(await h.db.operations_intake.findFirstOrThrow()).toMatchObject({ channel: "billing", link: `/finance?case=${id}` });
      expect(await logs("escalated_legal")).toBe(1);
      expect(await done(b, "escalate_legal", { case_id: id, escalation_type: "write_off" })).toMatchObject({ status: "written_off", intake_id: null });
      await refused(b, "escalate_legal", { case_id: id }, "case_closed");
      const low = await late(org.id, { risk_level: "low" });
      await refused(b, "escalate_legal", { case_id: low.id }, "not_eligible");
      expect(await fresh(low.id)).toMatchObject({ case_status: "pending" });
    });

    it("is given to somebody of the team", async () => {
      const { b, org, user } = await manager();
      const { id } = await late(org.id);
      says({ reason: "Knows them", confidence: 0.9 });
      const stranger = await h.signedIn("stranger@example.com");
      await refused(b, "route_assignment", { case_id: id, user_id: stranger.user.id }, "member_not_found");
      expect(await done(b, "route_assignment", { case_id: id, user_id: user.id })).toMatchObject({ assigned_to: user.id, reason: "Knows them" });
      const seen = (await b.get(`/api/collections/cases?assigned_to=${user.id}`).expect(200)).body.cases;
      expect(seen).toMatchObject([{ id, assignee: "User", outstanding: 1000 }]);
      expect((await done(b, "prioritize_worklist", { assignee_id: stranger.user.id })).worklist).toEqual([]);
    });

    it("has no page to pay at yet, and says so", async () => {
      const { b, org } = await manager();
      const said = await refused(b, "generate_payment_link", { case_id: (await late(org.id)).id }, "payment_link_unavailable");
      expect(said.payment_url).toBeUndefined();
    });

    it("walks from the day it is late to the day it is paid", async () => {
      const { b, org } = await manager();
      const admin = (await h.signedIn("second@example.com", "ADMIN", org.id)).b;
      const { id: contact_id } = await customer(org.id);
      const bill = await invoice(org.id, 500, { contact_id, due_on: new Date(day(-5)) });
      await finance.done(admin, "mark_overdue");
      const { cases } = (await b.get("/api/collections/cases").expect(200)).body;
      expect(cases).toMatchObject([{ invoice_id: bill.id, status: "pending", days_overdue: 5, outstanding: 500 }]);
      const case_id = cases[0].id;
      says({ ...RISK, risk_score: 55 });
      expect(await done(b, "risk_score", { case_id })).toMatchObject({ risk_level: "medium" });
      await done(b, "record_promise_to_pay", { case_id, promise_amount: 500 });
      await finance.done(admin, "record_payment", { invoice_id: bill.id, amount: 200 });
      expect(Number((await fresh(case_id)).outstanding_amount)).toBe(300);
      await finance.done(admin, "record_payment", { invoice_id: bill.id, amount: 300 });
      expect(await fresh(case_id)).toMatchObject({ case_status: "paid", promise_status: "kept" });
      expect(await done(b, "measure_recovery_attribution")).toMatchObject({ recovered_total: 500 });
      expect((await b.get("/api/collections/cases").expect(200)).body.cases).toEqual([]);
      expect((await b.get("/api/collections/cases?status=all").expect(200)).body.cases).toHaveLength(1);
      const { logs: history, promises } = (await b.get(`/api/collections/cases/${case_id}`).expect(200)).body;
      expect(history.map((l: Row) => l.action).sort()).toEqual(["ai_risk_score", "payment_received", "promise_recorded"]);
      expect(promises).toMatchObject([{ status: "kept", amount: 500 }]);
      for (const action of ["risk_score", "generate_reminder", "record_promise_to_pay"]) await refused(b, action, { case_id }, "case_closed");
      // The payment is taken back: the case is open again.
      const last = await h.db.finance_payments.findFirstOrThrow({ where: { amount: 300 } });
      await admin.del(`/api/finance/invoices/${bill.id}/payments/${last.id}`).expect(200);
      expect(await fresh(case_id)).toMatchObject({ case_status: "pending" });
    });
  });

  it("ranks by what an hour of work brings", async () => {
    const { b, org } = await manager();
    await late(org.id, { risk_score: 90 });
    const best = await late(org.id, { risk_score: 10 });
    const { worklist } = await done(b, "prioritize_worklist", { limit: 10 });
    expect(worklist).toMatchObject([{ case_id: best.id, priority: 1, expected_recovery: 900, probability: 0.9 }, { priority: 2, expected_recovery: 100 }]);
    expect((await done(b, "prioritize_worklist", { limit: 1 })).worklist).toHaveLength(1);
  });

  it("reads a message without doing anything", async () => {
    const { b, org } = await manager();
    const { id } = await late(org.id);
    says({ intent: "promise", promise_date: "2030-01-05", promise_amount: 600, sentiment: "wat" });
    expect(await done(b, "detect_payment_intent", { message_text: "I will pay 600 on the 5th" })).toMatchObject({ intent: "promise", promise_date: "2030-01-05", promise_amount: 600, sentiment: "neutral" });
    expect(await h.db.collection_promises.count()).toBe(0);
    await refused(b, "detect_payment_intent", { message_text: " " }, "VALIDATION");
    jest.restoreAllMocks();
    says({ strategy: "sing", reason: "" });
    expect(await done(b, "recommend_strategy", { case_id: id, risk_score: 95 })).toMatchObject({ strategy: "legal" });
    expect(await done(b, "recommend_strategy", { risk_score: 75 })).toMatchObject({ strategy: "settlement" });
    expect(await done(b, "recommend_strategy", {})).toMatchObject({ strategy: "remind" });
  });

  it("looks at all debts together, and never expects more than there is", async () => {
    const { b, org } = await manager();
    await late(org.id);
    await late(org.id, { case_status: "paid" });
    says({ summary: "One debt", predicted_recovery_30d: 5000, predicted_recovery_60d: 700, predicted_recovery_90d: "x", recommendations: ["Call"] });
    expect(await done(b, "analyze_portfolio")).toMatchObject({ open_cases: 1, total_outstanding: 1000, predicted_recovery_30d: 1000, predicted_recovery_60d: 700, predicted_recovery_90d: 0, recommendations: ["Call"] });
  });

  it("is for managers, and for their own workspace", async () => {
    const { b, org } = await manager();
    const { id } = await late(org.id);
    const member = (await h.signedIn("member@example.com", "USER", org.id)).b;
    for (const action of ["risk_score", "propose_settlement", "prioritize_worklist", "record_promise_to_pay"]) await refused(member, action, { case_id: id }, "permission_denied");
    await member.get("/api/collections/cases").expect(403);
    const other = await h.signedIn("other@example.com");
    expect((await other.b.get("/api/collections/cases").expect(200)).body.cases).toEqual([]);
    await other.b.get(`/api/collections/cases/${id}`).expect(422);
    for (const action of ["risk_score", "generate_reminder", "escalate_legal", "select_channel"]) await refused(other.b as Browser, action, { case_id: id }, "case_not_found");
    await off(org.id, "collections");
    expect((await act(b, "prioritize_worklist")).status).toBe(403);
  });
});
