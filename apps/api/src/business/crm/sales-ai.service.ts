import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { aiError, type AiCallMeta, AiSpine } from "../../ai/spine.service";
import type { AiOptions } from "../../ai/providers";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { refuse } from "../actions/registry";
import { WorkspacePrompts } from "../onboarding/prompts.service";
import { FACTS, LANGUAGE, round2, settingsOf } from "../support";
import { PIPELINE } from "./deal-rules";
import { LeadsService } from "./leads.service";

const FRESH_MS = 24 * 3_600_000;
export const OUTREACH_CHANNELS = ["email", "whatsapp", "sms"] as const;
export const OUTREACH_TYPES = ["initial", "follow_up", "pitch"] as const;
const HINT = { email: "an email with a subject line", whatsapp: "a short WhatsApp message (no subject, conversational)", sms: "a very short SMS (no subject, under 160 characters)" };
/** An answer of the AI is read kindly: a field of the wrong kind is empty, and never breaks the rest. */
const said = z.string().catch("");
const list = z.array(z.coerce.string()).catch([]);
const between = (low: number, high: number, otherwise: number) => z.coerce.number().catch(otherwise).transform((n) => Math.min(high, Math.max(low, Number.isFinite(n) ? n : otherwise)));

export interface Asker {
  organizationId: string;
  userId: string | null;
  language?: string | null;
}

