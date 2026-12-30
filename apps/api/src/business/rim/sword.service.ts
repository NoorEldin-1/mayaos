import { Injectable, Logger } from "@nestjs/common";
import type { competitors, Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { safeFetch } from "../../common/ssrf";
import { plainText } from "../../messaging/mail-parser";
import { type ActionContext, refuse } from "../actions/registry";
import { Events } from "../events";
import { grounded } from "../intel/numbers";
import { addDays, isoDay, round2, settingsOf } from "../support";
import { ANSWERS, GAP_ACTIONS, GAP_KINDS, names, PRICE_ACTIONS, PRICE_CHANGES, RIM, TROUBLES } from "./config";
import { RimGovernance } from "./governance.service";
import { RimLearning } from "./learning.service";
import { RimMind } from "./mind.service";
import { overLimit, RimSettings } from "./settings.service";

const words = z.string().trim().catch("");
const share = z.coerce.number().catch(0.5).transform((n) => Math.max(0, Math.min(1, n)));
const list = z.array(z.unknown()).catch([]).transform((all) => all.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, 10).map((x) => cut(x.trim(), 1000)));
const crisis = z.object({ type: z.enum(TROUBLES).catch("other"), severity: z.coerce.number().transform((n) => Math.max(1, Math.min(10, Math.trunc(n)))), summary: words, confidence: share });
const money = z.coerce.number().nonnegative().nullish().catch(null);
const campaign = z.object({ recommended_action: z.enum(ANSWERS).catch("social_post"), ad_copy_variants: list, targeting_keywords: list, estimated_budget: z.object({ min: money, max: money }).catch({ min: null, max: null }) });
const gap = z.object({ name: z.string().trim().min(1), category: z.enum(GAP_KINDS).catch("other"), market_desirability: share, competitor_prevalence: share, strategic_fit: share, mentions_count: z.coerce.number().int().catch(0), competitors_with_feature: list, suggested_action: z.enum(GAP_ACTIONS).catch("partial_build"), reasoning: words });
const mined = z.object({ gaps: z.array(z.unknown()).catch([]).transform((all) => all.flatMap((x) => { const read = gap.safeParse(x); return read.success ? [read.data] : []; }).slice(0, 15)) });
const priced = z.object({ change_type: z.enum(PRICE_CHANGES), severity: z.enum(["minor", "moderate", "major"]).catch("minor"), interpretation: words, recommended_action: z.enum(PRICE_ACTIONS).catch("no_action"), urgency: z.enum(["immediate", "this_week", "monitoring_only"]).catch("monitoring_only"), message_body: words });
const planned = z.object({ recommended: words, duration_days: z.coerce.number().int().min(1).max(30).catch(5), budget_total: money, ad_copy_variants: list, content_topics: list, targeting_keywords: list });
export type Strategy = z.output<typeof planned>;

const KIND = "Be honest and on brand. Never name, attack or insult the competitor, and claim nothing about them.";
/** What is said in public names nobody, and says no number nobody gave. */
const fit = (texts: string[], rival: string): string[] =>
  texts.filter((text) => {
    const { read, left_out } = grounded([]);
    read(text);
    return !names(text, rival) && !left_out();
  }).slice(0, 3);
const within = (n: number | null | undefined, most: number | null): number | null => (n === null || n === undefined ? null : most === null ? n : Math.min(n, most));

/** Looks at the others: where their customers suffer, what they are praised for, what they charge, and when they strike. */
@Injectable()
export class RimSword {
  private readonly log = new Logger("rim");

  constructor(private readonly db: Db, private readonly mind: RimMind, private readonly settings: RimSettings, private readonly governance: RimGovernance, private readonly learning: RimLearning, private readonly events: Events) {}

  /** Whom only the AI suggested is left alone until somebody says that they are one. */
  private rivals(org: string, where: Prisma.competitorsWhereInput = {}, take = 50): Promise<competitors[]> {
    return this.db.competitors.findMany({ where: { organization_id: org, is_active: true, confirmed: true, ...where }, orderBy: [{ relevance_score: { sort: "desc", nulls: "last" } }, { created_at: "asc" }], take });
  }

  private async about(org: string, name: string, where: Prisma.reputation_itemsWhereInput, take: number): Promise<string[]> {
    const rows = await this.db.reputation_items.findMany({ where: { organization_id: org, content: { contains: name, mode: "insensitive" }, ...where }, orderBy: { posted_at: "desc" }, take, select: { content: true } });
    return rows.map((r) => r.content).filter((text) => names(text, name));
  }

  /* ── Their customers are angry right now ────────────────────────────── */

