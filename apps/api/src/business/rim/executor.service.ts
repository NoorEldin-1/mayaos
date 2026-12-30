import { Injectable } from "@nestjs/common";
import type { operations_intake, Prisma, rim_recovery_candidates } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ContentPosts } from "../../marketing/content/posts.service";
import { SupportDesk } from "../desk/desk.service";
import { Events } from "../events";
import { addDays } from "../support";
import { RIM, type Skill, SKILLS } from "./config";
import { RIM_ACTION, tableOf } from "./governance.service";
import { RimLearning } from "./learning.service";
import { RimSettings } from "./settings.service";
import type { Strategy } from "./sword.service";

export interface Carried { overall_status: "success" | "failed"; reason?: string; detail: string; source_skill?: Skill; idempotent?: boolean; executions?: { target: string; status: string; reason?: string | null }[]; track_after_days?: number; post_id?: string; campaign_id?: string }
type Execution = NonNullable<Carried["executions"]>[number];
const failed = (reason: string, detail: string): Carried => ({ overall_status: "failed", reason, detail });
/** Longer than a message takes to be sent. Whatever is still at it after that was cut off. */
const STUCK_MINUTES = 10;

/** Carries out what a person approved. Nothing here spends money: posts and campaigns are left as drafts. */
@Injectable()
export class RimExecutor {
  constructor(private readonly db: Db, private readonly settings: RimSettings, private readonly desk: SupportDesk, private readonly posts: ContentPosts, private readonly events: Events, private readonly learning: RimLearning) {}

  /** Only the request that was written for a record can carry it out, whoever else names that record. */
  async run(intake: operations_intake): Promise<Carried> {
    const actions = (Array.isArray(intake.ai_suggested_actions) ? intake.ai_suggested_actions : []) as { type?: string; parameters?: Record<string, unknown> }[];
    const { source_skill, source_record_id } = actions.find((a) => a?.type === RIM_ACTION)?.parameters ?? {};
    const skill = SKILLS.find((s) => s === source_skill);
    if (!skill || typeof source_record_id !== "string") return failed("missing_rim_parameters", "This request says nothing to carry out.");
    const own = { id: source_record_id, organization_id: intake.organization_id, intake_id: intake.id };
    if (!(await tableOf(this.db, skill).findFirst({ where: own, select: { id: true } }))) return failed("record_not_found", "What this was about is not here any more.");
    const work = { trigger_recovery: this.recovery, hunt_competitor_vulnerability: this.strike, monitor_pricing: this.price, predict_strike: this.preempt }[skill];
    const done = await work.call(this, source_record_id, intake);
    return done.overall_status === "success" ? { ...done, source_skill: skill } : done;
  }

  /** Two who press at once: one of them does it. */
  private async claim(skill: Skill, id: string, status: string): Promise<boolean> {
    const { count } = await tableOf(this.db, skill).updateMany({ where: { id, OR: [{ status: "pending_approval" }, { status: "sending", updated_at: { lt: new Date(Date.now() - STUCK_MINUTES * 60_000) } }] }, data: { status, executed_at: new Date() } });
    return count > 0;
  }

  private done = (skill: Skill, detail: string, executions: Execution[], more: Partial<Carried> = {}): Carried => ({ overall_status: "success", detail, executions, track_after_days: RIM.after[skill], ...more });
  private again: Carried = { overall_status: "success", idempotent: true, detail: "already done" };

  private async recovery(id: string, intake: operations_intake): Promise<Carried> {
    const c = await this.db.rim_recovery_candidates.findUniqueOrThrow({ where: { id } });
    if (c.status === "sent" || c.status === "approved") return this.again;
    if (c.expires_at < new Date()) {
      await this.db.rim_recovery_candidates.updateMany({ where: { id, status: "pending_approval" }, data: { status: "expired" } });
      return failed("offer_expired", "The 48 hours of this offer are over. It was not sent.");
    }
    // Approved on the last day of a month, or after the plan changed.
    const block = await this.settings.recoveryBlock(c.organization_id);
    if (block) return failed(block, "Your plan's offers for this month are used up. It was not sent.");
    if (Number(c.offer_value) > (await this.settings.features(c.organization_id)).max_offer_value) return failed("offer_over_limit", "This offer is worth more than your plan allows. It was not sent.");
    if (!(await this.claim("trigger_recovery", id, "sending"))) return failed("in_progress", "This is being sent right now, or it was decided already.");
    const ticket = c.ticket_id ? await this.db.support_tickets.findFirst({ where: { id: c.ticket_id, organization_id: c.organization_id } }) : null;
    const said = await this.send(c, ticket);
    await this.db.rim_recovery_candidates.update({ where: { id }, data: { status: said.sent ? "sent" : "approved", delivery: said.reason } });
    if (ticket) await this.desk.log(ticket, null, "recovery_offer", { sent: said.sent, reason: said.reason, offer_type: c.offer_type, offer_value: Number(c.offer_value) });
    // An offer is a promise: somebody has to keep it, and to bring it when it could not be sent.
    const who = ticket?.contact_name ?? (c.contact_id ? (await this.db.crm_contacts.findFirst({ where: { id: c.contact_id, organization_id: c.organization_id }, select: { name: true } }))?.name : null) ?? "a customer";
    const worth = `${c.offer_type}: ${Number(c.offer_value)} ${c.offer_currency}`;
    await this.task(intake, said.sent ? `Apply the offer for ${who} (${worth})` : `Contact ${who} with an offer (${worth})`, c.message_body, "high", c.expires_at);
    return this.done("trigger_recovery", said.sent ? "The offer was sent, and a task was added to apply it." : "The offer could not be sent from here, so a task was added to contact the customer.", [{ target: "message", status: said.sent ? "success" : "by_hand", reason: said.reason }, { target: "task", status: "success" }]);
  }

