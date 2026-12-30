import { IntegrationsService } from "../src/integrations/integrations.service";
import { ReputationAlerts } from "../src/business/reputation/alerts.service";
import { weighted } from "../src/business/reputation/reporter.service";
import type { Row } from "./catalog-kit";
import { books, day, environment } from "./finance-kit";
import { type Call, fake, type Harness, startApp } from "./harness";

let h: Harness;
const env = environment();
const { runner, invoice, says, off, told } = books(() => h);
const { act, done, refused } = runner("reputation");

const SCORE = { reputation_score: 72, trust_score: 70, satisfaction_score: 68, communication_score: 140, crisis_risk: "low", summary: "Good at 72 points. Sales rose by 55 percent.", top_strengths: ["support"], top_weaknesses: ["billing"] };
const CRISES = { crises: [{ type: "negative_spike", severity: "high", title: "Spike", description: "x", confidence: 0.8 }, { type: "quality_drop", severity: "low", title: "Minor", description: "y", confidence: 0.3 }], overall_risk: "high", summary: "Watch out" };
let n = 0;
const mention = (organization_id: string, over: object = {}) =>
  h.db.reputation_items.create({ data: { organization_id, source: "google", external_id: `x${n++}`, author: "A", content: "review text", sentiment: "positive", rating: 5, posted_at: new Date(), ...over } });
const lookedAt = (calls: Call[]) => calls.filter((c) => c.path.includes("chat/completions"));

beforeAll(async () => {
  env.start();
  Object.assign(process.env, { AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "" });
  h = await startApp();
});
beforeEach(() => h.reset());
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  for (const key of ["AI_RETRY_SLEEP_MS", "AI_TEXT_FALLBACKS"]) delete process.env[key];
  env.end();
  await h.app.close();
});

describe("the numbers", () => {
  it("weighs the moods", () => {
    expect(weighted(2, 1, 1)).toBe(68);
    expect(weighted(0, 0, 0)).toBe(0);
    expect(weighted(0, 0, 3)).toBe(10);
  });

  it("counts what was read, and leaves out what was not", async () => {
    const { b, org } = await h.signedIn();
    for (const sentiment of ["positive", "positive", "neutral", "negative"]) await mention(org.id, { sentiment });
    await mention(org.id, { sentiment: null, rating: null });
    await mention(org.id, { source: "inbox", sentiment: "negative", rating: null, posted_at: new Date(Date.now() - 200 * 86_400_000) });
    await h.db.support_tickets.createMany({ data: [{ organization_id: org.id, number: 1, subject: "a" }, { organization_id: org.id, number: 2, subject: "b", status: "ai_solved" }] });
    await h.db.support_sessions.createMany({ data: [{ organization_id: org.id, score: 4 }, { organization_id: org.id, score: 5 }, { organization_id: org.id }] });
    await invoice(org.id, 10, { status: "paid" });
    await invoice(org.id, 10);
    await invoice(org.id, 10, { status: "draft" });
    const seen = await done(b, "dashboard_overview");
    // (2 x 100 + 60 + 2 x 10) / 5
    expect(seen).toMatchObject({ status: "ok", reputation_score: 56, mentions: { total: 6, read: 5, by_sentiment: { positive: 2, neutral: 1, negative: 2 }, avg_rating: 5, pending_responses: 5 }, support: { open_tickets: 1, resolved_tickets: 1, csat_avg: 4.5 }, finance: { paid_invoices: 1, total_invoices: 2, payment_rate: 50 }, latest_score: { score: null }, active_alerts: 0 });
  });

  it("keeps the money and the team for admins", async () => {
    const { org } = await h.signedIn();
    const { b } = await h.signedIn("staff@example.com", "USER", org.id);
    expect((await done(b, "dashboard_overview")).finance).toBeUndefined();
    await refused(b, "employee_metrics", {}, "permission_denied");
    expect((await b.get("/api/reputation/desk").expect(200)).body).toMatchObject({ employees: null, alerts: [], ready: [], recent: {} });
  });

  it("draws every day, also those on which nobody wrote", async () => {
    const { b, org } = await h.signedIn();
    await mention(org.id, { sentiment: "negative" });
    const { trend } = await done(b, "analyze_sentiment", { days: 14 });
    expect(trend).toHaveLength(14);
    expect(trend.at(-1)).toEqual({ date: day(), positive: 0, neutral: 0, negative: 1, total: 1 });
    expect(trend.reduce((s: number, t: Row) => s + t.total, 0)).toBe(1);
    expect((await done(b, "analyze_sentiment", { days: 900 })).trend).toHaveLength(90);
  });

  it("lists the team and how the channels deliver", async () => {
    const { b, org } = await h.signedIn();
    await h.db.hr_employees.create({ data: { organization_id: org.id, name: "Mona", department: "Support" } });
    const card = await h.app.get(IntegrationsService).create(org.id, "whatsapp", { name: "WA", provider_identifier: "wa", access_token: "t" } as never);
    const talk = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel: "whatsapp", contact_id: "1" } });
    for (const status of ["read", "delivered", "failed", "sent"]) await h.db.messages.create({ data: { organization_id: org.id, conversation_id: talk.id, direction: "out", body: "x", status } });
    await h.db.messages.create({ data: { organization_id: org.id, conversation_id: talk.id, direction: "in", body: "x", status: "read" } });
    expect((await done(b, "communication_quality")).channels).toEqual([{ channel: "whatsapp", total: 4, delivered: 2, failed: 1, delivery_rate: 50 }]);
    expect((await done(b, "employee_metrics")).employees).toMatchObject([{ employee: "Mona", department: "Support", status: "active", attendance_rate: null, open_tasks: 0 }]);
  });

  it("gives at most a hundred opinions, and finds the angry ones", async () => {
    const { b, org } = await h.signedIn();
    await mention(org.id);
    await mention(org.id, { sentiment: "negative", tone: "angry", replied: true, source: "facebook" });
    expect(await done(b, "get_mentions", { per_page: 999 })).toMatchObject({ per_page: 100, total: 2, page: 1 });
    expect((await done(b, "get_mentions", { sentiment: "angry" })).mentions).toMatchObject([{ sentiment: "angry", platform: "facebook", response_status: "responded" }]);
    expect(await done(b, "get_mentions", { platform: "google" })).toMatchObject({ total: 1, mentions: [{ response_status: "pending" }] });
  });
});

