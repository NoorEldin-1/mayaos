import { lookup } from "dns/promises";
import { churnOf, offerOf } from "../src/business/rim/shield.service";
import { names } from "../src/business/rim/config";
import { domainOf } from "../src/business/rim/competitors.service";
import { RimExecutor } from "../src/business/rim/executor.service";
import { deltaOf, RimLearning } from "../src/business/rim/learning.service";
import { RimRounds } from "../src/business/rim/rounds.service";
import { foresee } from "../src/business/rim/sword.service";
import { HubDecisions } from "../src/business/hub/decisions.service";
import type { Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { type Call, fake, type Harness, startApp } from "./harness";

jest.mock("dns/promises", () => ({ lookup: jest.fn() }));

let h: Harness;
const env = environment();
const { runner, customer, connect, told } = books(() => h);
const { done, refused } = runner("reputation");
const hub = runner("operations-hub");
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);

/** Every call of this module, answered by what its task is about. Undefined: the AI is down. */
const ANSWERS: [string, string][] = [["Score how this customer feels", "felt"], ["win them back", "offer"], ["complaints about another business", "trouble"], ["have trouble", "campaign"], ["what customers praise", "gaps"], ["pricing page", "price"], ["usually campaigns", "strategy"], ["likely compete", "rivals"], ["promises with what its customers", "drift"]];
const FELT = { score: 2, signals: ["cancel_intent", "refund_demand", "made_up"] };
const OFFER = { offer_type: "gift", message_body: "We are sorry. A gift worth 500 USD waits for you. Please give us another chance." };
const TROUBLE = { type: "outage", severity: 9, summary: "Their service is down. It cost them 7000 customers.", confidence: 0.8 };
const CAMPAIGN = { recommended_action: "switch_campaign", ad_copy_variants: ["Leave Rival Inc today", "Save 70% now", "A service that stays up"], targeting_keywords: ["reliable", "rival inc alternative"], estimated_budget: { min: 200, max: 9000 } };
const says = (answers: Record<string, unknown> = {}, pages: Record<string, unknown> = {}) =>
  fake(({ path, body }) => {
    const input = body as { input?: string[]; messages?: { role: string; content: string }[] };
    if (path.includes("/embeddings")) return { data: input.input!.map((t, index) => ({ index, embedding: t.includes("PROMISE") ? [1, 0, 0] : [0, 1, 0] })), usage: { prompt_tokens: 5 } };
    if (path.includes("chat/completions")) {
      const system = input.messages!.find((m) => m.role === "system")!.content;
      const key = ANSWERS.find(([word]) => system.includes(word))?.[1];
      const answer = key ? { felt: FELT, offer: OFFER, trouble: TROUBLE, campaign: CAMPAIGN, ...answers }[key] : undefined;
      return answer ? { model: "gpt-4o-mini", choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 20, completion_tokens: 10 } } : { status: 500, error: { message: "down" } };
    }
    if (path.includes("messages")) return { messages: [{ id: "wa1" }] };
    const page = Object.entries(pages).find(([part]) => path.includes(part));
    return page ? (page[1] as object) : { status: 404 };
  });
const spoke = (calls: Call[]) => calls.filter((c) => c.path.includes("chat/completions") || c.path.includes("embeddings"));

const paid = async (tier = "ULTIMATE", email = "owner@example.com") => {
  const signed = await h.signedIn(email);
  await h.db.organizations.update({ where: { id: signed.org.id }, data: { subscription_tier: tier, industry: "Coffee" } });
  return signed;
};
/** Somebody who is here for longer than a month. */
const settled = (organization_id: string, data: object = {}) => h.db.rim_config.upsert({ where: { organization_id }, create: { organization_id, activated_at: ago(60), ...data }, update: data });
let n = 0;
const opinion = (organization_id: string, content: string, over: object = {}) => h.db.reputation_items.create({ data: { organization_id, source: "google", external_id: `r${n++}`, content, sentiment: "negative", posted_at: new Date(), ...over } });
const complaints = async (org: string, times: number, about = "Rival Inc") => { for (let i = 0; i < times; i++) await opinion(org, `${about} is down again, number ${i}`); };
const rival = (organization_id: string, over: object = {}) => h.db.competitors.create({ data: { organization_id, name: "Rival Inc", ...over } });
const ticket = async (organization_id: string, over: object = {}, body = "This is terrible, I want to cancel and get a refund.") => {
  const row = await h.db.support_tickets.create({ data: { organization_id, number: ++n, subject: "Late", contact_name: "Omar", sentiment: "angry", ...over } });
  await h.db.support_messages.create({ data: { organization_id, ticket_id: row.id, body } });
  return row;
};
const approve = async (b: Awaited<ReturnType<Harness["browser"]>>, intake_id: string, decision = "approve") => hub.act(b, "decide", { intake_id, decision, decision_token: `t${++n}` });
const intakes = (organization_id: string) => h.db.operations_intake.findMany({ where: { organization_id }, orderBy: { created_at: "asc" } });

beforeAll(async () => {
  env.start();
  Object.assign(process.env, { AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "" });
  h = await startApp();
});
beforeEach(async () => {
  await h.reset();
  jest.mocked(lookup).mockImplementation((async (host: string) => [{ address: host.includes("inside") ? "10.0.0.5" : "93.184.216.34", family: 4 }]) as never);
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  for (const key of ["AI_RETRY_SLEEP_MS", "AI_TEXT_FALLBACKS"]) delete process.env[key];
  env.end();
  await h.app.close();
});