  async hunt(ctx: ActionContext, input: { competitor_id?: string | null } = {}) {
    const org = ctx.organizationId;
    const features = await this.settings.needs(org, "sword_vulnerability", "SWORD_NOT_IN_PLAN");
    const until = await this.settings.paused(org);
    if (until) return { status: "ok", reason: "paused_for_shield_recovery", paused_until: until, competitors_scanned: 0, crises_detected: [] };
    const block = await this.settings.campaignBlock(org);
    if (block) throw overLimit(block);
    const rivals = await this.rivals(org, input.competitor_id ? { id: input.competitor_id } : {});
    if (!rivals.length) return { status: "ok", reason: "no_competitors", competitors_scanned: 0, crises_detected: [] };
    return this.governance.alone(org, "hunt_competitor_vulnerability", async () => {
      const { freshDays, least, cooldownHours, windowHours, immediateAbove } = RIM.hunt;
      const crises_detected: object[] = [];
      let asked = false;
      let ai_error: string | null = null;
      let reason: string | null = null;
      const industry = (await this.db.organizations.findUniqueOrThrow({ where: { id: org }, select: { industry: true } })).industry ?? "";
      for (const rival of rivals) {
        if (await this.db.rim_competitor_events.count({ where: { competitor_id: rival.id, created_at: { gte: new Date(Date.now() - cooldownHours * 3_600_000) } } })) continue;
        const said = await this.about(org, rival.name, { sentiment: "negative", posted_at: { gte: addDays(new Date(), -freshDays) } }, 200);
        await this.db.competitors.update({ where: { id: rival.id }, data: { last_review_scan: new Date() } });
        if (said.length < least) continue;
        reason = await this.governance.full(org, "hunt_competitor_vulnerability");
        if (reason) break;
        if (!asked) await this.mind.limit(ctx);
        asked = true;
        const seen = await this.mind.json(ctx, "hunt_classify",
          `These are complaints about another business. Classify the main trouble. Respond ONLY as JSON: {"type":"${TROUBLES.join("|")}","severity":1,"summary":"one sentence","confidence":0.0} where severity is from 1 to 10 and confidence from 0 to 1.`, { about: rival.name, complaints: said.slice(0, 15).map((t) => cut(t, 500)) }, crisis, { temperature: 0.1, maxTokens: 400 });
        if (!seen.answer) { ai_error = seen.error ?? "empty_response"; continue; }
        const trouble = seen.answer;
        const summary = grounded([said, said.length]).read(trouble.summary);
        const plan = await this.mind.json(ctx, "hunt_campaign",
          `Customers of another business have trouble (${trouble.type}). Propose how this business can invite them to switch. ${KIND} Respond ONLY as JSON: {"recommended_action":"${ANSWERS.join("|")}","ad_copy_variants":["","",""],"targeting_keywords":[""],"estimated_budget":{"min":0,"max":0}}. Use no numbers in the ads.`, { trouble: summary || trouble.type }, campaign, { temperature: 0.5, maxTokens: 1200 });
        const copies = plan.answer ? fit(plan.answer.ad_copy_variants, rival.name) : [];
        if (!plan.answer || !copies.length) ai_error = plan.error ?? "empty_response";
        const intensity = round2((said.length * trouble.severity) / 60);
        const boost = await this.learning.boost(org, "hunt_competitor_vulnerability", [trouble.type, industry].filter(Boolean));
        const confidence = round2(Math.max(0, Math.min(1, trouble.confidence * (1 + boost))));
        const most = features.max_campaign_budget;
        const event = await this.db.rim_competitor_events.create({
          data: {
            organization_id: org, competitor_id: rival.id, type: trouble.type, severity: trouble.severity, intensity, mention_count: said.length, summary, confidence, ad_copy_variants: copies, expires_at: new Date(Date.now() + windowHours * 3_600_000),
            ...(plan.answer ? { recommended_action: plan.answer.recommended_action, targeting_keywords: plan.answer.targeting_keywords.filter((k) => !names(k, rival.name)), estimated_budget: { min: within(plan.answer.estimated_budget.min, most), max: within(plan.answer.estimated_budget.max, most) } } : {}),
          },
        });
        const intake_id = copies.length ? await this.governance.ask(org, "hunt_competitor_vulnerability", event.id, { title: `Customers of ${rival.name} are unhappy (${trouble.type})`, content: `${summary}\n\n${copies[0]}`.trim(), urgency: intensity > immediateAbove ? "immediate" : "high" }) : null;
        // Without words there is nothing to approve: it is only shown.
        const status = intake_id ? "pending_approval" : copies.length ? "orphaned" : "detected";
        await this.db.rim_competitor_events.update({ where: { id: event.id }, data: { intake_id, status } });
        crises_detected.push({ competitor_event_id: event.id, competitor: rival.name, type: trouble.type, intensity, confidence, status });
      }
      return { status: "ok", ...(reason ? { reason } : {}), competitors_scanned: rivals.length, crises_detected, ai_failure: ai_error !== null, ai_error };
    });
  }