  private async send(c: rim_recovery_candidates, ticket: Prisma.support_ticketsGetPayload<object> | null): Promise<{ sent: boolean; reason: string | null }> {
    if (!ticket) return { sent: false, reason: "no_recipient" };
    try {
      const { sent, reason } = await this.desk.say(ticket, await this.desk.reach(ticket), { body: c.message_body }, { key: `rim:${c.id}`, asked: true });
      return reason === "duplicate" ? { sent: true, reason: null } : { sent, reason };
    } catch (e) {
      return { sent: false, reason: cut((e as Error).message, 200) };
    }
  }

  private async strike(id: string, intake: operations_intake): Promise<Carried> {
    if (!(await this.claim("hunt_competitor_vulnerability", id, "executing"))) return this.settled("hunt_competitor_vulnerability", id, ["executing", "completed"]);
    const e = await this.db.rim_competitor_events.findUniqueOrThrow({ where: { id } });
    const budget = (e.estimated_budget ?? {}) as { max?: number | null };
    return this.campaign("hunt_competitor_vulnerability", id, intake, { topic: e.summary, copies: e.ad_copy_variants, keywords: e.targeting_keywords, budget: budget.max ?? null });
  }

  private async preempt(id: string, intake: operations_intake): Promise<Carried> {
    if (!(await this.claim("predict_strike", id, "approved"))) return this.settled("predict_strike", id, ["approved"]);
    const strategy = (await this.db.rim_strike_predictions.findUniqueOrThrow({ where: { id } })).strategy as Partial<Strategy> | null;
    return this.campaign("predict_strike", id, intake, { topic: strategy?.content_topics?.[0] ?? strategy?.recommended ?? "", copies: strategy?.ad_copy_variants ?? [], keywords: strategy?.targeting_keywords ?? [], budget: strategy?.budget_total ?? null });
  }

  private async price(id: string, intake: operations_intake): Promise<Carried> {
    if (!(await this.claim("monitor_pricing", id, "executed"))) return this.settled("monitor_pricing", id, ["executed"]);
    const p = await this.db.rim_competitor_prices.findUniqueOrThrow({ where: { id } });
    if (p.recommended_action === "sales_talking_points" || !p.message_body) {
      await this.task(intake, "Tell the sales team about a competitor's new prices", [p.interpretation, p.message_body].filter(Boolean).join("\n\n"), "normal");
      return this.done("monitor_pricing", "A task was added for the sales team.", [{ target: "task", status: "success" }]);
    }
    const post_id = await this.draft(intake, p.interpretation ?? "", p.message_body);
    return this.done("monitor_pricing", "A draft post was added to Marketing.", [{ target: "post", status: "success" }], { post_id });
  }

  private async campaign(skill: Skill, recordId: string, intake: operations_intake, plan: { topic: string; copies: string[]; keywords: string[]; budget: number | null }): Promise<Carried> {
    // The plan may have changed since it was asked for.
    const { max_campaign_budget: most } = await this.settings.features(intake.organization_id);
    const budget_total = plan.budget === null ? null : most === null ? plan.budget : Math.min(plan.budget, most);
    const post_id = plan.copies[0] ? await this.draft(intake, plan.topic, plan.copies[0]) : undefined;
    const row = await this.db.rim_ad_campaigns.create({ data: { organization_id: intake.organization_id, source_skill: skill, source_record_id: recordId, post_id, ad_copy: plan.copies[0], targeting_keywords: plan.keywords, budget_total } });
    return this.done(skill, "A draft post and a campaign plan were added. Nothing was published and nothing was spent.", [{ target: "campaign", status: "success" }, ...(post_id ? [{ target: "post", status: "success" }] : [])], { post_id, campaign_id: row.id });
  }

