import { Injectable } from "@nestjs/common";
import type { crm_contacts, support_tickets } from "@prisma/client";
import { z } from "zod";
import { cosine } from "../../ai/embeddings";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { type ActionContext, refuse } from "../actions/registry";
import { Events } from "../events";
import { grounded } from "../intel/numbers";
import { addDays, round2, settingsOf } from "../support";
import { driftLevel, OFFERS, RIM } from "./config";
import { RimGovernance } from "./governance.service";
import { RimMind } from "./mind.service";
import { overLimit, RimSettings } from "./settings.service";

const three = z.array(z.unknown()).catch([]).transform((all) => all.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, 3).map((x) => cut(x.trim(), 60)));
const gaps = z.object({ gap_keywords: three, suggested_actions: three });
const SIGNALS = ["cancel_intent", "competitor_mention", "refund_demand", "legal_threat", "repeated_complaint", "public_threat"];
// Without a score nobody knows how they feel, and that is not an answer.
const felt = z.object({ score: z.coerce.number().transform((n) => Math.max(1, Math.min(10, Math.trunc(n)))), signals: z.array(z.unknown()).catch([]).transform((all) => [...new Set(all.filter((s): s is string => typeof s === "string" && SIGNALS.includes(s)))]) });
const offered = z.object({ offer_type: z.enum(OFFERS).catch("discount"), message_body: z.string().trim().min(1) });

export const churnOf = (score: number, signals: number): number =>
  round2(Math.max(0, Math.min(0.99, RIM.recovery.prior + RIM.recovery.sentimentWeight * ((10 - score) / 10) + RIM.recovery.signalWeight * Math.min(1, signals / 3))));

/** A fifth of a month or 2% of all they spent, whichever is less; never under 10, and never over what the plan allows. */
export function offerOf(spent: number, most: number): number {
  const { ofMonth, ofLifetime, leastOffer } = RIM.recovery;
  const fair = spent > 0 ? Math.min((ofMonth * spent) / 12, ofLifetime * spent) : leastOffer;
  return round2(Math.min(Math.max(leastOffer, fair), most));
}

const mean = (vectors: number[][]): number[] => vectors[0].map((_, i) => vectors.reduce((s, v) => s + (v[i] ?? 0), 0) / vectors.length);

/** Keeps what the business has: its promise, and the customers who are about to leave. */
@Injectable()
export class RimShield {
  constructor(private readonly db: Db, private readonly mind: RimMind, private readonly settings: RimSettings, private readonly governance: RimGovernance, private readonly events: Events) {}

  /* ── What is promised, and what customers say ───────────────────────── */

  async drift(ctx: ActionContext) {
    const org = ctx.organizationId;
    if (!(await this.settings.features(org)).shield) throw overLimit("shield_not_in_plan");
    return this.governance.alone(org, "detect_semantic_drift", async () => {
      const [promise, reality] = await Promise.all([this.promised(org), this.lived(org)]);
      const counts = { promises_sample_count: promise.length, reality_sample_count: reality.length };
      if (promise.length < RIM.drift.least || reality.length < RIM.drift.least) {
        throw refuse("INSUFFICIENT_DATA", "There is not enough to compare yet. Add what you promise to the knowledge base or your posts, and collect some feedback.", counts);
      }
      await this.mind.limit(ctx);
      const vectors = await this.mind.vectors(ctx, "rim_drift", [...promise, ...reality].map((t) => cut(t, 1500)));
      if (!vectors) throw refuse("EMBEDDING_UNAVAILABLE", "The AI could not compare the texts right now. Try again in a minute.", counts);
      const overall_drift = Math.max(0, Math.min(2, Math.round((1 - cosine(mean(vectors.slice(0, promise.length)), mean(vectors.slice(promise.length)))) * 10_000) / 10_000));
      const { answer, error } = await this.mind.json(ctx, "detect_drift",
        `Compare what the business promises with what its customers actually say. The distance between them is ${overall_drift} (0 is aligned, higher is worse). Name the gaps in the language of the customers. Respond ONLY as JSON: {"gap_keywords":["",""],"suggested_actions":["short_snake_case_code"]}, at most 3 of each.`,
        { promises: promise.slice(0, 5).map((t) => cut(t, 600)), reality: reality.slice(0, 5).map((t) => cut(t, 600)) }, gaps, { temperature: 0.2, maxTokens: 500 });
      const { alertAt, crisisAt } = await this.settings.driftLimits(org);
      const before = await this.db.rim_drift_snapshots.findFirst({ where: { organization_id: org }, orderBy: { created_at: "desc" } });
      const alert_triggered = overall_drift > alertAt;
      const found = { gap_keywords: answer?.gap_keywords ?? [], suggested_actions: answer?.suggested_actions ?? [] };
      const row = await this.db.rim_drift_snapshots.create({ data: { organization_id: org, overall_drift, delta: before && round2(overall_drift - before.overall_drift), ...found, ...counts, alert_triggered } });
      await this.db.rim_config.update({ where: { organization_id: org }, data: { last_drift_at: new Date() } });
      // Told when it starts, not on every look while it stays so.
      if (alert_triggered && !before?.alert_triggered) await this.events.tellManagers(org, "rim_drift_alert", `Customers describe something else than you promise.${found.gap_keywords.length ? ` Gaps: ${found.gap_keywords.join(", ")}` : ""}`, "/reputation-intelligence#guard");
      const crisis = overall_drift > crisisAt;
      if (crisis) await this.settings.pause(org, RIM.drift.pauseDays);
      return { status: "ok", snapshot_id: row.id, overall_drift, level: driftLevel(overall_drift), ...found, ...counts, alert_triggered, offensive_paused: crisis, ai_failure: !answer, ai_error: error };
    });
  }