describe("the numbers", () => {
  it("says how likely somebody leaves", () => {
    expect([churnOf(2, 2), churnOf(1, 9), churnOf(10, 0)]).toEqual([0.56, 0.72, 0.05]);
  });

  it("never offers more than the plan allows, and never less than 10 below it", () => {
    // 2% of 12000 is 240, a fifth of a month is 200.
    expect([offerOf(12_000, 1000), offerOf(12_000, 100), offerOf(120, 1000), offerOf(0, 1000), offerOf(0, 5), offerOf(1_000_000, 500)]).toEqual([200, 100, 10, 10, 5, 500]);
  });

  it("learns within its limits", () => {
    expect([deltaOf("trigger_recovery", "success", {}), deltaOf("trigger_recovery", "paradox_confirmed", {}), deltaOf("trigger_recovery", "not_evaluated", {})]).toEqual([0.08, 0.15, 0]);
    expect([4, 2, 0.5, 0.1].map((roi) => deltaOf("hunt_competitor_vulnerability", "success", { roi }))).toEqual([0.2, 0.05, -0.05, -0.15]);
    expect(deltaOf("hunt_competitor_vulnerability", "not_evaluated", {})).toBe(0);
    expect([deltaOf("analyze_feature_gap", "tenant_rejected", {}), deltaOf("monitor_pricing", "tenant_rejected", {}), deltaOf("competitor_auto_discovery", "tenant_rejected", {})]).toEqual([-0.02, -0.03, -0.05]);
  });

  it("knows a name from a part of a word, in both languages", () => {
    expect([names("Apex is down", "apex"), names("the apexes", "Apex"), names("خدمة نون سيئة", "نون"), names("قانون جديد", "نون"), names("a+b (c)", "A+B (C)")]).toEqual([true, false, true, false, true]);
    expect([domainOf("https://www.Rival.com/x"), domainOf("rival.com"), domainOf("rival"), domainOf("")]).toEqual(["rival.com", "rival.com", null, null]);
  });

  it("foresees the month most of it happened in", () => {
    const now = new Date("2026-06-20T00:00:00Z");
    const march = Array.from({ length: 14 }, () => new Date("2026-03-05T00:00:00Z"));
    expect(foresee(march, now)).toBeNull();
    expect(foresee([...march, new Date("2026-05-01T00:00:00Z")], now)).toEqual({ date: new Date("2027-03-15T00:00:00Z"), confidence: 1, pattern: { peak_month: 3, event_count: 15 } });
    const spread = Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(2025, i % 12, 3)));
    expect(foresee(spread, now)!.confidence).toBe(0.48);
  });
});

describe("what the plan allows", () => {
  it("is nothing without one, and nobody pays for asking", async () => {
    const { b } = await h.signedIn();
    const calls = says();
    expect((await refused(b, "trigger_recovery", { message: "cancel please" }, "QUOTA_EXCEEDED")).reason).toBe("shield_not_in_plan");
    await refused(b, "detect_semantic_drift", {}, "QUOTA_EXCEEDED");
    await refused(b, "hunt_competitor_vulnerability", {}, "SWORD_NOT_IN_PLAN");
    await refused(b, "analyze_feature_gap", {}, "FEATURE_GAP_NOT_IN_PLAN");
    await refused(b, "monitor_pricing", {}, "PRICING_NOT_IN_PLAN");
    await refused(b, "predict_strike", {}, "PREDICT_NOT_IN_PLAN");
    await refused(b, "competitor_auto_discovery", {}, "DISCOVERY_NOT_IN_PLAN");
    await refused(b, "add_competitor", { name: "Rival" }, "MANUAL_LIMIT_REACHED");
    await b.put("/api/reputation/guard", { enabled: true }).expect(422);
    expect(calls).toEqual([]);
  });

  it("differs by plan, and a workspace can have its own", async () => {
    const { b, org } = await paid("PRO");
    says();
    await refused(b, "monitor_pricing", {}, "PRICING_NOT_IN_PLAN");
    for (const name of ["A1", "B2", "C3", "D4", "E5"]) await done(b, "add_competitor", { name });
    expect((await refused(b, "add_competitor", { name: "F6" }, "MANUAL_LIMIT_REACHED")).limit).toBe(5);
    await settled(org.id, { overrides: { manual_competitors: null, sword_pricing: true } });
    await done(b, "add_competitor", { name: "F6" });
    expect(await done(b, "monitor_pricing")).toMatchObject({ reason: "no_pricing_url", changes_detected: 0 });
    expect((await done(b, "get_rim_dashboard")).features_enabled).toEqual({ shield: true, sword_vulnerability: true, sword_feature_gap: true, sword_pricing: true, sword_predict: false });
  });

  it("is for managers", async () => {
    const { org } = await paid();
    const { b } = await h.signedIn("staff@example.com", "USER", org.id);
    await refused(b, "get_rim_dashboard", {}, "permission_denied");
    await b.get("/api/reputation/guard").expect(403);
    const { b: manager } = await h.signedIn("manager@example.com", "MANAGER", org.id);
    await manager.get("/api/reputation/guard").expect(200);
    await manager.put("/api/reputation/guard", { enabled: true }).expect(403);
  });
});