/** What the AI does for a salesperson. When it fails, every answer says so and the screen goes on without it. */
@Injectable()
export class SalesAiService {
  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly leads: LeadsService) {}

  meta = (by: Asker, skill: string): AiCallMeta => ({ organizationId: by.organizationId, userId: by.userId, fn: "ai-sales", module: "sales", skill });

  async json<T>(by: Asker, meta: AiCallMeta, task: string, data: string, schema: z.ZodType<T>, options?: AiOptions): Promise<T | null> {
    return this.ai.json(meta, await this.system(by, task), data, schema, options);
  }
  private async system(by: Asker, task: string): Promise<string> {
    return [await this.prompts.systemFor("sales", by.organizationId), task, FACTS, by.language && `Write in ${LANGUAGE[by.language]}.`].filter(Boolean).join("\n\n");
  }

  /** From 0 to 100. A score younger than a day is given again for free. */
  async qualify(by: Asker, input: { lead_id?: string | null; name?: string | null; company?: string | null; source?: string | null; industry?: string | null; notes?: string | null; force_rescore?: boolean | null }) {
    const lead = input.lead_id ? await this.leads.one(by.organizationId, input.lead_id) : null;
    if (lead && !input.force_rescore && lead.last_scored_at && Date.now() - lead.last_scored_at.getTime() < FRESH_MS)
      return { score: lead.last_score, classification: lead.last_classification, reasoning: lead.last_reasoning, next_steps: [], cached: true, lead_id: lead.id, score_history_id: null, ai_failure: false, ai_error: null };
    const about = (key: "name" | "company" | "source" | "industry" | "notes") => input[key] ?? lead?.[key] ?? "";
    if (!about("name")) throw refuse("VALIDATION", "Lead name is required.");
    const meta = this.meta(by, "qualify_lead");
    const answer = await this.json(by, meta, 'Score this sales lead from 0 to 100 and qualify it. A referral, a specific need, urgency and a company raise the score. Return ONLY JSON: {"score":0,"reasoning":"short","next_steps":["..."]}', `Name: ${about("name")}\nSource: ${about("source") || "manual"}\nCompany: ${about("company")}\nIndustry: ${about("industry")}\nNotes: ${about("notes")}`, z.object({ score: between(0, 100, 0).transform(Math.trunc), reasoning: said, next_steps: list }));
    const score = answer?.score ?? 50;
    const classification = score >= 70 ? "hot" : score >= 40 ? "warm" : "cold";
    const reasoning = cut(answer ? answer.reasoning : "scored with fallback", 2000);
    let history: string | null = null;
    if (lead) {
      await this.db.crm_contacts.update({ where: { id: lead.id }, data: { score, classification, last_score: score, last_classification: classification, last_reasoning: reasoning, last_scored_at: new Date() } });
      history = (await this.db.crm_lead_scores.create({ data: { organization_id: by.organizationId, contact_id: lead.id, score, classification, reasoning } })).id;
      await this.leads.log(by.organizationId, lead.id, by.userId, "qualified", `AI scored ${score}/100 (${classification})`);
    }
    return { score, classification, reasoning, next_steps: answer?.next_steps ?? [], cached: false, lead_id: lead?.id ?? null, score_history_id: history, ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }

  /** A first message, a follow-up or a pitch. Written for a lead, it is kept with them. */
  async message(by: Asker, input: { lead_id?: string | null; type?: string | null; channel?: string | null; customer_name?: string | null; product?: string | null; context?: string | null }) {
    const type = OUTREACH_TYPES.find((t) => t === input.type) ?? "initial";
    const channel = OUTREACH_CHANNELS.find((c) => c === input.channel) ?? "email";
    const lead = input.lead_id ? await this.leads.one(by.organizationId, input.lead_id) : null;
    const meta = this.meta(by, "generate_message");
    const answer = await this.json(by, meta, `Write one sales outreach message (${type.replace("_", " ")}) as ${HINT[channel]}. Return ONLY JSON: {"subject":"...","message":"..."}`, `Customer: ${input.customer_name ?? lead?.name ?? ""} Product: ${input.product ?? lead?.company ?? ""} Context: ${input.context ?? lead?.notes ?? ""}`, z.object({ subject: said, message: said }));
    const [subject, message] = [cut(answer?.subject ?? "", 255), cut(answer?.message ?? "", 5000)];
    let outreach: string | null = null;
    if (lead && message) {
      outreach = (await this.db.crm_outreach.create({ data: { organization_id: by.organizationId, contact_id: lead.id, user_id: by.userId, channel, type, subject: subject || null, body: message } })).id;
      await this.leads.log(by.organizationId, lead.id, by.userId, "message_generated", `${channel[0].toUpperCase()}${channel.slice(1)} ${type.replace("_", " ")} message drafted`);
    }
    return { subject, message, channel, type, outreach_id: outreach, ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }

  async reply(by: Asker, input: { tone?: string | null; message_text: string }) {
    const { text, ...rest } = await this.text(by, "suggest_reply", `Draft a ${input.tone || "professional"} reply to the message of the customer. Plain text only.`, input.message_text);
    return { reply: text, ...rest };
  }

  /** The short note that tells the AI what a proposal must say. A person reads and changes it first. */
  async context(by: Asker, input: { customer_name?: string | null; product?: string | null; offer?: string | null }) {
    const { text, ...rest } = await this.text(by, "suggest_proposal_context", "Write a note of one or two sentences for the team, to guide the drafting of a sales proposal: what matters to this customer, what they may object to, and what to stress. Plain text only, no introduction.", `Customer: ${input.customer_name ?? ""} Products and services: ${input.product ?? ""} Offer: ${input.offer ?? ""}`);
    return { context: text, ...rest };
  }
  private async text(by: Asker, skill: string, task: string, data: string) {
    const meta = this.meta(by, skill);
    const text = await this.ai.text(meta, await this.system(by, task), data, { temperature: 0.5 });
    return { text: text ?? "", ai_failure: text === null, ai_error: aiError(meta, text === null) };
  }

  /** How likely it is to win a deal. The notes of the team are never touched: the AI has a place of its own. */
  async scoreDeal(by: Asker, id: string) {
    const deal = await this.db.crm_deals.findFirst({ where: { id, organization_id: by.organizationId } });
    if (!deal) throw refuse("deal_not_found", "Deal not found.");
    // A sale already made has no chance of winning, and a number here would reach the forecast.
    if (deal.origin === "order") throw refuse("DEAL_IN_USE", "This deal belongs to an order, so there is nothing to predict.");
    const meta = this.meta(by, "auto_score_deal");
    const answer = await this.json(
      by, meta, 'Score how likely it is to win this deal, from 0 to 1. Return ONLY JSON: {"win_probability":0.0,"confidence":0.0,"recommended_action":"...","risk_factors":["..."],"score_breakdown":[{"factor":"","weight":0}],"reasoning":"..."}',
      `Stage: ${deal.stage}\nValue: ${Number(deal.value)}\nProduct: ${deal.title}\nNeeds: ${deal.needs ?? ""}\nExpected close: ${deal.expected_close?.toISOString().slice(0, 10) ?? ""}`,
      z.object({ win_probability: between(0, 1, 0.5), confidence: between(0, 1, 0), recommended_action: said, risk_factors: list, score_breakdown: z.array(z.object({ factor: said, weight: z.coerce.number().catch(0) })).catch([]), reasoning: said }),
      { temperature: 0.2, maxTokens: 2000 },
    );
    const win = Math.round((answer?.win_probability ?? 0.5) * 1000) / 1000;
    const { recommended_action = "", risk_factors = [], score_breakdown = [], reasoning = "" } = answer ?? {};
    const history = await this.db.$transaction(async (tx) => {
      await tx.crm_deals.update({ where: { id }, data: { probability: win, ai_notes: { at: new Date().toISOString(), text: recommended_action, risk_factors } } });
      return tx.crm_deal_scores.create({ data: { organization_id: by.organizationId, deal_id: id, win_probability: win, confidence: answer?.confidence ?? null, risk_factors, score_breakdown, reasoning: reasoning || null, model: meta.model } });
    });
    return { deal_id: id, win_probability: win, confidence: answer?.confidence ?? 0, recommended_action, risk_factors, score_breakdown, reasoning, model_version: meta.model ?? null, scored_at: history.created_at, score_history_id: history.id, ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }

  async insights(by: Asker, money: boolean, dateRange: string | null) {
    const own = { organization_id: by.organizationId };
    const deals = { ...own, ...PIPELINE };
    const leads = { ...own, lead_status: { not: null } };
    const { currency } = await settingsOf(this.db, by.organizationId);
    const [total_deals, open_deals, won_deals, chance, total_leads, hot_leads, invoiced] = await Promise.all([
      this.db.crm_deals.count({ where: deals }), this.db.crm_deals.count({ where: { ...deals, stage: { notIn: ["won", "lost"] } } }), this.db.crm_deals.count({ where: { ...deals, stage: "won" } }),
      this.db.crm_deals.aggregate({ where: { ...deals, probability: { not: null } }, _avg: { probability: true } }), this.db.crm_contacts.count({ where: leads }), this.db.crm_contacts.count({ where: { ...leads, classification: "hot" } }),
      // What was invoiced is for admins, as in Finance.
      money ? this.db.finance_invoices.aggregate({ where: { ...own, currency, status: { in: ["sent", "paid"] } }, _sum: { total: true } }) : null,
    ]);
    const snapshot = { total_deals, open_deals, won_deals, avg_win_probability: Math.round(Number(chance._avg.probability ?? 0) * 1000) / 1000, total_leads, hot_leads, ...(invoiced ? { total_revenue_invoiced: round2(Number(invoiced._sum.total ?? 0)), currency } : {}) };
    const meta = this.meta(by, "generate_insights");
    const answer = await this.json(by, meta, 'Read these numbers of a sales pipeline. Return ONLY JSON: {"summary":"...","insights":["..."],"recommendations":["..."]}', JSON.stringify(snapshot), z.object({ summary: said, insights: list, recommendations: list }));
    return { summary: "", insights: [], recommendations: [], ...answer, date_range: dateRange, pipeline_snapshot: snapshot, ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }
}
