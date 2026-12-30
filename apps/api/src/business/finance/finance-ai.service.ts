import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { aiError, type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { costOf } from "../../shared/totals";
import { refuse } from "../actions/registry";
import { WorkspacePrompts } from "../onboarding/prompts.service";
import { FACTS, isoDay, LANGUAGE, settingsOf, todayAt } from "../support";
import type { Asker } from "../warehouse/warehouse-ai.service";
import { anomalies, forecast, kpis, revenue } from "./reports";
import { daysLate, leftOf } from "./state";

/** An answer of the AI is read kindly: a field of the wrong kind is empty, and never breaks the rest. */
const said = z.string().catch("");
const list = z.array(z.coerce.string()).catch([]);
const number = z.coerce.number().catch(0).transform((n) => (Number.isFinite(n) ? Math.min(1e9, Math.max(0, n)) : 0));
const ANALYSIS = z.object({ insights: list, recommendations: list, revenue_forecast: said, kpis: z.record(z.string(), z.union([z.string(), z.number()])).catch({}) });
const DRAFT = z.object({
  invoice_text: said, smart_notes: said,
  line_items: z.array(z.unknown()).catch([]).transform((all) => all.slice(0, 100).flatMap((l) => {
    const read = z.object({ description: z.string().min(1).max(500), quantity: number, unit_price: number }).safeParse(l);
    return read.success && read.data.quantity > 0 ? [read.data] : [];
  })),
});

/** Finance in words. Every figure comes from the books, and the AI only talks about it. */
@Injectable()
export class FinanceAi {
  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts) {}

  private meta = (by: Asker, skill: string): AiCallMeta => ({ organizationId: by.organizationId, userId: by.userId, fn: "ai-finance", module: "finance", skill });

  private async system(by: Asker, task: string): Promise<string> {
    const language = by.language ?? (await settingsOf(this.db, by.organizationId)).language;
    return [await this.prompts.systemFor("finance", by.organizationId), task, FACTS, language && `Write in ${LANGUAGE[language]}.`].filter(Boolean).join("\n\n");
  }

  private async books(org: string, period = "month") {
    const today = await todayAt(this.db, org);
    const [numbers, income, ahead, odd, late] = await Promise.all([
      kpis(this.db, org), revenue(this.db, org, { period }), forecast(this.db, org, 90), anomalies(this.db, org, 30),
      this.db.finance_invoices.findMany({ where: { organization_id: org, status: "sent", due_on: { lt: today } }, orderBy: { due_on: "asc" }, take: 10 }),
    ]);
    const { by_client, from, to, ...totals } = income;
    return {
      today: isoDay(today), period: { name: period, from: isoDay(from), to: isoDay(to) }, totals, best_customers: by_client.slice(0, 5).map(({ name, amount }) => ({ name, amount })), kpis: numbers, forecast: ahead,
      late: late.map((i) => ({ number: i.number, customer: i.customer_name, left: leftOf(i), currency: i.currency, days: daysLate(i.due_on, today) })), odd: odd.slice(0, 10).map(({ type, number, detail }) => ({ type, number, detail })),
    };
  }

  async analyse(by: Asker) {
    const meta = this.meta(by, "analyze_finances");
    const answer = await this.ai.json(
      meta, await this.system(by, 'You analyse the money of this business from its books. Return ONLY JSON: {"insights":["..."],"recommendations":["..."],"revenue_forecast":"short text","kpis":{}}'),
      JSON.stringify(await this.books(by.organizationId)), ANALYSIS, { temperature: 0.5, maxTokens: 1200 },
    );
    return { ...(answer ?? { insights: [], recommendations: [], revenue_forecast: "", kpis: {} }), ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }

  /** A draft to look at. Nothing is saved, and the sum is ours. */
  async draft(by: Asker, brief: string | null | undefined, customer: string | null | undefined) {
    if (!brief?.trim()) throw refuse("VALIDATION", "Describe what to bill.", { errors: { items: ["Describe what to bill."] } });
    const meta = this.meta(by, "generate_invoice");
    const answer = await this.ai.json(
      meta, await this.system(by, 'Draft an invoice from the brief. A price that is not in the brief is 0. Return ONLY JSON: {"invoice_text":"...","line_items":[{"description":"","quantity":1,"unit_price":0}],"smart_notes":"..."}'),
      `Brief: ${brief.trim()}\nCustomer: ${customer?.trim() ?? ""}`, DRAFT, { temperature: 0.5, maxTokens: 1200 },
    );
    const lines = answer?.line_items ?? [];
    return { invoice_text: answer?.invoice_text ?? "", total_amount: costOf(lines, {}).total, line_items: lines, smart_notes: answer?.smart_notes ?? "", ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }

  async summary(by: Asker, period: "month" | "quarter" | "year") {
    const meta = this.meta(by, "generate_summary");
    const books = await this.books(by.organizationId, period);
    const text = await this.ai.text(meta, await this.system(by, `Write a concise summary of the finances of this ${period}, with recommendations. Plain text, no headings.`), JSON.stringify(books));
    return { summary: text ?? "", recommendations: [], key_metrics: { ...books.totals, ...books.kpis }, date_range: { from: books.period.from, to: books.period.to }, ai_failure: text === null, ai_error: aiError(meta, text === null) };
  }
}
