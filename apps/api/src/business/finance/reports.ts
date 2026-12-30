import type { Db } from "../../common/db";
import { addDays, DAY, round2, settingsOf, todayAt } from "../support";
import { daysLate, leftOf } from "./state";

const sum = (rows: { amount: unknown }[]): number => round2(rows.reduce((s, r) => s + Number(r.amount), 0));
const EVERY: Record<string, number> = { week: 52 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 };

export interface Period { period?: string | null; year?: number | null; month?: number | null; from?: Date | null; to?: Date | null }
/** First and last day, both counted. */
function days(today: Date, { period, year, month, from, to }: Period): [Date, Date] {
  if (from && to) return [from, to];
  const y = year ?? today.getUTCFullYear();
  const span = (first: number, months: number): [Date, Date] => [new Date(Date.UTC(y, first, 1)), new Date(Date.UTC(y, first + months, 0))];
  if (period === "year") return span(0, 12);
  if (period === "quarter") return span(Math.floor(today.getUTCMonth() / 3) * 3, 3);
  return span((month ?? today.getUTCMonth() + 1) - 1, 1);
}

/** What came in, from invoices and from orders that were paid without one. Every payment is one row, so nothing is counted twice. */
export async function revenue(db: Db, organization_id: string, asked: Period) {
  const { currency } = await settingsOf(db, organization_id);
  const [gte, lte] = days(await todayAt(db, organization_id), asked);
  const own = { organization_id, currency };
  const [payments, credits, invoice_count] = await Promise.all([
    db.finance_payments.findMany({ where: { ...own, paid_on: { gte, lte } }, select: { amount: true, invoice_id: true, order_id: true } }),
    db.finance_credit_notes.findMany({ where: { ...own, issued_on: { gte, lte } }, select: { amount: true } }),
    db.finance_invoices.count({ where: { ...own, issued_on: { gte, lte }, status: { not: "void" } } }),
  ]);
  const ids = (key: "invoice_id" | "order_id") => [...new Set(payments.flatMap((p) => p[key] ?? []))];
  const [invoices, orders] = await Promise.all([
    db.finance_invoices.findMany({ where: { organization_id, id: { in: ids("invoice_id") } }, select: { id: true, contact_id: true, customer_name: true } }),
    db.orders.findMany({ where: { organization_id, id: { in: ids("order_id") } }, select: { id: true, contact_id: true, customer_name: true } }),
  ]);
  const clients = new Map<string, { customer_id: string | null; name: string; amount: number }>();
  for (const p of payments) {
    const from = p.invoice_id ? invoices.find((i) => i.id === p.invoice_id) : orders.find((o) => o.id === p.order_id);
    if (!from) continue;
    const key = from.contact_id ?? `name:${from.customer_name}`;
    const row = clients.get(key) ?? { customer_id: from.contact_id, name: from.customer_name ?? "—", amount: 0 };
    clients.set(key, { ...row, amount: round2(row.amount + Number(p.amount)) });
  }
  const [total_income, refunded] = [sum(payments), sum(credits)];
  return { currency, from: gte, to: lte, total_income, refunded, net_income: round2(total_income - refunded), invoice_count, by_client: [...clients.values()].sort((a, b) => b.amount - a.amount).slice(0, 50) };
}

export async function kpis(db: Db, organization_id: string) {
  const { currency } = await settingsOf(db, organization_id);
  const today = await todayAt(db, organization_id);
  const own = { organization_id, currency };
  const [open, paid, settled, repeating] = await Promise.all([
    db.finance_invoices.findMany({ where: { ...own, status: "sent" }, select: { total: true, paid_amount: true, due_on: true } }),
    db.finance_invoices.aggregate({ where: { ...own, status: "paid" }, _sum: { total: true } }),
    db.finance_invoices.findMany({ where: { ...own, status: "paid", paid_on: { not: null } }, orderBy: { paid_on: "desc" }, take: 200, select: { issued_on: true, paid_on: true } }),
    db.finance_recurring.findMany({ where: { organization_id, kind: "invoice", active: true }, select: { amount: true, every: true } }),
  ]);
  const aging = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };
  let outstanding = 0;
  for (const i of open) {
    const late = daysLate(i.due_on, today);
    const age = late <= 30 ? "d0_30" : late <= 60 ? "d31_60" : late <= 90 ? "d61_90" : "d90_plus";
    aging[age] = round2(aging[age] + leftOf(i));
    outstanding = round2(outstanding + leftOf(i));
  }
  const collected = Number(paid._sum.total ?? 0);
  const waited = settled.map((i) => Math.max(0, (i.paid_on!.getTime() - i.issued_on.getTime()) / DAY));
  return {
    currency, dso_days: waited.length ? Math.round((waited.reduce((a, b) => a + b, 0) / waited.length) * 10) / 10 : 0, aging, outstanding, collection_rate: collected + outstanding > 0 ? Math.round((collected / (collected + outstanding)) * 10_000) / 10_000 : 0,
    mrr: round2(repeating.reduce((s, r) => s + Number(r.amount) * (EVERY[r.every] ?? 1), 0)),
  };
}

