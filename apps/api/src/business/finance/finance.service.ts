import { Injectable } from "@nestjs/common";
import type { finance_invoices, Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { cut, parse } from "../../common/http";
import { type BillLine, costOf } from "../../shared/totals";
import { type ActionContext, refuse } from "../actions/registry";
import { BillingService } from "../billing.service";
import type { Tx } from "../catalog/core";
import { PartyService } from "../crm/party.service";
import { Events } from "../events";
import { invoiceVoided, refundOrder } from "../orders/bridge";
import type { Doer } from "../orders/present";
import { creditOf, following, nextNumber, RESOURCES, withinCredit } from "../resources";
import { type Actor, addDays, isoDay, round2, settingsOf, todayAt } from "../support";
import { dropCase, openCase } from "./cases";
import { InvoiceDelivery, money } from "./delivery.service";
import { anomalies } from "./reports";
import { daysLate, leftOf, stateOf } from "./state";

type Values = Record<string, unknown>;
export const doerOf = (ctx: ActionContext): Doer => ({ org: ctx.organizationId, id: ctx.me?.user.id ?? null, name: ctx.me?.user.name ?? "System", role: ctx.me?.role ?? null });
const noInvoice = () => refuse("invoice_not_found", "Invoice not found.");
const summary = (i: finance_invoices) => ({ id: i.id, invoice_number: `#${i.number}`, status: stateOf(i), subtotal: Number(i.subtotal), discount: Number(i.discount), tax: Number(i.tax), total: Number(i.total), currency: i.currency });

export interface PaymentInput { invoice_id?: string | null; amount?: number | null; payment_method?: string | null; payment_date?: Date | null; reference?: string | null; notes?: string | null; plan_id?: string | null; allow_overpayment?: boolean | null; reconcile_id?: string | null }
export interface PlanInput { invoice_id?: string | null; count?: number | null; frequency?: string | null; first_due_date?: Date | null; installments?: { amount?: number | null; due_date?: Date | null }[] | null }

/** The life of an invoice, from the first line to the last payment or its credit note. */
@Injectable()
export class FinanceService {
  constructor(private readonly db: Db, private readonly billing: BillingService, private readonly delivery: InvoiceDelivery, private readonly events: Events, private readonly party: PartyService) {}

  async create(ctx: ActionContext, { deal_id, auto_send, skip_credit_check, send_channels, items, ...input }: Values & { items?: unknown; deal_id?: string | null; contact_id?: string | null; auto_send?: boolean | null; skip_credit_check?: boolean | null; send_channels?: string[] | null }) {
    const org = ctx.organizationId;
    const lines = checkedLines(items);
    if (input.contact_id && !(await this.db.crm_contacts.count({ where: { organization_id: org, id: input.contact_id } }))) throw refuse("customer_not_found", "This customer no longer exists.");
    if (deal_id && !(await this.db.crm_deals.count({ where: { organization_id: org, id: deal_id } }))) throw refuse("deal_not_found", "Deal not found.");
    const flags = await anomalies(this.db, org, 30);
    const { invoice, check } = await this.db.$transaction(async (tx) => {
      const made = await this.billing.createInvoice(tx, org, { ...input, items: lines }, deal_id ? { deal_id } : {});
      return { invoice: made, check: made.contact_id && !skip_credit_check ? await withinCredit(tx, org, made.contact_id, Number(made.total), made.currency) : null };
    });
    const sent = auto_send ? await this.delivery.send(org, invoice.id, { channels: send_channels, byPerson: ctx.via === "http" }) : null;
    const now = await this.db.finance_invoices.findUniqueOrThrow({ where: { id: invoice.id } });
    return { id: now.id, name: `#${now.number}`, invoice: { ...summary(now), tax_breakdown: breakdown(now) }, auto_sent: sent?.status === "sent", sent, credit_check: check, anomaly_flags: flags };
  }

  async update(ctx: ActionContext, id: string | null | undefined, { items, ...input }: Values) {
    const org = ctx.organizationId;
    const now = await this.db.$transaction(async (tx) => {
      const invoice = await this.lock(tx, org, id);
      if (invoice.status !== "draft") throw refuse("invoice_locked", "Only a draft invoice can be changed.", { invoice_status: stateOf(invoice) });
      const { schema, before } = RESOURCES.invoices;
      const data = parse(schema.partial(), { ...input, ...(items === undefined ? {} : { items: checkedLines(items) }) });
      const values = await before!(tx, data, invoice, ctx.me ?? ({ org: { id: org } } as Actor));
      return tx.finance_invoices.update({ where: { id: invoice.id }, data: values as Prisma.finance_invoicesUncheckedUpdateInput });
    });
    return { id: now.id, name: `#${now.number}`, status: "updated", invoice_id: now.id, total: Number(now.total), invoice_status: stateOf(now) };
  }

  async detail(org: string, id: string | null | undefined) {
    const i = await this.one(org, id);
    const own = { organization_id: org, invoice_id: i.id };
    const [payments, credits, plan, order] = await Promise.all([
      this.db.finance_payments.findMany({ where: own, orderBy: [{ paid_on: "desc" }, { created_at: "desc" }] }), this.db.finance_credit_notes.findMany({ where: own, orderBy: { number: "desc" } }), this.db.finance_plans.findFirst({ where: own, orderBy: { created_at: "desc" } }),
      i.order_id ? this.db.orders.findFirst({ where: { organization_id: org, id: i.order_id }, select: { id: true, order_number: true } }) : null,
    ]);
    const parts = plan ? await this.db.finance_installments.findMany({ where: { plan_id: plan.id }, orderBy: { position: "asc" } }) : [];
    const paid = round2(parts.filter((p) => p.status === "paid").reduce((s, p) => s + Number(p.amount), 0));
    const next = parts.find((p) => p.status === "pending");
    return {
      status: "ok",
      invoice: {
        id: i.id, number: `#${i.number}`, status: stateOf(i), currency: i.currency, customerId: i.contact_id, customerName: i.customer_name, invoiceDate: isoDay(i.issued_on), dueDate: isoDay(i.due_on), reference: i.reference_number, paymentTerms: i.payment_terms, notes: i.notes, subtotal: Number(i.subtotal), discount: Number(i.discount),
        discountType: i.discount_type, discountValue: Number(i.discount_value), tax: Number(i.tax), total: Number(i.total), amountPaid: Number(i.paid_amount), remaining: leftOf(i), overpaid: Number(i.overpaid), credited: Number(i.credited), taxInclusive: i.tax_inclusive, editable: i.status === "draft" && !i.order_id, order: order && { id: order.id, number: order.order_number },
      },
      items: linesOf(i).map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unit_price, discount: l.discount, tax: l.tax, gross: l.gross })),
      payments: payments.map((p) => ({ id: p.id, date: isoDay(p.paid_on), method: p.method, amount: Number(p.amount), reference: p.reference ?? p.note })),
      credits: credits.map((c) => ({ id: c.id, number: c.number, date: isoDay(c.issued_on), amount: Number(c.amount), reason: c.reason, method: c.refund_method })),
      plan: plan && {
        id: plan.id, status: plan.status, total: Number(plan.total), paid, remaining: round2(Number(plan.total) - paid), progress: Number(plan.total) > 0 ? Math.round((paid / Number(plan.total)) * 100) : 0, nextDue: next ? isoDay(next.due_on) : null, nextAmount: next ? Number(next.amount) : null,
        installments: parts.map((p) => ({ index: p.position, amount: Number(p.amount), dueDate: isoDay(p.due_on), status: p.status })),
      },
    };
  }

  /** A name and a total, nothing else. The name finds the person when only the name is known, and adds them when nobody has it. */
  async quick(ctx: ActionContext, input: { customer_name?: string | null; total?: number | null; status?: string | null; due_date?: Date | null }) {
    const org = ctx.organizationId;
    const name = input.customer_name?.trim();
    if (!name) throw refuse("VALIDATION", "Customer name is required.", { errors: { customer_name: ["Customer name is required."] } });
    const total = Math.max(0, input.total ?? 0);
    const status = ["sent", "paid", "overdue"].includes(input.status ?? "") ? input.status! : "draft";
    const today = await todayAt(this.db, org);
    const due = input.due_date ?? (status === "overdue" ? addDays(today, -1) : addDays(today, 14));
    const invoice = await this.db.$transaction(async (tx) => {
      const found = await this.party.resolveOrCreate(org, { name, nameFallback: true }, {}, tx);
      const made = await this.billing.createInvoice(tx, org, { contact_id: found!.contact.id, customer_name: name, items: [{ description: "Invoice", quantity: 1, unit_price: total }], tax_rate: 0, issued_on: isoDay(due < today ? due : today), due_on: isoDay(due) });
      return tx.finance_invoices.update({ where: { id: made.id }, data: { items: [{ description: `Invoice #${made.number}`, quantity: 1, unit_price: total }] } });
    });
    if (status !== "draft") await this.delivery.issue(org, invoice.id);
    if (status === "paid") await this.billing.told(await this.db.$transaction((tx) => this.billing.pay(tx, org, invoice.id, { paid_on: today, method: "other" }, { who: doerOf(ctx) })));
    const now = await this.db.finance_invoices.findUniqueOrThrow({ where: { id: invoice.id } });
    return { id: now.id, name: `#${now.number}`, status: "ok", invoice_id: now.id, invoice_number: `#${now.number}`, invoice_status: stateOf(now), total: Number(now.total) };
  }

  async pay(ctx: ActionContext, input: PaymentInput) {
    const org = ctx.organizationId;
    const amount = round2(input.amount ?? 0);
    if (amount <= 0) throw refuse("invalid_amount", "Write the amount.", { errors: { amount: ["Write the amount."] } });
    const today = await todayAt(this.db, org);
    const paid_on = input.payment_date ?? today;
    // Somebody further east may already be in tomorrow.
    if (paid_on > addDays(today, 1)) throw refuse("invalid_date", "This day has not come yet.", { errors: { payment_date: ["This day has not come yet."] } });
    const made = await this.db.$transaction(async (tx) => {
      const before = await this.lock(tx, org, input.invoice_id);
      if (before.status !== "sent") throw refuse("invalid_invoice_status", "Only a sent invoice takes payments.", { invoice_status: stateOf(before) });
      const left = leftOf(before);
      if (amount > left + 0.01 && !input.allow_overpayment) throw refuse("payment_exceeds_balance", `Only ${left} is left to pay.`, { remaining_balance: left, errors: { amount: [`Only ${left} is left to pay.`] } });
      const now = await this.billing.pay(tx, org, before.id, { amount, paid_on, method: methodOf(input.payment_method), note: input.notes, reference: input.reference }, { who: doerOf(ctx), allowOver: true });
      const payment = await tx.finance_payments.findFirstOrThrow({ where: { invoice_id: before.id }, orderBy: [{ created_at: "desc" }, { id: "desc" }] });
      const settled = await this.settle(tx, org, before.id, input.plan_id, payment.id);
      const contact = now.contact_id ? await tx.crm_contacts.findFirst({ where: { id: now.contact_id, organization_id: org }, select: { credit_balance: true } }) : null;
      return { now, payment, credit: round2(Number(now.overpaid) - Number(before.overpaid)), balance: Number(contact?.credit_balance ?? 0), ...settled };
    });
    const { now, payment, credit } = made;
    await this.billing.told(now);
    await this.events.tellAdmins(org, "payment_recorded", `${now.customer_name} paid ${money(amount, now.currency)} on #${now.number}`, "/finance#invoices");
    if (credit > 0) await this.events.tellAdmins(org, "overpayment_credited", `${money(credit, now.currency)} credited to ${now.customer_name} from #${now.number}`, "/finance#invoices");
    return { id: now.id, name: `#${now.number}`, payment_id: payment.id, amount_paid_total: Number(now.paid_amount), remaining_balance: leftOf(now), invoice_status: stateOf(now), credit_applied: credit, customer_credit_balance: made.balance, installment_settled: made.installment_settled, plan_complete: made.plan_complete };
  }

  /** The next part of the plan that waits. The last one ends the plan. */
  private async settle(tx: Tx, org: string, invoice_id: string, planId: string | null | undefined, payment_id: string) {
    const plan = planId ? await tx.finance_plans.findFirst({ where: { id: planId, organization_id: org, invoice_id } }) : null;
    if (!plan) return { installment_settled: null, plan_complete: null };
    let part = await tx.finance_installments.findFirst({ where: { plan_id: plan.id, status: "pending" }, orderBy: { position: "asc" } });
    if (part) part = await tx.finance_installments.update({ where: { id: part.id }, data: { status: "paid", payment_id } });
    // A payment of all that was left has already settled the rest.
    else part = await tx.finance_installments.findFirst({ where: { plan_id: plan.id, payment_id }, orderBy: { position: "asc" } });
    const done = !(await tx.finance_installments.count({ where: { plan_id: plan.id, status: { not: "paid" } } }));
    if (done) await tx.finance_plans.update({ where: { id: plan.id }, data: { status: "completed" } });
    return { installment_settled: part && { installment_index: part.position, due_date: isoDay(part.due_on), status: "paid" }, plan_complete: done };
  }

  async cancel(ctx: ActionContext, id: string | null | undefined) {
    const org = ctx.organizationId;
    const invoice = await this.db.$transaction(async (tx) => {
      const i = await this.lock(tx, org, id);
      if (i.status === "paid") throw refuse("cannot_cancel_paid", "A paid invoice cannot be cancelled. Give a credit note instead.");
      if (i.status === "void") return i;
      if (Number(i.paid_amount) > 0) throw refuse("invoice_holds_money", "Remove the payments of this invoice first.", { amount_paid: Number(i.paid_amount) });
      await tx.finance_invoices.update({ where: { id: i.id }, data: { status: "void" } });
      // Hours on a cancelled invoice can be billed again.
      await tx.time_entries.updateMany({ where: { organization_id: org, invoice_id: i.id }, data: { invoice_id: null } });
      await dropCase(tx, i.id);
      await invoiceVoided(tx, i, doerOf(ctx));
      return i;
    });
    return { id: invoice.id, name: `#${invoice.number}`, status: "cancelled" };
  }

  /** Finds the open invoice a payment from outside belongs to: seven tenths by the amount, three by the number in its reference. */
  async reconcile(ctx: ActionContext, input: { amount?: number | null; reference?: string | null; gateway?: string | null; customer_id?: string | null; auto_apply_threshold?: number | null }) {
    const org = ctx.organizationId;
    const amount = round2(input.amount ?? 0);
    if (amount <= 0) throw refuse("invalid_amount", "Write the amount.", { errors: { amount: ["Write the amount."] } });
    const known = input.customer_id ? await this.db.crm_contacts.findFirst({ where: { id: input.customer_id, organization_id: org }, select: { id: true } }) : null;
    if (input.customer_id && !known) throw refuse("customer_not_found", "This customer no longer exists.");
    const { currency } = await settingsOf(this.db, org);
    const open = await this.db.finance_invoices.findMany({ where: { organization_id: org, currency, status: "sent", ...(known ? { contact_id: known.id } : {}) }, orderBy: { due_on: "asc" }, take: 5000 });
    const numbers = (input.reference?.match(/\d+/g) ?? []).map(Number);
    const scored = open.map((invoice) => {
      const left = leftOf(invoice);
      const diff = Math.abs(left - amount);
      const reference_similarity = numbers.includes(invoice.number) ? 1 : 0;
      return { invoice, left, amount_diff: round2(diff), reference_similarity, score: Math.round((0.7 * (left > 0 ? Math.max(0, 1 - diff / Math.max(left, 1)) : 0) + 0.3 * reference_similarity) * 10_000) / 10_000 };
    }).sort((a, b) => b.score - a.score);
    const top = scored[0];
    const overpayment = Boolean(top) && amount > top.left + 0.01;
    const matched = Boolean(top) && top.score >= (input.auto_apply_threshold ?? 0.9) && !overpayment;
    const log = await this.db.finance_reconcile_log.create({ data: { organization_id: org, amount, reference: input.reference, gateway: input.gateway ?? "other", confidence: top?.score ?? 0, outcome: top ? "ambiguous" : "no_match" } });
    let payment_id: string | null = null;
    if (matched) {
      ({ payment_id } = await this.pay(ctx, { invoice_id: top.invoice.id, amount, payment_method: "online", reference: input.reference }));
      await this.db.finance_reconcile_log.update({ where: { id: log.id }, data: { matched, outcome: "matched", invoice_id: top.invoice.id, payment_id } });
    }
    return {
      id: matched ? top.invoice.id : null, name: matched ? `#${top.invoice.number}` : null, matched, invoice_id: matched ? top.invoice.id : null, confidence: top?.score ?? 0, payment_id, overpayment, reconcile_log_id: log.id,
      candidates: scored.slice(0, 5).map((c) => ({ invoice_id: c.invoice.id, number: c.invoice.number, customer_name: c.invoice.customer_name, left: c.left, currency: c.invoice.currency, score: c.score, amount_diff: c.amount_diff, reference_similarity: c.reference_similarity, customer_match: known !== null })),
    };
  }

  async plan(ctx: ActionContext, input: PlanInput) {
    const org = ctx.organizationId;
    const today = await todayAt(this.db, org);
    return this.db.$transaction(async (tx) => {
      const invoice = await this.lock(tx, org, input.invoice_id);
      if (await tx.finance_plans.count({ where: { invoice_id: invoice.id, status: "active" } })) throw refuse("plan_already_exists", "This invoice already has a payment plan.");
      const left = leftOf(invoice);
      if (invoice.status !== "sent" || left <= 0) throw refuse("invalid_invoice_status", "Only a sent invoice with something left to pay can be split.", { invoice_status: stateOf(invoice) });
      const rows = schedule(input, left, today);
      const plan = await tx.finance_plans.create({ data: { organization_id: org, invoice_id: invoice.id, total: left } });
      await tx.finance_installments.createMany({ data: rows.map((r, position) => ({ organization_id: org, plan_id: plan.id, invoice_id: invoice.id, position, ...r })) });
      return { id: invoice.id, name: `#${invoice.number}`, plan_id: plan.id, invoice_id: invoice.id, installments: rows.map((r, index) => ({ index, amount: r.amount, due_date: isoDay(r.due_on), status: "pending" })), total: left, first_due_date: rows[0] ? isoDay(rows[0].due_on) : null };
    });
  }

  /** Money back on a paid invoice, all of it or a part, and never more than is still there. */
  async creditNote(ctx: ActionContext, input: { invoice_id?: string | null; amount?: number | null; reason?: string | null; refund_method?: string | null; notes?: string | null }) {
    const org = ctx.organizationId;
    const amount = round2(input.amount ?? 0);
    if (amount <= 0) throw refuse("invalid_amount", "Write the amount.", { errors: { amount: ["Write the amount."] } });
    const issued_on = await todayAt(this.db, org);
    const { credit, now, creditable } = await this.db.$transaction(async (tx) => {
      const invoice = await this.lock(tx, org, input.invoice_id);
      const state = stateOf(invoice);
      if (state !== "paid" && state !== "partially_refunded") throw refuse("invoice_not_refundable", "Only a paid invoice can have a credit note.", { invoice_status: state });
      const there = round2(Number(invoice.paid_amount) - Number(invoice.credited));
      if (amount > there + 0.01) throw refuse("credit_exceeds_paid", `Only ${there} can still be given back.`, { remaining_paid: there, errors: { amount: [`Only ${there} can still be given back.`] } });
      const made = await tx.finance_credit_notes.create({
        data: { organization_id: org, number: await nextNumber(tx, "finance_credit_notes", org), invoice_id: invoice.id, contact_id: invoice.contact_id, order_id: invoice.order_id, amount, currency: invoice.currency, reason: input.reason, refund_method: input.refund_method ?? "none", notes: input.notes, issued_on, created_by: ctx.me?.user.id },
      });
      const after = await tx.finance_invoices.update({ where: { id: invoice.id }, data: { credited: { increment: amount } } });
      if (stateOf(after) === "refunded") await refundOrder(tx, after, doerOf(ctx));
      return { credit: made, now: after, creditable: round2(Math.max(0, there - amount)) };
    });
    await this.billing.refunded(now);
    return { id: now.id, name: `#${now.number}`, credit_note_id: credit.id, credit_note_number: credit.number, amount, invoice_status: stateOf(now), refunded: stateOf(now) === "refunded", remaining_paid: creditable };
  }

  async expense(ctx: ActionContext, input: { amount?: number | null; category?: string | null; vendor?: string | null; payment_method?: string | null; attachment_url?: string | null; recurring?: boolean | null; date?: Date | null; notes?: string | null }) {
    const amount = round2(input.amount ?? 0);
    if (amount <= 0) throw refuse("invalid_amount", "Write the amount.", { errors: { amount: ["Write the amount."] } });
    const { date, category, recurring, ...rest } = input;
    const row = await this.db.finance_expenses.create({ data: { ...rest, amount, category: category || "general", recurring: recurring ?? false, spent_on: date ?? (await todayAt(this.db, ctx.organizationId)), organization_id: ctx.organizationId } });
    return { id: row.id, name: row.category, expense_id: row.id, category: row.category, amount, recorded_at: row.created_at };
  }

  async repeat(ctx: ActionContext, input: Values & { items?: unknown; interval?: string | null; start_date?: Date | null; end_date?: Date | null; auto_send?: boolean | null; title?: string | null; notes?: string | null; customer_id?: string | null; customer_name?: string | null; region?: string | null; tax_rate?: number | null }) {
    const org = ctx.organizationId;
    const items = checkedLines(input.items);
    const every = { weekly: "week", quarterly: "quarter", yearly: "year", week: "week", quarter: "quarter", year: "year" }[input.interval ?? ""] ?? "month";
    const next_on = input.start_date ?? (await todayAt(this.db, org));
    if (input.customer_id && !(await this.db.crm_contacts.count({ where: { organization_id: org, id: input.customer_id } }))) throw refuse("customer_not_found", "This customer no longer exists.");
    const row = await this.db.$transaction(async (tx) => {
      const { schema, before } = RESOURCES.recurring;
      const data = parse(schema, { kind: "invoice", title: cut(input.title || input.notes || String(items[0].description), 255), contact_id: input.customer_id, customer_name: input.customer_name, items, ...(input.tax_rate == null ? {} : { tax_rate: input.tax_rate }), ...(input.region ? { region: input.region } : {}), every, next_on: isoDay(next_on), ends_on: input.end_date && isoDay(input.end_date), send: input.auto_send ?? false });
      const values = await before!(tx, data, null, { org: { id: org } } as Actor);
      return tx.finance_recurring.create({ data: { ...(values as Prisma.finance_recurringUncheckedCreateInput), organization_id: org } });
    });
    return { id: row.id, name: row.title, recurring_id: row.id, next_run: isoDay(row.next_on), interval: { week: "weekly", month: "monthly", quarter: "quarterly", year: "yearly" }[row.every], auto_send: row.send };
  }

  async creditCheck(ctx: ActionContext, input: { customer_id?: string | null; amount?: number | null; override?: boolean | null }) {
    const org = ctx.organizationId;
    const known = input.customer_id && (await this.db.crm_contacts.count({ where: { organization_id: org, id: input.customer_id } }));
    if (!known) return { allowed: true, outstanding: 0, limit: 0, over_by: 0 };
    const check = await creditOf(this.db, org, input.customer_id!, input.amount ?? 0, (await settingsOf(this.db, org)).currency);
    return input.override ? { ...check, allowed: true } : check;
  }

  /** What a rule, not the AI, would do next about each late invoice. */
  async suggestions(org: string) {
    const today = await todayAt(this.db, org);
    const rows = await this.db.finance_invoices.findMany({ where: { organization_id: org, status: "sent", due_on: { lt: today } }, orderBy: { due_on: "asc" }, take: 200 });
    return { suggestions: rows.map((i) => {
      const days_overdue = daysLate(i.due_on, today);
      const far = days_overdue > 30;
      return { invoice_id: i.id, number: i.number, customer_name: i.customer_name, left: leftOf(i), currency: i.currency, days_overdue, action: far ? "escalate_to_ops" : "send_reminder", reason: `overdue ${days_overdue}d — ${far ? "escalate" : "remind"}` };
    }) };
  }

  async escalate(ctx: ActionContext, id: string | null | undefined, notes?: string | null) {
    const org = ctx.organizationId;
    const invoice = await this.one(org, id);
    if (invoice.status !== "sent") throw refuse("invalid_invoice_status", "Only an invoice that still has something to pay can be escalated.", { invoice_status: stateOf(invoice) });
    const today = await todayAt(this.db, org);
    const days = daysLate(invoice.due_on, today);
    const content = cut(`Overdue invoice #${invoice.number} of ${invoice.customer_name} (${days}d). ${notes ?? ""}`.trim(), 2000);
    const { intake, log } = await this.db.$transaction(async (tx) => {
      const made = await tx.operations_intake.create({ data: { ...alarm(org, days > 30 ? 0.95 : 0.8, content), link: `/finance?invoice=${invoice.id}` } });
      if (days > 0) await openCase(tx, invoice, today);
      const row = await tx.collection_cases.findUnique({ where: { invoice_id: invoice.id } });
      const line = await tx.collection_logs.create({ data: { organization_id: org, case_id: row?.id, invoice_id: invoice.id, action: "escalated_ops", user_id: ctx.me?.user.id, message_preview: cut(notes ?? "", 150) || null } });
      if (row) await tx.collection_cases.update({ where: { id: row.id }, data: { case_status: "escalated" } });
      return { intake: made, log: line };
    });
    await this.events.tellAdmins(org, "invoice_escalated", content, "/finance#collections");
    return { id: invoice.id, name: `#${invoice.number}`, intake_id: intake.id, status: "escalated", collection_log_id: log.id };
  }

  async one(org: string, id: string | null | undefined): Promise<finance_invoices> {
    const invoice = id ? await this.db.finance_invoices.findFirst({ where: { id, organization_id: org } }) : null;
    if (!invoice) throw noInvoice();
    return invoice;
  }

  private async lock(tx: Tx, org: string, id: string | null | undefined): Promise<finance_invoices> {
    if (!id || !(await tx.finance_invoices.count({ where: { id, organization_id: org } }))) throw noInvoice();
    return this.billing.locked(tx, org, id);
  }
}

