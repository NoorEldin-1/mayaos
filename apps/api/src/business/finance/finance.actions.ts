import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { Db } from "../../common/db";
import { costOf } from "../../shared/totals";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { flag, id } from "../catalog/core";
import { regionRate } from "../resources";
import { settingsOf } from "../support";
import type { Asker } from "../warehouse/warehouse-ai.service";
import { CHANNELS, InvoiceDelivery, TONES } from "./delivery.service";
import { amount, day, INSTALLMENTS, words } from "./fields";
import { FinanceAi } from "./finance-ai.service";
import { checkedLines, FinanceService } from "./finance.service";
import { OverdueService } from "./overdue.service";
import { anomalies, forecast, kpis, revenue } from "./reports";

const channels = z.array(z.enum(CHANNELS)).max(6).nullish();
const items = z.unknown().optional();
const date = z.string().max(40).nullish();
/** The words of the reference on the left, the columns on the right. The record itself checks the values. */
const BILL = {
  customer_id: id.nullish(), customer_name: words(255), items, tax_rate: z.coerce.number().nullish(), region: words(60), tax_inclusive: flag, discount_type: words(20), discount_value: z.coerce.number().nullish(), currency: words(3), reference_number: words(100), payment_terms: words(100),
  invoice_date: date, due_date: date, notes: words(5000),
};
type Bill = z.output<z.ZodObject<typeof BILL>>;
/** Nothing said is nothing changed, and a date can only be changed, never emptied. */
const columns = ({ customer_id: contact_id, invoice_date, due_date, ...rest }: Bill, keepNull: boolean): Record<string, unknown> => Object.fromEntries(
  Object.entries({ contact_id, ...rest, issued_on: invoice_date ?? undefined, due_on: due_date ?? undefined }).filter(([, v]) => v !== undefined && (keepNull || v !== null)),
);
const asker = (ctx: ActionContext, language?: string | null): Asker => ({ organizationId: ctx.organizationId, userId: ctx.me?.user.id ?? null, language });
const language = z.enum(["ar", "en"]).nullish().catch(null);
const window = z.coerce.number().int().min(1).max(365).nullish();