  private async settled(skill: Skill, id: string, over: string[]): Promise<Carried> {
    return (await tableOf(this.db, skill).findFirst({ where: { id, status: { in: over } }, select: { id: true } })) ? this.again : failed("already_decided", "This was decided already.");
  }

  private async draft(intake: operations_intake, topic: string, caption: string): Promise<string> {
    return (await this.posts.create({ org: intake.organization_id, user: intake.decided_by }, { caption, topic, platform: "facebook" })).post_id;
  }

  private async task(intake: operations_intake, title: string, notes: string, priority: string, due_at: Date | null = null): Promise<void> {
    const task = await this.db.work_tasks.create({ data: { organization_id: intake.organization_id, title: cut(title, 255), notes: cut(notes, 5000), priority, due_at, source: "rim_action", intake_id: intake.id } });
    await this.events.taskAdded(task);
  }

  /* ── What came of it ────────────────────────────────────────────────── */

  /** Judged by what is in the books. What nobody can judge is said to be so, and teaches nothing. */
  async outcomes(org: string): Promise<void> {
    const due = (skill: keyof typeof RIM.after) => addDays(new Date(), -RIM.after[skill]);
    const known = async (skill: string): Promise<string[]> => (await this.db.rim_learning_metrics.findMany({ where: { organization_id: org, skill_name: skill }, select: { source_record_id: true } })).map((m) => m.source_record_id);
    const sent = await this.db.rim_recovery_candidates.findMany({ where: { organization_id: org, status: "sent", executed_at: { lt: due("trigger_recovery") }, id: { notIn: await known("trigger_recovery") } }, take: 100 });
    for (const c of sent) await this.learning.record(org, "trigger_recovery", c.id, await this.stayed(c), { tags: [c.offer_type, ...c.signals] });
    const events = await this.db.rim_competitor_events.findMany({ where: { organization_id: org, status: "executing", executed_at: { lt: due("hunt_competitor_vulnerability") } }, take: 100 });
    for (const e of events) {
      await this.learning.record(org, "hunt_competitor_vulnerability", e.id, "not_evaluated", { tags: [e.type], confidence: e.confidence });
      await this.db.rim_competitor_events.update({ where: { id: e.id }, data: { status: "completed" } });
    }
    for (const skill of ["monitor_pricing", "predict_strike"] as const) {
      const rows = await tableOf(this.db, skill).findMany({ where: { organization_id: org, status: { in: ["executed", "approved"] }, executed_at: { lt: due(skill) }, id: { notIn: await known(skill) } }, select: { id: true }, take: 100 });
      for (const row of rows) await this.learning.record(org, skill, row.id, "not_evaluated");
    }
    await this.drifted(org, await known("detect_semantic_drift"));
    // The newest look at each price page stays: the next one is held against it.
    const old = await this.db.rim_competitor_prices.findMany({ where: { organization_id: org }, orderBy: { created_at: "desc" }, select: { id: true, competitor_id: true, created_at: true, status: true } });
    const newest = new Set(new Map([...old].reverse().map((p) => [p.competitor_id, p.id])).values());
    const gone = old.filter((p) => p.created_at < addDays(new Date(), -RIM.pricing.keepDays) && p.status !== "pending_approval" && !newest.has(p.id)).map((p) => p.id);
    if (gone.length) await this.db.rim_competitor_prices.deleteMany({ where: { id: { in: gone } } });
  }

  private async stayed(c: rim_recovery_candidates): Promise<"success" | "failed" | "not_evaluated"> {
    if (!c.contact_id) return "not_evaluated";
    const since = { gt: c.executed_at! };
    const own = { organization_id: c.organization_id, contact_id: c.contact_id };
    if (await this.db.orders.count({ where: { ...own, placed_at: since, status: { not: "cancelled" } } })) return "success";
    return (await this.db.support_tickets.count({ where: { ...own, created_at: since, sentiment: { in: ["negative", "angry"] } } })) ? "failed" : "not_evaluated";
  }

  /** Whether what customers say came closer to the promise within two weeks of an alarm. */
  private async drifted(org: string, known: string[]): Promise<void> {
    const alarms = await this.db.rim_drift_snapshots.findMany({ where: { organization_id: org, alert_triggered: true, created_at: { lt: addDays(new Date(), -RIM.after.detect_semantic_drift) }, id: { notIn: known } }, take: 20 });
    for (const alarm of alarms) {
      const later = await this.db.rim_drift_snapshots.findFirst({ where: { organization_id: org, created_at: { gte: addDays(alarm.created_at, RIM.after.detect_semantic_drift) } }, orderBy: { created_at: "asc" } });
      if (later) await this.learning.record(org, "detect_semantic_drift", alarm.id, alarm.overall_drift - later.overall_drift >= RIM.drift.improvement ? "success" : "failed", { metrics: { before: alarm.overall_drift, after: later.overall_drift } });
    }
  }
}