describe("the promise and what customers say", () => {
  const words = async (org: string) => {
    for (let i = 0; i < 3; i++) {
      await h.db.knowledge_chunks.create({ data: { organization_id: org, source_type: "document", source_id: "x", chunk_index: i, content: `PROMISE reliable fast support number ${i}` } });
      await opinion(org, `REALITY slow confusing broken number ${i}`);
    }
  };

  it("measures the distance, raises the alarm, and stops attacking others", async () => {
    const { b, org } = await paid();
    await words(org.id);
    says({ drift: { gap_keywords: ["slow", "confusing", "broken", "fourth"], suggested_actions: ["improve_speed"] } });
    expect(await done(b, "detect_semantic_drift")).toMatchObject({ overall_drift: 1, level: "crisis", gap_keywords: ["slow", "confusing", "broken"], alert_triggered: true, offensive_paused: true, promises_sample_count: 3, reality_sample_count: 3 });
    expect(await h.db.rim_drift_snapshots.count({ where: { alert_triggered: true } })).toBe(1);
    expect(await told("rim_drift_alert")).toBe(1);
    await rival(org.id);
    await complaints(org.id, 6);
    expect(await done(b, "hunt_competitor_vulnerability")).toMatchObject({ reason: "paused_for_shield_recovery", crises_detected: [] });
    // Looked at again while nothing changed: the same alarm is not told twice.
    await done(b, "detect_semantic_drift");
    expect(await told("rim_drift_alert")).toBe(1);
  });

  it("says when there is too little, and when the AI cannot compare", async () => {
    const { b, org } = await paid();
    let calls = says();
    expect(await refused(b, "detect_semantic_drift", {}, "INSUFFICIENT_DATA")).toMatchObject({ promises_sample_count: 0, reality_sample_count: 0 });
    expect(calls).toEqual([]);
    await words(org.id);
    calls = fake(() => ({ status: 500, error: { message: "down" } }));
    await refused(b, "detect_semantic_drift", {}, "EMBEDDING_UNAVAILABLE");
    expect(await h.db.rim_drift_snapshots.count()).toBe(0);
  });
});

