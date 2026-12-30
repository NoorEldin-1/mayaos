import { hostOf } from "../src/business/google/scoring.service";
import { EQUAL, GBP_ITEMS, issuesOf, itemOf, localScore, overallOf, profileScore, reviewsScore, ticksOf, websiteScore, weightsOf } from "../src/business/google/scoring";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

let h: Harness;
const env = environment();
const { runner, off, says } = books(() => h);
const { act, done, refused } = runner("google-scoring");

let n = 0;
const review = (organization_id: string, over: object = {}) =>
  h.db.reputation_items.create({ data: { organization_id, source: "google", external_id: `g${n++}`, content: "Lovely", rating: 5, sentiment: "positive", replied: true, posted_at: new Date(), ...over } });
const CHECKS = [["https", true, 12], ["title", true, 10], ["description", false, 10], ["speed", true, 8], ["mobile", true, 5], ["alt", false, 5], ["phone", true, 25], ["map", false, 75]].map(([key, ok, weight]) => ({ group: "seo", key, ok, weight }));
const checked = (organization_id: string, url: string) => h.db.site_audits.create({ data: { organization_id, url, score: 50, seo_score: 50, local_score: 50, checks: CHECKS } });
const NONE = { business_name: null, business_address: null, business_phone: null, google_place_id: null, local_seo_config: {} };
const TASKS = { tasks: [{ category: "reviews", priority: "high", title: "Get more reviews", description: "Ask at the till.", impact_estimate: "+5", effort: "quick_win" }, { category: "made up", priority: "now", title: "Write the opening hours", effort: "tiny" }, { title: "  " }, "no task", { title: "get more  reviews" }] };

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

describe("the four parts", () => {
  it("counts the reviews", () => {
    expect(reviewsScore({ count: 1, average: 5, recent: 1, answered: 1, mood: 0.8 }).score).toBe(78.4);
    expect(reviewsScore({ count: 0, average: null, recent: 0, answered: 0, mood: null })).toEqual({ score: 0, breakdown: { no_data: true } });
    expect(reviewsScore({ count: 100, average: 5, recent: 100, answered: 100, mood: 1 }).score).toBe(100);
    // Opinions without stars say nothing about the average.
    expect(reviewsScore({ count: 1, average: null, recent: 0, answered: 0, mood: null })).toMatchObject({ score: 0.4, breakdown: { avg_rating: null } });
  });

  it("counts the website from its checks, and nothing without them", () => {
    expect([websiteScore(null).score, websiteScore([]).score]).toEqual([0, 0]);
    // Performance 100, search 50, for everybody 50, good practice 100, trust 25.
    expect(websiteScore(CHECKS as never)).toEqual({ score: 70, breakdown: { performance: 100, seo: 50, accessibility: 50, best_practices: 100, trust: 25 } });
  });

  it("gives ten points for each thing on the profile", () => {
    expect(profileScore({ business_name: true, address: true, phone: true, hours: true, claimed: true }).score).toBe(40);
    expect(profileScore(Object.fromEntries(GBP_ITEMS.map((k) => [k, true]))).score).toBe(100);
  });

  it("counts the local part", () => {
    expect(localScore({ business_name: "X", business_address: "Y", business_phone: "Z", google_place_id: "p1", local_seo_config: { target_keywords: ["a"], citations_count: 5 } }).score).toBe(71.5);
    expect(localScore(NONE).score).toBe(11.75);
    expect(localScore({ ...NONE, local_seo_config: { target_keywords: [], citations_count: 900 } }).breakdown).toMatchObject({ keywords_score: 10, citations_score: 100 });
  });

  it("weighs them, and weights of zero break nothing", () => {
    const points = { reviews: 100, website_seo: 0, gbp: 50, local_seo: 10 };
    expect([overallOf(points, EQUAL), overallOf(points, { reviews: 3, website_seo: 0, gbp: 1, local_seo: 0 }), overallOf(points, { reviews: 0, website_seo: 0, gbp: 0, local_seo: 0 })]).toEqual([40, 87.5, 0]);
    expect(weightsOf({ reviews: -5, gbp: "x", local_seo: 40 })).toEqual({ reviews: 0, website_seo: 25, gbp: 25, local_seo: 40 });
  });

  it("still knows the names from before", () => {
    expect([itemOf("category"), itemOf("posts"), itemOf("claimed"), itemOf("constructor"), itemOf("x")]).toEqual(["categories", "posts_frequency", "claimed", null, null]);
    expect(ticksOf({ category: true, hours: false, other: true })).toEqual({ categories: true, hours: false });
    expect([hostOf("https://www.Nile.com/a"), hostOf("nile.com"), hostOf(""), hostOf("http://")]).toEqual(["nile.com", "nile.com", null, null]);
  });

  it("finds the gaps of one part or of all", () => {
    const scores = { overall: 0, reviews: 0, website_seo: 49, gbp: 10, local_seo: 0, breakdown: { reviews: { avg_rating: 3.9, count: 20, response_rate: 50 }, seo: {}, gbp: { items: { hours: true, photos: false } }, local_seo: { nap_score: 67 }, weights: EQUAL } };
    expect(issuesOf("full", scores).map((i) => `${i.key} ${i.severity}`)).toEqual(["low_rating high", "weak_seo high", "item:photos low", "nap medium"]);
    expect(issuesOf("gbp", scores).map((i) => i.key)).toEqual(["item:photos"]);
    expect(issuesOf("reviews", { ...scores, breakdown: { ...scores.breakdown, reviews: { no_data: true } } }).map((i) => i.key)).toEqual(["few_reviews", "low_response"]);
  });
});

