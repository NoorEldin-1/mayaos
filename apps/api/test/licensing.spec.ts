import { createHmac } from "crypto";
import { QuotaService } from "../src/ai/quota.service";
import { ActionRegistry } from "../src/business/actions/registry";
import { LICENSING } from "../src/licensing/config";
import { keyHash, looksValid, newKey } from "../src/licensing/keygen";
import { LicenseKeys } from "../src/licensing/keys.service";
import { Licenses } from "../src/licensing/licenses.service";
import { SectionMeters } from "../src/licensing/meters.service";
import { LicenseSweeps } from "../src/licensing/sweeps.service";
import { MailService } from "../src/mail/mail.service";
import { SeatsService } from "../src/workspace/seats.service";
import { type Harness, fake, startApp } from "./harness";

const env = { ...process.env };
const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY);

describe("licenses", () => {
  let h: Harness;
  let licenses: Licenses;
  const clean = () => h.db.$executeRawUnsafe("TRUNCATE billing_plans, platform_settings");
  beforeAll(async () => {
    process.env.STRIPE_SECRET = "sk";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec";
    h = await startApp();
    licenses = h.app.get(Licenses);
  });
  beforeEach(async () => {
    process.env = { ...env, STRIPE_SECRET: "sk", STRIPE_WEBHOOK_SECRET: "whsec", BILLING_ENFORCE: "true", LICENSING_KEYS_ENABLED: "true" };
    await h.reset();
    await clean();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...env };
  });
  afterAll(async () => {
    await clean();
    await h.app.close();
  });

  const org = (id: string) => h.db.organizations.findUniqueOrThrow({ where: { id } });
  const set = (id: string, data: object) => h.db.organizations.update({ where: { id }, data });
  const paid = (id: string, subscription_tier = "PRO", more: object = {}) => set(id, { subscription_tier, ...more });
  const row = (id: string) => h.db.licenses.findUniqueOrThrow({ where: { organization_id: id } });
  const events = async (id: string) => (await h.db.license_events.findMany({ where: { organization_id: id }, orderBy: { occurred_at: "asc" } })).map((e) => e.event);
  const plan = (key: string, more: object = {}) => h.db.billing_plans.create({ data: { key, amount_monthly: 49, amount_yearly: 490, channels: 5, posts_per_month: 5, team_members: 3, ai_images: 5, ...more } });
  const spend = (organization_id: string, cost: number, more: object = {}) => h.db.ai_usage.create({ data: { organization_id, cost, feature: "marketing", function_name: "ai-marketing", model: "x", ...more } });
  /** A platform admin of a workspace of their own. */
  const boss = async () => {
    const made = await h.signedIn("boss@example.com");
    await h.db.users.update({ where: { id: made.user.id }, data: { isSuperAdmin: true } });
    return made;
  };
  const mails = () => {
    const mail = h.app.get(MailService);
    jest.spyOn(mail, "ready", "get").mockReturnValue(true);
    return { notice: jest.spyOn(mail, "notice").mockResolvedValue(), invoice: jest.spyOn(mail, "invoice").mockResolvedValue() };
  };
  const stripeSays = async (type: string, object: object) => {
    const body = JSON.stringify({ type, data: { object } });
    const time = Math.floor(Date.now() / 1000);
    const { agent } = await h.browser();
    return agent.post("/stripe/webhook").set("Content-Type", "application/json").set("Stripe-Signature", `t=${time},v1=${createHmac("sha256", "whsec").update(`${time}.${body}`).digest("hex")}`).send(body).expect(200);
  };

  describe("every state against every kind of request", () => {
    const states: [name: string, data: () => object, mark: string | null, reason: string | null][] = [
      ["free without a trial", () => ({}), null, null],
      ["trial", () => ({ trial_ends_at: inDays(3) }), null, null],
      ["trial that ended", () => ({ trial_ends_at: inDays(-1) }), null, "subscription_required"],
      ["paid without an end", () => ({ subscription_tier: "PRO" }), null, null],
      ["paid until next week", () => ({ subscription_tier: "PRO", subscription_expires_at: inDays(7) }), null, null],
      ["days of grace", () => ({ subscription_tier: "PRO", subscription_expires_at: inDays(-2) }), null, null],
      ["after the days of grace", () => ({ subscription_tier: "PRO", subscription_expires_at: inDays(-8) }), null, "license_expired"],
      ["a subscription that was cancelled", () => ({ subscription_expires_at: inDays(-1) }), null, "subscription_required"],
      ["suspended license", () => ({ subscription_tier: "PRO" }), "suspended", "license_suspended"],
      ["license taken back", () => ({ subscription_tier: "PRO" }), "revoked", "license_revoked"],
      ["license marked as ended", () => ({ subscription_tier: "PRO" }), "expired", "license_expired"],
    ];
    it.each(states)("%s", async (_name, data, mark, reason) => {
      const s = await h.signedIn();
      await set(s.org.id, data());
      if (mark) await licenses.setStatus(s.org.id, mark as "suspended", null);
      const status = reason ? 402 : 200;
      const read = await s.b.get("/api/operations").expect(status);
      if (reason) expect(read.body).toMatchObject({ reason_code: reason });
      await s.b.put("/api/business-settings", { help_enabled: false }).expect(status);
      const run = await s.b.post("/api/app/usage/run", { action: "summary", input: {} });
      expect(run.status).toBe(status);
      // Paying and the account stay open, and the frame of the page knows why.
      await s.b.get("/api/billing").expect(200);
      await s.b.get("/api/profile/subscription").expect(200);
      expect((await s.b.get("/api/page-props").expect(200)).body.blocked).toBe(reason);
      // Nothing works by itself, and no AI is spent.
      expect(await licenses.working(s.org.id)).toBe(!reason);
      expect(await h.app.get(QuotaService).assertCanSpend({ organizationId: s.org.id, fn: "ai-sales" }).then(() => null, (e: { reasonCode?: string }) => e.reasonCode)).toBe(reason && "subscription_required");
      expect(await h.app.get(ActionRegistry).enabled(s.org.id, "sales")).toBe(!reason);
    });

    it("stops nobody until billing is enforced, and never the platform's own people", async () => {
      const s = await h.signedIn();
      await set(s.org.id, { subscription_tier: "PRO", subscription_expires_at: inDays(-60) });
      process.env.BILLING_ENFORCE = "false";
      await s.b.get("/api/operations").expect(200);
      process.env.BILLING_ENFORCE = "true";
      await s.b.get("/api/operations").expect(402);
      await h.db.users.update({ where: { id: s.user.id }, data: { isSuperAdmin: true } });
      await s.b.get("/api/operations").expect(200);
    });

    it("lets a failed payment pass for the days of grace, counted from the first failure", async () => {
      const s = await h.signedIn();
      await paid(s.org.id, "PRO", { stripe_id: "cus_1" });
      await h.db.subscriptions.create({ data: { organization_id: s.org.id, identifier: "stripe", provider_id: "sub_1", type: "PRO", status: "active" } });
      const late = { id: "sub_1", customer: "cus_1", status: "past_due", cancel_at_period_end: false };
      await stripeSays("customer.subscription.updated", late);
      const first = (await h.db.subscriptions.findFirstOrThrow()).past_due_since;
      expect(first).not.toBeNull();
      await stripeSays("customer.subscription.updated", late);
      expect((await h.db.subscriptions.findFirstOrThrow()).past_due_since).toEqual(first);
      await s.b.get("/api/operations").expect(200);
      await h.db.subscriptions.updateMany({ data: { past_due_since: inDays(-LICENSING.graceDays()) } });
      expect((await s.b.get("/api/operations").expect(402)).body.reason_code).toBe("subscription_required");
      await stripeSays("customer.subscription.updated", { ...late, status: "active" });
      expect((await h.db.subscriptions.findFirstOrThrow()).past_due_since).toBeNull();
      await s.b.get("/api/operations").expect(200);
    });

    it("trusts Stripe when it says the customer pays, whatever day we have written", async () => {
      const s = await h.signedIn();
      await paid(s.org.id, "PRO", { subscription_expires_at: inDays(-30) });
      await h.db.subscriptions.create({ data: { organization_id: s.org.id, identifier: "stripe", provider_id: "sub_1", type: "PRO", status: "active" } });
      await s.b.get("/api/operations").expect(200);
    });

    it("gives a new workspace its trial with what the trial plan allows", async () => {
      await plan("TEAM", { limits: { ai_monthly_usd: 12 }, team_members: 10 });
      const s = await h.signedIn();
      const trial = await set(s.org.id, { trial_ends_at: inDays(5) });
      expect(await h.app.get(QuotaService).allowance(trial)).toBe(12);
      expect(await h.app.get(SeatsService).limit(s.org.id)).toBe(11);
      expect((await s.b.get("/api/billing").expect(200)).body.license).toMatchObject({ status: "trialing", plan: "TEAM", days_left: 5 });
    });
  });

  describe("what a plan includes", () => {
    beforeEach(() => {
      process.env.LICENSING_PLAN_DRIVES_FEATURES = "true";
    });
    const include = (modules: string[]) => plan("PRO", { modules });

    it("closes the other sections everywhere, and the frame of the page knows it", async () => {
      await include(["sales", "usage"]);
      const s = await h.signedIn();
      await paid(s.org.id);
      expect((await s.b.get("/api/finance/summary").expect(403)).body).toMatchObject({ status: "error", reason_code: "module_disabled", reason: "not_in_plan", module: "finance" });
      await s.b.get("/api/sales/summary").expect(200);
      expect((await s.b.post("/api/app/finance/run", { action: "create_invoice", input: {} }).expect(403)).body).toMatchObject({ reason_code: "module_disabled", module: "finance" });
      const { sections } = (await s.b.get("/api/page-props").expect(200)).body;
      expect(sections).toMatchObject({ finance: "not_in_plan", legal: "not_in_plan" });
      expect(sections).not.toHaveProperty("sales");
      // Everything is open again when the plans do not decide.
      process.env.LICENSING_PLAN_DRIVES_FEATURES = "false";
      await s.b.get("/api/finance/summary").expect(200);
    });

    it("needs both: the plan and the switch of the workspace", async () => {
      await include(["sales"]);
      const s = await h.signedIn();
      await paid(s.org.id);
      expect(await licenses.verdict(s.org.id, "sales")).toBe("allowed");
      await h.db.workspace_modules.create({ data: { organization_id: s.org.id, module: "sales", enabled: false } });
      expect(await licenses.verdict(s.org.id, "sales")).toBe("switched_off");
      expect((await s.b.get("/api/sales/summary").expect(403)).body.message).toBe("This section is not enabled for your workspace.");
    });

    it("follows what was written for the workspace before its plan, and nothing written means all", async () => {
      const s = await h.signedIn();
      await paid(s.org.id);
      expect(await licenses.verdict(s.org.id, "finance")).toBe("allowed");
      await include(["sales"]);
      expect(await licenses.verdict(s.org.id, "finance")).toBe("not_in_plan");
      await licenses.override(s.org.id, { modules: ["finance"] }, null);
      expect(await licenses.verdict(s.org.id, "finance")).toBe("allowed");
      expect(await licenses.verdict(s.org.id, "sales")).toBe("not_in_plan");
      await licenses.override(s.org.id, { modules: null }, null);
      expect(await licenses.verdict(s.org.id, "finance")).toBe("not_in_plan");
      await h.db.users.update({ where: { id: s.user.id }, data: { isSuperAdmin: true } });
      expect(await licenses.verdict(s.org.id, "finance")).toBe("allowed");
    });

    it("keeps what a smaller plan loses readable for a while, and gives it back with a bigger one", async () => {
      await include(["sales"]);
      await plan("ULTIMATE");
      const s = await h.signedIn();
      await paid(s.org.id, "ULTIMATE");
      await licenses.sync(s.org.id);
      await paid(s.org.id, "PRO");
      await licenses.sync(s.org.id);
      expect((await row(s.org.id)).overflow_until!.getTime()).toBeGreaterThan(inDays(29).getTime());
      expect(await events(s.org.id)).toEqual(["issued", "plan_changed", "overflow_opened"]);
      await s.b.get("/api/finance/summary").expect(200);
      expect((await s.b.post("/api/records/expenses", { date: "2026-01-01", amount: 5 }).expect(403)).body.reason).toBe("overflow_read_only");
      await h.db.licenses.updateMany({ data: { overflow_until: inDays(-1) } });
      expect((await s.b.get("/api/finance/summary").expect(403)).body.reason).toBe("not_in_plan");
      await h.db.licenses.updateMany({ data: { overflow_until: inDays(5) } });
      await paid(s.org.id, "ULTIMATE");
      await licenses.sync(s.org.id);
      expect((await row(s.org.id)).overflow_until).toBeNull();
      await s.b.post("/api/records/expenses", { date: "2026-01-01", amount: 5 }).expect((r) => { if (r.status === 403) throw new Error(JSON.stringify(r.body)); });
    });
  });

  describe("before another plan is bought", () => {
    it("tells who is too many and what closes, and refuses only a plan with too few seats", async () => {
      Object.assign(process.env, { STRIPE_STANDARD_MONTHLY: "price_s", LICENSING_PLAN_DRIVES_FEATURES: "true" });
      await plan("PRO", { limits: { feature_counts: { support: 50 } } });
      await plan("STANDARD", { team_members: 0, modules: ["sales"], stripe_monthly: "price_s", limits: { feature_counts: { support: 10 } } });
      const s = await h.signedIn();
      await paid(s.org.id);
      await h.account("second@example.com", "USER", s.org.id);
      const { body } = await s.b.get("/api/billing/impact?plan=STANDARD").expect(200);
      expect(body).toMatchObject({ blocked: true, seats: { used: 2, current: 4, new: 1, over_by: 1 }, counts_tightened: { support: { current: 50, new: 10 } }, overflow_days: 30 });
      expect(body.modules_locked).toContain("finance");
      expect(body.modules_locked).not.toContain("sales");
      const refused = await s.b.post("/api/billing/subscribe", { plan: "STANDARD", period: "monthly" }).expect(422);
      expect(refused.body).toMatchObject({ reason_code: "seat_overflow", message: "You have 2 people on a 1-seat plan. Remove or pause 1 member(s) before downgrading." });
      const member = await h.db.user_organizations.findFirstOrThrow({ where: { organization_id: s.org.id, role: "USER" } });
      await h.db.user_organizations.update({ where: { id: member.id }, data: { disabled: true } });
      fake(({ path }) => (path.endsWith("/customers") ? { id: "cus_1" } : { url: "https://checkout.stripe.com/x" }));
      await s.b.post("/api/billing/subscribe", { plan: "STANDARD", period: "monthly" }).expect(200);
      await s.b.post("/api/billing/subscribe", { plan: "GOLD", period: "monthly" }).expect(422);
      await s.b.get("/api/billing/impact?plan=GOLD").expect(422);
    });

    it("gives the last seat to one of two who ask together", async () => {
      const s = await h.signedIn();
      await set(s.org.id, { seat_limit: 2 });
      const seats = h.app.get(SeatsService);
      const taken = await Promise.all(["a@example.com", "b@example.com", "c@example.com"].map((email) => h.db.$transaction(async (tx) => {
        await seats.lock(tx, s.org.id);
        if (!(await seats.canAdd(s.org.id, tx))) return false;
        await tx.organization_invitations.create({ data: { organization_id: s.org.id, invited_by: s.user.id, email, token: email, expires_at: inDays(7) } });
        return true;
      })));
      expect(taken.filter(Boolean)).toHaveLength(1);
      expect(await seats.used(s.org.id)).toBe(2);
    });
  });

  describe("the subscription", () => {
    const running = async (more: object = {}) => {
      const s = await h.signedIn();
      await paid(s.org.id, "PRO", { stripe_id: "cus_1" });
      await h.db.subscriptions.create({ data: { organization_id: s.org.id, identifier: "stripe", provider_id: "sub_1", type: "PRO", status: "active", ...more } });
      return s;
    };

    it("is cancelled and taken back while the paid time runs", async () => {
      const s = await running();
      const calls = fake(() => ({ id: "sub_1" }));
      expect((await s.b.post("/api/billing/resume").expect(422)).body.reason_code).toBe("not_on_grace_period");
      await s.b.post("/api/billing/cancel").expect(200);
      await h.db.subscriptions.updateMany({ data: { next_cycle: inDays(10) } });
      await set(s.org.id, { subscription_expires_at: inDays(10) });
      expect((await s.b.get("/api/billing").expect(200)).body.running).toMatchObject({ cancelable: false, resumable: true });
      await s.b.post("/api/billing/resume").expect(200);
      expect(calls.at(-1)).toMatchObject({ path: "api.stripe.com/v1/subscriptions/sub_1", body: { cancel_at_period_end: "false" } });
      expect((await org(s.org.id)).subscription_expires_at).toBeNull();
      await h.db.subscriptions.updateMany({ data: { canceling: true, next_cycle: inDays(-1) } });
      await s.b.post("/api/billing/resume").expect(422);
      await h.db.subscriptions.deleteMany();
      expect((await s.b.post("/api/billing/resume").expect(422)).body.reason_code).toBe("no_active_subscription");
    });

    const bill = { id: "in_1", customer: "cus_1", number: "A-1", created: 1_700_000_000, total: 4900, currency: "usd", status: "paid", hosted_invoice_url: "https://invoice.stripe.com/1", invoice_pdf: "https://invoice.stripe.com/1.pdf", customer_email: "pay@example.com" };

    it("shows the invoices and the card, and nothing when Stripe does not answer", async () => {
      const s = await running();
      const calls = fake(({ path }) => (path.endsWith("/invoices") ? { data: [bill] } : { id: "cus_1", invoice_settings: { default_payment_method: { card: { brand: "visa", last4: "4242" } } } }));
      expect((await s.b.get("/api/billing/invoices").expect(200)).body).toEqual({ invoices: [{ id: "in_1", number: "A-1", date: "2023-11-14T22:13:20.000Z", amount: "49.00 USD", status: "paid", hosted: bill.hosted_invoice_url, pdf: bill.invoice_pdf }], payment_method: { brand: "visa", last_four: "4242" } });
      expect(calls.find((c) => c.path.endsWith("/invoices"))!.query.get("customer")).toBe("cus_1");
      fake(() => ({ status: 500, error: { message: "down" } }));
      expect((await s.b.get("/api/billing/invoices").expect(200)).body).toEqual({ invoices: [], payment_method: null });
      const staff = await h.signedIn("staff@example.com", "USER", s.org.id);
      await staff.b.get("/api/billing/invoices").expect(403);
    });

    it("mails one invoice, only of this customer", async () => {
      const s = await running();
      const { invoice } = mails();
      fake(({ path }) => (path.endsWith("/in_1") ? bill : path.endsWith("/in_2") ? { ...bill, id: "in_2", customer: "cus_other" } : { status: 404, error: { message: "No such invoice" } }));
      expect((await s.b.post("/api/billing/invoices/in_1/email", {}).expect(200)).body.email).toBe("pay@example.com");
      await s.b.post("/api/billing/invoices/in_1/email", { email: "books@example.com" }).expect(200);
      expect(invoice.mock.calls.map((c) => c[0])).toEqual(["pay@example.com", "books@example.com"]);
      await s.b.post("/api/billing/invoices/in_1/email", { email: "no" }).expect(422);
      for (const id of ["in_2", "in_3", "..%2Fcustomers"]) await s.b.post(`/api/billing/invoices/${id}/email`, {}).expect(404);
      await set(s.org.id, { stripe_id: null });
      expect((await s.b.post("/api/billing/invoices/in_1/email", {}).expect(422)).body.reason_code).toBe("no_stripe_customer");
    });

    it("tells the admins once about a payment, and about one that failed", async () => {
      const s = await running();
      const { invoice } = mails();
      for (let i = 0; i < 2; i++) await stripeSays("invoice.payment_succeeded", { ...bill, subscription: "sub_1" });
      expect(await h.db.notifications.findMany({ where: { type: "invoice" }, select: { content: true, user_id: true } })).toEqual([{ content: "Invoice A-1 paid", user_id: s.user.id }]);
      expect(invoice).toHaveBeenCalledTimes(1);
      expect(invoice.mock.calls[0]).toMatchObject(["user@example.com", { number: "A-1", amount: "49.00 USD" }, true]);
      await stripeSays("invoice.payment_failed", { ...bill, id: "in_9", subscription: "sub_1", status: "open" });
      expect(invoice.mock.calls[1][2]).toBe(false);
      expect(await h.db.subscriptions.findFirstOrThrow()).toMatchObject({ status: "past_due", past_due_since: expect.any(Date) });
      await stripeSays("invoice.payment_succeeded", { ...bill, id: "in_9", subscription: "sub_1" });
      expect(await h.db.subscriptions.findFirstOrThrow()).toMatchObject({ status: "active", past_due_since: null });
    });

    it("takes the plan from the price, for a change on Stripe's own page, and leaves it when the price is unknown", async () => {
      await plan("AGENCY", { name: "Agency", stripe_monthly: "price_agency" });
      const s = await running();
      const changed = (price: string) => stripeSays("customer.subscription.updated", { id: "sub_1", customer: "cus_1", status: "active", items: { data: [{ price: { id: price } }] } });
      await changed("price_nobody_knows");
      expect((await org(s.org.id)).subscription_tier).toBe("PRO");
      await changed("price_agency");
      expect((await org(s.org.id)).subscription_tier).toBe("AGENCY");
      expect(await row(s.org.id)).toMatchObject({ plan: "AGENCY", state: "active" });
    });
  });

  describe("reminders", () => {
    const sweeps = () => h.app.get(LicenseSweeps);
    it("come once for each day that counts and start again after a renewal", async () => {
      const s = await h.signedIn();
      await h.account("staff@example.com", "USER", s.org.id);
      await paid(s.org.id, "PRO", { subscription_expires_at: inDays(20) });
      const { notice } = mails();
      expect(await sweeps().daily()).toEqual([]);
      await set(s.org.id, { subscription_expires_at: inDays(6.5) });
      expect(await sweeps().daily(true)).toMatchObject([{ what: "reminder", days: 7 }]);
      expect(await h.db.license_events.count({ where: { event: "reminder_sent" } })).toBe(0);
      for (let i = 0; i < 3; i++) await sweeps().daily();
      expect(notice).toHaveBeenCalledTimes(1);
      expect(notice.mock.calls[0].slice(0, 2)).toEqual(["user@example.com", "your plan renews in 7 days"]);
      expect(await h.db.notifications.count({ where: { type: "license_renewal" } })).toBe(1);
      expect(await sweeps().daily(false, inDays(5.8))).toMatchObject([{ what: "reminder", days: 1 }]);
      expect(notice.mock.calls[1][1]).toBe("your plan renews in 1 day");
      await licenses.extend(s.org.id, 7, null);
      expect(await sweeps().daily()).toMatchObject([{ what: "reminder", days: 14 }]);
    });

    it("respect who switched them off, but everybody hears when the days of grace begin", async () => {
      const s = await h.signedIn();
      await h.db.users.update({ where: { id: s.user.id }, data: { notification_prefs: { account: { invoices: false } } } });
      await paid(s.org.id, "PRO", { subscription_expires_at: inDays(0.5) });
      const { notice } = mails();
      await sweeps().daily();
      expect(notice).not.toHaveBeenCalled();
      await set(s.org.id, { subscription_expires_at: inDays(-1) });
      for (let i = 0; i < 2; i++) await sweeps().daily();
      expect(notice).toHaveBeenCalledTimes(1);
      expect(notice.mock.calls[0][1]).toBe("your plan needs renewing");
      expect(await row(s.org.id)).toMatchObject({ state: "grace" });
      await set(s.org.id, { subscription_expires_at: inDays(-9) });
      expect(await sweeps().daily()).toMatchObject([{ what: "expired" }]);
      expect(await sweeps().daily()).toEqual([]);
      expect((await events(s.org.id)).filter((e) => e !== "reminder_sent")).toEqual(["issued", "grace_started", "expired"]);
    });

    it("say nothing until billing is enforced", async () => {
      const s = await h.signedIn();
      await paid(s.org.id, "PRO", { subscription_expires_at: inDays(1) });
      process.env.BILLING_ENFORCE = "false";
      expect(await sweeps().daily()).toEqual([]);
      expect(await h.db.notifications.count()).toBe(0);
    });
  });

  describe("alerts about the AI", () => {
    const sweeps = () => h.app.get(LicenseSweeps);
    const types = async () => (await h.db.notifications.findMany({ where: { type: { startsWith: "ai_usage_" } }, orderBy: { created_at: "asc" } })).map((n) => n.type);
    /** The middle of this month: the pace does not depend on the day the tests run. */
    const lastDay = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 0, 12)); };

    it("come once at each level, only the highest, and only to the admins", async () => {
      const s = await h.signedIn();
      await h.account("staff@example.com", "USER", s.org.id);
      await set(s.org.id, { ai_cap: 10 });
      const { notice } = mails();
      await spend(s.org.id, 5);
      await sweeps().usage(lastDay());
      expect(await types()).toEqual([]);
      await spend(s.org.id, 3.2);
      for (let i = 0; i < 2; i++) await sweeps().usage(lastDay());
      expect(await types()).toEqual(["ai_usage_80"]);
      await spend(s.org.id, 3);
      for (let i = 0; i < 2; i++) await sweeps().usage(lastDay());
      expect(await types()).toEqual(["ai_usage_80", "ai_usage_100"]);
      expect(notice.mock.calls.map((c) => [c[0], c[1]])).toEqual([["user@example.com", "you've used 80% of this month's AI"], ["user@example.com", "you've used all of this month's AI"]]);
      // More room afterwards does not bring an older level back.
      await set(s.org.id, { ai_bonus: 2 });
      await sweeps().usage(lastDay());
      expect(await types()).toHaveLength(2);
    });

    it("warn early about the pace, once, and never without a limit", async () => {
      const s = await h.signedIn();
      await spend(s.org.id, 5);
      const first = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 2));
      expect(await sweeps().usage(first)).toBe(0);
      await set(s.org.id, { ai_cap: 10 });
      expect(await sweeps().usage(first)).toBe(1);
      expect(await sweeps().usage(first)).toBe(0);
      expect(await types()).toEqual(["ai_usage_projected"]);
    });

    it("are left out for who switched them off, and are not mailed before billing is enforced", async () => {
      const s = await h.signedIn();
      const { notice } = mails();
      await set(s.org.id, { ai_cap: 10 });
      await spend(s.org.id, 9.6);
      process.env.BILLING_ENFORCE = "false";
      await sweeps().usage(lastDay());
      expect(await types()).toEqual(["ai_usage_95"]);
      expect(notice).not.toHaveBeenCalled();
      await h.db.notifications.deleteMany();
      await h.db.users.update({ where: { id: s.user.id }, data: { notification_prefs: { account: { ai_usage: false } } } });
      await sweeps().usage(lastDay());
      expect(await types()).toEqual([]);
    });

    it("tell the platform once a month about a customer who costs more than they pay", async () => {
      const root = await boss();
      const { notice } = mails();
      const { org: cheap } = await h.account("cheap@example.com");
      const { org: dear } = await h.account("dear@example.com");
      await Promise.all([paid(cheap.id), paid(dear.id)]);
      await spend(cheap.id, 40);
      await spend(dear.id, 60);
      expect(await sweeps().unprofitable()).toBe(1);
      expect(await sweeps().unprofitable()).toBe(0);
      expect(notice).toHaveBeenCalledTimes(1);
      expect(notice.mock.calls[0].slice(0, 2)).toEqual([root.user.email, "customer over AI budget: dear@example.com org"]);
      expect(notice.mock.calls[0][3]).toEqual(expect.arrayContaining(["Revenue (MRR): 49.00 USD", "Real AI cost this month: 60.00 USD", "Margin: -11.00 USD"]));
      await spend(cheap.id, 20);
      await root.b.put("/api/admin/settings", { ops_alert_email: "ops@example.com" }).expect(200);
      expect(await sweeps().unprofitable()).toBe(1);
      expect(notice.mock.calls[1][0]).toBe("ops@example.com");
      await spend((await h.account("third@example.com")).org.id, 500);
      await root.b.put("/api/admin/settings", { ops_alerts_enabled: false }).expect(200);
      expect(await sweeps().unprofitable()).toBe(0);
    });
  });

  describe("license keys", () => {
    const keys = () => h.app.get(LicenseKeys);
    const one = async (facts: object = {}) => (await keys().issue(1, { plan: "PRO", ...facts }, null))[0];

    it("have a sign that finds a typing mistake, and only their hash is kept", async () => {
      for (let i = 0; i < 50; i++) expect(looksValid(newKey())).toBe(true);
      const { plaintext, key } = await one();
      expect(plaintext).toMatch(/^MAYA(-[A-Z0-9]{4}){4}$/);
      const changed = plaintext.slice(0, -1) + (plaintext.endsWith("A") ? "B" : "A");
      expect(looksValid(changed)).toBe(false);
      expect(keyHash(` ${plaintext.toLowerCase()} `)).toBe(key.key_hash);
      expect(JSON.stringify(await h.db.license_keys.findMany())).not.toContain(plaintext);
    });

    it("open the plan, the seats and the sections of a workspace, once", async () => {
      const s = await h.signedIn();
      const { plaintext, key } = await one({ seats: 9, modules: ["sales"], valid_until: inDays(90) });
      await s.b.post("/api/billing/license", { key: "MAYA-AAAA-AAAA-AAAA-AAAA" }).expect(422);
      await s.b.post("/api/billing/license", { key: plaintext.toLowerCase() }).expect(200);
      expect(await org(s.org.id)).toMatchObject({ subscription_tier: "PRO", seat_limit: 9 });
      expect(await row(s.org.id)).toMatchObject({ source: "key", plan: "PRO", modules_override: ["sales"] });
      await s.b.post("/api/billing/license", { key: plaintext }).expect(200);
      expect(await h.db.license_keys.findUniqueOrThrow({ where: { id: key.id } })).toMatchObject({ status: "active", activation_count: 1 });
      const staff = await h.signedIn("staff@example.com", "USER", s.org.id);
      await staff.b.post("/api/billing/license", { key: plaintext }).expect(403);
    });

    it("give the last place to one of two workspaces", async () => {
      const [a, b] = [await h.account("a@example.com"), await h.account("b@example.com")];
      const { plaintext, key } = await one();
      const done = await Promise.all([a, b].map((x) => keys().activate(plaintext, x.org.id)));
      expect(done.filter(Boolean)).toHaveLength(1);
      expect((await h.db.license_keys.findUniqueOrThrow({ where: { id: key.id } })).activation_count).toBe(1);
      // A place that was given back can be used by the other.
      const used = await h.db.license_key_activations.findFirstOrThrow();
      await keys().deactivate(used.id);
      await keys().deactivate(used.id);
      const other = used.organization_id === a.org.id ? b.org.id : a.org.id;
      expect(await keys().activate(plaintext, other)).not.toBeNull();
    });

    it("answer the public address in the same way whatever is wrong", async () => {
      const { org: target } = await h.account();
      const b = (await h.browser()).agent;
      const ask = (body: object) => b.post("/api/v1/licensing/activate").send(body);
      const { plaintext } = await one();
      const late = await one({ valid_until: inDays(-1) });
      const stopped = await one();
      await keys().setStatus(stopped.key.id, "suspended");
      const answers = [];
      for (const [key, workspace] of [["MAYA-1", target.id], [newKey(), target.id], [plaintext, "nobody"], [late.plaintext, target.id], [stopped.plaintext, target.id]]) answers.push((await ask({ key, workspace }).expect(422)).body);
      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
      expect(answers[0]).toMatchObject({ status: "error", reason_code: "invalid_or_unavailable", message: "This key could not be activated." });
      expect((await ask({ key: plaintext, workspace: target.id, fingerprint: "server-1" }).expect(200)).body).toMatchObject({ status: "ok", license: { status: "active", plan: "PRO" } });
      expect(await h.db.license_key_activations.findFirstOrThrow()).toMatchObject({ fingerprint: "server-1" });
      for (let i = 0; i < 4; i++) await ask({ key: "x", workspace: "x" }).expect(422);
      await ask({ key: "x", workspace: "x" }).expect(429);
      process.env.LICENSING_KEYS_ENABLED = "false";
      await ask({ key: plaintext, workspace: target.id }).expect(404);
    });

    it("close the workspaces that opened with them, except one that pays by itself since then", async () => {
      const [a, b] = [await h.account("a@example.com"), await h.account("b@example.com")];
      const { plaintext, key } = await one({ max_activations: 2 });
      for (const x of [a, b]) await keys().activate(plaintext, x.org.id);
      await licenses.sync(b.org.id, { paid: true });
      expect(await keys().setStatus(key.id, "revoked", {}, null)).toBe(1);
      expect(await licenses.blockReason(await org(a.org.id))).toBe("license_revoked");
      expect(await licenses.blockReason(await org(b.org.id))).toBeNull();
      expect(await h.db.license_key_activations.count({ where: { deactivated_at: null } })).toBe(0);
    });

    it("end on their day", async () => {
      const s = await h.account();
      const { plaintext, key } = await one({ valid_until: inDays(1) });
      await keys().activate(plaintext, s.org.id);
      expect(await keys().expire()).toBe(0);
      expect(await keys().expire(inDays(2))).toBe(1);
      expect((await h.db.license_keys.findUniqueOrThrow({ where: { id: key.id } })).status).toBe("expired");
      expect(await licenses.blockReason(await org(s.org.id))).toBe("license_expired");
    });
  });

  describe("the platform admin", () => {
    it("lists the licenses, writes exceptions, extends, stops and keeps the story", async () => {
      const root = await boss();
      const { org: target } = await h.account("customer@example.com");
      await paid(target.id, "PRO", { subscription_expires_at: inDays(10) });
      const { b } = root;
      const list = (await b.get("/api/admin/licenses?filter=expiring").expect(200)).body;
      expect(list).toMatchObject({ total: 1, data: [{ id: target.id, status: "active", days_left: 10 }], stats: { total: 2, expiring: 1, grace: 0, inactive: 0 }, enforced: true });
      const url = `/api/admin/licenses/${target.id}`;
      const { body } = await b.patch(url, { seats: 7, modules: ["sales", "sales"], limits: { ai_monthly_usd: 5, feature_counts: { support: 3 } }, notes: "Agreed by phone" }).expect(200);
      expect(body).toMatchObject({ seats: { own: 7, limit: 7 }, modules_override: ["sales"], limits_override: { ai_monthly_usd: 5, feature_counts: { support: 3 } }, notes: "Agreed by phone" });
      expect(await h.app.get(QuotaService).allowance(await org(target.id))).toBe(5);
      await b.patch(url, { limits: { ai_monthly_usd: null } }).expect(200);
      expect((await row(target.id)).limits_override).toEqual({ feature_counts: { support: 3 } });
      for (const wrong of [{ seats: -1 }, { modules: ["nothing"] }, { valid_until: "2026-13-40" }, { notes: "x".repeat(2001) }]) await b.patch(url, wrong).expect(422);
      await b.post(`${url}/extend`, { days: 30 }).expect(200);
      expect((await org(target.id)).subscription_expires_at!.getTime()).toBeGreaterThan(inDays(39).getTime());
      for (const days of [0, 3651, "x"]) await b.post(`${url}/extend`, { days }).expect(422);
      await b.post(`${url}/status`, { status: "suspended", reason: "Not paid" }).expect(200);
      expect(await licenses.blockReason(await org(target.id))).toBe("license_suspended");
      const { body: after } = await b.post(`${url}/status`, { status: "active" }).expect(200);
      expect(after.history.map((e: { event: string }) => e.event)).toEqual(expect.arrayContaining(["issued", "overridden", "extended", "suspended", "resumed"]));
      expect(after.history[0]).toMatchObject({ actor: "boss@example.com" });
      expect(await h.db.platform_log.count({ where: { entity: "licenses", entity_id: target.id } })).toBeGreaterThanOrEqual(5);
      const other = await h.signedIn("other@example.com");
      for (const path of ["/api/admin/licenses", "/api/admin/license-keys", url]) await other.b.get(path).expect(403);
    });

    it("switches a section, gives it a budget, adds AI and ends a subscription", async () => {
      const root = await boss();
      const { org: target } = await h.account("customer@example.com");
      await paid(target.id, "PRO", { stripe_id: "cus_1" });
      await h.db.subscriptions.create({ data: { organization_id: target.id, identifier: "stripe", provider_id: "sub_1", type: "PRO", status: "active" } });
      const url = `/api/admin/licenses/${target.id}`;
      const section = async (body: object) => (await root.b.put(`${url}/modules/support`, body).expect(200)).body.modules.find((m: { key: string }) => m.key === "support");
      expect(await section({ enabled: false })).toMatchObject({ enabled: false });
      expect(await section({ enabled: true, monthly_usd_cap: 4, count_cap: 20 })).toMatchObject({ enabled: true, monthly_usd_cap: 4, count_cap: 20, meter: { limit: 20 } });
      expect(await section({ monthly_usd_cap: 0 })).toMatchObject({ monthly_usd_cap: null, count_cap: 20 });
      await root.b.put(`${url}/modules/nothing`, { enabled: false }).expect(422);
      await root.b.post(`${url}/bonus`, { amount: 5 }).expect(200);
      expect((await root.b.post(`${url}/bonus`, { amount: 2.5 }).expect(200)).body.ai_bonus).toBe(7.5);
      expect((await root.b.post(`${url}/bonus`, { amount: 1, replace: true }).expect(200)).body.ai_bonus).toBe(1);
      const calls = fake(() => ({ id: "sub_1" }));
      expect((await root.b.post(`${url}/cancel`, {}).expect(200)).body.subscription).toMatchObject({ canceling: true });
      expect(calls.at(-1)).toMatchObject({ method: "POST", body: { cancel_at_period_end: "true" } });
      await root.b.post(`${url}/cancel`, { immediately: true }).expect(200);
      expect(calls.at(-1)).toMatchObject({ method: "DELETE", path: "api.stripe.com/v1/subscriptions/sub_1" });
      expect((await org(target.id)).subscription_tier).toBe("FREE");
      await root.b.post(`${url}/cancel`, {}).expect(422);
    });

    it("makes keys that are shown once, and sees who would lose what", async () => {
      const root = await boss();
      const { body } = await root.b.post("/api/admin/license-keys", { count: 3, plan: "PRO", seats: 5, reseller_ref: "R-1" }).expect(201);
      expect(body.keys).toHaveLength(3);
      const list = (await root.b.get("/api/admin/license-keys?q=R-1").expect(200)).body;
      expect(list.total).toBe(3);
      expect(JSON.stringify(list)).not.toContain(body.keys[0].key);
      expect(JSON.stringify(list)).not.toContain("key_hash");
      expect(JSON.stringify(await h.db.platform_log.findMany())).not.toContain(body.keys[0].key);
      for (const wrong of [{ count: 501 }, { count: 0 }, { plan: "GOLD" }, { valid_until: "2020-01-01" }, { modules: ["x"] }]) await root.b.post("/api/admin/license-keys", wrong).expect(422);
      await plan("PRO", { modules: ["sales"] });
      const { org: target } = await h.account("customer@example.com");
      await paid(target.id);
      const { closing } = (await root.b.get("/api/admin/licenses-audit").expect(200)).body;
      expect(closing).toMatchObject([{ id: target.id, plan: "PRO" }]);
      expect(closing[0].sections).toContain("finance");
    });

    it("adds a plan of its own and says what each plan includes", async () => {
      const root = await boss();
      await root.b.post("/api/admin/plans", { key: "agency", name: "Agency", amount_monthly: 300, amount_yearly: 3000 }).expect(201);
      for (const key of ["AGENCY", "PRO", "FREE", "1X", "a b"]) await root.b.post("/api/admin/plans", { key, name: "X", amount_monthly: 1, amount_yearly: 1 }).expect(422);
      const read = async () => (await root.b.get("/api/admin/plans").expect(200)).body;
      expect((await read()).plans.at(-1)).toMatchObject({ key: "AGENCY", own: true, visible: false });
      const s = await h.signedIn();
      expect((await s.b.get("/api/billing").expect(200)).body.plans).not.toHaveProperty("AGENCY");
      await root.b.put("/api/admin/plans/AGENCY", { visible: true, modules: ["sales"], feature_counts: { support: 0, marketing: null }, overage_prices: { support: 0.5 } }).expect(200);
      const plans = (await s.b.get("/api/billing").expect(200)).body.plans;
      expect(plans.AGENCY).toMatchObject({ name: "Agency", modules: ["sales"], amount_monthly: 300 });
      expect(JSON.stringify(plans)).not.toContain("overage");
      expect((await read()).plans.at(-1).limits).toEqual({ feature_counts: { support: 0 }, overage_prices: { support: 0.5 } });
      await root.b.put("/api/admin/plans/FREE", { modules: ["sales"], amount_monthly: 5, ai_monthly_usd: 1 }).expect(200);
      expect((await read()).free_plan).toEqual({ modules: ["sales"], limits: { ai_monthly_usd: 1 } });
      expect((await s.b.get("/api/billing").expect(200)).body.plans).not.toHaveProperty("FREE");
      await root.b.patch(`/api/admin/tenants/${s.org.id}`, { subscription_tier: "AGENCY" }).expect(200);
      await root.b.patch(`/api/admin/tenants/${s.org.id}`, { subscription_tier: "GOLD" }).expect(422);
      expect(await row(s.org.id)).toMatchObject({ plan: "AGENCY" });
    });
  });

  describe("what the customer sees of the month", () => {
    it("is counts and shares for every member, and never money", async () => {
      await plan("PRO", { limits: { ai_monthly_usd: 10, feature_counts: { support: 2 }, feature_quotas: { sales: 4 }, overage_prices: { support: 2 } } });
      const s = await h.signedIn();
      const pro = await paid(s.org.id);
      await spend(s.org.id, 1, { user_id: s.user.id, function_name: "ai-sales", input_tokens: 300 });
      await spend(s.org.id, 2, { function_name: "ai-marketing", input_tokens: 100, images: 1 });
      for (let i = 0; i < 3; i++) await h.db.support_tickets.create({ data: { organization_id: s.org.id, subject: `T${i}`, number: i + 1 } as never });
      const staff = await h.signedIn("staff@example.com", "USER", s.org.id);
      const { body } = await staff.b.get("/api/usage/mine").expect(200);
      expect(body.allowance).toEqual({ percent_used: 30, status: "ok", unlimited: false });
      expect(body.engines).toEqual([
        expect.objectContaining({ section: "marketing", pct: 25, budgeted: false }), expect.objectContaining({ section: "sales", pct: 75, budgeted: true, percent_used: 25 }),
      ]);
      const meter = (m: string) => body.meters.find((x: { module: string }) => x.module === m);
      expect(meter("support")).toMatchObject({ used: 3, limit: 2, status: "exhausted", overage_units: 1 });
      expect(meter("marketing")).toMatchObject({ used: 1, unlimited: true });
      expect(meter("operations-hub-chunks")).toMatchObject({ unlimited: true });
      expect(body.seats).toMatchObject({ used: 2, limit: 4 });
      expect(body.seats.members).toEqual([expect.objectContaining({ email: "user@example.com", ai_requests: 1, ai_share: 100, is_you: false }), expect.objectContaining({ is_you: true, ai_requests: 0 })]);
      expect(JSON.stringify(body)).not.toMatch(/usd|cost|token|price/i);
      expect((await staff.b.get("/api/usage/mine/gauge?section=support").expect(200)).body).toEqual({ percent_used: 30, status: "ok", unlimited: false, meter: expect.objectContaining({ used: 3, limit: 2 }) });
      expect((await staff.b.get("/api/usage/mine/gauge?section=__proto__").expect(200)).body.meter).toBeNull();
      await staff.b.get("/api/usage").expect(403);
      expect(await h.app.get(SectionMeters).overage(pro, "support")).toBe(2);
    });

    it("answers the three questions the agent asks about use", async () => {
      const s = await h.signedIn();
      await spend(s.org.id, 0.5, { function_name: "ai-sales", input_tokens: 1000, output_tokens: 500 });
      await spend(s.org.id, 0.25, { function_name: "ai-marketing", images: 1, created_at: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 3)) });
      const run = async (action: string, input: object = {}) => (await s.b.post("/api/app/usage/run", { action, input }).expect(200)).body;
      expect(await run("summary")).toMatchObject({ total_cost: 0.5, total_tokens: 1500, total_requests: 1, plan_tier: "FREE", limit_tokens: null, warning_threshold_reached: false });
      expect(await run("summary", { period: "all" })).toMatchObject({ total_cost: 0.75, total_images: 1 });
      expect(await run("by_function", { window: "month" })).toMatchObject({ functions: [{ function_name: "ai-sales", label: "Sales", pct: 100 }] });
      const trend = await run("daily_trend", { days: 7 });
      expect(trend.days).toHaveLength(7);
      expect(trend.days.at(-1)).toMatchObject({ cost: 0.5, tokens: 1500, requests: 1 });
      expect(trend.cumulative_cost.at(-1)).toBe(0.5);
      const staff = await h.signedIn("staff@example.com", "USER", s.org.id);
      await staff.b.post("/api/app/usage/run", { action: "summary", input: {} }).expect(403);
    });
  });
});
