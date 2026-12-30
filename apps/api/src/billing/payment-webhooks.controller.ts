import { Body, Controller, HttpCode, Logger, Post, Query, Req } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { Machine } from "../auth/context";
import { Db } from "../common/db";
import { ApiError } from "../common/http";
import { Cache } from "../common/redis";
import { env, Json } from "../integrations/meta/graph";
import { Licenses } from "../licensing/licenses.service";
import { adminsOf } from "../licensing/people";
import { MailService } from "../mail/mail.service";
import { NotificationService } from "../workspace/notifications";
import { invoiceOf } from "./invoices";
import { currency, signedByPaymob } from "./paymob";
import { centsOf, loadPlans, Period } from "./plans";
import { signedByStripe } from "./stripe";

const RECEIVED = { received: true };
const fromSeconds = (value: unknown): Date | null => (value ? new Date(Number(value) * 1000) : null);

/** Addresses the payment gateways call. */
@Controller()
export class PaymentWebhooksController {
  private readonly log = new Logger("payments");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly licenses: Licenses, private readonly mail: MailService, private readonly notifications: NotificationService) {}

  private async hasPlan(key: unknown): Promise<boolean> {
    return typeof key === "string" && Object.hasOwn(await loadPlans(this.db), key);
  }

  @Machine()
  @Post("stripe/webhook")
  @HttpCode(200)
  async stripe(@Req() req: RawBodyRequest<Request>) {
    const secret = env("STRIPE_WEBHOOK_SECRET");
    if (!secret) throw new ApiError(503, "Webhook not configured.");
    const raw = req.rawBody ?? Buffer.alloc(0);
    if (!signedByStripe(raw, String(req.headers["stripe-signature"] ?? ""), secret)) throw new ApiError(400, "Invalid signature.");
    const event = JSON.parse(raw.toString()) as Json;
    const object = event.data?.object as Json;
    if (event.type === "checkout.session.completed") await this.checkoutCompleted(object);
    else if (["customer.subscription.created", "customer.subscription.updated"].includes(event.type)) await this.subscriptionUpdated(object);
    else if (event.type === "customer.subscription.deleted") await this.subscriptionDeleted(object);
    else if (event.type === "invoice.payment_succeeded") await this.invoice(object, true);
    else if (event.type === "invoice.payment_failed") await this.invoice(object, false);
    return RECEIVED;
  }

  @Machine()
  @Post("paymob/webhook")
  @HttpCode(200)
  async paymob(@Body() body: Json | undefined, @Query("hmac") hmac?: unknown) {
    const paid = (body?.obj ?? {}) as Json;
    if (!signedByPaymob(paid, String(hmac ?? body?.hmac ?? ""))) throw new ApiError(400, "Invalid signature.");
    const reference = paid.order?.merchant_order_id ?? paid.payment_key_claims?.extra?.reference;
    if (typeof reference !== "string" || paid.pending) return RECEIVED;
    const subscription = await this.db.subscriptions.findFirst({ where: { provider_id: reference, identifier: "paymob" } });
    if (!subscription || !(await this.hasPlan(subscription.type)) || subscription.status === "active") return RECEIVED;
    if (!paid.success || paid.error_occured || paid.is_refunded || paid.is_voided) {
      await this.db.subscriptions.update({ where: { id: subscription.id }, data: { status: "failed" } });
      return RECEIVED;
    }
    // Paymob does not sign the reference, so the signed facts must fit this subscription and be used once.
    const transaction = `paymob:${paid.id}`;
    const fits =
      Number(paid.amount_cents) === (subscription.amount_cents ?? centsOf((await loadPlans(this.db))[subscription.type], subscription.period as Period)) &&
      paid.currency === currency() &&
      !(new Date(paid.created_at) < subscription.created_at!) &&
      !(await this.db.organizations.findFirst({ where: { payment_id: transaction } }));
    if (!fits) {
      this.log.error(`Transaction ${paid.id} does not match subscription ${subscription.id}; not activated.`);
      return RECEIVED;
    }
    const until = new Date();
    if (subscription.period === "YEARLY") until.setUTCFullYear(until.getUTCFullYear() + 1);
    else until.setUTCMonth(until.getUTCMonth() + 1);
    await this.db.$transaction([
      this.db.subscriptions.update({ where: { id: subscription.id }, data: { status: "active", next_cycle: until } }),
      this.db.organizations.update({ where: { id: subscription.organization_id }, data: { subscription_tier: subscription.type, subscription_expires_at: until, payment_id: transaction } }),
    ]);
    await this.licenses.sync(subscription.organization_id, { paid: true });
    return RECEIVED;
  }

  private async checkoutCompleted(session: Json): Promise<void> {
    const { organization_id, plan, period } = (session.metadata ?? {}) as Record<string, string | undefined>;
    const org = organization_id ? await this.db.organizations.findFirst({ where: { id: organization_id } }) : null;
    if (!org || !plan || !(await this.hasPlan(plan))) return;
    const provider_id = session.subscription ? String(session.subscription) : null;
    const data = { identifier: "stripe", type: plan, period: period === "yearly" ? "YEARLY" : "MONTHLY", status: "active" };
    // Stripe may send the same event more than once.
    const existing = await this.db.subscriptions.findFirst({ where: { organization_id: org.id, provider_id } });
    if (existing) await this.db.subscriptions.update({ where: { id: existing.id }, data });
    else await this.db.subscriptions.create({ data: { ...data, organization_id: org.id, provider_id } });
    await this.db.organizations.update({
      where: { id: org.id },
      // It renews by itself, so there is no end date while active.
      data: { subscription_tier: plan, subscription_expires_at: null, stripe_id: org.stripe_id ?? (session.customer ? String(session.customer) : null) },
    });
    await this.licenses.sync(org.id, { paid: true });
  }

  private async subscriptionUpdated(subscription: Json): Promise<void> {
    const org = await this.customer(subscription);
    if (!org) return;
    // Newer Stripe versions keep the period on the item.
    const next_cycle = fromSeconds(subscription.current_period_end ?? subscription.items?.data?.[0]?.current_period_end);
    const canceling = Boolean(subscription.cancel_at_period_end);
    await this.db.subscriptions.updateMany({ where: { organization_id: org.id, provider_id: String(subscription.id) }, data: { status: String(subscription.status), canceling, next_cycle } });
    if (canceling && next_cycle) await this.db.organizations.update({ where: { id: org.id }, data: { subscription_expires_at: next_cycle } });
    await this.pastDue(org.id, String(subscription.id), subscription.status === "past_due");
    const runs = ["active", "trialing"].includes(String(subscription.status));
    // The plan can be changed on Stripe's own page, so the price says which one it is.
    const price = subscription.items?.data?.[0]?.price?.id;
    const plan = runs && price ? Object.entries(await loadPlans(this.db)).find(([, p]) => p.stripe_monthly === price || p.stripe_yearly === price)?.[0] : undefined;
    if (plan && plan !== org.subscription_tier) {
      await this.db.organizations.update({ where: { id: org.id }, data: { subscription_tier: plan } });
      await this.db.subscriptions.updateMany({ where: { organization_id: org.id, provider_id: String(subscription.id) }, data: { type: plan } });
    }
    await this.licenses.sync(org.id, { paid: runs && !canceling });
  }

  private async subscriptionDeleted(subscription: Json): Promise<void> {
    const org = await this.customer(subscription);
    if (!org) return;
    await this.db.subscriptions.updateMany({ where: { organization_id: org.id, provider_id: String(subscription.id) }, data: { status: "cancelled" } });
    await this.db.organizations.update({ where: { id: org.id }, data: { subscription_tier: "FREE", subscription_expires_at: new Date() } });
    await this.licenses.sync(org.id);
  }

  /** The days of grace are counted from the first failure, not from the last try. */
  private async pastDue(organizationId: string, provider_id: string, late: boolean): Promise<void> {
    const where = { organization_id: organizationId, provider_id };
    if (late) await this.db.subscriptions.updateMany({ where: { ...where, past_due_since: null }, data: { past_due_since: new Date() } });
    else await this.db.subscriptions.updateMany({ where, data: { past_due_since: null } });
  }

  private async invoice(object: Json, paid: boolean): Promise<void> {
    const org = await this.customer(object);
    if (!org) return;
    const subscription = object.subscription ?? object.parent?.subscription_details?.subscription;
    if (subscription) {
      await this.pastDue(org.id, String(subscription), !paid);
      await this.db.subscriptions.updateMany({ where: { organization_id: org.id, provider_id: String(subscription), status: paid ? "past_due" : "active" }, data: { status: paid ? "active" : "past_due" } });
    }
    const bill = invoiceOf(object);
    // Stripe may send the same event more than once, and tries a card several times.
    if (!(await this.cache.add(`stripe-invoice:${bill.id}:${paid ? "paid" : `failed:${object.attempt_count ?? 1}`}`, 1, 30 * 86_400))) return;
    const people = await adminsOf(this.db, org.id, "invoices");
    if (paid) for (const person of people) await this.notifications.notify(person, org.id, "invoice", bill.number ? `Invoice ${bill.number} paid` : "Your payment arrived", "/billing");
    const everyone = await adminsOf(this.db, org.id);
    // Without anybody to write to, the address Stripe knows gets it.
    const addresses = people.length ? people.map((p) => p.email) : !everyone.length && object.customer_email ? [String(object.customer_email)] : [];
    for (const to of addresses) this.mail.later(this.mail.invoice(to, bill, paid));
  }

  private customer(subscription: Json) {
    return subscription.customer ? this.db.organizations.findFirst({ where: { stripe_id: String(subscription.customer) } }) : null;
  }
}
