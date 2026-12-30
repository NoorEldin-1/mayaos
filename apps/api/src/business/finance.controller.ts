import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Res } from "@nestjs/common";
import type { finance_invoices } from "@prisma/client";
import type { Response } from "express";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { randomString, sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, cut, found, invalid, parse, pick } from "../common/http";
import { BillingService } from "./billing.service";
import { Events } from "./events";
import { InvoiceDelivery } from "./finance/delivery.service";
import { FinanceService } from "./finance/finance.service";
import { InvoicePaper } from "./finance/paper.service";
import { ledger } from "./finance/reports";
import type { Doer } from "./orders/present";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { chanceOf, PIPELINE } from "./crm/deal-rules";
import { Actor, addDays, DAY, isoDay, MAX_MONEY, Me, monthOf, parseCsv, parseDay, round2, settingsOf, today } from "./support";

const doer = (me: Actor): Doer => ({ org: me.org.id, id: me.user.id, name: me.user.name, role: me.role });
const NEXT: Record<string, string[]> = { draft: ["sent"], sent: ["paid", "void"], paid: ["sent"], void: [] };

@MinRole("ADMIN")
@Controller("api/finance")
export class FinanceController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly events: Events, private readonly billing: BillingService, private readonly finance: FinanceService, private readonly delivery: InvoiceDelivery, private readonly paper: InvoicePaper) {}

  @Get("summary")
  async summary(@Me() me: Actor) {
    const { currency } = await settingsOf(this.db, me.org.id);
    const now = today();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
    const own = { organization_id: me.org.id };
    const [paid, sent, expenses, deals, other, credits] = await Promise.all([
      this.db.finance_payments.findMany({ where: { ...own, currency, paid_on: { gte: from } }, select: { amount: true, paid_on: true } }),
      this.db.finance_invoices.findMany({ where: { ...own, currency, status: "sent" }, select: { total: true, paid_amount: true, due_on: true } }),
      this.db.finance_expenses.findMany({ where: { ...own, spent_on: { gte: from } }, select: { amount: true, spent_on: true, category: true } }),
      this.db.crm_deals.findMany({ where: { ...own, ...PIPELINE, stage: { notIn: ["won", "lost"] }, expected_close: { gte: now } }, select: { value: true, stage: true, probability: true, expected_close: true } }),
      this.db.finance_invoices.count({ where: { ...own, currency: { not: currency }, status: { in: ["sent", "paid"] } } }),
      this.db.finance_credit_notes.findMany({ where: { ...own, currency, issued_on: { gte: from } }, select: { amount: true, issued_on: true } }),
    ]);
    const months = Array.from({ length: 12 }, (_, i) => monthOf(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1))));
    const add = (rows: { amount: unknown }[]) => round2(rows.reduce((s, r) => s + Number(r.amount), 0));
    const series = months.map((month) => {
      // What was given back with a credit note was not earned.
      const income = round2(add(paid.filter((p) => monthOf(p.paid_on) === month)) - add(credits.filter((c) => monthOf(c.issued_on) === month)));
      const spent = add(expenses.filter((e) => monthOf(e.spent_on) === month));
      return { month, income, expenses: spent, profit: round2(income - spent) };
    });
    const left = (rows: typeof sent) => round2(rows.reduce((s, r) => s + Number(r.total) - Number(r.paid_amount), 0));
    // The usual monthly cost: the average of the last three full months that had any.
    const recent = series.slice(-4, -1).filter((m) => m.expenses > 0);
    const monthly = recent.length ? recent.reduce((s, m) => s + m.expenses, 0) / recent.length : series.at(-1)!.expenses;
    const categories = new Map<string, number>();
    for (const e of expenses) if (e.spent_on >= addDays(now, -90)) categories.set(e.category, (categories.get(e.category) ?? 0) + Number(e.amount));
    return {
      currency,
      months: series,
      this_month: series.at(-1),
      outstanding: left(sent),
      overdue: { count: sent.filter((s) => s.due_on < now).length, value: left(sent.filter((s) => s.due_on < now)) },
      forecast: [30, 60, 90].map((days) => {
        const until = addDays(now, days);
        const invoices = left(sent.filter((s) => s.due_on <= until));
        const pipeline = round2(deals.filter((d) => d.expected_close! <= until).reduce((s, d) => s + Number(d.value) * chanceOf(d), 0));
        const costs = round2((monthly * days) / 30);
        return { days, invoices, deals: pipeline, expenses: costs, net: round2(invoices + pipeline - costs) };
      }),
      categories: [...categories].map(([name, value]) => ({ name, value: round2(value) })).sort((a, b) => b.value - a.value).slice(0, 8),
      other_currency_invoices: other,
    };
  }

  @Post("invoices/:id/status")
  @HttpCode(200)
  async status(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { status } = parse(z.object({ status: z.enum(["sent", "paid", "void"]) }), body);
    const invoice = await this.records.own(resource("invoices"), id, me);
    if (!NEXT[invoice.status].includes(status)) throw new ApiError(422, `A ${invoice.status} invoice cannot become ${status}.`);
    if (invoice.status === "paid" && (await this.db.bank_transactions.count({ where: { organization_id: me.org.id, invoice_id: id } }))) throw new ApiError(422, "This invoice is matched to a bank line. Unmatch it first.");
    if (status === "paid") await this.billing.told(await this.db.$transaction((tx) => this.billing.pay(tx, me.org.id, id, { paid_on: today(), method: "other" }, { who: doer(me) })));
    else if (invoice.status === "paid") await this.billing.told(await this.db.$transaction((tx) => this.billing.unpay(tx, me.org.id, id, {}, doer(me))));
    else if (status === "void") await this.finance.cancel({ organizationId: me.org.id, me, via: "http" }, id);
    else if (!(await this.delivery.issue(me.org.id, id))) throw new ApiError(409, "Someone else changed this invoice. Refresh the page.");
    await this.events.record(me.org.id, me.user.id, `invoice_${status}`, "invoices", id, `#${invoice.number}`);
    return this.records.get("invoices", id, me);
  }

  @Get("invoices/:id/payments")
  async payments(@Param("id") id: string, @Me() me: Actor) {
    await this.records.own(resource("invoices"), id, me);
    return { payments: await this.db.finance_payments.findMany({ where: { invoice_id: id, organization_id: me.org.id }, orderBy: [{ paid_on: "asc" }, { created_at: "asc" }] }) };
  }

  @Post("invoices/:id/payments")
  async pay(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(
      z.object({
        amount: z.coerce.number().positive().max(MAX_MONEY).transform(round2), method: z.enum(["cash", "bank", "card", "wallet", "cheque", "online", "other"]).default("cash"), note: z.string().max(500).nullish(),
        paid_on: z.string().refine((v) => parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!).refine((d) => d <= addDays(today(), 1), "This day has not come yet."),
      }),
      body,
    );
    const invoice = await this.db.$transaction((tx) => this.billing.pay(tx, me.org.id, id, data, { who: doer(me) }));
    await this.billing.told(invoice);
    await this.events.record(me.org.id, me.user.id, invoice.status === "paid" ? "invoice_paid" : "payment_added", "invoices", id, `#${invoice.number}`);
    return this.records.get("invoices", id, me);
  }

  @Delete("invoices/:id/payments/:payment")
  async unpay(@Param("id") id: string, @Param("payment") payment: string, @Me() me: Actor) {
    const row = found(await this.db.finance_payments.findFirst({ where: { id: payment, invoice_id: id, organization_id: me.org.id } }));
    if (row.bank_id) throw new ApiError(422, "This payment came from a bank line. Unmatch it in the bank.");
    const invoice = await this.db.$transaction((tx) => this.billing.unpay(tx, me.org.id, id, { id: payment }, doer(me)));
    await this.billing.told(invoice);
    await this.events.record(me.org.id, me.user.id, "payment_removed", "invoices", id, `#${invoice.number}`);
    return this.records.get("invoices", id, me);
  }

  @Get("invoices/:id/pdf")
  async pdf(@Param("id") id: string, @Query("lang") lang: unknown, @Me() me: Actor, @Res() res: Response) {
    const invoice = (await this.records.own(resource("invoices"), id, me)) as finance_invoices;
    sendPdf(res, invoice.number, await this.paper.render(invoice, lang === "ar" || lang === "en" ? lang : null));
  }

  @Get("ledger")
  async ledger(@Me() me: Actor) {
    return { lines: await ledger(this.db, me.org.id) };
  }

  /** The address the customer opens the invoice at. It stays the same once made. */
  @Post("invoices/:id/share")
  @HttpCode(200)
  async share(@Param("id") id: string, @Me() me: Actor) {
    const invoice = await this.records.own(resource("invoices"), id, me);
    if (!["sent", "paid"].includes(invoice.status)) throw new ApiError(422, "Mark the invoice as sent first.");
    await this.db.finance_invoices.updateMany({ where: { id, slug: null }, data: { slug: randomString(24) } });
    return { slug: (await this.records.own(resource("invoices"), id, me)).slug as string };
  }

  /** One year by month and category, what customers owe by age, and the budgets of this month. */
  @Get("reports")
  async reports(@Me() me: Actor, @Query("year") asked?: string) {
    const year = /^2[01]\d\d$/.test(String(asked)) ? Number(asked) : today().getUTCFullYear();
    const { currency } = await settingsOf(this.db, me.org.id);
    const own = { organization_id: me.org.id };
    const inYear = { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) };
    const [payments, expenses, open, budgets, credits] = await Promise.all([
      this.db.finance_payments.findMany({ where: { ...own, currency, paid_on: inYear }, select: { amount: true, paid_on: true } }),
      this.db.finance_expenses.findMany({ where: { ...own, spent_on: inYear }, select: { amount: true, spent_on: true, category: true } }),
      this.db.finance_invoices.findMany({ where: { ...own, currency, status: "sent" }, select: { customer_name: true, total: true, paid_amount: true, due_on: true } }),
      this.billing.budgets(me.org.id),
      this.db.finance_credit_notes.findMany({ where: { ...own, currency, issued_on: inYear }, select: { amount: true, issued_on: true } }),
    ]);
    const months = Array.from({ length: 12 }, (_, m) => {
      const income = round2(payments.filter((p) => p.paid_on.getUTCMonth() === m).reduce((s, p) => s + Number(p.amount), 0) - credits.filter((c) => c.issued_on.getUTCMonth() === m).reduce((s, c) => s + Number(c.amount), 0));
      const spent = round2(expenses.filter((e) => e.spent_on.getUTCMonth() === m).reduce((s, e) => s + Number(e.amount), 0));
      return { month: `${year}-${String(m + 1).padStart(2, "0")}`, income, expenses: spent, profit: round2(income - spent) };
    });
    const categories = new Map<string, number>();
    for (const e of expenses) categories.set(e.category, round2((categories.get(e.category) ?? 0) + Number(e.amount)));
    const ages = { current: 0, days30: 0, days60: 0, days90: 0, older: 0 };
    const debtors = new Map<string, { value: number; days: number }>();
    for (const i of open) {
      const left = Number(i.total) - Number(i.paid_amount);
      const days = Math.floor((today().getTime() - i.due_on.getTime()) / DAY);
      const age = days <= 0 ? "current" : days <= 30 ? "days30" : days <= 60 ? "days60" : days <= 90 ? "days90" : "older";
      ages[age] = round2(ages[age] + left);
      const d = debtors.get(i.customer_name) ?? { value: 0, days: 0 };
      debtors.set(i.customer_name, { value: round2(d.value + left), days: Math.max(d.days, days) });
    }
    const total = (key: "income" | "expenses") => round2(months.reduce((s, m) => s + m[key], 0));
    return {
      year, currency, months, income: total("income"), expenses: total("expenses"), profit: round2(total("income") - total("expenses")),
      categories: [...categories].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
      ages, debtors: [...debtors].map(([name, d]) => ({ name, ...d })).filter((d) => d.value > 0).sort((a, b) => b.value - a.value).slice(0, 20), budgets,
    };
  }

  /** Everything billed to a customer and paid by them, with the balance after each line. */
  @Get("statement/:contact")
  async statement(@Param("contact") contactId: string, @Me() me: Actor) {
    const contact = await this.records.own(resource("contacts"), contactId, me);
    const { currency } = await settingsOf(this.db, me.org.id);
    const own = { organization_id: me.org.id };
    const invoices = await this.db.finance_invoices.findMany({ where: { ...own, currency, contact_id: contactId, status: { in: ["sent", "paid"] } }, select: { id: true, number: true, total: true, issued_on: true } });
    const payments = await this.db.finance_payments.findMany({ where: { ...own, invoice_id: { in: invoices.map((i) => i.id) } }, select: { invoice_id: true, amount: true, paid_on: true } });
    const credits = await this.db.finance_credit_notes.findMany({ where: { ...own, invoice_id: { in: invoices.map((i) => i.id) } } });
    let balance = 0;
    const lines = [
      ...invoices.map((i) => ({ date: i.issued_on, kind: "invoice", number: i.number, billed: Number(i.total), paid: 0 })),
      ...payments.map((p) => ({ date: p.paid_on, kind: "payment", number: invoices.find((i) => i.id === p.invoice_id)!.number, billed: 0, paid: Number(p.amount) })),
      // A credit note takes it off the bill. When the money itself went back too, it is no longer with us.
      ...credits.map((c) => ({ date: c.issued_on, kind: "credit_note", number: c.number, billed: -Number(c.amount), paid: 0 })),
      ...credits.filter((c) => c.refund_method !== "none").map((c) => ({ date: c.issued_on, kind: "refund", number: c.number, billed: 0, paid: -Number(c.amount) })),
    ].sort((a, b) => a.date.getTime() - b.date.getTime() || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).map((l) => ({ ...l, balance: (balance = round2(balance + l.billed - l.paid)) }));
    return { customer: contact.company || contact.name, currency, lines, balance };
  }

  @Get("bank")
  async bank(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [rows, invoices, expenses] = await Promise.all([
      this.db.bank_transactions.findMany({ where: own, orderBy: [{ booked_on: "desc" }, { created_at: "desc" }], take: 300 }),
      this.db.finance_invoices.findMany({ where: { ...own, status: "sent" }, select: { id: true, number: true, customer_name: true, total: true, paid_amount: true, due_on: true } }),
      this.db.finance_expenses.findMany({ where: { ...own, spent_on: { gte: addDays(today(), -400) } }, select: { id: true, category: true, vendor: true, amount: true, spent_on: true } }),
    ]);
    const used = new Set((await this.db.bank_transactions.findMany({ where: { ...own, expense_id: { not: null } }, select: { expense_id: true } })).map((r) => r.expense_id));
    return {
      lines: rows.map((row) => {
        if (row.invoice_id || row.expense_id) return { ...row, suggestion: null };
        const value = Number(row.amount);
        const invoice = value > 0 ? invoices.filter((i) => leftOf(i) === value).sort((a, b) => near(a.due_on, row.booked_on) - near(b.due_on, row.booked_on))[0] : undefined;
        const expense = value < 0 ? expenses.filter((e) => !used.has(e.id) && Number(e.amount) === -value && near(e.spent_on, row.booked_on) <= 10 * DAY).sort((a, b) => near(a.spent_on, row.booked_on) - near(b.spent_on, row.booked_on))[0] : undefined;
        const suggestion = invoice ? { invoice_id: invoice.id, label: `#${invoice.number} ${invoice.customer_name}` } : expense ? { expense_id: expense.id, label: [expense.category, expense.vendor, isoDay(expense.spent_on)].filter(Boolean).join(" · ") } : null;
        return { ...row, suggestion };
      }),
      // What is left to pay is what a transfer brings.
      open_invoices: invoices.map((i) => ({ ...pick(i, ["id", "number", "customer_name"]), total: leftOf(i) })),
    };
  }

  @Post("bank/import")
  @HttpCode(200)
  async importBank(@Body() body: unknown, @Me() me: Actor) {
    const { csv } = parse(z.object({ csv: z.string("The file is empty.").min(1).max(1_500_000, "This is too large. Send it in smaller parts.") }), body);
    const rows = parseCsv(csv);
    if (!rows.length) throw invalid({ csv: "The file is empty." });
    if (rows.length > 5001) throw invalid({ csv: "Import at most 5,000 lines at a time." });
    const column = (pattern: RegExp) => rows[0].findIndex((c) => pattern.test(c));
    const hasHeader = !rows[0].some((c) => parseDay(c));
    const at = hasHeader
      ? { date: column(/date|تاريخ/i), text: column(/desc|detail|narr|memo|text|note|وصف|بيان|تفاصيل/i), amount: column(/amount|value|مبلغ|قيمة/i), debit: column(/debit|withdraw|مدين|سحب/i), credit: column(/credit|deposit|دائن|إيداع|ايداع/i) }
      : { date: 0, text: 1, amount: 2, debit: -1, credit: -1 };
    if (at.date < 0 || (at.amount < 0 && at.debit < 0 && at.credit < 0)) throw invalid({ csv: "The first line needs a date column and an amount column." });
    const seen = new Map<string, number>();
    let skipped = 0;
    const data = rows.slice(hasHeader ? 1 : 0).flatMap((row) => {
      const booked_on = parseDay(row[at.date]);
      const amount = at.amount >= 0 ? money(row[at.amount]) : round2((money(row[at.credit]) ?? 0) - Math.abs(money(row[at.debit]) ?? 0));
      if (!booked_on || !amount || Math.abs(amount) > MAX_MONEY) {
        skipped++;
        return [];
      }
      const description = cut(row[at.text] ?? "", 500) || "-";
      const key = `${isoDay(booked_on)}|${description}|${amount}`;
      const nth = (seen.get(key) ?? 0) + 1;
      seen.set(key, nth);
      // Two equal lines in one file are two payments; the same file twice is not.
      return [{ organization_id: me.org.id, booked_on, description, amount, fingerprint: sha256(`${key}|${nth}`) }];
    });
    const { count } = await this.db.bank_transactions.createMany({ data, skipDuplicates: true });
    return { imported: count, repeated: data.length - count, skipped };
  }

  @Post("bank/:id/match")
  @HttpCode(200)
  async match(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ invoice_id: z.string().nullish(), expense_id: z.string().nullish(), category: z.string().max(100).nullish() }), body);
    const own = { organization_id: me.org.id };
    const value = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bank_transactions WHERE id = ${id} FOR UPDATE`;
      const line = found(await tx.bank_transactions.findFirst({ where: { ...own, id } }));
      if (line.invoice_id || line.expense_id) throw new ApiError(422, "This line is already matched.");
      if (data.invoice_id) {
        const invoice = found(await tx.finance_invoices.findFirst({ where: { ...own, id: data.invoice_id } }), "Invoice not found.");
        if (invoice.status !== "sent") throw new ApiError(422, "Only a sent invoice can be matched.");
        if (leftOf(invoice) !== Number(line.amount)) throw new ApiError(422, "The amounts are not the same.");
        await this.billing.pay(tx, me.org.id, invoice.id, { amount: Number(line.amount), paid_on: line.booked_on, method: "bank", bank_id: line.id }, { who: doer(me) });
        return tx.bank_transactions.update({ where: { id }, data: { invoice_id: invoice.id } });
      }
      if (Number(line.amount) >= 0) throw new ApiError(422, "Money that came in is matched to an invoice.");
      let expenseId = data.expense_id;
      if (expenseId) {
        const expense = found(await tx.finance_expenses.findFirst({ where: { ...own, id: expenseId } }), "Expense not found.");
        if (Number(expense.amount) !== -Number(line.amount)) throw new ApiError(422, "The amounts are not the same.");
        if (await tx.bank_transactions.count({ where: { ...own, expense_id: expenseId } })) throw new ApiError(422, "This expense is already matched.");
      } else {
        if (!data.category) throw invalid({ category: "Choose a category for the new expense." });
        expenseId = (await tx.finance_expenses.create({ data: { ...own, spent_on: line.booked_on, category: data.category, vendor: cut(line.description, 255), amount: -Number(line.amount) } })).id;
      }
      return tx.bank_transactions.update({ where: { id }, data: { expense_id: expenseId } });
    });
    if (data.invoice_id) await this.billing.told(await this.records.own(resource("invoices"), data.invoice_id, me) as never);
    await this.events.record(me.org.id, me.user.id, "bank_matched", "bank", id, value.description);
    return value;
  }

  @Post("bank/:id/unmatch")
  @HttpCode(200)
  async unmatch(@Param("id") id: string, @Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const { line, invoice } = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bank_transactions WHERE id = ${id} FOR UPDATE`;
      const row = found(await tx.bank_transactions.findFirst({ where: { ...own, id } }));
      const opened = row.invoice_id ? await this.billing.unpay(tx, me.org.id, row.invoice_id, { bank_id: row.id }, doer(me)) : null;
      return { line: await tx.bank_transactions.update({ where: { id }, data: { invoice_id: null, expense_id: null } }), invoice: opened };
    });
    // The money is no longer on the invoice, so the file of the customer says less too.
    if (invoice) await this.billing.told(invoice);
    return line;
  }
}

/** What happens first on one day. */
const ORDER = ["invoice", "payment", "credit_note", "refund"];
export const sendPdf = (res: Response, number: number, file: Buffer): void => void res.set({ "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="invoice-${number}.pdf"`, "Cache-Control": "private, no-store" }).send(file);
const leftOf = (i: { total: unknown; paid_amount: unknown }): number => round2(Number(i.total) - Number(i.paid_amount));
const near = (a: Date, b: Date): number => Math.abs(a.getTime() - b.getTime());

/** "1,250.50", "(300)" and "-300" */
function money(value: string | undefined): number | null {
  const v = (value ?? "").replace(/[^\d.,()-]/g, "").replace(/,/g, "");
  if (!/\d/.test(v)) return null;
  const n = Number(v.replace(/[()]/g, ""));
  return Number.isFinite(n) ? round2(v.startsWith("(") ? -Math.abs(n) : n) : null;
}
