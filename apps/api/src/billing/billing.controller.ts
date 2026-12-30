import { Body, Controller, Get, HttpCode, Logger, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import type { Request, Response } from "express";
import { z } from "zod";
import { MinRole, Org, User } from "../auth/context";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, found, parse, pick } from "../common/http";
import { Cache } from "../common/redis";
import { env, type Json } from "../integrations/meta/graph";
import { LICENSING, tierOf } from "../licensing/config";
import { LicenseKeys } from "../licensing/keys.service";
import { endOf, Licenses, SECTION_KEYS, standing } from "../licensing/licenses.service";
import { PlanChange } from "../licensing/plan-change.service";
import { appUrl, MailService } from "../mail/mail.service";
import { SeatsService } from "../workspace/seats.service";
import { invoiceOf } from "./invoices";
import { configured, createCheckout } from "./paymob";
import { centsOf, loadPlans, Period, PlanDetails, publicPlans, stripePrice } from "./plans";
import { stripe, stripeRead } from "./stripe";

const form = z.object({
  plan: z.string().max(30),
  period: z.enum(["monthly", "yearly"]).transform((p) => p.toUpperCase() as Period),
  gateway: z.enum(["stripe", "paymob"]).nullish(),
});

/** The screen reads `error`; everything else reads `message`. */
const refuse = (message: string, reason_code?: string, extra: object = {}, status = 422) => new ApiError(status, message, { error: message, ...(reason_code ? { reason_code } : {}), ...extra });
const DAY = 86_400_000;
const ENDED = ["cancelled", "failed", "pending", "incomplete", "incomplete_expired"];

@Controller("api/billing")
export class BillingController {
  private readonly log = new Logger("billing");

  constructor(
    private readonly db: Db, private readonly cache: Cache, private readonly mail: MailService, private readonly licenses: Licenses, private readonly keys: LicenseKeys, private readonly change: PlanChange, private readonly seats: SeatsService,
  ) {}

  @Get()
  async index(@Org() org: organizations) {
    const subscription = await this.db.subscriptions.findFirst({ where: { organization_id: org.id }, orderBy: { created_at: "desc" } });
    const [plans, license, blocked, current] = await Promise.all([loadPlans(this.db), this.license(org), this.licenses.blockReason(org), this.current(org.id)]);
    return {
      organization: pick(org, ["id", "name", "subscription_tier", "subscription_expires_at"]), subscription, plans: publicPlans(plans), license, blocked, keys: LICENSING.keys(),
      gateways: { stripe: Boolean(env("STRIPE_SECRET")), paymob: configured() }, customer: org.stripe_id !== null,
      running: current && { status: current.status, canceling: current.canceling, next_cycle: current.next_cycle, cancelable: !current.canceling, resumable: this.canResume(current), past_due_since: current.past_due_since },
    };
  }

  /** What the workspace has a right to, in the words of the billing page. */
  private async license(org: organizations) {
    const row = await this.licenses.row(org.id);
    const [{ status, grace_until }, sections, limit, used, paused] = await Promise.all([
      standing(org, row), this.licenses.sections(org, row), this.seats.limit(org.id), this.seats.used(org.id), this.db.workspace_seats.count({ where: { organization_id: org.id, status: "paused" } }),
    ]);
    const [end, now] = [endOf(org), new Date()];
    const included = sections ? sections.filter((s) => SECTION_KEYS.includes(s)).length : SECTION_KEYS.length;
    return {
      status, plan: tierOf(org), source: row?.source ?? "subscription", valid_until: end, days_left: end && Math.ceil((end.getTime() - now.getTime()) / DAY), grace_until, overflow_until: row?.overflow_until && row.overflow_until > now ? row.overflow_until : null,
      seats: { used, included: limit, paused }, features: { included, locked: SECTION_KEYS.length - included, total: SECTION_KEYS.length },
    };
  }

  /** The Stripe subscription that counts, if there is one. */
  private current(organizationId: string) {
    return this.db.subscriptions.findFirst({ where: { organization_id: organizationId, identifier: "stripe", provider_id: { not: null }, status: { notIn: ENDED } }, orderBy: { created_at: "desc" } });
  }
  private canResume = (s: { canceling: boolean; next_cycle: Date | null }): boolean => s.canceling && (!s.next_cycle || s.next_cycle > new Date());