  /* ── What the others are praised for ────────────────────────────────── */

  async gaps(ctx: ActionContext) {
    const org = ctx.organizationId;
    const features = await this.settings.needs(org, "sword_feature_gap", "FEATURE_GAP_NOT_IN_PLAN");
    const rivals = await this.rivals(org, {}, features.feature_gap_competitors || 3);
    if (!rivals.length) return { status: "ok", reason: "no_competitors", reviews_processed: 0, gaps_detected: 0, top_gaps: [] };
    return this.governance.alone(org, "analyze_feature_gap", async () => {
      const praise = { posted_at: { gte: addDays(new Date(), -RIM.gap.days) }, OR: [{ rating: { gte: RIM.gap.stars } }, { sentiment: "positive" }] };
      const found: { competitor: string; text: string }[] = [];
      for (const rival of rivals) for (const text of await this.about(org, rival.name, praise, 40)) found.push({ competitor: rival.name, text: cut(text, 500) });
      const reviews = found.slice(0, 40);
      if (reviews.length < RIM.gap.least) throw refuse("INSUFFICIENT_DATA", "Too few people praised your competitors in what was collected. Add more reviews and try again.", { reviews_processed: reviews.length });
      await this.mind.limit(ctx);
      const { answer, error } = await this.mind.json(ctx, "feature_gap",
        `From these reviews of competitors, find what customers praise that could be missing here. Every score is from 0 to 1. Respond ONLY as JSON: {"gaps":[{"name":"","category":"${GAP_KINDS.join("|")}","market_desirability":0.0,"competitor_prevalence":0.0,"strategic_fit":0.0,"mentions_count":0,"competitors_with_feature":[""],"suggested_action":"${GAP_ACTIONS.join("|")}","reasoning":""}]}`,
        { reviews }, mined, { temperature: 0.3, maxTokens: 2000 });
      if (!answer) return { status: "ok", reviews_processed: reviews.length, gaps_detected: 0, top_gaps: [], ai_failure: true, ai_error: error };
      const { read } = grounded(reviews);
      const known = await this.db.rim_feature_gaps.findMany({ where: { organization_id: org } });
      const boost = await this.learning.boost(org, "analyze_feature_gap");
      const top: { feature_gap_id: string; name: string; priority_score: number; suggested_action: string }[] = [];
      for (const g of answer.gaps) {
        const name = cut(g.name, 200);
        const { desire, prevalence, feasibility, fit: fits } = RIM.gap.weights;
        const priority_score = Math.round(Math.min(1, (g.market_desirability * desire + g.competitor_prevalence * prevalence + RIM.gap.feasibility * feasibility + g.strategic_fit * fits) * (1 + boost)) * 1000) / 1000;
        const data = {
          category: g.category, priority_score, market_desirability: g.market_desirability, competitor_prevalence: g.competitor_prevalence, strategic_fit: g.strategic_fit, implementation_feasibility: RIM.gap.feasibility, mentions_count: Math.max(0, Math.min(reviews.length, g.mentions_count)),
          competitors_with_feature: rivals.map((r) => r.name).filter((n) => g.competitors_with_feature.some((c) => c.toLowerCase() === n.toLowerCase())), suggested_action: g.suggested_action, reasoning: read(g.reasoning) || null,
        };
        // What people decided about it stays as they decided.
        const old = known.find((k) => k.name.toLowerCase() === name.toLowerCase());
        const row = old ? await this.db.rim_feature_gaps.update({ where: { id: old.id }, data }) : await this.db.rim_feature_gaps.create({ data: { ...data, organization_id: org, name } });
        if (!old) known.push(row);
        if (priority_score >= RIM.gap.taskAt && !row.linked_task_id && ["detected", "in_roadmap"].includes(row.status)) {
          const task = await this.db.work_tasks.create({ data: { organization_id: org, title: cut(`Product: ${row.name}`, 255), notes: row.reasoning, priority: "high", source: "rim_feature_gap" } });
          await this.db.rim_feature_gaps.update({ where: { id: row.id }, data: { linked_task_id: task.id } });
          await this.events.taskAdded(task);
        }
        top.push({ feature_gap_id: row.id, name: row.name, priority_score, suggested_action: row.suggested_action });
      }
      await this.db.rim_config.update({ where: { organization_id: org }, data: { last_gap_at: new Date() } });
      return { status: "ok", reviews_processed: reviews.length, gaps_detected: top.length, top_gaps: top.sort((a, b) => b.priority_score - a.priority_score).slice(0, 5), ai_failure: false };
    });
  }

