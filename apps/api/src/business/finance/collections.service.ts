import { Injectable } from "@nestjs/common";
import type { collection_cases, Prisma } from "@prisma/client";
import { z } from "zod";
import { aiError, type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ChannelSender } from "../../messaging/sender.service";
import { type ActionContext, refuse } from "../actions/registry";
import type { Tx } from "../catalog/core";
import { WorkspacePrompts } from "../onboarding/prompts.service";
import { addDays, FACTS, isoDay, LANGUAGE, parseDay, round2, settingsOf, todayAt } from "../support";
import { CLOSED, note } from "./cases";
import { money, pdfLink } from "./delivery.service";
import { alarm, FinanceService, type PlanInput } from "./finance.service";

const said = z.string().catch("");
const within = (low: number, high: number) => z.coerce.number().catch(low).transform((n) => (Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : low));
const oneOf = <T extends string>(all: readonly [T, ...T[]], otherwise: T) => z.enum(all).catch(otherwise);
export const TONES = ["friendly", "firm", "urgent", "formal", "legal_notice"] as const;
export type CaseTone = (typeof TONES)[number];
export const STRATEGIES = ["remind", "call", "payment_plan", "settlement", "dispute_hold", "legal", "write_off"] as const;
const TONE: Record<string, CaseTone> = { follow_up: "firm", overdue: "urgent", escalated: "formal", legal: "legal_notice" };
const URGENCY: Record<string, number> = { critical: 5, high: 4, medium: 3, low: 2 };
const urgency = (score: number): string => (score < 40 ? "low" : score < 70 ? "medium" : "high");
const BY_PHONE = ["whatsapp", "sms"];
const OPEN = { case_status: { notIn: CLOSED } };
const DAY_HOURS = 24 * 3_600_000;
const ACTIVE = (now = new Date()): Prisma.collection_settlementsWhereInput => ({ status: "active", OR: [{ expires_at: null }, { expires_at: { gt: now } }] });
const shut = () => refuse("case_closed", "This case is closed.");