/** Something a person of the team decides about: it waits in the list of the operations. */
export const alarm = (organization_id: string, score: number, content: string): Prisma.operations_intakeUncheckedCreateInput => ({
  organization_id, intake_status: "pending_approval", channel: "billing", pending_reason: "criticality", criticality_score: score, confidence_score: 0.9, source_type: "per_message", subject: cut(content, 255), ai_suggested_actions: [{ type: "notify", parameters: { content } }],
});

const breakdown = (i: finance_invoices) => (Number(i.tax) > 0 ? [{ rate: Number(i.tax_rate), amount: Number(i.tax) }] : []);
const linesOf = (i: finance_invoices) => costOf(i.items as unknown as BillLine[], { tax_rate: Number(i.tax_rate), tax_inclusive: i.tax_inclusive }).line_items;

const METHODS = ["cash", "bank", "card", "wallet", "cheque", "online", "other"];
const methodOf = (way: string | null | undefined): string => (!way || way === "bank_transfer" ? "bank" : way === "credit_card" ? "card" : METHODS.includes(way) ? way : "other");

export function checkedLines(raw: unknown): { description: string; quantity: number; unit_price: number; discount?: number }[] {
  const wrongLines = (item_index?: number) => refuse("invalid_line_items", "Every line needs a description, a quantity above zero and a price.", { ...(item_index === undefined ? {} : { item_index }), errors: { items: ["Every line needs a description, a quantity above zero and a price."] } });
  if (!Array.isArray(raw) || !raw.length || raw.length > 100) throw wrongLines();
  return raw.map((line, i) => {
    const l = (line ?? {}) as Values;
    const [quantity, unit_price] = [Number(l.quantity ?? 0), Number(l.unit_price ?? -1)];
    const description = String(l.description ?? "").trim();
    if (!(quantity > 0) || !(unit_price >= 0) || !description) throw wrongLines(i);
    return { description, quantity, unit_price, ...(Number(l.discount) > 0 ? { discount: Number(l.discount) } : {}) };
  });
}

