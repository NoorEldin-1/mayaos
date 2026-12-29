import { StatusService } from "../src/platform/status.service";
import { fake, Harness, startApp } from "./harness";

const answer = (content: string) => ({ model: "gpt-4o-mini", usage: { prompt_tokens: 1_000_000, completion_tokens: 0 }, choices: [{ message: { content } }] });

describe("platform administration", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApp();
  });
  beforeEach(async () => {
    process.env.OPENAI_API_KEY = "test-key";
    await h.reset();
    await h.db.$executeRawUnsafe("TRUNCATE billing_plans, platform_settings, legal_sources, platform_log, status_days, status_incidents, customer_stories, announcements");
    await h.db.platform_prompts.deleteMany({ where: { NOT: { id: { startsWith: "starter-" } } } });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    delete process.env.OPENAI_API_KEY;
    await h.db.$executeRawUnsafe("TRUNCATE billing_plans, platform_settings, legal_sources, platform_log, status_days, status_incidents, customer_stories, announcements");
    await h.app.close();
  });
  const boss = async () => {
    const signed = await h.signedIn("boss@example.com");
    await h.db.users.update({ where: { id: signed.user.id }, data: { isSuperAdmin: true } });
    return signed;
  };

  it("is closed to everyone who does not run the platform", async () => {
    const { b, org } = await h.signedIn();
    const visitor = await h.browser();
    for (const path of ["tenants", `tenants/${org.id}`, "plans", "usage", "settings", "log", "records/models", "records/prompts"]) {
      await b.get(`/api/admin/${path}`).expect(403);
      await visitor.get(`/api/admin/${path}`).expect(401);
    }
    await b.put("/api/admin/settings", { ai_enabled: false }).expect(403);
    await b.patch(`/api/admin/tenants/${org.id}`, { subscription_tier: "TEAM" }).expect(403);
    await b.post("/api/admin/records/prompts", { title: "x", body: "y" }).expect(403);
  });

  it("changes the plan of a workspace, stops it and opens it again, and writes everything down", async () => {
    const { b } = await boss();
    const { b: customer, org } = await h.signedIn("client@example.com");
    const { body } = await b.get("/api/admin/tenants?q=client@example").expect(200);
    expect(body).toMatchObject({ total: 1, data: [{ id: org.id, members: 1, owner: { email: "client@example.com" } }] });
    const url = `/api/admin/tenants/${org.id}`;
    expect((await b.patch(url, { subscription_tier: "PRO", ai_cap: 5, admin_note: "Paid by bank" }).expect(200)).body).toMatchObject({ subscription_tier: "PRO", ai_cap: 5 });
    await b.patch(url, { subscription_tier: "GOLD" }).expect(422);
    await b.patch(url, { suspended: true, suspended_reason: "Not paid" }).expect(200);
    expect((await b.get("/api/admin/tenants?state=suspended").expect(200)).body.total).toBe(1);
    await customer.get("/api/records/contacts").expect(200);
    expect((await customer.post("/api/records/contacts", { name: "Mona" }).expect(403)).body.message).toContain("suspended");
    await b.patch(url, { suspended: false }).expect(200);
    await customer.post("/api/records/contacts", { name: "Mona" }).expect(201);
    const log = (await b.get("/api/admin/log?entity=tenants").expect(200)).body.data;
    expect(log.map((l: { action: string }) => l.action)).toEqual(["resumed", "suspended", "updated"]);
    expect(log[2]).toMatchObject({ user_email: "boss@example.com", details: { before: { subscription_tier: "FREE" }, after: { subscription_tier: "PRO" } } });
  });

  it("shows a changed price to visitors and customers at once", async () => {
    const { b } = await boss();
    const visitor = await h.browser();
    expect((await visitor.get("/api/public/plans").expect(200)).body.plans.PRO).toMatchObject({ amount_monthly: 49, amount_yearly: 490 });
    await b.put("/api/admin/plans/PRO", { amount_monthly: 59.5, channels: -1 }).expect(200);
    await b.put("/api/admin/plans/TEAM", { visible: false }).expect(200);
    for (const wrong of [{ amount_monthly: 0 }, { amount_monthly: -5 }, { stripe_monthly: "abc" }, { channels: -2 }]) await b.put("/api/admin/plans/PRO", wrong).expect(422);
    await b.put("/api/admin/plans/GOLD", { amount_monthly: 5 }).expect(404);
    const { plans } = (await visitor.get("/api/public/plans").expect(200)).body;
    expect(plans.PRO).toMatchObject({ amount_monthly: 59.5, amount_yearly: 490, channels: -1 });
    expect(plans.TEAM).toBeUndefined();
    expect(plans.PRO.stripe_monthly).toBeUndefined();
  });

  it("decides which model answers, what it must follow, and when AI stops", async () => {
    const { b } = await boss();
    const { b: customer, org } = await h.signedIn("client@example.com");
    const write = () => customer.post("/api/ai/improve", { content: "Hello" });
    const calls = fake(() => answer("Better"));
    await b.put("/api/admin/settings", { text_model: "made-up" }).expect(422);
    await b.put("/api/admin/settings", { text_model: "gpt-image-2" }).expect(422);
    await b.put("/api/admin/settings", { text_model: "gpt-4o-mini" }).expect(200);
    await b.post("/api/admin/records/prompts", { title: "No promises", kind: "rule", feature: "all", body: "Never promise a refund." }).expect(201);
    await write().expect(200);
    expect(calls[0].body.model).toBe("gpt-4o-mini");
    expect(calls[0].body.messages[0].content).toContain("Never promise a refund.");
    const model = await h.db.ai_models.findFirstOrThrow({ where: { name: "gpt-4o-mini" } });
    await b.del(`/api/admin/records/models/${model.id}`).expect(422);
    await b.patch(`/api/admin/records/models/${model.id}`, { active: false }).expect(422);
    expect((await b.post(`/api/admin/models/${model.id}/test`).expect(200)).body).toMatchObject({ ok: true });

    // A million tokens read: the price in the registry is the cost, and a cap below it stops the workspace.
    const usage = (await b.get("/api/admin/usage").expect(200)).body;
    expect(usage.tenants.find((t: { id: string }) => t.id === org.id)).toMatchObject({ calls: 1, cost: Number(model.input_price) });
    await b.patch(`/api/admin/tenants/${org.id}`, { ai_cap: 0.01 }).expect(200);
    expect((await write().expect(429)).body.message).toContain("used all the AI");
    await b.patch(`/api/admin/tenants/${org.id}`, { ai_cap: null }).expect(200);
    await write().expect(200);
    await b.put("/api/admin/settings", { ai_enabled: false }).expect(200);
    await write().expect(503);
  });

  it("closes the registration and holds changes during maintenance, but not for its own admins", async () => {
    const { b } = await boss();
    const { b: customer } = await h.signedIn("client@example.com");
    const visitor = await h.browser();
    await b.put("/api/admin/settings", { maintenance: true, maintenance_message: "Back at 10", registration_open: false, support_email: "help@example.com" }).expect(200);
    expect((await customer.get("/api/notice").expect(200)).body).toMatchObject({ maintenance: { message: "Back at 10" }, support_email: "help@example.com" });
    await customer.post("/api/records/contacts", { name: "Mona" }).expect(503);
    await b.post("/api/records/contacts", { name: "Mona" }).expect(201);
    await visitor.post("/api/auth/login", { email: "client@example.com", password: "correct-horse" }).expect(200);
    await b.put("/api/admin/settings", { maintenance: false }).expect(200);
    await customer.post("/api/records/contacts", { name: "Mona" }).expect(201);
    await b.put("/api/admin/settings", { support_email: "nope" }).expect(422);
  });

  it("shares announcements, stories, prompts and legal texts only when they are meant to be seen", async () => {
    const { b } = await boss();
    const { b: customer } = await h.signedIn("client@example.com");
    const visitor = await h.browser();
    const make = async (name: string, data: object) => (await b.post(`/api/admin/records/${name}`, data).expect(201)).body;
    await make("announcements", { title: "New inbox", title_ar: "صندوق جديد" });
    await make("announcements", { title: "Old", ends_on: "2020-01-01" });
    await make("announcements", { title: "Off", active: false });
    expect((await customer.get("/api/notice").expect(200)).body.announcements).toMatchObject([{ title: "New inbox", title_ar: "صندوق جديد" }]);

    await b.post("/api/admin/records/stories", { company: "Nile", quote: "Great", published: true }).expect(422);
    const story = await make("stories", { company: "Nile", quote: "Great" });
    expect((await visitor.get("/api/public/stories").expect(200)).body.stories).toEqual([]);
    await b.patch(`/api/admin/records/stories/${story.id}`, { published: true }).expect(422);
    await b.patch(`/api/admin/records/stories/${story.id}`, { published: true, consent: true }).expect(200);
    const [shown] = (await visitor.get("/api/public/stories").expect(200)).body.stories;
    expect(shown).toMatchObject({ company: "Nile" });
    expect(shown.consent).toBeUndefined();

    const prompt = await make("prompts", { title: "Offer", body: "Write an offer", feature: "marketing" });
    const { prompts } = (await customer.get("/api/prompts?feature=marketing&language=en").expect(200)).body;
    expect(prompts).toEqual([{ id: prompt.id, title: "Offer", body: "Write an offer" }]);
    await customer.post(`/api/prompts/${prompt.id}/used`).expect(200);
    expect((await h.db.platform_prompts.findUniqueOrThrow({ where: { id: prompt.id } })).uses).toBe(1);

    await make("sources", { title: "Labour law", kind: "employment", body: "Notice is two months." });
    await make("sources", { title: "Rent law", kind: "lease", body: "Rent." });
    const calls = fake(() => answer(JSON.stringify({ summary: "Fine", risks: [], missing: [], dates: [] })));
    const document = (await customer.post("/api/records/documents", { title: "Job contract", kind: "employment", content: "The parties agree on the following terms of work." }).expect(201)).body;
    const review = (await customer.post(`/api/legal/documents/${document.id}/review`, { language: "en" }).expect(200)).body;
    expect(JSON.stringify(calls[0].body)).toContain("Notice is two months.");
    expect(JSON.stringify(calls[0].body)).not.toContain("Rent law");
    expect(JSON.stringify(review)).toContain("Labour law");
    await b.get("/api/admin/records/__proto__").expect(404);
  });

  it("tells visitors honestly how the platform is", async () => {
    const { b } = await boss();
    const visitor = await h.browser();
    const read = async () => (await visitor.get("/api/public/status").expect(200)).body;
    expect(await read()).toMatchObject({ ok: true, background: null, checked_at: null, parts: [{ part: "site", uptime: null }, {}, {}, {}] });
    fake(({ path }) => ({ status: path.endsWith("/login") ? 500 : 200 }));
    const service = h.app.get(StatusService);
    await service.check();
    await service.check();
    const state = await read();
    expect(state).toMatchObject({ ok: false, background: true });
    expect(state.parts).toMatchObject([{ part: "site", ok: false, uptime: 0 }, { part: "api", ok: true, uptime: 100, days: [{ checks: 2, failures: 0 }] }, { ok: true }, { ok: true }]);
    fake(() => ({}));
    await service.check();
    expect((await read()).ok).toBe(true);
    const incident = (await b.post("/api/admin/records/incidents", { title: "Slow posts", body: "We are looking" }).expect(201)).body;
    expect(await read()).toMatchObject({ ok: false, incidents: [{ title: "Slow posts", state: "investigating" }] });
    await b.patch(`/api/admin/records/incidents/${incident.id}`, { state: "resolved" }).expect(200);
    expect(await read()).toMatchObject({ ok: true, incidents: [{ resolved_at: expect.any(String) }] });
  });
});