  private async promised(org: string): Promise<string[]> {
    const [settings, about, chunks, posts] = await Promise.all([
      settingsOf(this.db, org), this.db.organizations.findUnique({ where: { id: org }, select: { description: true } }),
      this.db.knowledge_chunks.findMany({ where: { organization_id: org }, orderBy: { created_at: "desc" }, take: 30, select: { content: true } }),
      this.db.posts.findMany({ where: { organization_id: org, content: { not: null } }, orderBy: { created_at: "desc" }, take: 20, select: { content: true } }),
    ]);
    return texts([settings.about, about?.description, ...chunks.map((c) => c.content), ...posts.map((p) => p.content)]);
  }

  private async lived(org: string): Promise<string[]> {
    const [opinions, messages] = await Promise.all([
      this.db.reputation_items.findMany({ where: { organization_id: org }, orderBy: { posted_at: "desc" }, take: 40, select: { content: true } }),
      this.db.support_messages.findMany({ where: { organization_id: org, author: "customer" }, orderBy: { created_at: "desc" }, take: 30, select: { body: true } }),
    ]);
    return texts([...opinions.map((o) => o.content), ...messages.map((m) => m.body)]);
  }

  /* ── A customer who may leave ───────────────────────────────────────── */

  /** Reads one complaint, and when it is worth it asks for permission to make an offer. */
  async recover(ctx: ActionContext, input: { ticket_id?: string | null; message?: string | null }) {
    const org = ctx.organizationId;
    const block = await this.settings.recoveryBlock(org);
    if (block) throw overLimit(block);
    const ticket = input.ticket_id ? await this.db.support_tickets.findFirst({ where: { organization_id: org, ...(/^\d{1,9}$/.test(input.ticket_id) ? { number: Number(input.ticket_id) } : { id: input.ticket_id }) } }) : null;
    if (input.ticket_id && !ticket) throw refuse("TICKET_NOT_FOUND", "This ticket is not here.");
    const message = input.message?.trim() || (ticket && (await this.lastWords(ticket)));
    if (!message) throw refuse("NO_CONTENT", "There is nothing to read. Choose a ticket or paste what the customer wrote.");
    return this.governance.alone(org, "trigger_recovery", async () => {
      const contact = ticket?.contact_id ? await this.db.crm_contacts.findFirst({ where: { id: ticket.contact_id, organization_id: org } }) : null;
      // What needs no AI comes first: whoever gets no offer costs nothing.
      const out = await this.excluded(org, contact, ticket);
      if (out) return { status: "ok", ai_failure: false, ...out };
      await this.governance.room(org, "trigger_recovery");
      const most = await this.settings.mostOffer(org);
      if (most <= 0) throw overLimit("offers_not_in_plan");
      await this.mind.limit(ctx);
      const read = await this.mind.json(ctx, "recovery_sentiment",
        `Score how this customer feels from 1 (furious) to 10 (delighted), and list the signs that they may leave. Respond ONLY as JSON: {"score":1,"signals":["${SIGNALS.join('","')}"]} with only the signals that are really there.`, { message: cut(message, 2000) }, felt, { temperature: 0.1, maxTokens: 200 });
      if (!read.answer) return { status: "ok", action: "logged", reason: "ai_unavailable", ai_failure: true, ai_error: read.error };
      const { score: sentiment_score, signals } = read.answer;
      const churn_probability = churnOf(sentiment_score, signals.length);
      const seen = { sentiment_score, churn_probability, signals };
      if (sentiment_score > RIM.recovery.angry) return { status: "ok", action: "logged", reason: "sentiment_not_angry", ...seen, ai_failure: false };
      const spent = Number(contact?.total_spend ?? 0);
      const offer_value = offerOf(spent, most);
      const { currency } = await settingsOf(this.db, org);
      const arabic = /\p{Script=Arabic}/u.test(message);
      const { validHours } = RIM.recovery;
      const offer = await this.mind.json(ctx, "recovery_offer",
        `Write a warm, personal message to an unhappy customer to win them back. Offer exactly one thing worth ${offer_value} ${currency}, valid for ${validHours} hours. Name no other number, promise nothing else, admit no legal fault. Write in ${arabic ? "Arabic" : "the language of the customer"}, at most 5 sentences. Respond ONLY as JSON: {"offer_type":"${OFFERS.join("|")}","message_body":""}`,
        { customer: contact?.name ?? ticket?.contact_name ?? null, signals, message: cut(message, 1500) }, offered, { temperature: 0.4, maxTokens: 800 });
      // Only what the plan and the numbers allow may be promised to them.
      const body = offer.answer ? grounded([offer_value, validHours]).read(offer.answer.message_body) : "";
      if (!offer.answer || !body) return { status: "ok", action: "logged", reason: "ai_unavailable", ...seen, ai_failure: true, ai_error: offer.error ?? "empty_response" };
      const { offer_type } = offer.answer;
      const row = await this.db.rim_recovery_candidates.create({
        data: {
          organization_id: org, contact_id: contact?.id, ticket_id: ticket?.id, ...seen, ltv: spent || null, offer_type, offer_value, offer_currency: currency, message_body: cut(body, 3000), message_language: arabic ? "ar" : "en",
          expires_at: new Date(Date.now() + validHours * 3_600_000),
        },
      });
      const intake_id = await this.governance.ask(org, "trigger_recovery", row.id, {
        title: `Recovery offer for ${contact?.name ?? ticket?.contact_name ?? "a customer"}: ${offer_value} ${currency}`, content: row.message_body,
      });
      const candidate_status = intake_id ? "pending_approval" : "orphaned";
      await this.db.rim_recovery_candidates.update({ where: { id: row.id }, data: { intake_id, status: candidate_status } });
      return { status: "ok", action: "asked", id: row.id, recovery_candidate_id: row.id, ...seen, offer_type, offer_value, offer_currency: currency, message_body: row.message_body, candidate_status, operations_intake_id: intake_id, ai_failure: false };
    });
  }