describe("a customer who may leave", () => {
  it("asks for an offer that stays inside the numbers", async () => {
    const { b, org } = await paid();
    says();
    const r = await done(b, "trigger_recovery", { message: "This is terrible, I want to cancel and get a refund." });
    expect(r).toMatchObject({ action: "asked", sentiment_score: 2, signals: ["cancel_intent", "refund_demand"], churn_probability: 0.56, offer_type: "gift", offer_value: 10, candidate_status: "pending_approval" });
    // The 500 the AI made up is not promised to anybody.
    expect(r.message_body).toBe("We are sorry. Please give us another chance.");
    const [intake] = await intakes(org.id);
    expect(intake).toMatchObject({ id: r.operations_intake_id, tag: "trigger_recovery", tag_source: "ai-reputation", intake_status: "pending_approval", channel: "reputation", pending_reason: "criticality" });
    expect(JSON.stringify(intake.ai_suggested_actions)).toContain("another chance");
    expect(await told("ops_approval_needed")).toBe(1);
    expect(await h.db.messages.count({ where: { direction: "out" } })).toBe(0);
  });

  it("halves the most an offer may cost in the first month", async () => {
    const { b, org } = await paid("STANDARD");
    says();
    const rich = await customer(org.id, { total_spend: 100_000 });
    expect((await done(b, "trigger_recovery", { ticket_id: (await ticket(org.id, { contact_id: rich.id })).id })).offer_value).toBe(25);
    await settled(org.id, { activated_at: ago(60) });
    const other = await customer(org.id, { total_spend: 100_000, email: "b@example.com", phone: "+201000000002" });
    expect((await done(b, "trigger_recovery", { ticket_id: (await ticket(org.id, { contact_id: other.id })).id })).offer_value).toBe(50);
  });

  it("leaves out who should get none, before the AI is asked", async () => {
    const { b, org } = await paid();
    const calls = says();
    const from = async (data: object, i: number) => ticket(org.id, { contact_id: (await customer(org.id, { email: `c${i}@example.com`, phone: `+20100000010${i}`, ...data })).id });
    expect(await done(b, "trigger_recovery", { ticket_id: (await from({ collections_risk_score: 70 }, 1)).id })).toMatchObject({ action: "skipped", reason: "delinquent_excluded" });
    expect(await done(b, "trigger_recovery", { ticket_id: (await from({ total_spend: 99 }, 2)).id })).toMatchObject({ action: "logged", reason: "ltv_below_minimum" });
    await refused(b, "trigger_recovery", { ticket_id: "nobody" }, "TICKET_NOT_FOUND");
    await refused(b, "trigger_recovery", {}, "NO_CONTENT");
    expect(calls).toEqual([]);
    const known = await from({ total_spend: 5000 }, 3);
    expect((await done(b, "trigger_recovery", { ticket_id: String(known.number) })).action).toBe("asked");
    const spent = calls.length;
    const again = await ticket(org.id, { contact_id: known.contact_id });
    expect(await done(b, "trigger_recovery", { ticket_id: again.id })).toMatchObject({ action: "skipped", reason: "cooldown_active" });
    expect(calls).toHaveLength(spent);
    await h.db.rim_recovery_candidates.updateMany({ data: { created_at: ago(31) } });
    expect((await done(b, "trigger_recovery", { ticket_id: again.id })).action).toBe("asked");
  });

  it("makes no offer to somebody who is not angry, or when the AI is away", async () => {
    const { b } = await paid();
    says({ felt: { score: 4, signals: [] } });
    expect(await done(b, "trigger_recovery", { message: "It was a bit late" })).toMatchObject({ action: "logged", reason: "sentiment_not_angry", sentiment_score: 4, churn_probability: 0.23 });
    says({ felt: undefined });
    expect(await done(b, "trigger_recovery", { message: "cancel" })).toMatchObject({ action: "logged", reason: "ai_unavailable", ai_failure: true });
    says({ offer: undefined });
    expect(await done(b, "trigger_recovery", { message: "cancel" })).toMatchObject({ action: "logged", reason: "ai_unavailable", ai_failure: true });
    expect([await h.db.rim_recovery_candidates.count(), await h.db.operations_intake.count()]).toEqual([0, 0]);
  });

  it("sends it once a manager says yes, and leaves a task to keep the promise", async () => {
    const { b, org } = await paid();
    await connect(org.id, "whatsapp");
    says();
    const card = await h.db.integrations.findFirstOrThrow({ where: { organization_id: org.id } });
    const chat = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel: "whatsapp", contact_id: "201000000001", last_message_at: new Date(), window_expires_at: ago(-1) } });
    const r = await done(b, "trigger_recovery", { ticket_id: (await ticket(org.id, { conversation_id: chat.id, channel: "whatsapp" })).id });
    const answer = (await approve(b, r.operations_intake_id)).body as Row;
    expect(answer).toMatchObject({ status: "executed", actions: [{ type: "rim_action", status: "executed" }] });
    const row = await h.db.rim_recovery_candidates.findUniqueOrThrow({ where: { id: r.recovery_candidate_id } });
    expect(["sent", "approved"]).toContain(row.status);
    expect(row.executed_at).not.toBeNull();
    const tasks = await h.db.work_tasks.findMany({ where: { source: "rim_action" } });
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toContain("Omar");
    // Tried again it stays as it is.
    expect(await done(b, "execute_action", { operations_intake_id: r.operations_intake_id })).toMatchObject({ overall_status: "success", idempotent: true });
    expect(await h.db.work_tasks.count({ where: { source: "rim_action" } })).toBe(1);
    expect(await h.db.messages.count({ where: { direction: "out" } })).toBeLessThanOrEqual(1);
  });

  it("does not send an offer that is over, over the limit, or beyond the month", async () => {
    const { b, org } = await paid("STANDARD");
    says();
    const ask = async (message: string) => done(b, "trigger_recovery", { message });
    const old = await ask("cancel one");
    await h.db.rim_recovery_candidates.update({ where: { id: old.id }, data: { expires_at: ago(1) } });
    expect((await approve(b, old.operations_intake_id)).body.actions[0]).toMatchObject({ status: "failed", last_error_class: "permanent", detail: expect.stringContaining("48 hours") });
    expect(await h.db.rim_recovery_candidates.findUnique({ where: { id: old.id } })).toMatchObject({ status: "expired", executed_at: null });
    const dear = await ask("cancel two");
    await h.db.rim_recovery_candidates.update({ where: { id: dear.id }, data: { offer_value: 51 } });
    expect((await approve(b, dear.operations_intake_id)).body.actions[0]).toMatchObject({ status: "failed", detail: expect.stringContaining("more than your plan allows") });
    const late = await ask("cancel three");
    await h.db.rim_recovery_candidates.createMany({ data: Array.from({ length: 5 }, () => ({ organization_id: org.id, sentiment_score: 1, churn_probability: 0.5, offer_type: "gift", offer_value: 10, message_body: "x", message_language: "en", status: "sent", executed_at: new Date(), expires_at: new Date() })) });
    expect((await approve(b, late.operations_intake_id)).body.actions[0]).toMatchObject({ status: "failed", detail: expect.stringContaining("used up") });
    expect(await h.db.work_tasks.count({ where: { source: "rim_action" } })).toBe(0);
    expect((await refused(b, "trigger_recovery", { message: "cancel four" }, "QUOTA_EXCEEDED")).reason).toBe("monthly_recovery_limit");
  });

  it("does nothing before somebody agreed, and learns from a no", async () => {
    const { b, org } = await paid();
    says();
    const r = await done(b, "trigger_recovery", { message: "cancel" });
    expect(await refused(b, "execute_action", { operations_intake_id: r.operations_intake_id }, "NOT_APPROVED")).toMatchObject({ intake_status: "pending_approval" });
    await refused(b, "execute_action", { operations_intake_id: "nobody" }, "INTAKE_NOT_FOUND");
    await approve(b, r.operations_intake_id, "reject");
    await refused(b, "execute_action", { operations_intake_id: r.operations_intake_id }, "NOT_APPROVED");
    await done(b, "get_rim_dashboard");
    expect(await h.db.rim_recovery_candidates.findUnique({ where: { id: r.id } })).toMatchObject({ status: "rejected" });
    expect(await h.db.rim_learning_metrics.findMany({ where: { organization_id: org.id } })).toMatchObject([{ skill_name: "trigger_recovery", actual_outcome: "tenant_rejected", confidence_delta: 0 }]);
  });

  it("lets a request go after 72 hours", async () => {
    const { b, org } = await paid();
    says();
    const r = await done(b, "trigger_recovery", { message: "cancel" });
    await h.db.operations_intake.update({ where: { id: r.operations_intake_id }, data: { created_at: new Date(Date.now() - 73 * 3_600_000) } });
    await h.app.get(HubDecisions).expire();
    expect((await approve(b, r.operations_intake_id)).status).toBe(400);
    await done(b, "get_rim_dashboard");
    expect(await h.db.rim_recovery_candidates.findFirst({ where: { organization_id: org.id } })).toMatchObject({ status: "expired" });
  });
});