describe("what the AI finds", () => {
  it("keeps four scores, and does not pay twice within an hour", async () => {
    const { b, org } = await h.signedIn();
    await mention(org.id);
    await h.db.reputation_scores.create({ data: { organization_id: org.id, score_type: "overall", score: 60, scored_at: new Date(Date.now() - 86_400_000) } });
    const calls = says(SCORE);
    const first = await done(b, "calculate_score", { language: "en" });
    // A score above 100 is 100, and a number nobody counted takes its sentence with it.
    expect(first).toMatchObject({ status: "ok", cached: false, ai_failure: false, reputation_score: 72, communication_score: 100, summary: "Good at 72 points." });
    expect(await h.db.reputation_scores.count()).toBe(5);
    expect(await h.db.reputation_scores.findFirst({ where: { score_type: "overall" }, orderBy: { scored_at: "desc" } })).toMatchObject({ score: 72, delta: 12 });
    expect(await done(b, "calculate_score", { language: "en" })).toMatchObject({ cached: true, reputation_score: 72 });
    expect(await h.db.reputation_scores.count()).toBe(5);
    expect(lookedAt(calls)).toHaveLength(1);
    expect((await done(b, "get_timeline")).timeline).toHaveLength(5);
    const { body } = await b.get("/api/reputation/desk?language=en").expect(200);
    expect(body.parts.map((p: Row) => [p.type, p.score])).toEqual([["overall", 72], ["trust", 70], ["satisfaction", 68], ["communication", 100]]);
    expect(body.recent.calculate_score).toMatchObject({ cached: true, crisis_risk: "low" });

    await h.db.reputation_analysis.updateMany({ data: { expires_at: new Date(Date.now() - 1000) } });
    expect(await done(b, "calculate_score", { language: "en" })).toMatchObject({ cached: false });
    expect(lookedAt(calls)).toHaveLength(2);
  });

  it("does not show a manager what rests on the money", async () => {
    const { b, org } = await h.signedIn();
    const { b: manager } = await h.signedIn("manager@example.com", "MANAGER", org.id);
    await mention(org.id);
    await invoice(org.id, 10, { status: "paid" });
    const calls = lookedAt(says(SCORE));
    await done(b, "calculate_score");
    expect((await manager.get("/api/reputation/desk").expect(200)).body.recent).toEqual({});
    expect(await done(manager, "calculate_score")).toMatchObject({ cached: false });
    expect(calls).toBeDefined();
  });

  it("keeps nothing when the AI is down, and scores nothing out of nothing", async () => {
    const { b, org } = await h.signedIn();
    says(null);
    await refused(b, "calculate_score", {}, "NOT_ENOUGH_DATA");
    await mention(org.id);
    expect(await done(b, "calculate_score")).toMatchObject({ ai_failure: true, reputation_score: 100, summary: null, cached: false });
    expect(await done(b, "generate_recommendations")).toMatchObject({ ai_failure: true, recommendations: [] });
    expect(await done(b, "generate_report")).toMatchObject({ ai_failure: true, report_id: null });
    expect([await h.db.reputation_scores.count(), await h.db.reputation_analysis.count(), await h.db.reputation_reports.count()]).toEqual([0, 0, 0]);
  });

  it("raises an alarm it is sure of, once", async () => {
    const { b, org } = await h.signedIn();
    const calls = says(CRISES);
    expect(await done(b, "detect_crises")).toMatchObject({ crises: [], overall_risk: "low", alerts_raised: 0, signals: { negative_7d: 0, spike_ratio: 0 } });
    expect(lookedAt(calls)).toHaveLength(0);
    await mention(org.id, { sentiment: "negative" });
    const first = await done(b, "detect_crises");
    expect(first).toMatchObject({ alerts_raised: 1, cached: false, overall_risk: "high", signals: { negative_24h: 1, negative_7d: 1, daily_avg_7d: 0.14, spike_ratio: 7.14 } });
    expect(await h.db.reputation_alerts.findMany({ select: { alert_type: true, severity: true, status: true } })).toEqual([{ alert_type: "negative_spike", severity: "high", status: "active" }]);
    expect(await told("reputation_crisis")).toBe(1);
    expect(await done(b, "detect_crises")).toMatchObject({ alerts_raised: 0, cached: true });
    // An hour later the same thing is still the same thing.
    await h.db.reputation_analysis.deleteMany();
    expect(await done(b, "detect_crises")).toMatchObject({ alerts_raised: 0, cached: false });
    expect(await told("reputation_crisis")).toBe(1);
  });

  it("tells of a solved alert again only after a day", async () => {
    const { org } = await h.signedIn();
    const alerts = h.app.get(ReputationAlerts);
    const spike = { type: "crisis", severity: "high" as const, title: "Again" };
    const row = (await alerts.raise(org.id, spike))!;
    await alerts.update(org.id, null, row.id, "resolved");
    expect(await alerts.raise(org.id, spike)).toBeNull();
    await h.db.reputation_alerts.update({ where: { id: row.id }, data: { created_at: new Date(Date.now() - 2 * 86_400_000) } });
    expect(await alerts.raise(org.id, spike)).not.toBeNull();
  });

  it("recommends, and leaves out what it cannot know", async () => {
    const { b, org } = await h.signedIn();
    await mention(org.id);
    says({ recommendations: [{ category: "support", priority: "high", title: "Reply within 24 hours", expected_impact: "Raises sales by 35%" }, { title: "" }, "nonsense"], executive_summary: "Focus on speed" });
    expect(await done(b, "generate_recommendations")).toMatchObject({ ai_failure: false, executive_summary: "Focus on speed", recommendations: [{ priority: "high", effort: "medium", title: "Reply within 24 hours", expected_impact: "" }] });
  });

  it("drafts a reply and keeps it", async () => {
    const { b, org } = await h.signedIn("staff@example.com", "USER");
    const bad = await mention(org.id, { sentiment: "negative" });
    const calls = says("We are sorry to hear this.");
    expect(await done(b, "generate_response", { mention_id: bad.id, response_type: "apology" })).toMatchObject({ response: "We are sorry to hear this.", response_type: "apology", ai_failure: false });
    expect(lookedAt(calls)[0].body.messages[0].content).toContain("Apologize sincerely once");
    expect(await h.db.reputation_responses.findFirst()).toMatchObject({ mention_id: bad.id, response_type: "apology" });
    expect(await h.db.reputation_items.findUnique({ where: { id: bad.id } })).toMatchObject({ reply: "We are sorry to hear this.", replied: false });
    expect((await b.get("/api/reputation/desk").expect(200)).body.ready).toMatchObject([{ id: bad.id }]);
    const answered = await mention(org.id, { replied: true, reply: "Thanks!" });
    await done(b, "generate_response", { mention_id: answered.id, response_type: "shouting" });
    expect(await h.db.reputation_items.findUnique({ where: { id: answered.id } })).toMatchObject({ reply: "Thanks!" });
    await refused(b, "generate_response", { mention_id: "nobody" }, "MENTION_NOT_FOUND");
  });

  it("writes a report without the money", async () => {
    const { b, org } = await h.signedIn();
    await mention(org.id);
    await invoice(org.id, 10, { status: "paid" });
    const calls = says({ summary: "Steady", highlights: ["x"], risks: ["y"], recommendations: ["z"] });
    expect(await done(b, "generate_report", { report_type: "weekly" })).toMatchObject({ report_type: "weekly", summary: "Steady" });
    expect(lookedAt(calls)[0].body.messages.at(-1).content).not.toContain("paid_invoices");
    const { reports } = await done(b, "get_reports", { report_type: "weekly" });
    expect(reports).toMatchObject([{ report_type: "weekly", period_start: day(-30), period_end: day(), content: { highlights: ["x"], risks: ["y"], recommendations: ["z"] } }]);
    expect(await done(b, "get_reports", { report_type: "crisis" })).toMatchObject({ count: 0 });
  });

  it("notices anger and risk while it reads", async () => {
    const { b, org } = await h.signedIn();
    const row = await mention(org.id, { sentiment: null, rating: null });
    says({ items: [{ i: 0, sentiment: "neutral", topic: "delivery", tone: "angry", risk: "critical", flags: ["threatens to sue", 5] }] });
    await b.post("/api/reputation/refresh").expect(200);
    expect(await h.db.reputation_items.findUnique({ where: { id: row.id } })).toMatchObject({ sentiment: "negative", tone: "angry", risk_level: "critical", risk_flags: ["threatens to sue"] });
  });
});