/** Equal parts, and the last one takes what rounding left. Or the parts as somebody wrote them. */
export function schedule(input: PlanInput, left: number, today: Date): { amount: number; due_on: Date }[] {
  if (input.installments?.length) {
    const rows = input.installments.map((p, i) => ({ amount: round2(p.amount ?? 0), due_on: p.due_date ?? addDays(today, 7 * (i + 1)) }));
    const sum = round2(rows.reduce((s, r) => s + r.amount, 0));
    if (rows.some((r) => r.amount <= 0) || Math.abs(sum - left) > 0.01) throw refuse("invalid_installments", `The parts must add up to ${left}.`, { total: left });
    return rows;
  }
  const count = Math.max(2, Math.trunc(input.count ?? 2));
  const per = round2(left / count);
  if (per <= 0 || round2(left - per * (count - 1)) <= 0) throw refuse("invalid_installments", "This is too little to split into so many parts.", { total: left });
  const first = input.first_due_date ?? addDays(today, 7);
  const every = input.frequency === "weekly" ? "week" : input.frequency === "quarterly" ? "quarter" : "month";
  let due_on = first;
  return Array.from({ length: count }, (_, i) => {
    if (i) due_on = following(due_on, every, first.getUTCDate());
    return { amount: i === count - 1 ? round2(left - per * (count - 1)) : per, due_on };
  });
}