  /** The last twelve bills and the card, straight from Stripe. Nothing is shown when it does not answer. */
  @MinRole("ADMIN")
  @Get("invoices")
  async invoices(@Org() org: organizations) {
    if (!org.stripe_id || !env("STRIPE_SECRET")) return { invoices: [], payment_method: null };
    try {
      const [bills, customer] = await Promise.all([stripeRead("invoices", { customer: org.stripe_id, limit: "12" }), stripeRead(`customers/${encodeURIComponent(org.stripe_id)}`, { "expand[]": "invoice_settings.default_payment_method" })]);
      const card = customer.invoice_settings?.default_payment_method?.card;
      return { invoices: ((bills.data as Json[]) ?? []).map(invoiceOf), payment_method: card ? { brand: String(card.brand), last_four: String(card.last4) } : null };
    } catch (e) {
      this.log.warn(`invoices: ${(e as Error).message}`);
      return { invoices: [], payment_method: null };
    }
  }

  @MinRole("ADMIN")
  @Post("invoices/:id/email")
  @HttpCode(200)
  async sendInvoice(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const { email } = parse(z.object({ email: z.email("The email field must be a valid email address.").max(255).nullish() }), body);
    if (!org.stripe_id) throw refuse("There is no billing account yet.", "no_stripe_customer");
    this.requireStripe();
    if (!this.mail.ready) throw refuse("Sending email is not set up on this platform yet.", "mail_not_configured");
    if ((await this.cache.hit(`invoice-mail:${org.id}`, 3600)) > 20) throw new ApiError(429, "Too many attempts. Please try again later.");
    const bill = /^in_\w+$/.test(id) ? await stripeRead(`invoices/${id}`).catch(() => null) : null;
    // The id comes from the browser: only a bill of this customer is sent.
    if (found(bill, "This invoice was not found.").customer !== org.stripe_id) throw new ApiError(404, "This invoice was not found.", { reason_code: "invoice_not_found" });
    const to = email ?? (bill!.customer_email as string | null) ?? user.email;
    await this.mail.invoice(to, invoiceOf(bill!), true);
    return { message: "Invoice sent.", email: to };
  }

  /** What would be lost with another plan. */
  @MinRole("ADMIN")
  @Get("impact")
  async impact(@Query("plan") plan: string, @Org() org: organizations) {
    if (!Object.hasOwn(await loadPlans(this.db), String(plan))) throw refuse("This plan is no longer offered. Choose another one.");
    return this.change.preview(org, plan);
  }

  @MinRole("ADMIN")
  @Post("license")
  @HttpCode(200)
  async activate(@Body() body: unknown, @Org() org: organizations, @Req() req: Request) {
    if (!LICENSING.keys()) throw new ApiError(404, "Not found.");
    const { key } = parse(z.object({ key: z.string({ error: "Write the key." }).max(64) }), body);
    if ((await this.cache.hit(`license-key:${org.id}`, 60)) > LICENSING.keyTriesPerMinute()) throw new ApiError(429, "Too many attempts. Please try again later.");
    const license = await this.keys.activate(key, org.id, { ip: req.ip, user_agent: req.headers["user-agent"] });
    if (!license) throw new ApiError(422, "That license key could not be activated. Check it and try again.", { errors: { key: ["That license key could not be activated. Check it and try again."] } });
    return { message: "License activated." };
  }

  @MinRole("ADMIN")
  @Post("subscribe")
  @HttpCode(200)
  async subscribe(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const { plan, period, gateway } = parse(form, body);
    const plans = await loadPlans(this.db);
    const details = Object.hasOwn(plans, plan) ? plans[plan] : null;
    if (!details?.visible) throw refuse("This plan is no longer offered. Choose another one.", "plan_not_purchasable");
    const impact = await this.change.preview(org, plan);
    const { seats } = impact;
    if (impact.blocked) throw refuse(`You have ${seats.used} people on a ${seats.new}-seat plan. Remove or pause ${seats.over_by} member(s) before downgrading.`, "seat_overflow", { impact });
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

  /** Takes a cancellation back while the paid time still runs. */
  @MinRole("ADMIN")
  @Post("resume")
  @HttpCode(200)
  async resume(@Org() org: organizations) {
    const subscription = await this.current(org.id);
    if (!subscription) throw refuse("No active Stripe subscription found.", "no_active_subscription");
    if (!this.canResume(subscription)) throw refuse("This subscription was not cancelled.", "not_on_grace_period");
    this.requireStripe();
    await this.attempt(() => stripe(`subscriptions/${encodeURIComponent(subscription.provider_id!)}`, { cancel_at_period_end: "false" }));
    await this.db.subscriptions.update({ where: { id: subscription.id }, data: { canceling: false } });
    // It renews by itself again.
    await this.db.organizations.update({ where: { id: org.id }, data: { subscription_expires_at: null } });
    await this.licenses.sync(org.id, { paid: true });
    return { message: "Your subscription goes on." };
  }

  private async stripe(org: organizations, user: users, plan: string, details: PlanDetails, period: Period): Promise<string> {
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

  private async paymob(org: organizations, user: users, plan: string, details: PlanDetails, period: Period): Promise<string> {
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