describe("the score of a workspace", () => {
  it("looks without creating anything", async () => {
    const { b, org } = await h.signedIn();
    await h.db.business_settings.upsert({ where: { organization_id: org.id }, create: { organization_id: org.id, google_checklist: { category: true, claimed: true } }, update: { google_checklist: { category: true, claimed: true } } });
    expect(await done(b, "get_dashboard")).toEqual({ status: "ok", profile: null, latest: null, history: [], tasks: [] });
    const screen = (await b.get("/api/google/score").expect(200)).body;
    // What was ticked before is still ticked.
    expect(screen).toMatchObject({ history: [], checklist: { categories: true, claimed: true }, extras: ["claimed", "website"], profile: { business_name: org.name, scoring_weights: EQUAL }, tasks: [], audit: null, stars: { total_count: 0 } });
    expect(screen.items).toHaveLength(10);
    expect(await h.db.google_profiles.count()).toBe(0);
    await done(b, "calculate_score");
    expect((await h.db.google_profiles.findFirstOrThrow()).gbp_checklist).toEqual({ categories: true, claimed: true });
  });

  it("keeps every score, and says how far it moved", async () => {
    const { b, org } = await h.signedIn();
    const first = await done(b, "calculate_score");
    // 33 of the name alone: 9.9 + 2.5 + 4 + 2.25 + 3 in the local part, a quarter of it.
    expect(first).toMatchObject({ reviews_score: 0, website_seo_score: 0, gbp_score: 0, local_seo_score: 21.65, overall_score: 5.41, delta: 0 });
    expect(await done(b, "calculate_score")).toMatchObject({ delta: 0 });
    await done(b, "update_gbp_checklist", { checklist: Object.fromEntries(GBP_ITEMS.map((k) => [k, true])) });
    expect(await done(b, "calculate_score")).toMatchObject({ gbp_score: 100, overall_score: 30.41, delta: 25 });
    expect(await h.db.google_scores.count({ where: { organization_id: org.id } })).toBe(3);
    const { history } = await done(b, "get_history", { limit: 2 });
    expect(history.map((s: { overall_score: number }) => s.overall_score)).toEqual([5.41, 30.41]);
    expect((await done(b, "get_history", { limit: 5000 })).history).toHaveLength(3);
  });

  it("does not compare with a score that was counted in another way", async () => {
    const { b, org } = await h.signedIn();
    await h.db.google_scores.create({ data: { organization_id: org.id, url: "https://nile.example/", total: 70, parts: { reviews: { score: 80 }, seo: { score: 60 }, profile: { score: 50 }, local: { score: 40 } } } });
    expect((await done(b, "get_dashboard")).latest).toMatchObject({ overall_score: 70, reviews_score: 80, website_seo_score: 60, gbp_score: 50, local_seo_score: 40 });
    expect((await done(b, "calculate_score")).delta).toBe(0);
  });

  it("reads the Google reviews, and the checks of its own website alone", async () => {
    const { b, org } = await h.signedIn();
    await review(org.id);
    await review(org.id, { rating: 3, sentiment: "neutral", replied: false, posted_at: new Date(Date.now() - 200 * 86_400_000) });
    await review(org.id, { source: "facebook", rating: 1, sentiment: "negative" });
    await checked(org.id, "https://rival.example/");
    // 4 stars 28, two of fifty 0.8, half of them new 10, half answered 7.5, mood three quarters 7.5.
    expect(await done(b, "calculate_score")).toMatchObject({ reviews_score: 53.8, website_seo_score: 0 });
    await done(b, "setup_profile", { website_url: "nile.example" });
    await checked(org.id, "https://not-nile.example/");
    expect(await done(b, "calculate_score")).toMatchObject({ website_seo_score: 0 });
    await checked(org.id, "https://www.nile.example/home");
    expect(await done(b, "calculate_score")).toMatchObject({ website_seo_score: 70 });
    expect((await b.get("/api/google/score").expect(200)).body).toMatchObject({ stars: { overall_rating: 4, total_count: 2, distribution: { 5: 1, 3: 1, 1: 0 } }, history: [{ url: "https://www.nile.example/home", parts: { failed: ["description", "alt", "map"], reviews: { average: 4, count: 2, replied: 50 } } }, {}, {}] });
  });

  it("changes only what was sent", async () => {
    const { b } = await h.signedIn();
    await done(b, "setup_profile", { business_address: "A".repeat(400), business_phone: "+20 100", local_seo_config: { target_keywords: ["coffee", 5, " "], citations_count: -3 }, scoring_weights: { reviews: 50, gbp: -1 } });
    const { profile } = await done(b, "setup_profile", { business_phone: null });
    expect(profile).toMatchObject({ business_phone: null, local_seo_config: { target_keywords: ["coffee"], citations_count: 0 }, scoring_weights: { reviews: 50, website_seo: 25, gbp: 25, local_seo: 25 }, auto_refresh_hours: 24 });
    expect(profile.business_address).toHaveLength(250);
    expect(profile.business_name).toBeTruthy();
  });

  it("ticks one thing and leaves the others", async () => {
    const { b } = await h.signedIn();
    await done(b, "update_gbp_checklist", { checklist: { hours: true, phone: true, claimed: true, unknown: true } });
    expect((await done(b, "update_gbp_checklist", { item: "photos" })).gbp_checklist).toMatchObject({ hours: true, phone: true, photos: true, claimed: true, address: false });
    expect((await done(b, "update_gbp_checklist", { item: "hours", done: false })).gbp_checklist).toMatchObject({ hours: false, phone: true });
    // A whole list says everything about the ten.
    expect((await done(b, "update_gbp_checklist", { checklist: { address: true } })).gbp_checklist).toMatchObject({ address: true, phone: false, photos: false, claimed: true });
    await refused(b, "update_gbp_checklist", { item: "stars" }, "INVALID_ITEM");
    await refused(b, "update_gbp_checklist", {}, "INVALID_ITEM");
  });

  it("writes down what an audit found", async () => {
    const { b, org } = await h.signedIn();
    const found = await done(b, "run_audit", { audit_type: "reviews" });
    expect(found).toMatchObject({ audit_type: "reviews", issues: [{ key: "few_reviews" }, { key: "low_response" }] });
    expect((await done(b, "run_audit", { audit_type: "stars" })).audit_type).toBe("full");
    expect(await h.db.google_audits.count({ where: { organization_id: org.id } })).toBe(2);
    expect((await b.get("/api/google/score").expect(200)).body.audit.issues.length).toBe(14);
    // Looking for gaps is not a new score.
    expect(await h.db.google_scores.count()).toBe(0);
  });
});

