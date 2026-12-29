import { levelOf, QuotaService } from "../src/ai/quota.service";
import { AiSpine } from "../src/ai/spine.service";
import type { Prisma } from "@prisma/client";
import { PlatformService, type PlatformSettings } from "../src/platform/platform.service";
import { type Harness, startApp } from "./harness";

const CHEAP = "@cf/meta/llama-3.1-8b-instruct-fast";
const env = { ...process.env };

describe("limits of the AI", () => {
  let h: Harness;
  let quota: QuotaService;
  beforeAll(async () => {
    h = await startApp();
    quota = h.app.get(QuotaService);
  });
  const clean = () => h.db.$executeRawUnsafe("TRUNCATE billing_plans, platform_settings, ai_feature_routes");
  beforeEach(async () => {
    // The daily limits have a test of their own.
    process.env = { ...env, AI_GLOBAL_DAILY_USD_CAP: "0", AI_TENANT_DAILY_USD_CAP: "0", AI_PUBLIC_DAILY_USD_CAP: "0" };
    await h.reset();
    await clean();
  });
  afterEach(() => {
    process.env = { ...env };
  });
  afterAll(async () => {
    await clean();
    await h.app.close();
  });

  let made = 0;
  const workspace = async (data: Prisma.organizationsUpdateInput = {}) => {
    const { org, user } = await h.account(`w${++made}@example.com`);
    return { user, org: await h.db.organizations.update({ where: { id: org.id }, data }) };
  };
  const plan = (limits: object) => h.db.billing_plans.create({ data: { key: "PRO", amount_monthly: 49, amount_yearly: 490, channels: 5, posts_per_month: 5, team_members: 5, ai_images: 5, limits } });
  const spend = (organization_id: string | null, cost: number, more: Partial<Prisma.ai_usageUncheckedCreateInput> = {}) => h.db.ai_usage.create({ data: { organization_id, cost, feature: "marketing", function_name: "ai-marketing", model: "x", ...more } });
  const set = (values: Partial<PlatformSettings>) => h.app.get(PlatformService).save(values);
  const reason = (organizationId: string | null, fn = "ai-marketing", userId?: string) => quota.assertCanSpend({ organizationId, fn, userId }).then(() => null, (e: { reasonCode?: string }) => e.reasonCode);
  const lastMonth = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 15));

  it("stops everything with one switch and goes on afterwards", async () => {
    const { org } = await workspace();
    await set({ ai_emergency_stop: true });
    expect(await reason(org.id)).toBe("ai_stopped");
    await set({ ai_emergency_stop: false, ai_enabled: false });
    expect(await reason(org.id)).toBe("ai_disabled");
    await set({ ai_enabled: true });
    expect(await reason(org.id)).toBeNull();
    process.env.AI_ENABLED = "false";
    expect(await reason(org.id)).toBe("ai_disabled");
  });

  it("has daily limits for everybody, for a workspace, for its plan and for visitors", async () => {
    const { org } = await workspace();
    await spend(org.id, 3);
    await spend(org.id, 90, { created_at: new Date(Date.now() - 86_400_000) });
    process.env.AI_TENANT_DAILY_USD_CAP = "3";
    expect(await reason(org.id)).toBe("tenant_cap_reached");
    process.env.AI_TENANT_DAILY_USD_CAP = "4";
    expect(await reason(org.id)).toBeNull();
    await h.db.organizations.update({ where: { id: org.id }, data: { ai_daily_cap: 2 } });
    expect(await reason(org.id)).toBe("plan_cap_reached");
    await plan({ ai_daily_usd: 1 });
    await h.db.organizations.update({ where: { id: org.id }, data: { ai_daily_cap: null, subscription_tier: "PRO" } });
    expect(await reason(org.id)).toBe("plan_cap_reached");
    process.env.AI_GLOBAL_DAILY_USD_CAP = "3";
    expect(await reason(org.id)).toBe("global_cap_reached");
    await set({ ai_global_daily_usd: 0 });
    expect(await reason(org.id)).toBe("plan_cap_reached");

    await spend(null, 2);
    expect(await reason(null)).toBeNull();
    process.env.AI_PUBLIC_DAILY_USD_CAP = "2";
    expect(await reason(null)).toBe("public_cap_reached");
  });

  it("uses 50, 10 and 2 dollars a day when nothing is set", async () => {
    for (const name of ["GLOBAL", "TENANT", "PUBLIC"]) delete process.env[`AI_${name}_DAILY_USD_CAP`];
    const { org } = await workspace();
    await spend(org.id, 9.99);
    await spend(null, 1.99);
    expect([await reason(org.id), await reason(null)]).toEqual([null, null]);
    await spend(org.id, 0.01);
    await spend(null, 0.01);
    expect([await reason(org.id), await reason(null)]).toEqual(["tenant_cap_reached", "public_cap_reached"]);
    await spend((await workspace()).org.id, 38);
    expect(await reason(org.id)).toBe("global_cap_reached");
  });

  it("can be switched off for one workspace", async () => {
    const { org } = await workspace({ ai_enabled: false });
    expect(await reason(org.id)).toBe("tenant_ai_disabled");
    expect(await reason((await workspace()).org.id)).toBeNull();
  });

  it("counts the requests of the last minute", async () => {
    const { org } = await workspace({ ai_rate_limit: 2 });
    for (const minutes of [2, 3]) await spend(org.id, 0, { created_at: new Date(Date.now() - minutes * 60_000) });
    await spend(org.id, 0);
    expect(await reason(org.id)).toBeNull();
    await spend(org.id, 0);
    expect(await reason(org.id)).toBe("rate_limit_reached");
    const { org: free } = await workspace();
    for (let i = 0; i < 3; i++) await spend(free.id, 0);
    expect(await reason(free.id)).toBeNull();
  });

  it("takes the request limit of the workspace, then of the plan, then of the platform", async () => {
    await set({ ai_rate_limit_per_min: 5 });
    await plan({ ai_rate_limit_per_min: 3 });
    const limit = async (data: Prisma.organizationsUpdateInput) => quota.rateLimit((await workspace(data)).org);
    expect(await limit({})).toBe(5);
    expect(await limit({ subscription_tier: "PRO" })).toBe(3);
    expect(await limit({ subscription_tier: "PRO", ai_rate_limit: 2 })).toBe(2);
    expect(await limit({ subscription_tier: "PRO", ai_rate_limit: 0 })).toBeNull();
  });

  it("gives a workspace its own allowance, then the one of its plan, then no limit", async () => {
    await plan({ ai_monthly_usd: 18 });
    const allowance = async (data: Prisma.organizationsUpdateInput) => quota.allowance((await workspace(data)).org);
    expect(await allowance({})).toBeNull();
    expect(await allowance({ subscription_tier: "PRO" })).toBe(18);
    expect(await allowance({ subscription_tier: "PRO", ai_cap: 40 })).toBe(40);
    expect(await allowance({ subscription_tier: "PRO", ai_bonus: 5 })).toBe(23);
    const { org, user } = await workspace({ ai_cap: 1 });
    await h.db.users.update({ where: { id: user.id }, data: { isSuperAdmin: true } });
    expect(await quota.allowance(org)).toBeNull();
  });

  it("counts the month, says how much is used and stops at the end", async () => {
    const { org } = await workspace({ ai_cap: 10 });
    await spend(org.id, 9, { created_at: lastMonth() });
    await spend(org.id, 2);
    expect(await quota.consumed(org.id)).toBe(2);
    expect(await quota.customerView(org)).toEqual({ percent_used: 20, status: "ok", unlimited: false });
    expect(await quota.percentForCost(org, 0.4)).toBe(4);
    await spend(org.id, 6.5, { function_name: "ai-website-build" });
    expect(await quota.customerView(org)).toMatchObject({ percent_used: 85, status: "warning" });
    expect(await reason(org.id)).toBeNull();
    await spend(org.id, 2);
    expect(await quota.customerView(org)).toEqual({ percent_used: 100, status: "exhausted", unlimited: false });
    expect(await reason(org.id, "ai-support-engine")).toBe("plan_allowance_reached");
    expect([79.9, 80, 96, 140, null].map(levelOf)).toEqual([null, 80, 95, 100, null]);
  });

  it("tells no allowance from no limit", async () => {
    const { org: free } = await workspace();
    expect(await quota.customerView(free)).toEqual({ percent_used: null, status: "ok", unlimited: true });
    const { org: none } = await workspace({ ai_cap: 0 });
    expect(await quota.customerView(none)).toMatchObject({ percent_used: 100, status: "exhausted" });
    expect(await reason(none.id)).toBe("plan_allowance_reached");
    expect(await quota.billedValue(2)).toBe(6);
  });

  it("foresees the end of the month", async () => {
    const at = new Date(Date.UTC(2026, 5, 10));
    const { org } = await workspace({ ai_cap: 30 });
    await spend(org.id, 20);
    expect(await quota.forecast(org, at)).toEqual({ projected_usd: 60, projected_percent: 200, projected_exhaust_day: 15, status: "will_exceed" });
    const { org: slow } = await workspace({ ai_cap: 30 });
    await spend(slow.id, 5);
    expect(await quota.forecast(slow, at)).toEqual({ projected_usd: 15, projected_percent: 50, projected_exhaust_day: null, status: "on_track" });
    const { org: free } = await workspace();
    await spend(free.id, 5);
    expect(await quota.forecast(free, at)).toMatchObject({ projected_percent: null, projected_exhaust_day: null, status: "on_track" });
  });

  it("holds a section to its own budget and leaves the others alone", async () => {
    await plan({ feature_quotas: { marketing: 5 } });
    const { org } = await workspace({ subscription_tier: "PRO" });
    const { org: free } = await workspace();
    await spend(org.id, 50, { created_at: lastMonth() });
    await spend(org.id, 4.25);
    expect(await quota.moduleSpent("marketing", org.id)).toBe(4.25);
    expect(await quota.moduleView("marketing", org)).toEqual({ percent_used: 85, status: "warning" });
    expect(await quota.moduleView("finance", org)).toEqual({ percent_used: null, status: "ok" });
    expect(await reason(org.id)).toBeNull();
    await spend(org.id, 1);
    expect(await reason(org.id)).toBe("module_budget_reached");
    expect(await reason(org.id, "ai-finance")).toBeNull();

    // What is written for the workspace wins over its plan, in both directions.
    const own = (monthly_usd_cap: number) => h.db.workspace_modules.upsert({ where: { organization_id_module: { organization_id: org.id, module: "marketing" } }, create: { organization_id: org.id, module: "marketing", settings: { monthly_usd_cap } }, update: { settings: { monthly_usd_cap } } });
    await own(100);
    expect(await reason(org.id)).toBeNull();
    await own(3);
    expect(await quota.moduleExceeded("marketing", org)).toBe("tenant_budget");

    await spend(free.id, 100, { function_name: "ai-website-build" });
    await spend(free.id, 3, { function_name: "ai-sales" });
    expect(await reason(free.id, "ai-website-build")).toBeNull();
    expect(await reason(free.id, "ai-sales")).toBeNull();
    await set({ module_caps: { sales: 2 } });
    expect(await quota.moduleExceeded("sales", free)).toBe("global_budget");
    expect(await reason(org.id, "ai-sales")).toBe("module_budget_reached");
  });

  it("holds one person to a budget", async () => {
    const { org, user } = await workspace();
    await spend(org.id, 2, { user_id: user.id });
    expect(await reason(org.id, "ai-marketing", user.id)).toBeNull();
    await h.db.users.update({ where: { id: user.id }, data: { ai_monthly_cap: 1 } });
    expect(await reason(org.id, "ai-marketing", user.id)).toBe("user_budget_reached");
    expect(await reason(org.id)).toBeNull();
  });

  it("moves to a cheaper model near the end, but never over a chosen one", async () => {
    Object.assign(process.env, { CF_AI_TOKEN: "cf", CF_AI_BASE_URL: "https://api.cloudflare.com/client/v4/accounts/a/ai/v1", AI_DEFAULT_TEXT_MODEL: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", AI_TEXT_FALLBACKS: "" });
    const main = process.env.AI_DEFAULT_TEXT_MODEL!;
    const { org: near } = await workspace({ ai_cap: 10 });
    const { org: under } = await workspace({ ai_cap: 10 });
    await spend(near.id, 9.5);
    await spend(under.id, 2);
    const first = async (id: string, model?: string) => (await h.app.get(AiSpine).textModels({ organizationId: id, module: "marketing" }, { model }))[0];
    await set({ ai_economy_text_model: CHEAP });
    expect(await first(near.id)).toBe(main);
    await set({ ai_auto_switch: true });
    expect(await first(near.id)).toBe(CHEAP);
    expect(await first(under.id)).toBe(main);
    expect(await first(near.id, main)).toBe(main);
    await set({ ai_auto_switch_at: 97 });
    expect(await first(near.id)).toBe(main);
  });

  it("lets the platform admin set every limit, and nobody else", async () => {
    const { b, user } = await h.signedIn("boss@example.com");
    const { org: target, user: member } = await workspace();
    const { b: customer, user: outsider } = await h.signedIn("customer@example.com");
    const budget = `/api/admin/tenants/${target.id}/members`;
    await b.put(`${budget}/${member.id}/budget`, { ai_monthly_cap: 5 }).expect(403);
    await h.db.users.update({ where: { id: user.id }, data: { isSuperAdmin: true } });

    await b.put("/api/admin/settings", { ai_emergency_stop: true, ai_rate_limit_per_min: 30, module_caps: { sales: 9 } }).expect(200);
    expect(await h.app.get(PlatformService).settings()).toMatchObject({ ai_emergency_stop: true, ai_rate_limit_per_min: 30, module_caps: { sales: 9 } });
    await b.put("/api/admin/settings", { module_caps: { nowhere: 9 } }).expect(422);
    await b.put("/api/admin/settings", { ai_economy_text_model: "made-up" }).expect(422);
    expect((await b.patch(`/api/admin/tenants/${target.id}`, { ai_cap: 25, ai_rate_limit: 10, ai_bonus: 2, ai_daily_cap: 3, ai_enabled: false }).expect(200)).body).toMatchObject({ ai_cap: 25, ai_rate_limit: 10, ai_bonus: 2, ai_daily_cap: 3, ai_enabled: false });

    await spend(target.id, 7, { user_id: member.id });
    expect((await b.put(`${budget}/${member.id}/budget`, { ai_monthly_cap: 30 }).expect(200)).body.members).toMatchObject([{ id: member.id, ai_monthly_cap: 30, ai_spent: 7 }]);
    await b.put(`${budget}/${member.id}/budget`, { ai_monthly_cap: null }).expect(200);
    expect((await h.db.users.findUniqueOrThrow({ where: { id: member.id } })).ai_monthly_cap).toBeNull();
    await b.put(`${budget}/${outsider.id}/budget`, { ai_monthly_cap: 5 }).expect(403);
    await customer.put(`${budget}/${outsider.id}/budget`, { ai_monthly_cap: 5 }).expect(403);
  });

  it("keeps the other limits of a plan when one changes, and hides them from customers", async () => {
    const { b, user } = await h.signedIn("boss@example.com");
    await h.db.users.update({ where: { id: user.id }, data: { isSuperAdmin: true } });
    await plan({ overage_prices: { posts: 1 } });
    await b.put("/api/admin/plans/PRO", { ai_monthly_usd: 18, feature_quotas: { marketing: 5, support: 3, finance: 0 } }).expect(200);
    await b.put("/api/admin/plans/PRO", { channels: 7 }).expect(200);
    expect(await h.db.billing_plans.findUniqueOrThrow({ where: { key: "PRO" } })).toMatchObject({ channels: 7, limits: { overage_prices: { posts: 1 }, ai_monthly_usd: 18, feature_quotas: { marketing: 5, support: 3 } } });
    expect(JSON.stringify((await b.get("/api/public/plans").expect(200)).body)).not.toContain("ai_monthly_usd");
  });
});