describe("alerts and sources", () => {
  it("decides on an alert", async () => {
    const { org } = await h.signedIn();
    const { b, user } = await h.signedIn("manager@example.com", "MANAGER", org.id);
    const alert = await h.db.reputation_alerts.create({ data: { organization_id: org.id, alert_type: "crisis", severity: "high", title: "T" } });
    expect(await done(b, "update_alert", { alert_id: alert.id, status: "resolved" })).toMatchObject({ alert_id: alert.id, alert_status: "resolved" });
    expect(await h.db.reputation_alerts.findUnique({ where: { id: alert.id } })).toMatchObject({ resolved_by: user.id, resolved_at: expect.any(Date) });
    expect((await done(b, "get_alerts")).count).toBe(0);
    expect((await done(b, "get_alerts", { status: "all" })).count).toBe(1);
    await done(b, "update_alert", { alert_id: alert.id, status: "active" });
    expect(await h.db.reputation_alerts.findUnique({ where: { id: alert.id } })).toMatchObject({ resolved_by: null, resolved_at: null });
    await refused(b, "update_alert", { alert_id: alert.id, status: "gone" }, "INVALID_STATUS");
    await refused(b, "update_alert", { alert_id: "nobody", status: "active" }, "ALERT_NOT_FOUND");
  });

  it("follows a place and stops", async () => {
    const { b, org } = await h.signedIn();
    const added = await done(b, "add_source", { platform: "google_reviews", name: " GBP ", keywords: ["tea", " ", "tea"] });
    expect(await done(b, "add_source", { platform: "Google", name: "gbp" })).toMatchObject({ source_id: added.source_id, existing: true });
    expect((await done(b, "get_sources")).sources).toMatchObject([{ platform: "google", name: "GBP", keywords: ["tea"], reading: "needs_connection", error_count: 0 }]);
    const item = await mention(org.id, { source_id: added.source_id });
    await refused(b, "add_source", { name: "x" }, "MISSING_FIELDS");
    expect(await done(b, "remove_source", { source_id: added.source_id })).toMatchObject({ removed: true });
    expect(await h.db.reputation_items.findUnique({ where: { id: item.id } })).toMatchObject({ source_id: null });
    await refused(b, "remove_source", { source_id: added.source_id }, "SOURCE_NOT_FOUND");
  });

  it("says that a place needs a connection", async () => {
    const { b } = await h.signedIn();
    await refused(b, "sync_sources", {}, "MISSING_EXTERNAL_CREDS");
    await done(b, "add_source", { platform: "facebook", name: "Page" });
    await done(b, "add_source", { platform: "trustpilot", name: "Trust" });
    expect(await refused(b, "sync_sources", {}, "MISSING_EXTERNAL_CREDS")).toMatchObject({ sources: [{ state: "needs_connection" }, { state: "by_hand" }] });
  });

  it("reads the comments of the connected page once, and sees which were answered", async () => {
    const { b, org } = await h.signedIn();
    await h.app.get(IntegrationsService).create(org.id, "facebook", { name: "Shop", provider_identifier: "u1", access_token: "user", additional_settings: { selected_page_id: "77", pages: [{ id: "77", name: "The Shop", access_token: "page-token" }] } } as never);
    await done(b, "add_source", { platform: "facebook", name: "Our page" });
    const from = (id: string, name: string) => ({ from: { id, name } });
    const at = "2026-12-01T10:00:00+0000";
    const late: Row = { id: "1_1", message: "Very late delivery", created_time: at, ...from("5", "Hany") };
    let broken = false;
    fake(({ path }) => {
      if (path.endsWith("/debug_token")) return { data: { scopes: [] } };
      if (broken) return { status: 400, error: { message: "Something is off", code: 1 } };
      if (path.endsWith("/published_posts")) return { data: [{ id: "77_1", message: "Hello", permalink_url: "https://fb/1", comments: { summary: { total_count: 3 } } }, { id: "77_2", message: "Quiet" }] };
      if (path.endsWith("/77_1/comments")) return { data: [late, { id: "1_2", message: "❤️", created_time: at, ...from("6", "Mona") }, { id: "1_3", message: "Thank you all", created_time: at, ...from("77", "The Shop") }] };
      return { status: 404, error: { message: path } };
    });
    expect(await done(b, "sync_sources")).toMatchObject({ synced: 1, sources: [{ state: "synced", new: 1 }] });
    expect(await h.db.reputation_items.findMany()).toMatchObject([{ source: "facebook", external_id: "1_1", author: "Hany", content: "Very late delivery", url: "https://fb/1", replied: false }]);
    late.comments = { data: [{ id: "1_9", message: "Sorry!", created_time: "2026-12-02T10:00:00+0000", ...from("77", "The Shop") }] };
    expect(await done(b, "sync_sources")).toMatchObject({ synced: 0 });
    expect(await h.db.reputation_items.findMany()).toMatchObject([{ replied: true }]);
    broken = true;
    expect(await done(b, "sync_sources")).toMatchObject({ synced: 0, sources: [{ state: "failed" }] });
    expect((await done(b, "get_sources")).sources).toMatchObject([{ error_count: 1, mentions: 1, last_error: expect.stringContaining("Something is off") }]);
  });

  it("compares with the competitors", async () => {
    const { b, org } = await h.signedIn();
    await h.db.competitors.createMany({ data: [{ organization_id: org.id, name: "No score" }, { organization_id: org.id, name: "Rival", rating: 4.5, last_score: 80 }] });
    expect(await done(b, "get_competitors")).toMatchObject({ count: 2, competitors: [{ name: "Rival", stars: 4.5, last_score: 80 }, { name: "No score", last_score: null }] });
  });
});