describe("the limits of asking", () => {
  it("three of a kind in a day, twenty that wait, ten in an hour, fifty in a day", async () => {
    const { b, org } = await paid();
    const calls = says();
    for (const word of ["one", "two", "three"]) await done(b, "trigger_recovery", { message: `cancel ${word}` });
    const spent = calls.length;
    expect((await refused(b, "trigger_recovery", { message: "cancel four" }, "APPROVALS_FULL")).reason).toBe("same_type_today");
    expect(calls).toHaveLength(spent);
    const ask = (count: number, over: object) => h.db.operations_intake.createMany({ data: Array.from({ length: count }, () => ({ organization_id: org.id, tag: "monitor_pricing", tag_source: "ai-reputation", ...over })) });
    const start = new Date(new Date().setUTCHours(0, 0, 0, 0));
    const why = async () => (await refused(b, "trigger_recovery", { message: "cancel" }, "APPROVALS_FULL")).reason;
    await h.db.operations_intake.deleteMany({});
    await ask(20, { intake_status: "pending_approval", created_at: ago(2) });
    expect(await why()).toBe("too_many_waiting");
    await h.db.operations_intake.deleteMany({});
    await ask(10, { intake_status: "executed" });
    expect(await why()).toBe("too_many_this_hour");
    await h.db.operations_intake.deleteMany({});
    // Around midnight these fifty are of this hour as well.
    await ask(50, { intake_status: "executed", created_at: start });
    expect(["too_many_today", "too_many_this_hour"]).toContain(await why());
  });
});

describe("the competitors", () => {
  it("adds, lists, stops, watches again and throws out for good", async () => {
    const { b, org } = await paid();
    const calls = says();
    const added = await done(b, "add_competitor", { name: "Rival Inc", url: "https://www.rival.com/home", override_metadata: { competition_type: "aspirational", size_match: "huge" } });
    expect(added).toMatchObject({ competitor_status: "added", competitor: { name: "Rival Inc", domain: "rival.com", competition_type: "aspirational" } });
    expect(await done(b, "add_competitor", { domain: "rival.com" })).toMatchObject({ competitor_status: "duplicate", tracked_competitor_id: added.tracked_competitor_id });
    expect(await done(b, "add_competitor", { url: "https://apex.example" })).toMatchObject({ name: "Apex", competitor_status: "added" });
    await refused(b, "add_competitor", {}, "MISSING_NAME_OR_URL");
    await refused(b, "add_competitor", { name: "Zed", pricing_url: "http://zed.example/prices" }, "INVALID_PRICING_URL");
    expect(await done(b, "add_competitor", { name: "rival inc", pricing_url: "https://rival.com/prices" })).toMatchObject({ competitor_status: "updated" });
    expect(await done(b, "list_competitors", { sort_by: "name" })).toMatchObject({ total_count: 2, competitors: [{ name: "Apex" }, { name: "Rival Inc", size_match: "similar", pricing_url: "https://rival.com/prices", confirmed: true, monitoring_state: { active_crises_count: 0, upcoming_predicted_strike: null } }] });
    expect(await done(b, "remove_competitor", { competitor_id: added.id })).toMatchObject({ mode_applied: "soft_deactivate", history_retained: true });
    expect((await done(b, "list_competitors")).total_count).toBe(1);
    expect(await done(b, "add_competitor", { name: "Rival Inc" })).toMatchObject({ competitor_status: "reactivated" });
    await refused(b, "remove_competitor", { competitor_id: added.id, mode: "permanent_discard", discard_reason: "no" }, "INVALID_INPUT");
    expect(await done(b, "remove_competitor", { competitor_id: added.id, mode: "permanent_discard", discard_reason: "Different market segment" })).toMatchObject({ mode_applied: "permanent_discard" });
    expect(await h.db.rim_discarded_competitors.findMany({ where: { organization_id: org.id } })).toMatchObject([{ name: "Rival Inc", domain: "rival.com" }]);
    await refused(b, "remove_competitor", { competitor_id: added.id }, "COMPETITOR_NOT_FOUND");
    const { b: other } = await paid("ULTIMATE", "other@example.com");
    await refused(other, "remove_competitor", { competitor_id: (await h.db.competitors.findFirstOrThrow()).id }, "COMPETITOR_NOT_FOUND");
    expect(calls).toEqual([]);
  });

  it("suggests some, marks them as not checked, and does not repeat what was thrown out", async () => {
    const { b, org } = await paid();
    await h.db.rim_discarded_competitors.create({ data: { organization_id: org.id, name: "Gone Co", domain: "gone.example", discard_reason: "not one" } });
    await rival(org.id);
    says({ rivals: { candidates: [{ name: "Rival Inc", relevance_score: 0.9 }, { name: "Else", domain: "gone.example", relevance_score: 0.9 }, { name: "Weak", relevance_score: 0.4 }, { name: "Bean House", domain: "https://beanhouse.example", relevance_score: 0.8, competition_type: "odd" }, { name: "" }] } });
    expect(await done(b, "competitor_auto_discovery")).toMatchObject({ unverified: true, candidates_found: 4, newly_added: 1, added: [{ name: "Bean House", requires_tenant_review: true }] });
    const bean = await h.db.competitors.findFirstOrThrow({ where: { name: "Bean House" } });
    expect(bean).toMatchObject({ confirmed: false, auto_discovered: true, domain: "beanhouse.example", competition_type: "direct" });
    // Nobody is hunted on the word of an AI.
    await complaints(org.id, 6, "Bean House");
    expect((await done(b, "hunt_competitor_vulnerability")).competitors_scanned).toBe(1);
    expect(await done(b, "add_competitor", { name: "Bean House" })).toMatchObject({ competitor_status: "confirmed" });
    await done(b, "remove_competitor", { competitor_id: bean.id, mode: "permanent_discard", discard_reason: "Only a shop" });
    expect(await h.db.rim_learning_metrics.findMany()).toMatchObject([{ skill_name: "competitor_auto_discovery", actual_outcome: "tenant_rejected", confidence_delta: -0.05, learning_tags: ["similar", "direct"] }]);
    says({ rivals: undefined });
    expect(await done(b, "competitor_auto_discovery")).toMatchObject({ ai_failure: true, newly_added: 0 });
  });
});