export async function forecast(db: Db, organization_id: string, horizon: number) {
  const { currency } = await settingsOf(db, organization_id);
  const today = await todayAt(db, organization_id);
  const [open, spent] = await Promise.all([
    db.finance_invoices.findMany({ where: { organization_id, currency, status: "sent" }, select: { total: true, paid_amount: true, due_on: true } }),
    db.finance_expenses.findMany({ where: { organization_id, spent_on: { gte: addDays(today, -90), lte: today } }, select: { amount: true } }),
  ]);
  const all = round2(open.reduce((s, i) => s + leftOf(i), 0));
  const daily = sum(spent) / 90;
  const marks = [...new Set([30, 60, 90].filter((d) => d < horizon).concat(horizon))];
  return {
    currency, outstanding: all, scenarios: { best: round2(all * 0.9), likely: round2(all * 0.7), worst: round2(all * 0.4) }, runway_days: horizon,
    projected_balance: marks.map((d) => {
      const inflow = round2(open.filter((i) => i.due_on <= addDays(today, d)).reduce((s, i) => s + leftOf(i), 0) * 0.7);
      const outflow = round2(daily * d);
      return { days: d, inflow, outflow, net: round2(inflow - outflow) };
    }),
  };
}

/** Odd numbers worth a second look. Nothing is changed or blocked because of them. */
export async function anomalies(db: Db, organization_id: string, window: number) {
  const rows = await db.finance_invoices.findMany({ where: { organization_id, status: { not: "void" }, created_at: { gte: addDays(new Date(), -window) } }, orderBy: [{ created_at: "asc" }, { number: "asc" }], select: { id: true, number: true, total: true, currency: true, contact_id: true, customer_name: true }, take: 5000 });
  const seen = new Map<string, number>();
  return rows.flatMap((i) => {
    const same = rows.filter((r) => r.currency === i.currency);
    const average = same.reduce((s, r) => s + Number(r.total), 0) / same.length;
    const total = Number(i.total);
    const key = `${i.contact_id ?? i.customer_name}:${i.currency}:${total.toFixed(2)}`;
    const twin = seen.get(key);
    seen.set(key, i.number);
    return [
      ...(average > 0 && total > 3 * average ? [{ type: "unusual_amount", ref: i.id, number: i.number, severity: "medium", detail: `total ${total} exceeds 3x average` }] : []),
      ...(twin ? [{ type: "duplicate", ref: i.id, number: i.number, severity: "low", detail: `same customer and total as #${twin}`, twin }] : []),
    ];
  });
}

/** All money that moved, newest first: in, out, and given back. */
export async function ledger(db: Db, organization_id: string, take = 200) {
  const newest = { where: { organization_id }, take };
  const [payments, expenses, credits, { currency }] = await Promise.all([
    db.finance_payments.findMany({ ...newest, orderBy: [{ paid_on: "desc" }, { created_at: "desc" }] }), db.finance_expenses.findMany({ ...newest, orderBy: [{ spent_on: "desc" }, { created_at: "desc" }] }),
    db.finance_credit_notes.findMany({ ...newest, orderBy: [{ issued_on: "desc" }, { created_at: "desc" }] }), settingsOf(db, organization_id),
  ]);
  const [invoices, orders] = await Promise.all([
    db.finance_invoices.findMany({ where: { organization_id, id: { in: [...payments, ...credits].flatMap((p) => p.invoice_id ?? []) } }, select: { id: true, number: true, customer_name: true } }),
    db.orders.findMany({ where: { organization_id, id: { in: payments.flatMap((p) => p.order_id ?? []) } }, select: { id: true, order_number: true, customer_name: true } }),
  ]);
  const of = (invoice?: string | null, order?: string | null) => {
    const i = invoices.find((x) => x.id === invoice);
    const o = orders.find((x) => x.id === order);
    return { invoice_id: i?.id ?? null, reference: i ? `#${i.number}` : (o?.order_number ?? null), who: i?.customer_name ?? o?.customer_name ?? null };
  };
  return [
    ...payments.map((p) => ({ id: p.id, type: "income", category: p.invoice_id ? "Invoice" : "Order", amount: Number(p.amount), currency: p.currency, on: p.paid_on, at: p.created_at, ...of(p.invoice_id, p.order_id) })),
    ...expenses.map((e) => ({ id: e.id, type: "expense", category: e.category, amount: Number(e.amount), currency, on: e.spent_on, at: e.created_at, invoice_id: null, reference: null, who: e.vendor })),
    ...credits.map((c) => ({ id: c.id, type: "credit_note", category: "Credit note", amount: Number(c.amount), currency: c.currency, on: c.issued_on, at: c.created_at, ...of(c.invoice_id) })),
  ].sort((a, b) => b.on.getTime() - a.on.getTime() || b.at.getTime() - a.at.getTime()).slice(0, take);
}