describe("who may", () => {
  it("lets members read and not decide", async () => {
    const { b } = await h.signedIn("staff@example.com", "USER");
    for (const action of ["calculate_score", "detect_crises", "generate_recommendations", "generate_report", "sync_sources"]) await refused(b, action, {}, "permission_denied");
    await refused(b, "add_source", { name: "X", platform: "x" }, "permission_denied");
    await refused(b, "update_alert", { alert_id: "x", status: "active" }, "permission_denied");
    await done(b, "get_alerts");
  });

  it("stays shut when the section is off, and knows no other actions", async () => {
    const { b, org } = await h.signedIn();
    expect((await act(b, "hack")).status).toBe(422);
    await refused(b, "hack", {}, "UNKNOWN_ACTION");
    await off(org.id, "reputation");
    expect((await act(b, "dashboard_overview")).status).toBe(403);
  });

  it("never shows one workspace to another", async () => {
    const one = await h.signedIn();
    const two = await h.signedIn("other@example.com");
    const theirs = await mention(one.org.id);
    const alert = await h.db.reputation_alerts.create({ data: { organization_id: one.org.id, alert_type: "crisis", title: "T" } });
    const source = await done(one.b, "add_source", { platform: "x", name: "Ours" });
    expect(await done(two.b, "get_mentions")).toMatchObject({ total: 0 });
    says("Hello");
    await refused(two.b, "generate_response", { mention_id: theirs.id }, "MENTION_NOT_FOUND");
    await refused(two.b, "update_alert", { alert_id: alert.id, status: "resolved" }, "ALERT_NOT_FOUND");
    await refused(two.b, "remove_source", { source_id: source.source_id }, "SOURCE_NOT_FOUND");
  });
});
