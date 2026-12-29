import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, cut, found, invalid, parse, pick } from "../common/http";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { CHANCE } from "./sales.controller";
import { Actor, addDays, DAY, isoDay, MAX_MONEY, Me, monthOf, parseCsv, parseDay, round2, settingsOf, today } from "./support";

const NEXT: Record<string, string[]> = { draft: ["sent"], sent: ["paid", "void"], paid: ["sent"], void: [] };

@MinRole("ADMIN")
@Controller("api/finance")
export class FinanceController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly events: Events) {}

  @Get("summary")
  async summary(@Me() me: Actor) {
    const { currency } = await settingsOf(this.db, me.org.id);
    const now = today();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
    const own = { organization_id: me.org.id };
    const [paid, sent, expenses, deals, other] = await Promise.all([
      this.db.finance_invoices.findMany({ where: { ...own, currency, status: "paid", paid_on: { gte: from } }, select: { total: true, paid_on: true } }),
      this.db.finance_invoices.findMany({ where: { ...own, currency, status: "sent" }, select: { total: true, due_on: true } }),
      this.db.finance_expenses.findMany({ where: { ...own, spent_on: { gte: from } }, select: { amount: true, spent_on: true, category: true } }),
      this.db.crm_deals.findMany({ where: { ...own, stage: { notIn: ["won", "lost"] }, expected_close: { gte: now } }, select: { value: true, stage: true, expected_close: true } }),
      this.db.finance_invoices.count({ where: { ...own, currency: { not: currency }, status: { in: ["sent", "paid"] } } }),
    ]);
    const months = Array.from({ length: 12 }, (_, i) => monthOf(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1))));
    const add = (rows: { amount: unknown }[]) => round2(rows.reduce((s, r) => s + Number(r.amount), 0));
    const series = months.map((month) => {
      const income = add(paid.filter((p) => monthOf(p.paid_on!) === month).map((p) => ({ amount: p.total })));
      const spent = add(expenses.filter((e) => monthOf(e.spent_on) === month));
      return { month, income, expenses: spent, profit: round2(income - spent) };
    });
    // The usual monthly cost: the average of the last three full months that had any.
    const recent = series.slice(-4, -1).filter((m) => m.expenses > 0);
    const monthly = recent.length ? recent.reduce((s, m) => s + m.expenses, 0) / recent.length : series.at(-1)!.expenses;
    const categories = new Map<string, number>();
    for (const e of expenses) if (e.spent_on >= addDays(now, -90)) categories.set(e.category, (categories.get(e.category) ?? 0) + Number(e.amount));
    return {
      currency,
      months: series,
      this_month: series.at(-1),
      outstanding: add(sent.map((s) => ({ amount: s.total }))),
      overdue: { count: sent.filter((s) => s.due_on < now).length, value: add(sent.filter((s) => s.due_on < now).map((s) => ({ amount: s.total }))) },
      forecast: [30, 60, 90].map((days) => {
        const until = addDays(now, days);
        const invoices = add(sent.filter((s) => s.due_on <= until).map((s) => ({ amount: s.total })));
        const pipeline = round2(deals.filter((d) => d.expected_close! <= until).reduce((s, d) => s + Number(d.value) * CHANCE[d.stage], 0));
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
    const { count } = await this.db.finance_invoices.updateMany({ where: { id, status: invoice.status }, data: { status, paid_on: status === "paid" ? today() : null } });
    if (!count) throw new ApiError(409, "Someone else changed this invoice. Refresh the page.");
    await this.events.record(me.org.id, me.user.id, `invoice_${status}`, "invoices", id, `#${invoice.number}`);
    return this.records.get("invoices", id, me);
  }

  @Get("bank")
  async bank(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [rows, invoices, expenses] = await Promise.all([
      this.db.bank_transactions.findMany({ where: own, orderBy: [{ booked_on: "desc" }, { created_at: "desc" }], take: 300 }),
      this.db.finance_invoices.findMany({ where: { ...own, status: "sent" }, select: { id: true, number: true, customer_name: true, total: true, due_on: true } }),
      this.db.finance_expenses.findMany({ where: { ...own, spent_on: { gte: addDays(today(), -400) } }, select: { id: true, category: true, vendor: true, amount: true, spent_on: true } }),
    ]);
    const used = new Set((await this.db.bank_transactions.findMany({ where: { ...own, expense_id: { not: null } }, select: { expense_id: true } })).map((r) => r.expense_id));
    return {
      lines: rows.map((row) => {
        if (row.invoice_id || row.expense_id) return { ...row, suggestion: null };
        const value = Number(row.amount);
        const invoice = value > 0 ? invoices.filter((i) => Number(i.total) === value).sort((a, b) => near(a.due_on, row.booked_on) - near(b.due_on, row.booked_on))[0] : undefined;
        const expense = value < 0 ? expenses.filter((e) => !used.has(e.id) && Number(e.amount) === -value && near(e.spent_on, row.booked_on) <= 10 * DAY).sort((a, b) => near(a.spent_on, row.booked_on) - near(b.spent_on, row.booked_on))[0] : undefined;
        const suggestion = invoice ? { invoice_id: invoice.id, label: `#${invoice.number} ${invoice.customer_name}` } : expense ? { expense_id: expense.id, label: [expense.category, expense.vendor, isoDay(expense.spent_on)].filter(Boolean).join(" · ") } : null;
        return { ...row, suggestion };
      }),
      open_invoices: invoices.map((i) => pick(i, ["id", "number", "customer_name", "total"])),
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
        if (Number(invoice.total) !== Number(line.amount)) throw new ApiError(422, "The amounts are not the same.");
        const { count } = await tx.finance_invoices.updateMany({ where: { id: invoice.id, status: "sent" }, data: { status: "paid", paid_on: line.booked_on } });
        if (!count) throw new ApiError(422, "Only a sent invoice can be matched.");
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
    await this.events.record(me.org.id, me.user.id, "bank_matched", "bank", id, value.description);
    return value;
  }

  @Post("bank/:id/unmatch")
  @HttpCode(200)
  async unmatch(@Param("id") id: string, @Me() me: Actor) {
    const own = { organization_id: me.org.id };
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bank_transactions WHERE id = ${id} FOR UPDATE`;
      const line = found(await tx.bank_transactions.findFirst({ where: { ...own, id } }));
      if (line.invoice_id) await tx.finance_invoices.updateMany({ where: { ...own, id: line.invoice_id, status: "paid" }, data: { status: "sent", paid_on: null } });
      return tx.bank_transactions.update({ where: { id }, data: { invoice_id: null, expense_id: null } });
    });
  }
}

const near = (a: Date, b: Date): number => Math.abs(a.getTime() - b.getTime());

/** "1,250.50", "(300)" and "-300" */
function money(value: string | undefined): number | null {
  const v = (value ?? "").replace(/[^\d.,()-]/g, "").replace(/,/g, "");
  if (!/\d/.test(v)) return null;
  const n = Number(v.replace(/[()]/g, ""));
  return Number.isFinite(n) ? round2(v.startsWith("(") ? -Math.abs(n) : n) : null;
}