@Injectable()
export class FinanceActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly db: Db, private readonly work: FinanceService, private readonly delivery: InvoiceDelivery, private readonly overdue: OverdueService, private readonly ai: FinanceAi) {}

  private async tax(org: string, input: Pick<Bill, "items" | "region" | "tax_inclusive" | "discount_type" | "discount_value" | "tax_rate">) {
    const lines = checkedLines(input.items);
    const tax_rate = input.region ? await regionRate(this.db, org, input.region) : Math.min(100, Math.max(0, input.tax_rate ?? Number((await settingsOf(this.db, org)).tax_rate)));
    return costOf(lines, { ...input, tax_rate });
  }

  onModuleInit(): void {
    const base = { engine: "Finance", module: "finance", role: "ADMIN" } as const;
    const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
    const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
    const { db, work, ai } = this;
    const about = { invoice_id: id.nullish() };
    this.registry.register([
      defineAction({ ...write, name: "create_invoice", input: z.object({ ...BILL, deal_id: id.nullish(), auto_send: flag, send_channels: channels, skip_credit_check: flag }), run: (ctx, { deal_id, auto_send, send_channels, skip_credit_check, ...bill }) => work.create(ctx, { ...columns(bill, false), deal_id, auto_send, send_channels, skip_credit_check }) }),
      defineAction({ ...write, name: "update_invoice", input: z.object({ ...BILL, ...about, skip_credit_check: flag }), run: (ctx, { invoice_id, skip_credit_check, ...bill }) => work.update(ctx, invoice_id, { ...columns(bill, true), skip_credit_check }) }),
      defineAction({ ...read, name: "get_invoice_detail", input: z.object(about), run: (ctx, input) => work.detail(ctx.organizationId, input.invoice_id) }),
      defineAction({ ...write, name: "create_quick_invoice", input: z.object({ customer_name: words(255), total: amount, status: words(20), due_date: day }), run: (ctx, input) => work.quick(ctx, input) }),
      defineAction({ ...write, name: "send_invoice", input: z.object({ ...about, channels }), run: async (ctx, input) => {
        if (!input.invoice_id) throw refuse("invoice_not_found", "Invoice not found.");
        return this.delivery.send(ctx.organizationId, input.invoice_id, { channels: input.channels, byPerson: ctx.via === "http" });
      } }),
      defineAction({
        ...write, name: "record_payment",
        input: z.object({ ...about, amount, payment_method: words(40), payment_date: day, reference: words(255), notes: words(500), plan_id: id.nullish(), allow_overpayment: flag }), run: (ctx, input) => work.pay(ctx, input),
      }),
      defineAction({ ...write, name: "cancel_invoice", input: z.object({ ...about, reason: words(500) }), run: (ctx, input) => work.cancel(ctx, input.invoice_id) }),
      defineAction({
        ...write, via: [...write.via, "job"], name: "mark_overdue", input: z.object({ as_of: day }),
        run: async (ctx, input) => {
          const invoices = await this.overdue.sweep(ctx.organizationId, input.as_of);
          return { marked: invoices.length, invoices };
        },
      }),
      defineAction({ ...write, name: "reconcile_payment", input: z.object({ amount, reference: words(255), gateway: words(40), customer_id: id.nullish(), auto_apply_threshold: z.coerce.number().min(0).max(1).nullish() }), run: (ctx, input) => work.reconcile(ctx, input) }),
      defineAction({ ...write, name: "create_payment_plan", input: z.object({ ...about, ...INSTALLMENTS }), run: (ctx, input) => work.plan(ctx, input) }),
      defineAction({
        ...write, name: "create_recurring_invoice",
        input: z.object({ customer_id: id.nullish(), customer_name: words(255), title: words(255), items, interval: words(20), start_date: day, end_date: day, auto_send: flag, region: words(60), tax_rate: z.coerce.number().min(0).max(100).nullish(), notes: words(5000) }), run: (ctx, input) => work.repeat(ctx, input),
      }),
      defineAction({ ...write, risk: "critical", name: "issue_credit_note", input: z.object({ ...about, amount, reason: words(500), refund_method: words(40), notes: words(2000) }), run: (ctx, input) => work.creditNote(ctx, input) }),
      defineAction({ ...write, name: "record_expense", input: z.object({ amount, category: words(100), vendor: words(255), payment_method: words(40), attachment_url: z.url("The link is not valid.").max(2048).startsWith("http", "The link is not valid.").nullish(), recurring: flag, date: day, notes: words(2000) }), run: (ctx, input) => work.expense(ctx, input) }),
      defineAction({ ...write, name: "send_reminder", input: z.object({ ...about, channels, tone: z.enum(TONES).nullish(), force: flag }), run: async (ctx, input) => {
        if (!input.invoice_id) throw refuse("invoice_not_found", "Invoice not found.");
        return this.delivery.remind(ctx.organizationId, input.invoice_id, { channels: input.channels, tone: input.tone, force: input.force, byPerson: ctx.via === "http", userId: ctx.me?.user.id });
      } }),
      defineAction({ ...write, name: "escalate_to_ops", input: z.object({ ...about, notes: words(1500) }), run: (ctx, input) => work.escalate(ctx, input.invoice_id, input.notes) }),
      defineAction({ ...read, name: "ai_collection_suggestions", input: z.object({}), run: (ctx) => work.suggestions(ctx.organizationId) }),
      defineAction({ ...read, name: "apply_tax_rules", input: z.object(BILL), run: (ctx, input) => this.tax(ctx.organizationId, input) }),
      defineAction({ ...read, name: "check_credit_limit", input: z.object({ customer_id: id.nullish(), amount, override: flag }), run: (ctx, input) => work.creditCheck(ctx, input) }),
      defineAction({ ...read, name: "detect_finance_anomaly", input: z.object({ window_days: window }), run: async (ctx, input) => ({ anomalies: await anomalies(db, ctx.organizationId, input.window_days ?? 30) }) }),
      defineAction({
        ...read, name: "get_revenue_report", input: z.object({ period: words(20), year: z.coerce.number().int().min(2000).max(2199).nullish(), month: z.coerce.number().int().min(1).max(12).nullish(), date_range: z.object({ from: day, to: day }).nullish() }),
        run: (ctx, { date_range, ...input }) => revenue(db, ctx.organizationId, { ...input, ...date_range }),
      }),
      defineAction({ ...read, name: "get_financial_kpis", input: z.object({}), run: (ctx) => kpis(db, ctx.organizationId) }),
      defineAction({ ...read, name: "forecast_cashflow", input: z.object({ horizon_days: window }), run: (ctx, input) => forecast(db, ctx.organizationId, input.horizon_days ?? 30) }),
      defineAction({ ...read, name: "analyze_finances", input: z.object({ language }), run: (ctx, input) => ai.analyse(asker(ctx, input.language)) }),
      defineAction({ ...read, name: "generate_invoice", input: z.object({ items: words(5000), customer_name: words(255), language }), run: (ctx, input) => ai.draft(asker(ctx, input.language), input.items, input.customer_name) }),
      defineAction({ ...read, name: "generate_summary", input: z.object({ report_type: words(20), language }), run: (ctx, input) => ai.summary(asker(ctx, input.language), input.report_type === "yearly" ? "year" : input.report_type === "quarterly" ? "quarter" : "month") }),
    ]);
  }
}