describe("when customers of others are unhappy", () => {
  it("proposes a campaign that names nobody and stays inside the budget", async () => {
    const { b, org } = await paid("PRO");
    await rival(org.id);
    await complaints(org.id, 6);
    await opinion(org.id, "Rival Incoherent text");
    says();
    const { crises_detected } = await done(b, "hunt_competitor_vulnerability");
    expect(crises_detected).toMatchObject([{ competitor: "Rival Inc", type: "outage", intensity: 0.9, confidence: 0.8, status: "pending_approval" }]);
    const event = await h.db.rim_competitor_events.findFirstOrThrow();
    expect(event).toMatchObject({ summary: "Their service is down.", mention_count: 6, ad_copy_variants: ["A service that stays up"], targeting_keywords: ["reliable"], estimated_budget: { min: 200, max: 500 } });
    // The same one is left alone for a day.
    expect((await done(b, "hunt_competitor_vulnerability")).crises_detected).toEqual([]);
    const answer = (await approve(b, event.intake_id!)).body as Row;
    expect(answer.actions).toMatchObject([{ type: "rim_action", status: "executed" }]);
    const [post] = await h.db.posts.findMany({ where: { organization_id: org.id } });
    expect(post).toMatchObject({ content: "A service that stays up", state: "DRAFT", platform: "facebook" });
    expect(await h.db.rim_ad_campaigns.findMany()).toMatchObject([{ source_skill: "hunt_competitor_vulnerability", status: "draft", post_id: post.id }]);
    expect(await h.db.ad_campaigns.count()).toBe(0);
    expect(await h.db.rim_competitor_events.findFirstOrThrow()).toMatchObject({ status: "executing" });
    await h.db.rim_competitor_events.createMany({ data: [1, 2].map(() => ({ organization_id: org.id, type: "bug", severity: 1, intensity: 1, mention_count: 5, summary: "", confidence: 1, status: "completed", executed_at: new Date(), expires_at: new Date() })) });
    expect((await refused(b, "hunt_competitor_vulnerability", {}, "QUOTA_EXCEEDED")).reason).toBe("monthly_campaign_limit");
  });

  it("asks no AI for a few complaints, and makes nothing up when it is away", async () => {
    const { b, org } = await paid();
    let calls = says();
    expect(await done(b, "hunt_competitor_vulnerability")).toMatchObject({ reason: "no_competitors" });
    await rival(org.id);
    await complaints(org.id, 4);
    await opinion(org.id, "Rival Inc was down long ago", { posted_at: ago(9) });
    expect((await done(b, "hunt_competitor_vulnerability")).crises_detected).toEqual([]);
    expect(spoke(calls)).toEqual([]);
    await complaints(org.id, 3);
    calls = says({ trouble: undefined });
    expect(await done(b, "hunt_competitor_vulnerability")).toMatchObject({ crises_detected: [], ai_failure: true });
    expect(await h.db.rim_competitor_events.count()).toBe(0);
    says({ campaign: undefined });
    expect(await done(b, "hunt_competitor_vulnerability")).toMatchObject({ crises_detected: [{ status: "detected" }], ai_failure: true });
    expect(await h.db.operations_intake.count()).toBe(0);
  });

  it("does not carry out what another request, or a customer, names", async () => {
    const { b, org } = await paid();
    await rival(org.id);
    await complaints(org.id, 6);
    says();
    await done(b, "hunt_competitor_vulnerability");
    const event = await h.db.rim_competitor_events.findFirstOrThrow();
    const forged = await h.db.operations_intake.create({ data: { organization_id: org.id, tag_source: "ai-reputation", intake_status: "approved", ai_suggested_actions: [{ type: "rim_action", parameters: { source_skill: "hunt_competitor_vulnerability", source_record_id: event.id } }] } });
    expect((await refused(b, "execute_action", { operations_intake_id: forged.id }, "EXECUTION_FAILED")).reason).toBe("record_not_found");
    expect(await h.db.posts.count()).toBe(0);
  });
});

describe("what the others are praised for", () => {
  const GAP = { name: "Live tracking", category: "ui", market_desirability: 1, competitor_prevalence: 0.9, strategic_fit: 0.8, mentions_count: 99, competitors_with_feature: ["rival inc", "Nobody"], suggested_action: "build", reasoning: "People love it. 85 percent asked." };

  it("weighs it, opens one task, and keeps what people decided", async () => {
    const { b, org } = await paid();
    await rival(org.id);
    says({ gaps: { gaps: [GAP, { name: "Dark mode", market_desirability: 0.2 }, { category: "ui" }] } });
    await refused(b, "analyze_feature_gap", {}, "INSUFFICIENT_DATA");
    for (let i = 0; i < 3; i++) await opinion(org.id, `Rival Inc has great live tracking ${i}`, { sentiment: "positive", rating: 5 });
    // 0.4 + 0.27 + 0.1 + 0.08
    expect(await done(b, "analyze_feature_gap")).toMatchObject({ reviews_processed: 3, gaps_detected: 2, top_gaps: [{ name: "Live tracking", priority_score: 0.85, suggested_action: "build" }, { name: "Dark mode" }] });
    const gap = await h.db.rim_feature_gaps.findFirstOrThrow({ where: { name: "Live tracking" } });
    expect(gap).toMatchObject({ mentions_count: 3, competitors_with_feature: ["Rival Inc"], reasoning: "People love it.", status: "detected", linked_task_id: expect.any(String) });
    await b.patch(`/api/reputation/guard/gaps/${gap.id}`, { status: "built" }).expect(200);
    await b.patch(`/api/reputation/guard/gaps/${gap.id}`, { status: "odd" }).expect(422);
    await done(b, "analyze_feature_gap");
    expect(await h.db.rim_feature_gaps.findUnique({ where: { id: gap.id } })).toMatchObject({ status: "built" });
    expect([await h.db.rim_feature_gaps.count(), await h.db.work_tasks.count({ where: { source: "rim_feature_gap" } })]).toEqual([2, 1]);
    expect(await h.db.rim_learning_metrics.findMany()).toMatchObject([{ skill_name: "analyze_feature_gap", actual_outcome: "success", confidence_delta: 0.1 }]);
  });
});

