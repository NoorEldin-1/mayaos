import { randomUUID } from "node:crypto";
import { EmailCampaigns, emailHtml, linksOf } from "../src/marketing/email.service";
import { lastPeriod, ReportsService } from "../src/marketing/reports.service";
import { MailService } from "../src/mail/mail.service";
import { fake, Harness, startApp } from "./harness";

const answer = (content: object | string) => ({ model: "gpt-4o-mini", usage: { prompt_tokens: 100, completion_tokens: 50 }, choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] });
const DAY = 86_400_000;
const iso = (add = 0) => new Date(Date.now() + add * DAY).toISOString().slice(0, 10);

describe("marketing", () => {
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
  const card = (organization_id: string, identifier = "facebook", extra = {}) => h.db.integrations.create({ data: { id: randomUUID(), organization_id, identifier, name: identifier, username: identifier, provider_identifier: `${organization_id}-${identifier}`, ...extra } });
  const posted = (organization_id: string, integration_id: string, days: number, likes?: number, extra = {}) =>
    h.db.posts.create({ data: { id: randomUUID(), organization_id, integration_id, state: "PUBLISHED", content: `Post ${days}`, published_at: new Date(Date.now() - days * DAY), ...(likes === undefined ? {} : { metric: { create: { likes, reach: likes * 10 } } }), ...extra } });

  it("shows the numbers of a period beside the one before, and what waits", async () => {
    const { b, org } = await h.signedIn();
    const { org: other } = await h.account("other@example.com");
    expect((await b.get("/api/marketing/overview").expect(200)).body).toMatchObject({ totals: { posts: 0 }, attention: [{ key: "no_channels" }], next: [], best_times: [] });
    const page = await card(org.id);
    const theirs = await card(other.id);
    for (const [days, likes] of [[0, 5], [1, 10], [2, 0], [3, 1], [4, 4]] as const) await posted(org.id, page.id, days, likes);
    await posted(org.id, page.id, 5);
    await posted(org.id, page.id, 10, 2);
    await posted(other.id, theirs.id, 1, 1000);
    await h.db.posts.create({ data: { id: randomUUID(), organization_id: org.id, integration_id: page.id, state: "ERROR", content: "Broken", error: "No" } });
    const { body } = await b.get("/api/marketing/overview?days=7").expect(200);
    expect(body).toMatchObject({ totals: { posts: 6, measured: 5, likes: 20, engagement: 20, reach: 200 }, before: { posts: 1, engagement: 2 }, channels: [{ name: "facebook", posts: 6 }] });
    expect(body.days).toHaveLength(7);
    expect(body.top.map((t: { engagement: number }) => t.engagement)).toEqual([10, 5, 4, 1]);
    expect(body.best_times.length).toBeGreaterThan(0);
    expect(body.attention).toEqual(expect.arrayContaining([expect.objectContaining({ key: "failed", count: 1 }), expect.objectContaining({ key: "quiet" })]));
  });

  it("finds, copies and moves posts, and never touches those of another workspace", async () => {
    const { b, org } = await h.signedIn();
    const { org: other } = await h.account("other@example.com");
    const [page, second, theirs] = [await card(org.id), await card(org.id, "instagram"), await card(other.id)];
    const mine = await posted(org.id, page.id, 1, 9, { content: "Coffee 100% fresh", settings: { secret: 1 } });
    const foreign = await posted(other.id, theirs.id, 1, 9, { content: "Coffee" });
    const queued = await h.db.posts.create({ data: { id: randomUUID(), organization_id: org.id, integration_id: page.id, state: "QUEUE", content: "Tea", published_at: new Date(Date.now() + DAY) } });
    const list = async (query: string) => (await b.get(`/api/marketing/content?${query}`).expect(200)).body;
    expect(await list("")).toMatchObject({ total: 2, states: { PUBLISHED: 1, QUEUE: 1 } });
    expect((await list("q=100%25")).data).toMatchObject([{ id: mine.id, metric: { likes: 9 }, integration: { name: "facebook" } }]);
    expect(JSON.stringify(await list("q=100%25"))).not.toContain("secret");
    expect((await list("sort=likes")).total).toBe(1);
    expect((await list("sort=likes&state=QUEUE")).total).toBe(1);
    expect((await list(`channel=${second.id}`)).total).toBe(0);
    expect(await list("state=nonsense&page=-4&sort=__proto__")).toMatchObject({ total: 2 });

    await b.post(`/api/marketing/content/${mine.id}/copy`, { integration_ids: [page.id, second.id] }).expect(201);
    expect(await h.db.posts.count({ where: { organization_id: org.id, state: "DRAFT", content: mine.content } })).toBe(2);
    await b.post(`/api/marketing/content/${mine.id}/copy`, { integration_ids: [theirs.id] }).expect(422);
    await b.post(`/api/marketing/content/${foreign.id}/copy`).expect(404);

    const campaign = await add(b, "campaigns", { name: "Ramadan", goal: "engagement", target: 100 });
    await b.post("/api/marketing/content/bulk", { ids: [mine.id, foreign.id], action: "campaign", campaign_id: campaign.id }).expect(200);
    await b.post("/api/marketing/content/bulk", { ids: [mine.id, queued.id, foreign.id], action: "draft" }).expect(200);
    await b.post("/api/marketing/content/bulk", { ids: [], action: "delete" }).expect(422);
    // What is already out stays published.
    expect((await h.db.posts.findUniqueOrThrow({ where: { id: mine.id } })).state).toBe("PUBLISHED");
    expect((await h.db.posts.findUniqueOrThrow({ where: { id: queued.id } })).state).toBe("DRAFT");
    await b.post("/api/marketing/content/bulk", { ids: [queued.id, foreign.id], action: "delete" }).expect(200);
    expect(await h.db.posts.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ campaign_id: null, deleted_at: null, state: "PUBLISHED" });
    expect((await list("q=Tea")).total).toBe(0);
  });

  it("adds up what a campaign brought: posts, visits, customers and sales", async () => {
    const { b, org } = await h.signedIn();
    const { b: stranger } = await h.signedIn("other@example.com");
    const visitor = await h.browser();
    const page = await card(org.id);
    const c = await add(b, "campaigns", { name: "Launch", goal: "sales", target: 1000, landing_url: "https://nile.example/offer?a=1" });
    expect(c.code).toBeTruthy();
    await b.post("/api/records/campaigns", { name: "Bad", landing_url: "javascript:alert(1)" }).expect(422);
    await posted(org.id, page.id, 1, 7, { campaign_id: c.id });
    const go = await visitor.get(`/go/${c.code}`).expect(302);
    expect(go.headers.location).toBe(`https://nile.example/offer?a=1&utm_source=mayaos&utm_campaign=${c.code}`);
    await visitor.get(`/go/${c.code}`).expect(302);
    expect((await visitor.get("/go/unknown").expect(302)).headers.location).toBe("/");

    const contact = await add(b, "contacts", { name: "Mona", email: "mona@example.com", campaign_id: c.id });
    await h.db.crm_deals.create({ data: { organization_id: org.id, contact_id: contact.id, title: "Machine", value: 750, stage: "won" } });
    const ad = await h.db.ad_campaigns.create({ data: { organization_id: org.id, integration_id: page.id, provider: "facebook", ad_account_id: "1", name: "Ad", objective: "TRAFFIC", status: "PAUSED" } });
    await b.put(`/api/marketing/campaigns/${c.id}/ads`, { ids: [ad.id] }).expect(200);
    const { body } = await b.get(`/api/marketing/campaigns/${c.id}`).expect(200);
    expect(body).toMatchObject({ visits: 1, leads: 1, won: 750, won_deals: 1, reached: 750, ads_count: 1, numbers: { posts: 1, engagement: 7 }, contacts: [{ name: "Mona" }], ads: [{ campaign_id: c.id }] });
    expect((await b.get("/api/marketing/campaigns").expect(200)).body.campaigns).toHaveLength(1);
    await stranger.get(`/api/marketing/campaigns/${c.id}`).expect(404);
    await stranger.put(`/api/marketing/campaigns/${c.id}/ads`, { ids: [] }).expect(404);
    await stranger.post("/api/records/contacts", { name: "X", campaign_id: c.id }).expect(422);
  });

  it("builds an email whose names cannot become links", () => {
    const body = "Hello {{name}}, see https://a.example/x?y=1&z=2.\n\n[Order now](https://b.example)\n\n<b>bold</b>";
    expect(linksOf(body)).toEqual(["https://a.example/x?y=1&z=2", "https://b.example"]);
    const html = emailHtml({ subject: "Hi", preview: null, body, language: "ar" }, { name: "https://evil.example/ X", token: "tok" }, { name: "Nile", address: "Cairo" });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("/e/tok/0");
    expect(html).toContain("/e/tok/1");
    expect(html).not.toContain("/e/tok/2");
    expect(html).not.toContain('href="https://evil');
    expect(html).toContain("&lt;b&gt;bold");
    expect(html).toContain("/unsubscribe/tok");
  });

  it("sends an email once to each person who still wants it", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const visitor = await h.browser();
    for (const [name, email, status] of [["Mona Adel", "Mona@example.com", "customer"], ["Mona again", "mona@example.com", "customer"], ["Omar", "omar@example.com", "customer"], ["Lead", "lead@example.com", "lead"], ["No mail", null, "customer"]]) await add(b, "contacts", { name, ...(email ? { email } : {}), status });
    const email = await add(b, "emails", { name: "Offer", subject: "For {{name}}", body: "Hi {{name}}\n\n[Look](https://nile.example/offer)", language: "en", audience: { status: ["customer"] } });
    await member.get("/api/marketing/email/status").expect(403);
    await member.get("/api/records/emails").expect(403);
    expect((await b.post("/api/marketing/email/audience", { status: ["customer"] }).expect(200)).body).toMatchObject({ count: 2, left: { no_email: 1, repeated: 1, stopped: 0 } });
    // Without a mail server the draft stays and nothing pretends to be sent.
    expect((await b.get("/api/marketing/email/status").expect(200)).body).toMatchObject({ ready: false, reachable: 3 });
    expect((await b.post(`/api/marketing/email/${email.id}/send`).expect(422)).body.message).toContain("not set up");

    jest.spyOn(MailService.prototype, "ready", "get").mockReturnValue(true);
    const sent: { to: string; subject: string; html: string }[] = [];
    jest.spyOn(MailService.prototype, "campaign").mockImplementation(async (to, subject, html) => {
      if (to.startsWith("omar")) throw new Error("Mailbox full");
      sent.push({ to, subject, html });
    });
    await b.post(`/api/marketing/email/${email.id}/send`, { at: new Date(Date.now() - DAY).toISOString() }).expect(422);
    await b.post(`/api/marketing/email/${email.id}/send`).expect(200);
    const emails = h.app.get(EmailCampaigns);
    await Promise.all([emails.tick(), emails.tick()]);
    await emails.tick();
    expect(sent.map((s) => [s.to, s.subject])).toEqual([["mona@example.com", "For Mona"]]);
    await b.post(`/api/marketing/email/${email.id}/send`).expect(422);
    await b.patch(`/api/records/emails/${email.id}`, { subject: "New" }).expect(422);

    const token = /\/e\/(\w+)\/0/.exec(sent[0].html)![1];
    expect((await visitor.get(`/e/${token}/0`).expect(302)).headers.location).toBe("https://nile.example/offer");
    expect((await visitor.get(`/e/${token}/7`).expect(302)).headers.location).toBe("/");
    expect((await visitor.get(`/api/public/email/${token}`).expect(200)).body).toEqual({ business: org.name, email: "m•••@example.com", stopped: false });
    await visitor.post(`/api/public/email/${token}/stop`, { reason: "Too many" }).expect(200);
    await visitor.post(`/api/public/email/${token}/stop`).expect(200);
    await visitor.get("/api/public/email/unknown").expect(404);
    expect((await b.get(`/api/marketing/email/${email.id}`).expect(200)).body).toMatchObject({ status: "sent", counts: { total: 2, sent: 1, failed: 1, waiting: 0, clicked: 1, stopped: 1 }, problems: [{ email: "omar@example.com", error: "Mailbox full" }] });
    expect((await b.post("/api/marketing/email/audience", {}).expect(200)).body).toMatchObject({ count: 2, left: { stopped: 2 } });
  });

  it("stops an email that waits, and writes one with AI", async () => {
    const { b } = await h.signedIn();
    jest.spyOn(MailService.prototype, "ready", "get").mockReturnValue(true);
    const email = await add(b, "emails", { name: "Later", subject: "S", body: "B" });
    expect((await b.post(`/api/marketing/email/${email.id}/send`).expect(422)).body.message).toContain("Nobody");
    await add(b, "contacts", { name: "Mona", email: "mona@example.com" });
    await b.post(`/api/marketing/email/${email.id}/send`, { at: new Date(Date.now() + DAY).toISOString() }).expect(200);
    await h.app.get(EmailCampaigns).tick();
    expect(await h.db.email_sends.count()).toBe(0);
    await b.del(`/api/records/emails/${email.id}`).expect(422);
    expect((await b.post(`/api/marketing/email/${email.id}/stop`).expect(200)).body.status).toBe("draft");
    await b.post(`/api/marketing/email/${email.id}/stop`).expect(422);

    const calls = fake(() => answer({ subject: "Friday", preview: "We open", body: "Hello {{name}}" }));
    expect((await b.post("/api/marketing/email/write", { brief: "We open on Fridays", language: "en" }).expect(200)).body).toEqual({ subject: "Friday", preview: "We open", body: "Hello {{name}}" });
    expect(calls).toHaveLength(1);
    expect((await b.post("/api/marketing/email/preview", { body: "<script>x</script>" }).expect(200)).body.html).not.toContain("<script>");
  });

  it("keeps a report as it was, shares it by a secret address and writes it on schedule once", async () => {
    expect(lastPeriod("week", new Date("2026-12-30T00:00:00Z"))).toMatchObject({ from: new Date("2026-12-21"), to: new Date("2026-12-27") });
    expect(lastPeriod("month", new Date("2026-01-05T00:00:00Z"))).toMatchObject({ from: new Date("2025-12-01"), to: new Date("2025-12-31") });
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const visitor = await h.browser();
    const page = await card(org.id);
    await posted(org.id, page.id, 1, 5);
    const report = (await b.post("/api/marketing/reports", { from: iso(-6), to: iso() }).expect(201)).body;
    await posted(org.id, page.id, 1, 50);
    for (const wrong of [{ from: iso(), to: iso(-3) }, { from: iso(), to: iso(9) }, { from: iso(-900), to: iso() }]) await b.post("/api/marketing/reports", wrong).expect(422);
    const { slug } = (await b.post(`/api/marketing/reports/${report.id}/share`, { on: true }).expect(200)).body;
    const shown = (await visitor.get(`/api/marketing/shared/${slug}`).expect(200)).body;
    expect(shown).toMatchObject({ business: org.name, data: { totals: { posts: 1, engagement: 5 } } });
    fake(() => answer("Engagement rose."));
    expect((await b.post(`/api/marketing/reports/${report.id}/summary`, { language: "en" }).expect(200)).body.summary).toBe("Engagement rose.");
    await b.post(`/api/marketing/reports/${report.id}/share`, { on: false }).expect(200);
    await visitor.get(`/api/marketing/shared/${slug}`).expect(404);

    await member.put("/api/marketing/reports/schedule", { every: "week" }).expect(403);
    await b.put("/api/marketing/reports/schedule", { every: "week" }).expect(200);
    const service = h.app.get(ReportsService);
    await Promise.all([service.runScheduled(), service.runScheduled()]);
    await service.runScheduled();
    expect(await h.db.marketing_reports.count({ where: { automatic: true } })).toBe(1);
    expect(await h.db.notifications.count({ where: { type: "report_ready" } })).toBe(1);
  });
});