describe("the tasks", () => {
  it("come from the AI once, and from a score", async () => {
    const { b, org } = await h.signedIn();
    const calls = says(TASKS);
    const { created, tasks } = await done(b, "generate_tasks", { language: "en" });
    expect(created).toBe(2);
    expect(tasks).toMatchObject([{ category: "reviews", priority: "high", title: "Get more reviews" }, { category: "general", priority: "medium", title: "Write the opening hours" }]);
    expect(await h.db.google_scores.count({ where: { organization_id: org.id } })).toBe(1);
    expect(await h.db.google_tasks.findFirst({ where: { title: "Get more reviews" } })).toMatchObject({ status: "open", ai_generated: true, effort: "quick_win", impact_estimate: "+5" });
    expect(await done(b, "generate_tasks", { language: "en" })).toMatchObject({ created: 0, ai_failure: false });
    const asked = (calls[1].body as { messages: { content: string }[] }).messages;
    expect(JSON.parse(asked.at(-1)!.content).already_on_the_list).toEqual(expect.arrayContaining(["Get more reviews"]));
    expect(await h.db.ai_usage.count({ where: { organization_id: org.id, feature: { contains: "google" } } })).toBe(2);
  });

  it("are not made up when the AI is down", async () => {
    const { b } = await h.signedIn();
    says(null);
    expect(await done(b, "generate_tasks")).toMatchObject({ ai_failure: true, tasks: [], created: 0 });
    says({ nothing: true });
    expect(await done(b, "generate_tasks")).toMatchObject({ ai_failure: true, tasks: [] });
    expect(await h.db.google_tasks.count()).toBe(0);
  });

  it("move, and remember who finished them", async () => {
    const { b, org, user } = await h.signedIn("boss@example.com", "MANAGER");
    const task = await h.db.google_tasks.create({ data: { organization_id: org.id, title: "T" } });
    expect(await done(b, "update_task", { task_id: task.id, status: "completed" })).toMatchObject({ task_status: "completed" });
    expect(await h.db.google_tasks.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ completed_by: user.id, completed_at: expect.any(Date) });
    expect((await done(b, "get_dashboard")).tasks).toEqual([]);
    expect((await done(b, "get_tasks", { status: "completed" })).count).toBe(1);
    await done(b, "update_task", { task_id: task.id, status: "open" });
    expect(await h.db.google_tasks.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ completed_by: null, completed_at: null });
    expect((await done(b, "get_tasks", { status: "odd" })).tasks).toMatchObject([{ task_id: task.id, status: "open" }]);
    await refused(b, "update_task", { task_id: task.id, status: "gone" }, "INVALID_STATUS");
    await refused(b, "update_task", { task_id: "x", status: "open" }, "TASK_NOT_FOUND");
    const { b: other } = await h.signedIn("other@example.com");
    await refused(other, "update_task", { task_id: task.id, status: "dismissed" }, "TASK_NOT_FOUND");
    expect((await done(other, "get_tasks")).count).toBe(0);
  });
});

describe("who may", () => {
  it("lets the team count and managers change", async () => {
    const { org } = await h.signedIn();
    const { b } = await h.signedIn("staff@example.com", "USER", org.id);
    await done(b, "calculate_score");
    await refused(b, "setup_profile", { business_name: "X" }, "permission_denied");
    await refused(b, "update_gbp_checklist", { item: "hours" }, "permission_denied");
    await b.put("/api/google/checklist", { hours: true }).expect(403);
    const { b: manager } = await h.signedIn("manager@example.com", "MANAGER", org.id);
    expect((await manager.put("/api/google/checklist", { hours: true, claimed: false }).expect(200)).body.checklist).toMatchObject({ hours: true, claimed: false });
  });

  it("is closed with its section, and knows no other action", async () => {
    const { b, org } = await h.signedIn();
    fake(() => ({}));
    await refused(b, "rank_first", {}, "UNKNOWN_ACTION");
    await off(org.id, "google-scoring");
    await act(b, "get_dashboard").expect(403);
  });
});