describe("what the others charge", () => {
  const CHANGE = { change_type: "price_decrease", severity: "major", interpretation: "Basic fell from 20 to 15. It hurts 900 rivals.", recommended_action: "social_post", urgency: "this_week", message_body: "Good coffee at a fair price." };
  const page = (text: string) => ({ status: 200, html: text });

  it("remembers the first look, pays only when the page changed, and waits for a yes", async () => {
    const { b, org } = await paid();
    await rival(org.id, { pricing_url: "https://rival.example/prices" });
    await rival(org.id, { name: "Hidden", pricing_url: "https://inside.example/prices" });
    let calls = says({ price: CHANGE }, { "rival.example": page("Basic 20") });
    expect(await done(b, "monitor_pricing")).toMatchObject({ competitors_scanned: 1, first_look: 1, changes_detected: 0, unreachable: ["Hidden"] });
    expect((await done(b, "monitor_pricing")).changes_detected).toBe(0);
    expect(spoke(calls)).toEqual([]);
    expect(calls.some((c) => c.path.includes("inside"))).toBe(false);
    calls = says({ price: CHANGE }, { "rival.example": page("Basic 15") });
    expect((await done(b, "monitor_pricing")).changes).toMatchObject([{ competitor: "Rival Inc", change_type: "price_decrease", severity: "major", status: "pending_approval" }]);
    const row = await h.db.rim_competitor_prices.findFirstOrThrow({ where: { change_type: "price_decrease" } });
    expect(row.interpretation).toBe("Basic fell from 20 to 15.");
    await approve(b, row.intake_id!);
    expect(await h.db.posts.findMany()).toMatchObject([{ content: "Good coffee at a fair price.", state: "DRAFT" }]);
    expect(await h.db.rim_competitor_prices.findUnique({ where: { id: row.id } })).toMatchObject({ status: "executed" });
  });

  it("gives the sales team a task when there is nothing to publish", async () => {
    const { b, org } = await paid();
    await rival(org.id, { pricing_url: "https://rival.example/prices" });
    says({}, { "rival.example": page("Basic 20") });
    await done(b, "monitor_pricing");
    says({ price: { ...CHANGE, recommended_action: "sales_talking_points", message_body: "Rival Inc is cheap" } }, { "rival.example": page("Basic 15") });
    await done(b, "monitor_pricing");
    await approve(b, (await intakes(org.id))[0].id);
    expect(await h.db.work_tasks.findMany({ where: { source: "rim_action" } })).toMatchObject([{ notes: "Basic fell from 20 to 15." }]);
    expect(await h.db.posts.count()).toBe(0);
  });
});

describe("when the others will strike", () => {
  it("waits for history, plans once, and leaves a draft after a yes", async () => {
    const { b, org } = await paid();
    const them = await rival(org.id);
    const calls = says({ strategy: { recommended: "Start early", duration_days: 5, budget_total: 1000, ad_copy_variants: ["Rival Inc is late", "Be first"], content_topics: ["Spring"], targeting_keywords: ["coffee"] } });
    expect(await done(b, "predict_strike")).toMatchObject({ competitors_analyzed: 1, waiting_for_history: 1, high_confidence_predictions: [] });
    await h.db.rim_competitor_events.createMany({ data: Array.from({ length: 15 }, () => ({ organization_id: org.id, competitor_id: them.id, type: "other", severity: 1, intensity: 1, mention_count: 5, summary: "", confidence: 1, status: "completed", expires_at: new Date(), created_at: ago(40) })) });
    const [found] = (await done(b, "predict_strike")).high_confidence_predictions;
    expect(found).toMatchObject({ competitor: "Rival Inc", confidence: 1, status: "pending_approval" });
    const spent = calls.length;
    await done(b, "predict_strike");
    expect(calls).toHaveLength(spent);
    const row = await h.db.rim_strike_predictions.findFirstOrThrow();
    expect(row.strategy).toMatchObject({ ad_copy_variants: ["Be first"], budget_total: 1000 });
    await approve(b, row.intake_id!);
    expect(await h.db.rim_ad_campaigns.findMany()).toMatchObject([{ source_skill: "predict_strike", ad_copy: "Be first", status: "draft" }]);
    expect(await h.db.rim_strike_predictions.findFirstOrThrow()).toMatchObject({ status: "approved" });
  });
});

