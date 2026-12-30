import { PromptLibrary } from "../src/business/onboarding/library.service";
import { WorkspacePrompts } from "../src/business/onboarding/prompts.service";
import { safePath, safeSubject, systemLog } from "../src/common/system-log";
import { Customers } from "../src/platform/customers.service";
import { SystemLog } from "../src/platform/system-log.service";
import { fake, Harness, startApp } from "./harness";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("the rooms of the platform admin", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApp();
  });
  const empty = () => h.db.$executeRawUnsafe("TRUNCATE billing_plans, platform_settings, platform_log");
  beforeEach(async () => {
    process.env.OPENAI_API_KEY = "test-key";
    await h.reset();
    await empty();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.BILLING_ENFORCE;
  });
  afterAll(async () => {
    delete process.env.OPENAI_API_KEY;
    await empty();
    await h.app.close();
  });
  const boss = async () => {
    const signed = await h.signedIn("boss@example.com");
    await h.db.users.update({ where: { id: signed.user.id }, data: { isSuperAdmin: true } });
    return signed;
  };
  const spend = (organization_id: string | null, cost: number, more: Row = {}) => h.db.ai_usage.create({ data: { organization_id, feature: "sales", function_name: "ai-sales", model: "gpt-4o-mini", provider: "openai", cost, ...more } });
  /** Written after the answer went out, so it can come a moment later. */
  const event = async (where: Row): Promise<Row> => {
    for (let i = 0; i < 50; i++) {
      const row = await h.db.system_events.findFirst({ where, orderBy: { created_at: "desc" } });
      if (row) return row;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`No event: ${JSON.stringify(where)}`);
  };
  const log = (action: string) => h.db.platform_log.findFirstOrThrow({ where: { action }, orderBy: { created_at: "desc" } });

  it("closes every address of the admin to an ordinary account", async () => {
    const { b } = await h.signedIn();
    const express = h.app.getHttpAdapter().getInstance() as Row;
    const layers = ((express.router ?? express._router).stack as Row[]).filter((l) => l.route && String(l.route.path).startsWith("/api/admin"));
    const addresses = layers.flatMap((l) => Object.keys(l.route.methods).map((method) => [method, String(l.route.path).replace(/:\w+/g, "x")] as const)).filter(([, path]) => path !== "/api/admin/stop-impersonation");
    expect(addresses.length).toBeGreaterThan(50);
    for (const [method, path] of addresses) {
      const res = await (method === "get" ? b.get(path) : b.agent[method as "post"](path).set("X-XSRF-TOKEN", b.token).send({}));
      expect([method, path, res.status]).toEqual([method, path, 403]);
    }
  });

  describe("overview and customers", () => {
    it("adds up what is paid and names who costs more than they pay", async () => {
      const { b, org: own } = await boss();
      const { org: good } = await h.account("good@example.com", "SUPERADMIN");
      const { org: loss } = await h.account("loss@example.com", "SUPERADMIN");
      const { org: free } = await h.account("free@example.com", "SUPERADMIN");
      await h.db.organizations.update({ where: { id: good.id }, data: { subscription_tier: "PRO" } });
      await h.db.organizations.update({ where: { id: loss.id }, data: { subscription_tier: "PRO", ai_cap: 40 } });
      await h.db.organizations.update({ where: { id: free.id }, data: { ai_cap: 0 } });
      await spend(good.id, 35);
      await spend(loss.id, 60);
      const { body } = await b.get("/api/admin/overview").expect(200);
      expect(body.stats).toMatchObject({ workspaces: 4, new_this_month: 4, mrr: 98, arr: 1176, active: 2, ai_cost: 95, users: 4 });
      expect(body.alerts.map((a: Row) => [a.id, a.kind])).toEqual([[loss.id, "unprofitable"], [free.id, "exhausted"]]);
      expect(body.newest).toHaveLength(4);
      expect(body.problems).not.toContain("database");

      const list = (await b.get("/api/admin/customers").expect(200)).body;
      const of = (id: string) => list.data.find((c: Row) => c.id === id);
      expect(of(good.id)).toMatchObject({ mrr: 49, cost: 35, billed: 105, health: "warn", percent: null, margin: 14, status: "active", owner: { email: "good@example.com" }, seats: { used: 1, paused: 0 } });
      expect(of(loss.id)).toMatchObject({ health: "loss", percent: 100, overage: 60, will_exceed: true, margin: -11 });
      expect(of(free.id)).toMatchObject({ mrr: 0, health: "ok", percent: 100, projected: null });
      expect(of(own.id).percent).toBeNull();
      expect(list.stats).toEqual({ mrr: 98, cost: 95, margin: 3, at_risk: 2 });
      expect((await b.get("/api/admin/customers?q=LOSS@").expect(200)).body.data.map((c: Row) => c.id)).toEqual([loss.id]);
      expect((await b.get("/api/admin/customers?status=suspended").expect(200)).body.total).toBe(0);
      expect((await b.get(`/api/admin/tenants/${loss.id}/money`).expect(200)).body).toMatchObject({ cost: 60, website_spent: 0, requests: {} });
      await b.get("/api/admin/tenants/nobody/money").expect(404);
    });

    it("makes a workspace whose owner chooses their own password", async () => {
      const { b } = await boss();
      const { body } = await b.post("/api/admin/tenants", { name: "Nile Foods", owner_email: "Mona.Adel@Example.com", plan: "PRO", all_sections: true }).expect(201);
      const org = await h.db.organizations.findUniqueOrThrow({ where: { id: body.id }, include: { members: { include: { user: true } } } });
      expect(org).toMatchObject({ name: "Nile Foods", subscription_tier: "PRO", members: [{ role: "SUPERADMIN", user: { email: "mona.adel@example.com", name: "Mona Adel" } }] });
      expect(org.members[0].user.email_verified_at).not.toBeNull();
      expect(await h.db.workspace_onboarding.findUniqueOrThrow({ where: { organization_id: org.id } })).toMatchObject({ completed: true });
      expect(await h.db.crm_contacts.count({ where: { organization_id: org.id } })).toBe(0);
      expect(await log("created")).toMatchObject({ entity: "tenants", entity_id: org.id });
      expect(JSON.stringify(await h.db.platform_log.findMany())).not.toContain("reset-password");

      // The link works once.
      const token = /reset-password\/([^?]+)/.exec(body.link)![1];
      const visitor = await h.browser();
      const reset = { email: "mona.adel@example.com", token, password: "Quiet-river-47!", password_confirmation: "Quiet-river-47!" };
      jest.spyOn(global, "fetch").mockImplementation(async () => new Response("", { status: 200 }));
      await visitor.post("/api/auth/reset-password", reset).expect(200);
      await visitor.post("/api/auth/reset-password", reset).expect(422);
      await (await h.browser()).post("/api/auth/login", { email: reset.email, password: reset.password }).expect(200);

      expect((await b.post("/api/admin/tenants", { name: "Again", owner_email: "mona.adel@example.com" }).expect(422)).body.errors.owner_email).toBeDefined();
      for (const wrong of [{ name: "", owner_email: "a@example.com" }, { name: "x".repeat(161), owner_email: "a@example.com" }, { name: "A", owner_email: "nope" }, { name: "A", owner_email: "a@example.com", plan: "GOLD" }]) await b.post("/api/admin/tenants", wrong).expect(422);
      expect(await h.db.organizations.count({ where: { name: "Again" } })).toBe(0);
    });

    it("starts a new workspace on a trial when plans are enforced", async () => {
      process.env.BILLING_ENFORCE = "true";
      const { b } = await boss();
      const { body } = await b.post("/api/admin/tenants", { name: "Trial", owner_email: "trial@example.com" }).expect(201);
      const [customer] = (await h.app.get(Customers).all()).filter((c) => c.id === body.id);
      expect(customer.status).toBe("trialing");
      expect(customer.trial_ends_at!.getTime()).toBeGreaterThan(Date.now());
      expect(await h.db.workspace_onboarding.count({ where: { organization_id: body.id } })).toBe(0);
    });

    it("shows which section is open where, and the history of one workspace", async () => {
      const { b } = await boss();
      const { org } = await h.account("client@example.com");
      await b.put(`/api/admin/licenses/${org.id}/modules/finance`, { enabled: false }).expect(200);
      const { body } = await b.get("/api/admin/sections?q=client").expect(200);
      expect(body.data).toHaveLength(1);
      expect(body.data[0].sections).toMatchObject({ finance: "switched_off", sales: "allowed" });
      expect(body.sections).toHaveLength(Object.keys(body.data[0].sections).length);
      await h.db.activity_log.create({ data: { organization_id: org.id, action: "created", entity: "deals", label: "Big one" } });
      const { rows } = (await b.get(`/api/admin/tenants/${org.id}/activity`).expect(200)).body;
      expect(rows.map((r: Row) => [r.platform, r.entity])).toEqual([[false, "deals"], [true, "licenses"]]);
      await b.get("/api/admin/tenants/nobody/activity").expect(404);
    });
  });

  describe("signing in as a customer", () => {
    it("goes to the owner, in that workspace, and writes both ends down", async () => {
      const { b, user } = await boss();
      const { org } = await h.account("member@example.com", "USER");
      await h.account("owner@example.com", "SUPERADMIN", org.id);
      await b.post(`/api/admin/tenants/${org.id}/impersonate`).expect(200);
      const props = (await b.get("/api/page-props").expect(200)).body;
      expect(props).toMatchObject({ impersonating: true, auth: { user: { email: "owner@example.com" } }, organization: { id: org.id } });
      expect(await log("impersonated")).toMatchObject({ user_email: "boss@example.com", label: "owner@example.com", details: { workspace_id: org.id } });

      // Paying, passwords and keys that would outlive the visit stay closed. Looking is fine.
      await b.get("/api/billing").expect(200);
      for (const path of ["subscribe", "cancel", "resume", "license"]) expect((await b.post(`/api/billing/${path}`, { plan: "PRO", period: "monthly", gateway: "stripe", key: "x" }).expect(403)).body.reason_code).toBe("impersonating");
      await b.get("/api/billing/portal").expect(403);
      await b.post("/api/tokens", { name: "t", abilities: ["media:read"] }).expect(403);
      await b.put("/api/profile/password", { password: "New-password-1", password_confirmation: "New-password-1" }).expect(403);
      await b.get("/api/admin/overview").expect(403);
      await b.post(`/api/admin/tenants/${org.id}/impersonate`).expect(403);

      await b.post("/api/admin/stop-impersonation").expect(200);
      expect((await b.get("/api/page-props")).body.auth.user.id).toBe(user.id);
      const back = await log("returned");
      expect(back).toMatchObject({ user_id: user.id, label: "owner@example.com" });
      expect((back.details as Row).duration_seconds).toBeGreaterThanOrEqual(0);
      await b.post("/api/admin/stop-impersonation").expect(404);
    });

    it("never becomes another platform admin, and says that somebody tried", async () => {
      const { b, org: own } = await boss();
      const { user, org } = await h.account("second@example.com", "SUPERADMIN");
      await h.db.users.update({ where: { id: user.id }, data: { isSuperAdmin: true } });
      await b.post(`/api/admin/users/${user.id}/impersonate`).expect(422);
      await b.post(`/api/admin/tenants/${org.id}/impersonate`).expect(422);
      expect(await log("impersonate_denied")).toMatchObject({ label: "second@example.com", details: { reason: "target_is_super_admin" } });
      await b.post(`/api/admin/tenants/${own.id}/impersonate`).expect(422);
      const lonely = await h.db.organizations.create({ data: { name: "Nobody here" } });
      await b.post(`/api/admin/tenants/${lonely.id}/impersonate`).expect(422);
      await b.post("/api/admin/tenants/nobody/impersonate").expect(404);
      expect((await b.get("/api/page-props")).body.impersonating).toBeFalsy();
    });

    it.each([["impersonator_not_super_admin", { isSuperAdmin: false }], ["impersonator_missing", { deleted_at: new Date() }]])("signs out for good when the admin lost their rights: %s", async (reason, change) => {
      const { b, user } = await boss();
      const { org } = await h.account("owner@example.com", "SUPERADMIN");
      await b.post(`/api/admin/tenants/${org.id}/impersonate`).expect(200);
      await h.db.users.update({ where: { id: user.id }, data: change });
      expect((await b.post("/api/admin/stop-impersonation").expect(403)).body.reason_code).toBe("signed_out");
      await b.get("/api/profile").expect(401);
      expect(await log("impersonate_stop_failed")).toMatchObject({ user_id: user.id, details: { reason } });
    });
  });

  it("lists people with their workspace and role", async () => {
    const { b } = await boss();
    const { org } = await h.account("owner@example.com", "SUPERADMIN");
    await h.account("member@example.com", "USER", org.id);
    expect((await b.get("/api/admin/users?role=USER").expect(200)).body).toMatchObject({ total: 1, data: [{ email: "member@example.com", role: "USER", workspace: { id: org.id } }] });
    expect((await b.get("/api/admin/users?role=platform").expect(200)).body.data.map((u: Row) => u.email)).toEqual(["boss@example.com"]);
    // A sign that means "anything" to the database is only a letter here.
    expect((await b.get("/api/admin/users?q=%25").expect(200)).body.total).toBe(0);
    expect((await b.get("/api/admin/stats").expect(200)).body).toMatchObject({ users: 3, admins: 1 });
  });

  describe("the instructions of a workspace", () => {
    const first = { brand_voice_block: "Warm and short", system_marketing: "Sell coffee", content_pillars: [{ name: "Origin" }], visual_styles: [{ name: "Clean" }], forbidden_topics: ["Politics"] };
    const withLibrary = async () => {
      const { org } = await h.account("client@example.com");
      await h.app.get(WorkspacePrompts).write(org.id, () => first, "onboarding");
      return org;
    };

    it("says how complete each library is", async () => {
      const { b, org: own } = await boss();
      const org = await withLibrary();
      const { rows, stats } = (await b.get("/api/admin/libraries").expect(200)).body;
      expect(rows.find((r: Row) => r.id === org.id)).toMatchObject({ has_library: true, version: 1, versions: 1, fields_filled: 5, fields_total: 25, marketing_ready: true });
      expect(rows.find((r: Row) => r.id === own.id)).toMatchObject({ has_library: false, version: null, fields_filled: 0, marketing_ready: false });
      expect(stats).toEqual({ total: 2, with_library: 1, marketing_ready: 1 });
    });

    it("edits as a new version, keeps the rest, and brings an old one back", async () => {
      const { b } = await boss();
      const org = await withLibrary();
      const url = `/api/admin/libraries/${org.id}`;
      const edited = (await b.patch(url, { brand_tagline: "Coffee, daily", forbidden_topics: ["Politics", "Religion"] }).expect(200)).body;
      expect(edited.active).toMatchObject({ version: 2, generated_by: "admin_edit", brand_tagline: "Coffee, daily", system_marketing: "Sell coffee", forbidden_topics: ["Politics", "Religion"] });
      expect(await h.app.get(WorkspacePrompts).active(org.id)).toMatchObject({ version: 2 });
      const back = (await b.post(`${url}/restore`, { version: 1 }).expect(200)).body;
      expect(back.active).toMatchObject({ version: 3, generated_by: "admin_restore", brand_tagline: null, forbidden_topics: ["Politics"] });
      expect(back.versions.map((v: Row) => [v.version, v.is_active])).toEqual([[3, true], [2, false], [1, false]]);
      expect(back.versions[1].shape.brand_tagline).toBe("Coffee, daily");
      expect((await b.post(`${url}/restore`, { version: 9 }).expect(422)).body.message).toBe("That version does not exist.");
      for (const wrong of [
        { brand_tagline: "x".repeat(401) }, { image_base_style: "x".repeat(121) }, { system_sales: "x".repeat(8001) }, { forbidden_topics: Array(61).fill("a") }, { forbidden_topics: "Politics" }, { forbidden_topics: ["x".repeat(201)] }, { content_pillars: "[" }, { content_pillars: { a: 1 } },
      ]) await b.patch(url, wrong).expect(422);
      expect((await b.patch(url, { brand_voice_block: null, system_marketing: "" }).expect(422)).body.message).toContain("The persona would be empty");
      expect(await h.db.workspace_prompts.count({ where: { organization_id: org.id } })).toBe(3);
      await b.get("/api/admin/libraries/nobody").expect(404);
      expect((await h.db.platform_log.findMany({ where: { entity: "prompt_library" }, orderBy: { created_at: "asc" } })).map((l) => l.action)).toEqual(["updated", "restored"]);
    });

    it("writes it again only from real answers, and shows the runs", async () => {
      const { b } = await boss();
      const org = await withLibrary();
      const url = `/api/admin/libraries/${org.id}`;
      const start = jest.spyOn(h.app.get(PromptLibrary), "advance").mockResolvedValue();
      expect((await b.get(url).expect(200)).body.can_generate).toBe(false);
      await b.post(`${url}/regenerate`).expect(422);
      await h.db.workspace_onboarding.create({ data: { organization_id: org.id, scene1: { name: "Acme" } } });
      const { body } = await b.post(`${url}/regenerate`).expect(200);
      expect(start).toHaveBeenCalledTimes(1);
      expect(body).toMatchObject({ can_generate: true, runs: [{ status: "running", generated_by: "admin", version: null }] });
      expect(await log("regenerated")).toMatchObject({ entity_id: org.id });
    });
  });

  describe("connections", () => {
    const connect = (organization_id: string, identifier: string, more: Row = {}) => h.db.integrations.create({ data: { id: `c-${identifier}-${organization_id}`, organization_id, identifier, name: `${identifier} card`, provider_identifier: "42", access_token: "secret-token", ...more } });

    it("says what each can do, and never shows a key", async () => {
      const { b, org: own } = await boss();
      const { org } = await h.account("client@example.com");
      const before = process.env.FACEBOOK_APP_SECRET;
      delete process.env.FACEBOOK_APP_SECRET;
      try {
        await connect(org.id, "telegram");
        await connect(org.id, "messenger");
        await connect(org.id, "facebook", { status: "expired", last_error: "Sign in again" });
        await connect(own.id, "sendgrid", { disabled: true });
        const res = await b.get("/api/admin/connections").expect(200);
        const of = (key: string) => res.body.data.find((c: Row) => c.identifier === key);
        expect(res.body.total).toBe(4);
        expect(of("telegram")).toMatchObject({ state: "connected", send: true, receive: true, why: null, organization: { id: org.id } });
        expect(of("messenger")).toMatchObject({ send: true, receive: false, why: "app_secret" });
        expect(of("facebook")).toMatchObject({ state: "expired", send: null, last_error: "Sign in again" });
        expect(of("sendgrid").state).toBe("off");
        expect(JSON.stringify(res.body)).not.toContain("secret-token");
        expect((await b.get("/api/admin/connections?provider=telegram").expect(200)).body.total).toBe(1);
        expect((await b.get("/api/admin/connections?q=client").expect(200)).body.total).toBe(3);
      } finally {
        if (before !== undefined) process.env.FACEBOOK_APP_SECRET = before;
      }
    });

    it("signs one out and writes it down", async () => {
      const { b } = await boss();
      const { org } = await h.account("client@example.com");
      // This key was never encrypted, so it cannot be read: the card still goes away.
      const card = await connect(org.id, "telegram");
      fake(() => ({ ok: true }));
      await b.post(`/api/admin/connections/${card.id}/revoke`).expect(200);
      expect(await h.db.integrations.findUniqueOrThrow({ where: { id: card.id, deleted_at: undefined } })).toMatchObject({ access_token: null });
      expect(await log("revoked")).toMatchObject({ entity: "connections", label: "telegram card", details: { provider: "telegram", workspace: org.name } });
      await b.post(`/api/admin/connections/${card.id}/revoke`).expect(404);
    });
  });

  describe("the use of AI", () => {
    it("tells the builder of websites from the sections, and who asked what", async () => {
      const { b } = await boss();
      const { org, user } = await h.account("client@example.com");
      await spend(org.id, 2, { user_id: user.id, skill: "score" });
      await spend(org.id, 3, { function_name: "ai-website-builder", feature: "website", provider: "claude", model: "anthropic/x" });
      await spend(null, 1, { function_name: null, feature: "other" });
      const of = async (scope: string) => (await b.get(`/api/admin/usage?scope=${scope}`).expect(200)).body;
      expect(await of("all")).toMatchObject({ total: { cost: 6, calls: 3 }, billed: 18, markup: 3, all_time: { cost: 6, calls: 3 } });
      expect(await of("website")).toMatchObject({ total: { cost: 3, calls: 1 }, users: [], providers: [{ name: "claude", cost: 3 }] });
      const engines = await of("engines");
      expect(engines).toMatchObject({ total: { cost: 3, calls: 2 }, users: [{ name: "client@example.com", cost: 2 }] });
      expect(engines.functions.map((f: Row) => f.name)).toEqual(["ai-sales", "—"]);
      expect(engines.recent.find((r: Row) => r.skill === "score")).toMatchObject({ workspace: org.name, user: "client@example.com", cost: 2 });
      expect(engines.days.reduce((sum: number, d: Row) => sum + d.cost, 0)).toBe(3);
    });

    it("puts the spending of each service and section beside its budget", async () => {
      const { b } = await boss();
      const { org } = await h.account("client@example.com");
      await spend(org.id, 2, { provider: "cloudflare" });
      await spend(org.id, 1, { provider: "cloudflare_run" });
      await b.put(`/api/admin/licenses/${org.id}/modules/sales`, { enabled: false }).expect(200);
      await b.put("/api/admin/settings", { module_caps: { sales: 20 }, website_monthly_usd: 9 }).expect(200);
      const { body } = await b.get("/api/admin/ai-routing").expect(200);
      expect(body.modules.find((m: Row) => m.key === "sales")).toEqual({ key: "sales", name: "Sales", enabled: 1, spent: 3, requests: 2, cap: 20 });
      expect(body.website).toEqual({ spent: 0, requests: 0, cap: 9 });
      expect(body.workspaces).toBe(2);
      const cloudflare = body.providers.find((p: Row) => p.key === "cloudflare");
      if (cloudflare) expect(cloudflare.spent).toBe(3);
    });

    it("stops all AI at once, and lets it work again", async () => {
      const { b } = await boss();
      const { b: customer } = await h.signedIn("client@example.com");
      const calls = fake(() => ({ model: "gpt-4o-mini", usage: { prompt_tokens: 1, completion_tokens: 1 }, choices: [{ message: { content: "Better" } }] }));
      await b.put("/api/admin/settings", { ai_emergency_stop: true }).expect(200);
      await customer.post("/api/ai/improve", { content: "Hello" }).expect(503);
      await b.post("/api/ai/improve", { content: "Hello" }).expect(503);
      expect(calls).toHaveLength(0);
      await b.put("/api/admin/settings", { ai_emergency_stop: false }).expect(200);
      await customer.post("/api/ai/improve", { content: "Hello" }).expect(200);
      expect(calls).toHaveLength(1);
    });
  });

  describe("what happened on the platform", () => {
    it("keeps what changes something and what is refused, and never what opens a door", async () => {
      const { b, user, org } = await h.signedIn();
      await b.post("/api/records/contacts", { name: "Mona" }).expect(201);
      expect(await event({ type: "request", path: "/api/records/contacts" })).toMatchObject({ summary: "POST /api/records/contacts → 201", method: "POST", status: 201, user_id: user.id, organization_id: org.id });
      await b.get("/api/records/nothing").expect(404);
      expect(await event({ path: "/api/records/nothing" })).toMatchObject({ status: 404, method: "GET" });
      await b.get(`/api/invitations/${"a1".repeat(32)}?secret=1`);
      expect((await event({ path: { startsWith: "/api/invitations" } })).path).toBe("/api/invitations/…");
      await b.get("/api/records/contacts").expect(200);
      await b.post("/website/track", {});
      await event({ type: "request" });
      expect(await h.db.system_events.count({ where: { OR: [{ path: "/api/records/contacts", method: "GET" }, { path: "/website/track" }] } })).toBe(0);
      expect(safePath("/a/0b7f1f0e-3d1c-4a53-9f34-3a0d2a3c9b11/x?token=1")).toBe("/a/0b7f1f0e-3d1c-4a53-9f34-3a0d2a3c9b11/x");
      expect(safeSubject("482913 is your code")).toBe("•••• is your code");
    });

    it("keeps an error with its place, and answers as before", async () => {
      const { b } = await h.signedIn();
      jest.spyOn(h.app.get(Customers), "all").mockRejectedValue(new Error("The sky fell"));
      await h.db.users.updateMany({ data: { isSuperAdmin: true } });
      await b.get("/api/admin/customers").expect(500, { message: "Server Error" });
      expect(await event({ type: "error" })).toMatchObject({ summary: "Error: The sky fell", path: "/api/admin/customers", status: 500 });
    });

    it("never breaks what it writes down, and throws away what is old", async () => {
      const service = h.app.get(SystemLog);
      const wrong = { type: "error" as const, summary: "x", status: "not a number" as unknown as number };
      await service.keep(wrong);
      expect(() => systemLog.write(wrong)).not.toThrow();
      const at = (days: number) => new Date(Date.now() - days * 86_400_000);
      await h.db.system_events.createMany({ data: [{ type: "request", summary: "old", created_at: at(31) }, { type: "request", summary: "new", created_at: at(29) }] });
      expect(await service.prune()).toBe(1);
      process.env.LOG_RETENTION_DAYS = "7";
      try {
        expect(await service.prune()).toBe(1);
      } finally {
        delete process.env.LOG_RETENTION_DAYS;
      }
    });

    it("puts everything in one list, and the agent's steps in another", async () => {
      const { b } = await boss();
      const { org, user } = await h.account("client@example.com");
      await spend(org.id, 1, { user_id: user.id });
      const sent = { organization_id: org.id, channel: "whatsapp", recipient: "+20100" };
      await h.db.send_log.createMany({ data: [{ ...sent, status: "sent" }, { ...sent, status: "blocked", reason: "platform_off" }] });
      await h.db.system_events.createMany({ data: [{ type: "error", summary: "Error: x", meta: { at: "here" } }, { type: "mail_sent", summary: "Welcome", meta: { to: "a@example.com" } }] });
      await h.db.activity_log.create({ data: { organization_id: org.id, user_id: user.id, action: "created", entity: "deals", label: "Big one" } });
      const { rows, stats } = (await b.get("/api/admin/activity").expect(200)).body;
      expect(stats).toMatchObject({ ai: 1, message: 1, blocked: 1, error: 1, mail: 1 });
      expect(stats.total).toBe(rows.length);
      expect(rows.find((r: Row) => r.type === "blocked")).toMatchObject({ summary: "whatsapp → +20100", workspace: org.name, status: "blocked", detail: { reason: "platform_off" } });
      expect(rows.find((r: Row) => r.type === "ai")).toMatchObject({ by: "client@example.com", workspace: org.name });
      expect(rows.find((r: Row) => r.summary.includes("Big one"))).toMatchObject({ type: "audit", by: "client@example.com" });

      const step = (status: string, more: Row = {}) => ({ tool: "crm.add", label: "Add a customer", status, about: null, text: null, ...more });
      await h.db.agent_actions.create({ data: { organization_id: org.id, user_id: user.id, thread_id: "t", risk: "safe", status: "partial", steps: [], results: [step("executed", { about: "Mona" }), step("refused", { detail: "Not yours" })] } });
      await h.db.agent_actions.create({ data: { organization_id: org.id, user_id: user.id, thread_id: "t", risk: "risky", status: "pending", steps: [] } });
      const agent = (await b.get("/api/admin/agent-activity").expect(200)).body;
      expect(agent.stats).toEqual({ total: 2, executed: 1, failed: 0, refused: 1 });
      expect(agent.rows.map((r: Row) => [r.status, r.summary, r.by])).toEqual([["executed", "Mona", "client@example.com"], ["refused", "Not yours", "client@example.com"]]);
    });
  });
});