/** Every late invoice has a case. Here people score it, remind, agree with the customer, or hand it on. */
@Injectable()
export class CollectionsService {
  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly sender: ChannelSender, private readonly finance: FinanceService) {}

  private async ask<T>(ctx: ActionContext, skill: string, task: string, data: object, schema: z.ZodType<T>): Promise<{ answer: T | null; ai_failure: boolean; ai_error: string | null }> {
    const org = ctx.organizationId;
    const { language } = await settingsOf(this.db, org);
    const meta: AiCallMeta = { organizationId: org, userId: ctx.me?.user.id ?? null, fn: "ai-collections", module: "collections", skill };
    const system = [await this.prompts.systemFor("operations", org), task, FACTS, language && `Write in ${LANGUAGE[language]}.`].filter(Boolean).join("\n\n");
    const answer = await this.ai.json(meta, system, JSON.stringify(data), schema, { temperature: 0.4, maxTokens: 1200 });
    return { answer, ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }

  private async one(org: string, id: string | null | undefined, db: Pick<Tx, "collection_cases"> = this.db): Promise<collection_cases> {
    const row = id ? await db.collection_cases.findFirst({ where: { id, organization_id: org } }) : null;
    if (!row) throw refuse("case_not_found", "This case no longer exists.");
    return row;
  }

  private async open(org: string, id: string | null | undefined): Promise<collection_cases> {
    const row = await this.one(org, id);
    if (CLOSED.includes(row.case_status)) throw shut();
    return row;
  }

  private facts = (c: collection_cases) => ({ status: c.case_status, outstanding: Number(c.outstanding_amount), days_overdue: c.days_overdue, risk: c.risk_score ?? "unknown" });
  /** The activity log writes down which case it was. */
  private async named(c: collection_cases) {
    const i = await this.db.finance_invoices.findUniqueOrThrow({ where: { id: c.invoice_id } });
    return { invoice: i, about: { id: c.id, name: `#${i.number}`, case_id: c.id } };
  }

  /** One real score a day. An answer that failed is not remembered, so the next try is a real one. */
  async score(ctx: ActionContext, id: string | null | undefined, force: boolean) {
    const row = await this.open(ctx.organizationId, id);
    const { about } = await this.named(row);
    if (!force && row.risk_score !== null && row.risk_scored_at && row.risk_scored_at.getTime() > Date.now() - DAY_HOURS) {
      return { ...about, risk_score: row.risk_score, risk_level: row.risk_level, risk_factors: row.risk_factors ?? {}, recommended_action: row.ai_analysis, predicted_days_to_pay: row.predicted_days_to_pay, urgency: urgency(row.risk_score), cached: true };
    }
    const contact = row.contact_id ? await this.db.crm_contacts.findFirst({ where: { id: row.contact_id, organization_id: ctx.organizationId }, select: { avg_days_to_pay: true } }) : null;
    const broken = await this.db.collection_promises.count({ where: { case_id: row.id, status: { in: ["broken", "partial"] } } });
    const { answer, ...ai } = await this.ask(
      ctx, "risk_score", 'Score the risk that this debtor does not pay, from 0 to 100. Return ONLY JSON: {"risk_score":0,"risk_factors":{"payment_history":"","engagement_decline":"","amount_severity":""},"recommended_action":"","predicted_days_to_pay":0}',
      { ...this.facts(row), usual_days_to_pay: contact?.avg_days_to_pay == null ? "unknown" : Number(contact.avg_days_to_pay), broken_promises: broken },
      z.object({ risk_score: z.coerce.number().transform((n) => Math.trunc(Math.min(100, Math.max(0, n)))), risk_factors: z.record(z.string(), z.coerce.string()).catch({}), recommended_action: said, predicted_days_to_pay: within(0, 3650).transform(Math.round) }),
    );
    if (!answer) return { ...about, risk_score: 50, risk_level: "medium", risk_factors: row.risk_factors ?? {}, recommended_action: null, predicted_days_to_pay: row.predicted_days_to_pay, urgency: "medium", cached: false, ...ai };
    const { risk_score, risk_factors, recommended_action, predicted_days_to_pay } = answer;
    const risk_level = risk_score < 40 ? "low" : risk_score < 70 ? "medium" : risk_score < 90 ? "high" : "critical";
    await this.db.$transaction(async (tx) => {
      await tx.collection_cases.update({ where: { id: row.id }, data: { risk_score, risk_level, risk_factors, ai_analysis: recommended_action || null, predicted_days_to_pay, risk_scored_at: new Date() } });
      if (row.contact_id) await tx.crm_contacts.updateMany({ where: { id: row.contact_id, organization_id: row.organization_id }, data: { collections_risk_score: risk_score } });
      await note(tx, row, "ai_risk_score", { risk_score, risk_level, user_id: ctx.me?.user.id });
    });
    return { ...about, risk_score, risk_level, risk_factors, recommended_action: recommended_action || null, predicted_days_to_pay, urgency: urgency(risk_score), cached: false, ...ai };
  }

  /** One message a day for a case. One that did not go out does not count as sent. */
  async remind(ctx: ActionContext, input: { case_id?: string | null; tone?: CaseTone | null; channel?: string | null; force?: boolean | null }) {
    const org = ctx.organizationId;
    const row = await this.open(org, input.case_id);
    const { invoice, about } = await this.named(row);
    const waits = (reason: string | null, idempotent = false) => ({ ...about, status: "deferred", reason, idempotent, sent: false });
    if (row.case_status === "disputed") return waits("disputed");
    const day = isoDay(await todayAt(this.db, org));
    const idempotency_key = `${row.id}:${day}`;
    if (!input.force && (await this.db.collection_logs.count({ where: { case_id: row.id, action: "reminder_sent", idempotency_key } }))) return waits("already_reminded_today", true);
    const contact = row.contact_id ? await this.db.crm_contacts.findFirst({ where: { id: row.contact_id, organization_id: org }, select: { name: true, email: true, phone: true, preferred_channel: true } }) : null;
    // A call is made by a person, so a customer who likes calls is written to by email.
    const liked = input.channel ?? contact?.preferred_channel ?? "email";
    const wanted = ["email", "whatsapp", "sms"].includes(liked) ? liked : "email";
    const channel = wanted === "email" ? await this.sender.emailChannel(org) : wanted;
    const tone = input.tone ?? TONE[row.case_status] ?? "friendly";
    const { answer, ...ai } = await this.ask(
      ctx, "generate_reminder", `Write a ${tone.replace("_", " ")} payment reminder to this customer, short and polite. Do not write a link: it is added below. Return ONLY JSON: {"subject":"...","message":"...","follow_up_days":3}`,
      { customer: contact?.name ?? invoice.customer_name, business: ctx.me?.org.name, invoice: invoice.number, currency: invoice.currency, due: isoDay(invoice.due_on), ...this.facts(row) },
      z.object({ subject: said, message: z.string().trim().min(1).max(3000), follow_up_days: within(1, 60).transform(Math.round) }),
    );
    const arabic = (await settingsOf(this.db, org)).language === "ar";
    const left = money(row.outstanding_amount, invoice.currency);
    const message = answer?.message ?? (arabic ? `تأخر سداد مبلغ ${left} من الفاتورة رقم ${invoice.number}. نرجو ترتيب السداد.` : `Your payment of ${left} for invoice ${invoice.number} is overdue. Please arrange settlement.`);
    const subject = answer?.subject || (arabic ? "تذكير بالسداد" : "Payment reminder");
    const sent = await this.sender.send(org, channel, (BY_PHONE.includes(channel) ? contact?.phone : contact?.email) ?? "", { subject, body: `${message}\n\n${pdfLink(invoice.id)}` }, { key: `collreminder:${row.id}:${day.replaceAll("-", "")}${input.force ? `:${Date.now()}` : ""}`, byPerson: ctx.via === "http" });
    if (!sent.sent) return { ...waits(sent.reason), error: sent.error };
    await this.db.$transaction(async (tx) => {
      await note(tx, row, "reminder_sent", { idempotency_key, tone, message_preview: cut(message, 150), selected_channel: channel, risk_score: row.risk_score, user_id: ctx.me?.user.id });
      await tx.collection_cases.updateMany({ where: { id: row.id, case_status: { notIn: [...CLOSED, "disputed", "legal"] } }, data: { case_status: "reminder_sent" } });
    });
    return { ...about, status: "sent", subject, message, tone, urgency_level: URGENCY[row.risk_level ?? ""] ?? 1, follow_up_days: answer?.follow_up_days ?? 3, selected_channel: channel, idempotent: false, sent: true, ...ai };
  }

  /** One offer at a time. The AI says how much to give away, and never more than was allowed. */
  async settle(ctx: ActionContext, input: { case_id?: string | null; max_discount_pct?: number | null; expires_days?: number | null }) {
    const row = await this.open(ctx.organizationId, input.case_id);
    if (row.risk_level === "low") throw refuse("not_eligible", "The risk of this case is low, so no discount is needed.");
    const offered = () => refuse("settlement_already_offered", "This case already has an open offer.");
    if (await this.db.collection_settlements.count({ where: { case_id: row.id, ...ACTIVE() } })) throw offered();
    const most = input.max_discount_pct ?? 20;
    if (most < 0 || most > 50) throw refuse("invalid_discount_pct", "The discount is between 0 and 50 percent.", { errors: { max_discount_pct: ["The discount is between 0 and 50 percent."] } });
    const outstanding = Number(row.outstanding_amount);
    if (outstanding <= 0) throw refuse("invalid_outstanding", "Nothing is left to pay on this case.");
    const { invoice, about } = await this.named(row);
    const { answer, ...ai } = await this.ask(ctx, "propose_settlement", `Suggest a discount that settles this debt, from 0 to ${most} percent. Return ONLY JSON: {"discount_pct":0,"rationale":"..."}`, { ...this.facts(row), currency: invoice.currency }, z.object({ discount_pct: z.coerce.number().catch(10), rationale: said }));
    const discount_pct = Math.round(Math.min(most, Math.max(0, answer?.discount_pct ?? 10)) * 1000) / 1000;
    const offer_amount = round2(outstanding * (1 - discount_pct / 100));
    if (offer_amount <= 0 || offer_amount >= outstanding) throw refuse("invalid_offer_amount", "The offer must be less than what is owed.");
    const expires_at = addDays(new Date(), input.expires_days ?? 7);
    const requires_approval = discount_pct > 20;
    const made = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM collection_cases WHERE id = ${row.id} FOR UPDATE`;
      if (await tx.collection_settlements.count({ where: { case_id: row.id, ...ACTIVE() } })) throw offered();
      await tx.collection_settlements.updateMany({ where: { case_id: row.id, status: "active" }, data: { status: "expired" } });
      const saved = await tx.collection_settlements.create({ data: { organization_id: row.organization_id, case_id: row.id, offer_amount, discount_pct, rationale: answer?.rationale || null, expires_at, requires_approval, created_by: ctx.me?.user.id } });
      await note(tx, row, "settlement_offered", { message_preview: `${offer_amount} (${discount_pct}%)`, user_id: ctx.me?.user.id });
      return saved;
    });
    return { ...about, settlement_id: made.id, offer_amount, discount_pct, rationale: answer?.rationale ?? "", expires: expires_at.toISOString(), requires_approval, ...ai };
  }

  async plan(ctx: ActionContext, { case_id, ...input }: PlanInput & { case_id?: string | null }) {
    const row = await this.open(ctx.organizationId, case_id);
    const made = await this.finance.plan(ctx, { ...input, invoice_id: row.invoice_id });
    await note(this.db, row, "plan_created", { message_preview: "collection plan created", user_id: ctx.me?.user.id });
    return { id: row.id, name: made.name, case_id: row.id, plan_id: made.plan_id, installments: made.installments, total: made.total };
  }

  /** Gives the case to somebody of the team, and says why it should go to them. */
  async assign(ctx: ActionContext, id: string | null | undefined, user_id: string | null | undefined) {
    const org = ctx.organizationId;
    const row = await this.open(org, id);
    const member = user_id ? await this.db.user_organizations.findFirst({ where: { organization_id: org, user_id, disabled: false }, include: { user: { select: { name: true } } } }) : null;
    if (user_id && !member) throw refuse("member_not_found", "This person is not in your team.");
    const { about } = await this.named(row);
    const { answer, ...ai } = await this.ask(ctx, "route_assignment", 'Say what kind of person should follow this case, and why. Return ONLY JSON: {"reason":"...","confidence":0.0}', this.facts(row), z.object({ reason: said, confidence: within(0, 1) }));
    if (member) {
      await this.db.$transaction(async (tx) => {
        await tx.collection_cases.update({ where: { id: row.id }, data: { assigned_to: user_id } });
        await note(tx, row, "assignment", { user_id: ctx.me?.user.id, message_preview: cut(member.user.name ?? "", 150) });
      });
    }
    return { ...about, assigned_to: user_id ?? null, assignee: member?.user.name ?? null, reason: answer?.reason ?? "", confidence: answer?.confidence ?? 0.5, ...ai };
  }

  async portfolio(ctx: ActionContext) {
    const where = { organization_id: ctx.organizationId, ...OPEN };
    const [all, groups] = await Promise.all([this.db.collection_cases.aggregate({ where, _count: true, _sum: { outstanding_amount: true }, _avg: { days_overdue: true, risk_score: true } }), this.db.collection_cases.groupBy({ by: ["case_status"], where, _count: true, _sum: { outstanding_amount: true } })]);
    const open_cases = all._count;
    const total_outstanding = round2(Number(all._sum.outstanding_amount ?? 0));
    const amount = within(0, Math.max(0, total_outstanding)).transform(round2);
    const { answer, ...ai } = await this.ask(
      ctx, "analyze_portfolio", 'Analyse these debts, and say how much of the total will come in within 30, 60 and 90 days. Return ONLY JSON: {"summary":"...","predicted_recovery_30d":0,"predicted_recovery_60d":0,"predicted_recovery_90d":0,"recommendations":["..."]}',
      { open_cases, total_outstanding, average_days_overdue: Math.round(all._avg.days_overdue ?? 0), average_risk: all._avg.risk_score === null ? "unknown" : Math.round(all._avg.risk_score), by_status: groups.map((g) => ({ status: g.case_status, cases: g._count, outstanding: Number(g._sum.outstanding_amount ?? 0) })) },
      z.object({ summary: said, predicted_recovery_30d: amount, predicted_recovery_60d: amount, predicted_recovery_90d: amount, recommendations: z.array(z.coerce.string()).catch([]) }),
    );
    return { open_cases, total_outstanding, ...(answer ?? { summary: "", predicted_recovery_30d: 0, predicted_recovery_60d: 0, predicted_recovery_90d: 0, recommendations: [] }), ...ai };
  }

  /** What a debtor means with a message. It is only read, and never does anything by itself. */
  async intent(ctx: ActionContext, text: string | null | undefined) {
    if (!text?.trim()) throw refuse("VALIDATION", "Paste the message of the customer.", { errors: { message_text: ["Paste the message of the customer."] } });
    const { answer, ...ai } = await this.ask(
      ctx, "detect_payment_intent", 'Classify the message of a debtor. Dates are written as YYYY-MM-DD. Return ONLY JSON: {"intent":"promise|hardship|dispute|refusal|paid_claim|other","promise_date":null,"promise_amount":null,"sentiment":"positive|neutral|negative"}',
      { today: isoDay(await todayAt(this.db, ctx.organizationId)), message: text.trim() },
      z.object({
        intent: oneOf(["promise", "hardship", "dispute", "refusal", "paid_claim", "other"], "other"), sentiment: oneOf(["positive", "neutral", "negative"], "neutral"), promise_amount: z.coerce.number().positive().max(1e9).nullable().catch(null),
        promise_date: z.string().nullable().catch(null).transform((v) => { const day = v ? parseDay(v) : null; return day && isoDay(day); }),
      }),
    );
    return { ...(answer ?? { intent: "other", promise_date: null, promise_amount: null, sentiment: "neutral" }), ...ai };
  }

  async strategy(ctx: ActionContext, id: string | null | undefined, asked: number | null | undefined) {
    const row = id ? await this.one(ctx.organizationId, id) : null;
    const risk = Math.trunc(asked ?? row?.risk_score ?? 50);
    const { answer, ...ai } = await this.ask(
      ctx, "recommend_strategy", 'Recommend how to collect this debt. Return ONLY JSON: {"strategy":"remind|call|payment_plan|settlement|dispute_hold|legal|write_off","reason":"...","confidence":0.0,"suggested_next":"..."}',
      row ? { ...this.facts(row), risk, promise: row.promise_status } : { risk, status: "unknown" }, z.object({ strategy: z.enum(STRATEGIES).nullable().catch(null), reason: said, confidence: within(0, 1), suggested_next: said }),
    );
    return { strategy: answer?.strategy ?? (risk > 90 ? "legal" : risk > 70 ? "settlement" : "remind"), reason: answer?.reason ?? "", confidence: answer?.confidence ?? 0.5, suggested_next: answer?.suggested_next || null, ...ai };
  }

  /** The way the customer likes to be reached comes first. */
  async channel(org: string, id: string | null | undefined) {
    const row = await this.one(org, id);
    const contact = row.contact_id ? await this.db.crm_contacts.findFirst({ where: { id: row.contact_id, organization_id: org }, select: { preferred_channel: true } }) : null;
    const all = ["email", "whatsapp", "sms", "phone"];
    const liked = all.includes(contact?.preferred_channel ?? "") ? contact!.preferred_channel! : "email";
    const channel_rankings = all.map((channel) => ({ channel, response_rate: channel === liked ? 0.8 : 0.3 })).sort((a, b) => b.response_rate - a.response_rate);
    return { selected_channel: channel_rankings[0].channel, channel_rankings };
  }

  async promise(ctx: ActionContext, input: { case_id?: string | null; promise_date?: Date | null; promise_amount?: number | null; notes?: string | null }) {
    const org = ctx.organizationId;
    const row = await this.open(org, input.case_id);
    const today = await todayAt(this.db, org);
    const promise_on = input.promise_date ?? addDays(today, 7);
    if (promise_on < today) throw refuse("invalid_date", "Choose today or a later day.", { errors: { promise_date: ["Choose today or a later day."] } });
    const promise_amount = round2(input.promise_amount ?? Number(row.outstanding_amount));
    if (promise_amount <= 0) throw refuse("invalid_amount", "Write the amount.", { errors: { promise_amount: ["Write the amount."] } });
    const made = await this.db.$transaction(async (tx) => {
      // The newest word of the customer is the one that counts.
      await tx.collection_promises.updateMany({ where: { case_id: row.id, status: "open" }, data: { status: "replaced" } });
      const saved = await tx.collection_promises.create({ data: { organization_id: org, case_id: row.id, promise_on, promise_amount, notes: input.notes, created_by: ctx.me?.user.id } });
      await tx.collection_cases.update({ where: { id: row.id }, data: { promise_on, promise_amount, promise_status: "active" } });
      await note(tx, row, "promise_recorded", { message_preview: `${promise_amount} · ${isoDay(promise_on)}`, user_id: ctx.me?.user.id });
      return saved;
    });
    return { ...(await this.named(row)).about, promise_id: made.id, due: isoDay(promise_on), promise_amount, status: "open" };
  }

  /** Reminders stop while the bill is disputed, and start again when that is settled. */
  async dispute(ctx: ActionContext, input: { case_id?: string | null; reason?: string | null; resolved?: boolean | null }) {
    const row = await this.open(ctx.organizationId, input.case_id);
    if (input.resolved && row.case_status !== "disputed") throw refuse("not_disputed", "This case is not disputed.");
    const case_status = input.resolved ? "follow_up" : "disputed";
    await this.db.$transaction(async (tx) => {
      await tx.collection_cases.update({ where: { id: row.id }, data: { case_status } });
      await note(tx, row, input.resolved ? "dispute_resolved" : "dispute_flagged", { message_preview: cut(input.reason ?? "", 150) || null, user_id: ctx.me?.user.id });
    });
    return { ...(await this.named(row)).about, status: case_status, paused: !input.resolved, review_ref: row.id };
  }

  /** There is no page where a customer can pay yet, and an address that leads nowhere is worse than saying so. */
  async paymentLink(org: string, id: string | null | undefined): Promise<never> {
    await this.one(org, id);
    throw refuse("payment_link_unavailable", "Online payment links are not available yet: no payment gateway is connected.");
  }

  /** Where an hour of work brings the most money. A promise that was broken comes before everything else. */
  async worklist(org: string, assignee: string | null | undefined, limit: number) {
    const rows = await this.db.collection_cases.findMany({ where: { organization_id: org, ...OPEN, ...(assignee ? { assigned_to: assignee } : {}) }, take: 5000 });
    const ranked = rows.map((c) => {
      const probability = 1 - (c.risk_score ?? 50) / 100;
      return { c, urgent: c.promise_status === "broken" && c.case_status === "follow_up", probability, expected: round2(Number(c.outstanding_amount) * probability) };
    }).sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.expected - a.expected).slice(0, limit);
    const invoices = await this.db.finance_invoices.findMany({ where: { organization_id: org, id: { in: ranked.map((r) => r.c.invoice_id) } }, select: { id: true, number: true, customer_name: true, currency: true } });
    return { worklist: ranked.map(({ c, urgent, probability, expected }, i) => {
      const invoice = invoices.find((x) => x.id === c.invoice_id);
      return { case_id: c.id, invoice_number: invoice?.number ?? null, customer_name: invoice?.customer_name ?? null, currency: invoice?.currency ?? null, days_overdue: c.days_overdue, value: Number(c.outstanding_amount), probability: round2(probability), expected_recovery: expected, broken_promise: urgent, priority: i + 1 };
    }) };
  }

  async attribution(org: string, days: number) {
    const since = addDays(new Date(), -days);
    const [logs, cases] = await Promise.all([this.db.collection_logs.findMany({ where: { organization_id: org, action: "reminder_sent", created_at: { gte: since } }, select: { selected_channel: true, tone: true } }), this.db.collection_cases.findMany({ where: { organization_id: org }, select: { invoice_id: true, created_at: true } })]);
    const { currency } = await settingsOf(this.db, org);
    const payments = await this.db.finance_payments.findMany({ where: { organization_id: org, currency, created_at: { gte: since }, invoice_id: { in: cases.map((c) => c.invoice_id) } }, select: { invoice_id: true, amount: true, created_at: true } });
    const count = (key: "selected_channel" | "tone") => logs.reduce<Record<string, number>>((all, l) => ({ ...all, [l[key] ?? "unknown"]: (all[l[key] ?? "unknown"] ?? 0) + 1 }), {});
    // Only what came in after the invoice was late is won back.
    const recovered_total = round2(payments.filter((p) => cases.some((c) => c.invoice_id === p.invoice_id && c.created_at <= p.created_at)).reduce((s, p) => s + Number(p.amount), 0));
    return { by_channel: count("selected_channel"), by_tone: count("tone"), best_cadence: "3-day", recovered_total, currency };
  }

  async legal(ctx: ActionContext, id: string | null | undefined, type: "legal" | "write_off") {
    const row = await this.open(ctx.organizationId, id);
    if (row.risk_level === "low") throw refuse("not_eligible", "The risk of this case is low, so it stays with your team.");
    const { invoice, about } = await this.named(row);
    const status = type === "write_off" ? "written_off" : "legal";
    const { intake_id, log_id } = await this.db.$transaction(async (tx) => {
      await tx.collection_cases.update({ where: { id: row.id }, data: { case_status: status } });
      const intake = type === "legal" ? await tx.operations_intake.create({ data: { ...alarm(row.organization_id, 0.95, `Legal escalation for invoice #${invoice.number} of ${invoice.customer_name}`), link: `/finance?case=${row.id}` } }) : null;
      return { intake_id: intake?.id ?? null, log_id: (await note(tx, row, type === "legal" ? "escalated_legal" : "written_off", { user_id: ctx.me?.user.id })).id };
    });
    return { ...about, status, intake_id, log_id };
  }

  /** The cases as the screen shows them: who, how much, how late, and what was agreed. */
  async list(org: string, input: { status?: string | null; assigned_to?: string | null; search?: string | null }) {
    const rows = await this.db.collection_cases.findMany({ where: { organization_id: org, ...(input.status === "all" ? {} : input.status ? { case_status: input.status } : OPEN), ...(input.assigned_to ? { assigned_to: input.assigned_to } : {}) }, orderBy: [{ days_overdue: "desc" }, { created_at: "desc" }], take: 500 });
    const q = input.search?.trim().toLowerCase();
    return { cases: (await this.shown(org, rows)).filter((c) => !q || `#${c.invoice_number} ${c.customer_name}`.toLowerCase().includes(q)).slice(0, 200) };
  }

  async detail(org: string, id: string) {
    const row = await this.one(org, id);
    const [[shown], logs, promises, settlements, plan] = await Promise.all([
      this.shown(org, [row]), this.db.collection_logs.findMany({ where: { case_id: row.id }, orderBy: { created_at: "desc" }, take: 100 }), this.db.collection_promises.findMany({ where: { case_id: row.id }, orderBy: { created_at: "desc" }, take: 20 }),
      this.db.collection_settlements.findMany({ where: { case_id: row.id }, orderBy: { created_at: "desc" }, take: 20 }), this.db.finance_plans.findFirst({ where: { invoice_id: row.invoice_id, status: "active" }, select: { id: true } }),
    ]);
    const people = await this.db.users.findMany({ where: { id: { in: logs.flatMap((l) => l.user_id ?? []) } }, select: { id: true, name: true } });
    return {
      case: { ...shown, risk_factors: row.risk_factors ?? {}, analysis: row.ai_analysis, has_plan: Boolean(plan) },
      logs: logs.map((l) => ({ id: l.id, action: l.action, tone: l.tone, preview: l.message_preview, channel: l.selected_channel, risk_score: l.risk_score, who: people.find((p) => p.id === l.user_id)?.name ?? null, at: l.created_at })),
      promises: promises.map((p) => ({ id: p.id, on: isoDay(p.promise_on), amount: Number(p.promise_amount), status: p.status, notes: p.notes })),
      settlements: settlements.map((s) => ({ id: s.id, offer_amount: Number(s.offer_amount), discount_pct: Number(s.discount_pct), rationale: s.rationale, expires_at: s.expires_at, requires_approval: s.requires_approval, status: s.status === "active" && s.expires_at && s.expires_at <= new Date() ? "expired" : s.status })),
    };
  }

  private async shown(org: string, rows: collection_cases[]) {
    const [invoices, members] = await Promise.all([
      this.db.finance_invoices.findMany({ where: { organization_id: org, id: { in: rows.map((r) => r.invoice_id) } }, select: { id: true, number: true, customer_name: true, currency: true, due_on: true, total: true } }),
      this.db.users.findMany({ where: { id: { in: rows.flatMap((r) => r.assigned_to ?? []) } }, select: { id: true, name: true } }),
    ]);
    return rows.map((c) => {
      const i = invoices.find((x) => x.id === c.invoice_id);
      return {
        id: c.id, invoice_id: c.invoice_id, invoice_number: i?.number ?? null, customer_name: i?.customer_name ?? "—", contact_id: c.contact_id, currency: i?.currency ?? "", due_on: i ? isoDay(i.due_on) : null, total: Number(i?.total ?? 0), outstanding: Number(c.outstanding_amount), days_overdue: c.days_overdue, status: c.case_status,
        risk_score: c.risk_score, risk_level: c.risk_level, predicted_days_to_pay: c.predicted_days_to_pay, assigned_to: c.assigned_to, assignee: members.find((m) => m.id === c.assigned_to)?.name ?? null, promise: c.promise_status ? { on: c.promise_on && isoDay(c.promise_on), amount: Number(c.promise_amount ?? 0), status: c.promise_status } : null,
      };
    });
  }
}