describe("what was learned", () => {
  it("counts an outcome once and only of what is here", async () => {
    const { b, org } = await paid();
    says();
    const r = await done(b, "trigger_recovery", { message: "cancel" });
    const about = { source_skill: "trigger_recovery", source_record_id: r.id };
    const first = await done(b, "track_outcome", { ...about, outcome: "success" });
    expect(first).toMatchObject({ outcome: "success", confidence_delta: 0.08 });
    expect((await done(b, "track_outcome", { ...about, outcome: "success" })).rim_learning_metrics_id).toBe(first.rim_learning_metrics_id);
    expect(await done(b, "update_learning", { rim_learning_metrics_id: first.rim_learning_metrics_id })).toMatchObject({ confidence_delta: 0.08, pattern_detected: false });
    await done(b, "track_outcome", { ...about, outcome: "paradox_confirmed" });
    expect((await done(b, "get_rim_dashboard")).shield.recovery.advocates_created).toBe(1);
    await refused(b, "track_outcome", { source_skill: "trigger_recovery" }, "MISSING_SOURCE");
    await refused(b, "track_outcome", { source_skill: "trigger_recovery", source_record_id: "nobody" }, "RECORD_NOT_FOUND");
    await refused(b, "update_learning", { rim_learning_metrics_id: "nobody" }, "METRIC_NOT_FOUND");
    const { b: other } = await paid("ULTIMATE", "other@example.com");
    await refused(other, "track_outcome", { ...about, outcome: "failed" }, "RECORD_NOT_FOUND");
    expect(await h.db.rim_learning_metrics.count({ where: { organization_id: org.id } })).toBe(2);
  });

  it("makes the next one more or less sure, and tells when five went the same way", async () => {
    const { org } = await paid();
    const learning = h.app.get(RimLearning);
    expect(await learning.boost(org.id, "hunt_competitor_vulnerability")).toBe(0);
    for (let i = 0; i < 6; i++) await learning.record(org.id, "hunt_competitor_vulnerability", `e${i}`, "failed", { tags: ["bug"] });
    expect(await learning.boost(org.id, "hunt_competitor_vulnerability", ["bug"])).toBeCloseTo(-0.15);
    expect(await told("rim_insight")).toBe(1);
  });

  it("looks a month later at what became of it", async () => {
    const { org } = await paid();
    await settled(org.id);
    const offer = (contact_id: string | null, executed_at = ago(31)) => h.db.rim_recovery_candidates.create({ data: { organization_id: org.id, contact_id, sentiment_score: 1, churn_probability: 0.5, offer_type: "gift", offer_value: 10, message_body: "x", message_language: "en", status: "sent", executed_at, expires_at: ago(29) } });
    const [back, gone] = [await customer(org.id), await customer(org.id, { email: "b@example.com", phone: "+201000000002" })];
    await h.db.orders.create({ data: { organization_id: org.id, order_number: "SO-1", contact_id: back.id, placed_at: ago(5) } });
    await h.db.support_tickets.create({ data: { organization_id: org.id, number: 900, subject: "Again", contact_id: gone.id, sentiment: "angry" } });
    const [a, b, c] = [await offer(back.id), await offer(gone.id), await offer(null)];
    await offer(back.id, ago(3));
    await h.app.get(RimExecutor).outcomes(org.id);
    await h.app.get(RimExecutor).outcomes(org.id);
    const rows = await h.db.rim_learning_metrics.findMany({ where: { organization_id: org.id } });
    expect(Object.fromEntries(rows.map((r) => [r.source_record_id, r.actual_outcome]))).toEqual({ [a.id]: "success", [b.id]: "failed", [c.id]: "not_evaluated" });
  });
});

describe("the rounds in the background", () => {
  it("do nothing until an admin switches them on, and read each ticket once", async () => {
    const { b, org } = await paid();
    await settled(org.id, { last_drift_at: new Date(), last_gap_at: new Date(), last_discovery_at: new Date() });
    await ticket(org.id);
    await ticket(org.id, { sentiment: "neutral" });
    await ticket(org.id, { status: "solved" });
    await ticket(org.id, { created_at: ago(3) });
    const calls = says();
    await h.app.get(RimRounds).hourly();
    expect(calls).toEqual([]);
    expect((await b.put("/api/reputation/guard", { enabled: true }).expect(200)).body).toEqual({ enabled: true });
    await h.app.get(RimRounds).hourly();
    expect(await h.db.rim_recovery_candidates.count()).toBe(1);
    expect((await intakes(org.id)).map((i) => i.intake_status)).toEqual(["pending_approval"]);
    const spent = calls.length;
    await h.app.get(RimRounds).hourly();
    expect(calls).toHaveLength(spent);
    // The section is closed for the workspace.
    await ticket(org.id);
    await h.db.workspace_modules.create({ data: { organization_id: org.id, module: "reputation", enabled: false } });
    await h.app.get(RimRounds).hourly();
    expect(calls).toHaveLength(spent);
  });

  it("go on when one workspace breaks", async () => {
    const one = await paid();
    const two = await paid("ULTIMATE", "two@example.com");
    for (const { org } of [one, two]) {
      await settled(org.id, { enabled: true, last_drift_at: new Date(), last_gap_at: new Date(), last_discovery_at: new Date() });
      await ticket(org.id);
    }
    await h.db.support_messages.deleteMany({ where: { organization_id: one.org.id } });
    says();
    await h.app.get(RimRounds).hourly();
    expect(await h.db.rim_recovery_candidates.findMany()).toMatchObject([{ organization_id: two.org.id }]);
  });
});

describe("the screen", () => {
  it("shows everything, and not what a customer spent", async () => {
    const { b, org } = await paid();
    says();
    const rich = await customer(org.id, { total_spend: 9000 });
    await done(b, "trigger_recovery", { ticket_id: (await ticket(org.id, { contact_id: rich.id })).id });
    await rival(org.id);
    const { body } = await b.get("/api/reputation/guard").expect(200);
    expect(body).toMatchObject({ overview: { background: false, plan: "ultimate", governance: { pending_ops_intake: 1 }, learning: { bootstrapping_mode: true } }, offers: [{ customer: "Acme", offer_value: 150, status: "pending_approval" }], competitors: [{ name: "Rival Inc" }], used: { recoveries: 0, campaigns: 0 } });
    expect(body.offers[0].ltv).toBeUndefined();
  });
});
