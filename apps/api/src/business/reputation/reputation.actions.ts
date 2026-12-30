import { Injectable, type OnModuleInit } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { ActionRegistry, defineAction, refuse } from "../actions/registry";
import { ReputationService } from "../reputation.service";
import { isoDay } from "../support";
import { REPLIES, REPORTS, ReputationAdviser } from "./adviser.service";
import { ALERT_STATUSES, ReputationAlerts } from "./alerts.service";
import { ReputationReporter } from "./reporter.service";
import { ReputationSources } from "./sources.service";

const id = z.string().max(64).nullish();
const language = z.enum(["ar", "en"]).catch("ar");
/** A number outside of its range is brought back into it. */
const within = (least: number, most: number, usual: number) => z.coerce.number().int().catch(usual).transform((n) => Math.max(least, Math.min(most, n)));

/** What can be done with the reputation of a workspace, by a person, the agent or an automation. */
@Injectable()
export class ReputationActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly db: Db, private readonly reporter: ReputationReporter, private readonly adviser: ReputationAdviser, private readonly alerts: ReputationAlerts, private readonly sources: ReputationSources, private readonly reputation: ReputationService) {}

  onModuleInit(): void {
    this.registry.register([...this.looking(), ...this.thinking(), ...this.managing()]);
  }

  private looking() {
    const look = { engine: "Reputation", module: "reputation", via: ["http", "agent", "flow", "api"], risk: "safe", role: "USER", reads: true } as const;
    return [
      defineAction({ ...look, name: "dashboard_overview", input: z.object({}), run: async (ctx) => ({ status: "ok", ...(await this.reporter.overview(ctx.organizationId, { money: ctx.me?.role === "ADMIN" || ctx.me?.role === "SUPERADMIN" })) }) }),
      defineAction({ ...look, name: "analyze_sentiment", input: z.object({ days: within(1, 90, 30) }), run: async (ctx, { days }) => ({ status: "ok", trend: await this.reporter.trend(ctx.organizationId, days) }) }),
      defineAction({ ...look, name: "employee_metrics", role: "ADMIN", input: z.object({}), run: async (ctx) => ({ status: "ok", employees: await this.reporter.employees(ctx.organizationId) }) }),
      defineAction({ ...look, name: "communication_quality", input: z.object({}), run: async (ctx) => ({ status: "ok", channels: await this.reporter.channels(ctx.organizationId) }) }),
      defineAction({ ...look, name: "get_timeline", input: z.object({ limit: within(1, 100, 30) }), run: async (ctx, { limit }) => ({ status: "ok", timeline: await this.reporter.timeline(ctx.organizationId, limit) }) }),
      defineAction({
        ...look, name: "get_alerts", input: z.object({ status: z.enum([...ALERT_STATUSES, "all"]).catch("active") }),
        run: async (ctx, { status }) => {
          const alerts = (await this.alerts.list(ctx.organizationId, status)).map((a) => ({ alert_id: a.id, alert_type: a.alert_type, severity: a.severity, title: a.title, description: a.description, status: a.status, created_at: a.created_at }));
          return { status: "ok", alerts, count: alerts.length };
        },
      }),
      defineAction({
        ...look, name: "get_mentions",
        input: z.object({ platform: z.string().max(40).nullish(), sentiment: z.enum(["positive", "neutral", "negative", "angry", "sarcastic"]).nullish().catch(null), page: within(1, 100_000, 1), per_page: within(1, 100, 25) }),
        run: async (ctx, { platform, sentiment, page, per_page }) => {
          const mood: Prisma.reputation_itemsWhereInput = !sentiment ? {} : sentiment === "angry" || sentiment === "sarcastic" ? { tone: sentiment } : { sentiment };
          const where = { organization_id: ctx.organizationId, ...(platform ? { source: platform } : {}), ...mood };
          const [total, rows] = await Promise.all([this.db.reputation_items.count({ where }), this.db.reputation_items.findMany({ where, orderBy: [{ posted_at: "desc" }, { id: "asc" }], skip: (page - 1) * per_page, take: per_page })]);
          const mentions = rows.map((m) => ({
            mention_id: m.id, platform: m.source, author: m.author, content: m.content, rating: m.rating, sentiment: m.tone ?? m.sentiment, risk_level: m.risk_level, risk_flags: m.risk_flags, response_status: m.replied ? "responded" : "pending", published_at: m.posted_at,
          }));
          return { status: "ok", mentions, total, page, per_page };
        },
      }),
      defineAction({
        ...look, name: "get_sources", input: z.object({}),
        run: async (ctx) => {
          const sources = await this.sources.list(ctx.organizationId);
          return { status: "ok", sources, count: sources.length };
        },
      }),
      defineAction({
        ...look, name: "get_competitors", input: z.object({}),
        run: async (ctx) => {
          const rows = await this.db.competitors.findMany({ where: { organization_id: ctx.organizationId }, orderBy: [{ last_score: { sort: "desc", nulls: "last" } }, { name: "asc" }], take: 200 });
          const competitors = rows.map((c) => ({ competitor_id: c.id, name: c.name, website: c.website, stars: c.rating && Number(c.rating), reviews: c.reviews, last_score: c.last_score, mention_count: c.mention_count, avg_sentiment: c.avg_sentiment }));
          return { status: "ok", competitors, count: competitors.length };
        },
      }),
      defineAction({
        ...look, name: "get_reports", input: z.object({ report_type: z.enum(REPORTS).nullish().catch(null), limit: within(1, 100, 20) }),
        run: async (ctx, { report_type, limit }) => {
          const rows = await this.db.reputation_reports.findMany({ where: { organization_id: ctx.organizationId, ...(report_type ? { report_type } : {}) }, orderBy: { created_at: "desc" }, take: limit });
          const reports = rows.map((r) => ({ report_id: r.id, report_type: r.report_type, period_start: isoDay(r.period_start), period_end: isoDay(r.period_end), summary: r.summary, content: r.content, created_at: r.created_at }));
          return { status: "ok", reports, count: reports.length };
        },
      }),
    ];
  }

  private thinking() {
    const think = { engine: "Reputation", module: "reputation", via: ["http", "agent", "flow", "api"], risk: "safe", role: "MANAGER", input: z.object({ language }) } as const;
    return [
      defineAction({ ...think, name: "calculate_score", run: (ctx, input) => this.adviser.score(ctx, input.language) }),
      defineAction({ ...think, name: "detect_crises", run: (ctx, input) => this.adviser.crises(ctx, input.language) }),
      defineAction({ ...think, name: "generate_recommendations", run: (ctx, input) => this.adviser.recommend(ctx, input.language) }),
      defineAction({ ...think, name: "generate_report", input: z.object({ report_type: z.enum(REPORTS).catch("executive"), language }), run: (ctx, input) => this.adviser.report(ctx, input.report_type, input.language) }),
      defineAction({
        // Everybody who answers customers may ask for words; nothing is posted.
        ...think, name: "generate_response", role: "USER", input: z.object({ mention_id: id, response_type: z.enum(REPLIES).catch("friendly"), language }),
        run: async (ctx, input) => {
          const said = await this.adviser.reply(ctx, input.mention_id ?? "", input.response_type, input.language);
          return "text" in said ? { status: "ok", response_id: said.id, response: said.text, response_type: input.response_type, ai_failure: false } : { status: "ok", ai_failure: true, ai_error: said.error, response: null };
        },
      }),
    ];
  }

  private managing() {
    const manage = { engine: "Reputation", module: "reputation", via: ["http", "agent", "flow", "api"], risk: "safe", role: "MANAGER" } as const;
    return [
      defineAction({
        ...manage, name: "update_alert", input: z.object({ alert_id: id, status: z.string().max(40).nullish() }),
        run: async (ctx, input) => {
          const row = await this.alerts.update(ctx.organizationId, ctx.me?.user.id ?? null, input.alert_id ?? "", input.status ?? "");
          return { status: "ok", id: row.id, name: row.title, alert_id: row.id, alert_status: row.status };
        },
      }),
      defineAction({
        ...manage, name: "add_source",
        input: z.object({ platform: z.string().max(40).nullish(), name: z.string().max(500).nullish(), keywords: z.array(z.string().max(100).nullable()).max(30).nullish(), config: z.record(z.string().max(60), z.union([z.string().max(1000), z.number(), z.boolean()])).nullish(), is_active: z.boolean().nullish() }),
        run: async (ctx, input) => {
          const row = await this.sources.add(ctx.organizationId, { ...input, platform: input.platform ?? "", name: input.name ?? "", keywords: input.keywords?.filter((k) => k !== null) });
          return { status: "ok", id: row.id, name: row.name, source_id: row.id, existing: row.existing };
        },
      }),
      defineAction({
        ...manage, name: "remove_source", input: z.object({ source_id: id }),
        run: async (ctx, input) => {
          const row = await this.sources.remove(ctx.organizationId, input.source_id ?? "");
          return { status: "ok", id: row.id, name: row.name, removed: true };
        },
      }),
      defineAction({
        ...manage, name: "sync_sources", input: z.object({}),
        run: async (ctx) => {
          const sources = await this.reputation.sync(ctx.organizationId);
          if (!sources.some((s) => s.state === "synced" || s.state === "failed")) throw refuse("MISSING_EXTERNAL_CREDS", "None of these places can be read yet. Follow your Facebook page or Instagram account and connect it in Integrations, or import the reviews from a file.", { synced: 0, sources });
          return { status: "ok", synced: sources.reduce((s, x) => s + x.new, 0), sources };
        },
      }),
    ];
  }
}