  /* ── What the others charge ─────────────────────────────────────────── */

  async pricing(ctx: ActionContext) {
    const org = ctx.organizationId;
    await this.settings.needs(org, "sword_pricing", "PRICING_NOT_IN_PLAN");
    const rivals = await this.db.competitors.findMany({ where: { organization_id: org, is_active: true, confirmed: true, pricing_url: { startsWith: "https://" } }, orderBy: [{ last_pricing_scan: { sort: "asc", nulls: "first" } }, { created_at: "asc" }], take: RIM.pricing.competitors });
    if (!rivals.length) return { status: "ok", reason: "no_pricing_url", competitors_scanned: 0, changes_detected: 0, changes: [], unreachable: [] };
    return this.governance.alone(org, "monitor_pricing", async () => {
      await this.mind.limit(ctx);
      const changes: object[] = [];
      const unreachable: string[] = [];
      let first = 0;
      let ai_error: string | null = null;
      for (const rival of rivals) {
        const text = await this.page(rival.pricing_url!);
        await this.db.competitors.update({ where: { id: rival.id }, data: { last_pricing_scan: new Date() } });
        if (!text) { unreachable.push(rival.name); continue; }
        const last = await this.db.rim_competitor_prices.findFirst({ where: { competitor_id: rival.id }, orderBy: { created_at: "desc" } });
        const own = { organization_id: org, competitor_id: rival.id, snapshot: text };
        // Nothing can have changed at the first look, and a page that reads the same costs nothing.
        if (!last) { await this.db.rim_competitor_prices.create({ data: own }); first++; continue; }
        if (last.snapshot === text) continue;
        const { answer, error } = await this.mind.json(ctx, "pricing_change",
          `This is the text of the pricing page of another business, now and as it was before. Classify what changed in what they charge; new words around the same prices are "none". ${KIND} message_body is a post this business could publish. Respond ONLY as JSON: {"change_type":"${PRICE_CHANGES.join("|")}","severity":"minor|moderate|major","interpretation":"","recommended_action":"${PRICE_ACTIONS.join("|")}","urgency":"immediate|this_week|monitoring_only","message_body":""}`,
          { now: text, before: last.snapshot }, priced, { temperature: 0.2, maxTokens: 800 });
        if (!answer) { ai_error = error ?? "empty_response"; continue; }
        if (answer.change_type === "none") { await this.db.rim_competitor_prices.create({ data: own }); continue; }
        const { severity, change_type, recommended_action, urgency } = answer;
        const interpretation = grounded([text, last.snapshot]).read(answer.interpretation);
        const [message_body = null] = fit([answer.message_body].filter(Boolean), rival.name);
        const row = await this.db.rim_competitor_prices.create({ data: { ...own, change_type, severity, interpretation: interpretation || null, recommended_action, urgency, message_body, status: "detected" } });
        // Something to say to the public needs the words; what the sales team should know does not.
        const worth = recommended_action !== "no_action" && (message_body !== null || (recommended_action === "sales_talking_points" && interpretation !== ""));
        const intake_id = worth ? await this.governance.ask(org, "monitor_pricing", row.id, { title: `${rival.name} changed their prices (${change_type})`, content: [interpretation, message_body].filter(Boolean).join("\n\n"), urgency: urgency === "immediate" ? "high" : "normal" }) : null;
        const status = intake_id ? "pending_approval" : worth ? "orphaned" : "detected";
        if (worth) await this.db.rim_competitor_prices.update({ where: { id: row.id }, data: { intake_id, status } });
        changes.push({ price_event_id: row.id, competitor: rival.name, change_type, severity, status });
      }
      return { status: "ok", competitors_scanned: rivals.length - unreachable.length, first_look: first, changes_detected: changes.length, changes, unreachable, ai_failure: ai_error !== null, ai_error };
    });
  }

  /** The words of a public page, or null. Never an address inside our own network, also after a redirect. */
  private async page(url: string): Promise<string | null> {
    try {
      const { status, body } = await safeFetch(url, { headers: { "User-Agent": "MayaOS-Reputation-Monitor/1.0" } }, 3 * 1024 * 1024);
      return status >= 200 && status < 300 ? cut(plainText(body.toString("utf8")).replace(/\s+/g, " "), 4000) || null : null;
    } catch (e) {
      this.log.warn(`pricing page: ${(e as Error).message}`);
      return null;
    }
  }

