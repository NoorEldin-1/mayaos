import { Body, Controller, Get, HttpCode, Logger, Post, Res } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import type { Response } from "express";
import { z } from "zod";
import { MinRole, Org, User } from "../auth/context";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, parse, pick } from "../common/http";
import { env } from "../integrations/meta/graph";
import { appUrl } from "../mail/mail.service";
import { configured, createCheckout } from "./paymob";
import { centsOf, loadPlans, PAID, Period, Plan, PlanDetails, publicPlans, stripePrice } from "./plans";
import { stripe } from "./stripe";

const form = z.object({
  plan: z.enum(PAID),
  period: z.enum(["monthly", "yearly"]).transform((p) => p.toUpperCase() as Period),
  gateway: z.enum(["stripe", "paymob"]).nullish(),
});

/** The screen reads `error`; everything else reads `message`. */
const refuse = (message: string) => new ApiError(422, message, { error: message });

@Controller("api/billing")
export class BillingController {
  private readonly log = new Logger("billing");

  constructor(private readonly db: Db) {}

  @Get()
  async index(@Org() org: organizations) {
    const subscription = await this.db.subscriptions.findFirst({ where: { organization_id: org.id }, orderBy: { created_at: "desc" } });
    return { organization: pick(org, ["id", "name", "subscription_tier", "subscription_expires_at"]), subscription, plans: publicPlans(await loadPlans(this.db)) };
  }

  @MinRole("ADMIN")
  @Post("subscribe")
  @HttpCode(200)
  async subscribe(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const { plan, period, gateway } = parse(form, body);
    const details = (await loadPlans(this.db))[plan];
    if (!details.visible) throw refuse("This plan is no longer offered. Choose another one.");
    return { checkout_url: await (gateway === "paymob" ? this.paymob(org, user, plan, details, period) : this.stripe(org, user, plan, details, period)) };
  }

  /** Opened as a page, not called from a script. */
  @MinRole("ADMIN")
  @Get("portal")
  async portal(@Org() org: organizations, @Res() res: Response) {
    if (!org.stripe_id) throw refuse("No active subscription to manage.");
    this.requireStripe();
    const session = await this.attempt(() => stripe("billing_portal/sessions", { customer: org.stripe_id!, return_url: appUrl("/billing") }));
    res.redirect(session.url);
  }

  @MinRole("ADMIN")
  @Post("cancel")
  @HttpCode(200)
  async cancel(@Org() org: organizations) {
    const subscription = await this.db.subscriptions.findFirst({
      where: { organization_id: org.id, identifier: "stripe", provider_id: { not: null }, status: { not: "cancelled" } }, orderBy: { created_at: "desc" },
    });
    if (!subscription) throw refuse("No active Stripe subscription found.");
    this.requireStripe();
    await this.attempt(() => stripe(`subscriptions/${encodeURIComponent(subscription.provider_id!)}`, { cancel_at_period_end: "true" }));
    await this.db.subscriptions.update({ where: { id: subscription.id }, data: { canceling: true } });
    return { message: "Subscription will end at the end of the current billing period." };
  }

  private async stripe(org: organizations, user: users, plan: Plan, details: PlanDetails, period: Period): Promise<string> {
    const price = stripePrice(details, period);
    if (!price) throw refuse("Stripe price ID not configured.");
    this.requireStripe();
    return this.attempt(async () => {
      let customer = org.stripe_id;
      if (!customer) {
        customer = String((await stripe("customers", { name: org.name, email: user.email, "metadata[organization_id]": org.id })).id);
        await this.db.organizations.update({ where: { id: org.id }, data: { stripe_id: customer } });
      }
      const session = await stripe("checkout/sessions", {
        mode: "subscription", customer, "line_items[0][price]": price, "line_items[0][quantity]": "1", allow_promotion_codes: "true",
        success_url: appUrl("/billing?success=1"), cancel_url: appUrl("/billing"),
        "metadata[organization_id]": org.id, "metadata[plan]": plan, "metadata[period]": period.toLowerCase(),
      });
      return session.url as string;
    });
  }

  private async paymob(org: organizations, user: users, plan: Plan, details: PlanDetails, period: Period): Promise<string> {
    if (!configured()) throw refuse("Paymob is not configured.");
    // Kept with the order: the price may change before the customer pays.
    const amount_cents = centsOf(details, period);
    const reference = `paymob_${org.id}_${randomString(20).toLowerCase()}`;
    const row = await this.db.subscriptions.create({ data: { organization_id: org.id, identifier: "paymob", type: plan, period, provider_id: reference, status: "pending", amount_cents } });
    const [first, ...rest] = (user.name || org.name).trim().split(/\s+/);
    try {
      return await this.attempt(() => createCheckout({
        cents: amount_cents, item: `Kha Marketing ${plan} (${period.toLowerCase()})`, reference,
        person: { first_name: first || "Kha Marketing", last_name: rest.join(" ") || "User", email: user.email },
        extras: { organization_id: org.id, plan, period: period.toLowerCase(), reference }, returnTo: appUrl("/billing?paymob=1"), notify: appUrl("/paymob/webhook"),
      }));
    } catch (e) {
      await this.db.subscriptions.update({ where: { id: row.id }, data: { status: "failed" } });
      throw e;
    }
  }

  private requireStripe(): void {
    if (!env("STRIPE_SECRET")) throw refuse("Stripe is not configured.");
  }

  private async attempt<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      this.log.error((e as Error).message);
      throw refuse((e as Error).message);
    }
  }
}
