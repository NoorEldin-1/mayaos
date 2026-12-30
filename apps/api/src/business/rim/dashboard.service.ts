import { Injectable } from "@nestjs/common";
import { Db } from "../../common/db";
import { addDays, isoDay, settingsOf } from "../support";
import { driftLevel } from "./config";
import { RimCompetitors } from "./competitors.service";
import { RIM_SOURCE, RimGovernance } from "./governance.service";
import { RimSettings } from "./settings.service";

const SWITCHES = ["shield", "sword_vulnerability", "sword_feature_gap", "sword_pricing", "sword_predict"] as const;

/** Everything as it stands. No AI. */
@Injectable()
export class RimDashboard {
  constructor(private readonly db: Db, private readonly settings: RimSettings, private readonly governance: RimGovernance, private readonly competitors: RimCompetitors) {}

  async overview(org: string, range: "24h" | "7d" | "30d") {
    await this.governance.settle(org);
    const since = { gte: addDays(new Date(), -{ "24h": 1, "7d": 7, "30d": 30 }[range]) };
    const own = { organization_id: org };
    const f = await this.settings.features(org);
    const [workspace, latest, trend, pending, sent, advocates, tracked, crises, gaps, prices, strikes, intakes, total, wins, losses, bootstrapping_mode, paused, config] = await Promise.all([
      this.db.organizations.findUniqueOrThrow({ where: { id: org }, select: { subscription_tier: true } }),
      this.db.rim_drift_snapshots.findFirst({ where: own, orderBy: { created_at: "desc" } }),
      this.db.rim_drift_snapshots.findMany({ where: { ...own, created_at: { gte: addDays(new Date(), -30) } }, orderBy: { created_at: "asc" }, select: { overall_drift: true, created_at: true } }),
      this.db.rim_recovery_candidates.count({ where: { ...own, status: "pending_approval" } }), this.db.rim_recovery_candidates.count({ where: { ...own, status: "sent", executed_at: since } }), this.db.rim_recovery_candidates.count({ where: { ...own, became_advocate: true } }),
      this.db.competitors.count({ where: { ...own, is_active: true } }),
      this.db.rim_competitor_events.findMany({ where: { ...own, status: { in: ["detected", "pending_approval", "executing"] } }, orderBy: { intensity: "desc" }, take: 5 }),
      this.db.rim_feature_gaps.findMany({ where: { ...own, status: { in: ["detected", "in_roadmap"] } }, orderBy: { priority_score: "desc" }, take: 5 }),
      this.db.rim_competitor_prices.count({ where: { ...own, status: "pending_approval" } }),
      this.db.rim_strike_predictions.findMany({ where: { ...own, status: { in: ["predicted", "pending_approval"] }, predicted_date: { gte: new Date() } }, orderBy: { predicted_date: "asc" }, take: 3 }),
      this.db.operations_intake.count({ where: { ...own, tag_source: RIM_SOURCE, intake_status: "pending_approval" } }),
      this.db.rim_learning_metrics.count({ where: own }), this.db.rim_learning_metrics.count({ where: { ...own, actual_outcome: { in: ["success", "paradox_confirmed"] }, created_at: since } }), this.db.rim_learning_metrics.count({ where: { ...own, actual_outcome: "failed", created_at: since } }),
      this.settings.bootstrapping(org), this.settings.paused(org), this.settings.config(org),
    ]);
    return {
      status: "ok", plan: workspace.subscription_tier.toLowerCase(), features_enabled: Object.fromEntries(SWITCHES.map((k) => [k, f[k]])), background: config.enabled,
      shield: {
        latest_drift_snapshot: latest && { snapshot_id: latest.id, overall_drift: latest.overall_drift, level: driftLevel(latest.overall_drift), delta: latest.delta, alert_triggered: latest.alert_triggered, top_gap_keywords: latest.gap_keywords, suggested_actions: latest.suggested_actions, created_at: latest.created_at },
        drift_trend_30d: trend.map((s) => ({ date: isoDay(s.created_at), overall_drift: s.overall_drift })),
        recovery: { pending_approvals: pending, sent_in_range: sent, advocates_created: advocates },
      },
      sword: {
        competitors_tracked: tracked, offensive_paused_until: paused, active_crises: crises.map((e) => ({ event_id: e.id, type: e.type, intensity: e.intensity, status: e.status })), feature_gaps_top: gaps.map((g) => ({ id: g.id, name: g.name, priority_score: g.priority_score, status: g.status })),
        pending_price_events: prices, upcoming_strikes: strikes.map((p) => ({ id: p.id, predicted_date: isoDay(p.predicted_date), confidence: p.confidence, status: p.status })),
      },
      governance: { pending_ops_intake: intakes }, learning: { total_metrics_recorded: total, recent_wins: wins, recent_losses: losses, bootstrapping_mode }, generated_at: new Date().toISOString(),
    };
  }

  /** The same for the screen, with the records themselves. */
  async screen(org: string) {
    const own = { organization_id: org };
    const recent = { orderBy: { created_at: "desc" as const }, take: 10 };
    const overview = await this.overview(org, "30d");
    const [limits, offers, crises, gaps, prices, strikes, campaigns, { competitors }, all, recoveries, used] = await Promise.all([
      this.settings.features(org), this.db.rim_recovery_candidates.findMany({ where: own, ...recent }), this.db.rim_competitor_events.findMany({ where: own, ...recent }),
      this.db.rim_feature_gaps.findMany({ where: { ...own, status: { not: "dismissed" } }, orderBy: { priority_score: "desc" }, take: 30 }), this.db.rim_competitor_prices.findMany({ where: { ...own, change_type: { not: "none" } }, ...recent, omit: { snapshot: true } }),
      this.db.rim_strike_predictions.findMany({ where: { ...own, predicted_date: { gte: new Date() } }, orderBy: { predicted_date: "asc" }, take: 10 }), this.db.rim_ad_campaigns.findMany({ where: own, ...recent }),
      this.competitors.list(org, { include_inactive: true, limit: 50, offset: 0 }), this.db.competitors.findMany({ where: own, select: { id: true, name: true } }), this.settings.recoveries(org), this.settings.campaigns(org),
    ]);
    const contacts = await this.db.crm_contacts.findMany({ where: { ...own, id: { in: offers.flatMap((o) => o.contact_id ?? []) } }, select: { id: true, name: true } });
    const tickets = await this.db.support_tickets.findMany({ where: { ...own, id: { in: offers.flatMap((o) => o.ticket_id ?? []) } }, select: { id: true, number: true, contact_name: true } });
    const rival = (id: string | null) => all.find((c) => c.id === id)?.name ?? null;
    return {
      overview, limits, currency: (await settingsOf(this.db, org)).currency, used: { recoveries, campaigns: used }, competitors,
      offers: offers.map(({ ltv: _hidden, offer_value, ...o }) => { const ticket = tickets.find((t) => t.id === o.ticket_id); return { ...o, offer_value: Number(offer_value), customer: contacts.find((c) => c.id === o.contact_id)?.name ?? ticket?.contact_name ?? null, ticket_number: ticket?.number ?? null }; }),
      crises: crises.map((e) => ({ ...e, competitor: rival(e.competitor_id) })), gaps, prices: prices.map((p) => ({ ...p, competitor: rival(p.competitor_id) })), strikes: strikes.map((s) => ({ ...s, predicted_date: isoDay(s.predicted_date), competitor: rival(s.competitor_id) })),
      campaigns: campaigns.map((c) => ({ ...c, budget_total: c.budget_total === null ? null : Number(c.budget_total) })),
    };
  }
}