  /* ── When the others will strike ────────────────────────────────────── */

  async predict(ctx: ActionContext) {
    const org = ctx.organizationId;
    const { max_campaign_budget: most } = await this.settings.needs(org, "sword_predict", "PREDICT_NOT_IN_PLAN");
    const rivals = await this.rivals(org);
    if (!rivals.length) return { status: "ok", reason: "no_competitors", competitors_analyzed: 0, waiting_for_history: 0, high_confidence_predictions: [] };
    return this.governance.alone(org, "predict_strike", async () => {
      const found: object[] = [];
      let waiting = 0;
      let asked = false;
      let ai_error: string | null = null;
      for (const rival of rivals) {
        const events = await this.db.rim_competitor_events.findMany({ where: { competitor_id: rival.id, created_at: { gte: addDays(new Date(), -730) } }, select: { created_at: true } });
        const guess = foresee(events.map((e) => e.created_at));
        if (!guess) { waiting++; continue; }
        const key = { competitor_id_predicted_date: { competitor_id: rival.id, predicted_date: guess.date } };
        const row = await this.db.rim_strike_predictions.upsert({
          where: key, create: { organization_id: org, competitor_id: rival.id, predicted_date: guess.date, confidence: guess.confidence, historical_pattern: guess.pattern }, update: { confidence: guess.confidence, historical_pattern: guess.pattern },
        });
        const about = { strike_prediction_id: row.id, competitor: rival.name, predicted_date: isoDay(guess.date), confidence: guess.confidence };
        if (guess.confidence < RIM.predict.sure) continue;
        // Asked for once: what was planned for this date is not paid for again.
        if (row.strategy || row.status !== "predicted") { found.push({ ...about, status: row.status }); continue; }
        if (await this.governance.full(org, "predict_strike")) { found.push({ ...about, status: row.status }); continue; }
        if (!asked) await this.mind.limit(ctx);
        asked = true;
        const { currency } = await settingsOf(this.db, org);
        const { answer, error } = await this.mind.json(ctx, "predict_strategy",
          `Another business usually campaigns around ${isoDay(guess.date)}. Propose a campaign of our own that starts ${RIM.predict.leadHours} hours earlier. ${KIND} Use no numbers in the ads. budget_total is in ${currency}. Respond ONLY as JSON: {"recommended":"","duration_days":5,"budget_total":0,"ad_copy_variants":["","",""],"content_topics":[""],"targeting_keywords":[""]}`,
          { start: isoDay(new Date(guess.date.getTime() - RIM.predict.leadHours * 3_600_000)) }, planned, { temperature: 0.5, maxTokens: 1500 });
        const copies = answer ? fit(answer.ad_copy_variants, rival.name) : [];
        if (!answer || !copies.length) { ai_error = error ?? "empty_response"; found.push({ ...about, status: row.status }); continue; }
        const strategy: Strategy = { ...answer, budget_total: within(answer.budget_total, most), ad_copy_variants: copies, targeting_keywords: answer.targeting_keywords.filter((k) => !names(k, rival.name)) };
        const intake_id = await this.governance.ask(org, "predict_strike", row.id, { title: `${rival.name} may campaign around ${isoDay(guess.date)}`, content: [strategy.recommended, copies[0]].filter(Boolean).join("\n\n"), urgency: "normal" });
        const status = intake_id ? "pending_approval" : "orphaned";
        await this.db.rim_strike_predictions.update({ where: { id: row.id }, data: { strategy: strategy as Prisma.InputJsonObject, intake_id, status } });
        found.push({ ...about, status });
      }
      return { status: "ok", competitors_analyzed: rivals.length, waiting_for_history: waiting, high_confidence_predictions: found, ai_failure: ai_error !== null, ai_error };
    });
  }
}

/** The month most of it happened in comes again. Null while too little is known. */
export function foresee(days: Date[], now = new Date()): { date: Date; confidence: number; pattern: { peak_month: number; event_count: number } } | null {
  if (days.length < RIM.predict.least) return null;
  const months = Array.from({ length: 12 }, (_, m) => days.filter((d) => d.getUTCMonth() === m).length);
  const peak = Math.max(...months);
  const month = months.indexOf(peak);
  const at = (year: number) => new Date(Date.UTC(year, month, 15));
  const date = at(now.getUTCFullYear()) < now ? at(now.getUTCFullYear() + 1) : at(now.getUTCFullYear());
  return { date, confidence: round2(Math.min(1, 0.4 + peak / days.length)), pattern: { peak_month: month + 1, event_count: days.length } };
}