  private async excluded(org: string, contact: crm_contacts | null, ticket: support_tickets | null) {
    if ((contact?.collections_risk_score ?? 0) >= RIM.recovery.delinquent) return { action: "skipped", reason: "delinquent_excluded" };
    const spent = Number(contact?.total_spend ?? 0);
    if (spent > 0 && spent < RIM.recovery.leastSpent) return { action: "logged", reason: "ltv_below_minimum" };
    if (!contact && !ticket) return null;
    // An offer a person turned down was still one of the month.
    const again = await this.db.rim_recovery_candidates.count({
      where: { organization_id: org, status: { not: "orphaned" }, OR: [...(contact ? [{ contact_id: contact.id, created_at: { gte: addDays(new Date(), -RIM.recovery.cooldownDays) } }] : []), ...(ticket ? [{ ticket_id: ticket.id }] : [])] },
    });
    return again ? { action: "skipped", reason: "cooldown_active" } : null;
  }

  private async lastWords(ticket: support_tickets): Promise<string> {
    const row = await this.db.support_messages.findFirst({ where: { ticket_id: ticket.id, author: "customer" }, orderBy: { created_at: "desc" }, select: { body: true } });
    return row?.body.trim() ?? "";
  }
}

const texts = (all: (string | null | undefined)[]): string[] => all.map((t) => t?.trim() ?? "").filter((t) => t.length > 10).slice(0, RIM.drift.perSide);
