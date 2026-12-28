import { createHmac } from "crypto";
import { fake, Harness, startApp } from "./harness";

describe("billing", () => {
  let h: Harness;

  beforeAll(async () => {
    Object.assign(process.env, {
      STRIPE_SECRET: "sk", STRIPE_WEBHOOK_SECRET: "whsec", STRIPE_PRO_MONTHLY: "price_1",
      PAYMOB_SECRET_KEY: "ps", PAYMOB_PUBLIC_KEY: "pp", PAYMOB_HMAC_SECRET: "ph", PAYMOB_INTEGRATION_IDS: "11,wallet",
    });
    h = await startApp();
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  const tier = async (id: string) => (await h.db.organizations.findUniqueOrThrow({ where: { id } })).subscription_tier;

  it("shows the plan to everyone but lets only admins change it", async () => {
    const { b } = await h.signedIn("member@example.com", "USER");
    const { body } = await b.get("/api/billing").expect(200);
    expect(body).toMatchObject({ organization: { subscription_tier: "FREE" }, subscription: null, plans: { PRO: { amount_monthly: 49, channels: 15 } } });
    await b.post("/api/billing/subscribe", { plan: "PRO", period: "monthly" }).expect(403);
    await b.get("/api/billing/portal").expect(403);
  });

  describe("Stripe", () => {
    async function event(type: string, object: object, secret = "whsec", time = Math.floor(Date.now() / 1000)) {
      const body = JSON.stringify({ type, data: { object } });
      const signature = createHmac("sha256", secret).update(`${time}.${body}`).digest("hex");
      const { agent } = await h.browser();
      return agent.post("/stripe/webhook").set("Content-Type", "application/json").set("Stripe-Signature", `t=${time},v1=${signature}`).send(body);
    }

    it("sells a plan, follows its renewal and ends it", async () => {
      const { b, org } = await h.signedIn();
      const calls = fake(({ path }) => {
        if (path.endsWith("/customers")) return { id: "cus_1" };
        return path.endsWith("/checkout/sessions") ? { url: "https://checkout.stripe.com/x" } : { url: "https://billing.stripe.com/x" };
      });
      expect((await b.post("/api/billing/subscribe", { plan: "TEAM", period: "monthly" }).expect(422)).body.error).toBe("Stripe price ID not configured.");
      expect((await b.get("/api/billing/portal").expect(422)).body.error).toBe("No active subscription to manage.");
      const { body } = await b.post("/api/billing/subscribe", { plan: "PRO", period: "monthly" }).expect(200);
      expect(body.checkout_url).toBe("https://checkout.stripe.com/x");
      const session = calls.at(-1)!.body;
      expect(session).toMatchObject({ customer: "cus_1", "line_items[0][price]": "price_1", "metadata[plan]": "PRO" });

      const paid = { customer: "cus_1", subscription: "sub_1", metadata: { organization_id: org.id, plan: "PRO", period: "monthly" } };
      expect((await event("checkout.session.completed", paid, "wrong")).status).toBe(400);
      expect((await event("checkout.session.completed", paid, "whsec", 1000)).status).toBe(400);
      expect(await tier(org.id)).toBe("FREE");
      for (let i = 0; i < 2; i++) expect((await event("checkout.session.completed", paid)).status).toBe(200);
      expect(await tier(org.id)).toBe("PRO");
      expect(await h.db.subscriptions.count({ where: { organization_id: org.id } })).toBe(1);

      expect((await b.get("/api/billing/portal").expect(302)).headers.location).toBe("https://billing.stripe.com/x");
      await b.post("/api/billing/cancel").expect(200);
      expect(calls.at(-1)).toMatchObject({ path: "api.stripe.com/v1/subscriptions/sub_1", body: { cancel_at_period_end: "true" } });
      await event("customer.subscription.updated", { id: "sub_1", customer: "cus_1", status: "active", cancel_at_period_end: true, current_period_end: 4_000_000_000 });
      expect((await b.get("/api/billing")).body).toMatchObject({ organization: { subscription_expires_at: "2096-10-02T07:06:40.000Z" }, subscription: { canceling: true } });
      await event("customer.subscription.deleted", { id: "sub_1", customer: "cus_1" });
      expect(await tier(org.id)).toBe("FREE");
    });
  });

  describe("Paymob", () => {
    const transaction = (reference: string, extra: object = {}) => ({
      amount_cents: 4900, created_at: new Date(Date.now() + 1000).toISOString(), currency: "EGP", error_occured: false, has_parent_transaction: false, id: 1, integration_id: 11,
      is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 7, merchant_order_id: reference },
      owner: 3, pending: false, source_data: { pan: "2346", sub_type: "MasterCard", type: "card" }, success: true, ...extra,
    });
    async function notify(t: ReturnType<typeof transaction>, secret = "ph") {
      const s = t.source_data;
      const text = [
        t.amount_cents, t.created_at, t.currency, t.error_occured, t.has_parent_transaction, t.id, t.integration_id, t.is_3d_secure, t.is_auth, t.is_capture, t.is_refunded,
        t.is_standalone_payment, t.is_voided, t.order.id, t.owner, t.pending, s.pan, s.sub_type, s.type, t.success,
      ].join("");
      const { agent } = await h.browser();
      return agent.post(`/paymob/webhook?hmac=${createHmac("sha512", secret).update(text).digest("hex")}`).send({ obj: t });
    }

    it("activates the plan that was paid for, once", async () => {
      const { b, org } = await h.signedIn();
      const calls = fake(() => ({ client_secret: "cs" }));
      const buy = async (plan: string) => {
        const { body } = await b.post("/api/billing/subscribe", { plan, period: "monthly", gateway: "paymob" }).expect(200);
        expect(body.checkout_url).toBe("https://accept.paymob.com/unifiedcheckout/?publicKey=pp&clientSecret=cs");
        return calls.at(-1)!.body;
      };
      const pro = await buy("PRO");
      expect(pro).toMatchObject({ amount: 4900, currency: "EGP", payment_methods: [11, "wallet"] });
      const ultimate = await buy("ULTIMATE");

      expect((await notify(transaction(pro.special_reference), "wrong")).status).toBe(400);
      // The reference is not signed: a cheap payment must not open an expensive plan.
      expect((await notify(transaction(ultimate.special_reference))).status).toBe(200);
      expect(await tier(org.id)).toBe("FREE");
      await notify(transaction(pro.special_reference));
      expect(await tier(org.id)).toBe("PRO");

      const again = await buy("PRO");
      await notify(transaction(again.special_reference));
      expect((await h.db.subscriptions.findFirstOrThrow({ where: { provider_id: again.special_reference } })).status).toBe("pending");
      await notify(transaction(again.special_reference, { id: 2, success: false }));
      expect((await h.db.subscriptions.findFirstOrThrow({ where: { provider_id: again.special_reference } })).status).toBe("failed");
      expect(await tier(org.id)).toBe("PRO");
    });
  });
});
