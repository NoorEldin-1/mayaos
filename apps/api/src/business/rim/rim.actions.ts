import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { Db } from "../../common/db";
import { ActionRegistry, defineAction, refuse } from "../actions/registry";
import { LEARNERS, OUTCOMES } from "./config";
import { RimCompetitors } from "./competitors.service";
import { RimDashboard } from "./dashboard.service";
import { RimExecutor } from "./executor.service";
import { RIM_SOURCE, tableOf } from "./governance.service";
import { RimLearning } from "./learning.service";
import { RimShield } from "./shield.service";
import { RimSword } from "./sword.service";

const id = z.string().max(64).nullish();
const text = (most: number) => z.string().max(most).nullish();
const flag = z.boolean().nullish();
const within = (least: number, most: number, usual: number) => z.coerce.number().int().catch(usual).transform((n) => Math.max(least, Math.min(most, n)));

/** Keeping what the business has, and winning what others lose. */
@Injectable()
export class RimActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly db: Db, private readonly dashboard: RimDashboard, private readonly competitors: RimCompetitors, private readonly shield: RimShield, private readonly sword: RimSword, private readonly executor: RimExecutor, private readonly learning: RimLearning) {}

  onModuleInit(): void {
    const base = { engine: "Reputation", module: "reputation", via: ["http", "agent", "flow", "api"], role: "MANAGER" } as const;
    const look = { ...base, risk: "safe", reads: true } as const;
    const work = { ...base, risk: "safe" } as const;
    this.registry.register([
      defineAction({ ...look, name: "get_rim_dashboard", input: z.object({ time_range: z.enum(["24h", "7d", "30d"]).catch("7d") }), run: (ctx, { time_range }) => this.dashboard.overview(ctx.organizationId, time_range) }),
      defineAction({ ...look, name: "list_competitors", input: z.object({ include_inactive: flag, sort_by: z.enum(["relevance", "name", "recent_activity"]).catch("relevance"), limit: within(1, 50, 20), offset: within(0, 100_000, 0) }), run: (ctx, input) => this.competitors.list(ctx.organizationId, input) }),
      defineAction({
        ...work, name: "add_competitor",
        input: z.object({ name: text(300), url: text(500), domain: text(300), pricing_url: text(500), override_metadata: z.object({ competition_type: text(40), size_match: text(40), region_match: flag, pricing_url: text(500) }).nullish() }),
        run: (ctx, input) => this.competitors.add(ctx.organizationId, input),
      }),
      defineAction({ ...work, name: "remove_competitor", risk: "risky", input: z.object({ competitor_id: id, mode: z.enum(["soft_deactivate", "permanent_discard"]).catch("soft_deactivate"), discard_reason: text(1000) }), run: (ctx, input) => this.competitors.remove(ctx, input) }),
      defineAction({ ...work, name: "competitor_auto_discovery", input: z.object({}), run: (ctx) => this.competitors.discover(ctx) }),
      defineAction({ ...work, name: "detect_semantic_drift", input: z.object({}), run: (ctx) => this.shield.drift(ctx) }),
      defineAction({ ...work, name: "trigger_recovery", input: z.object({ ticket_id: z.union([z.string().max(64), z.number().int().transform(String)]).nullish(), message: text(5000) }), run: (ctx, input) => this.shield.recover(ctx, input) }),
      defineAction({ ...work, name: "hunt_competitor_vulnerability", risk: "critical", input: z.object({ competitor_id: id }), run: (ctx, input) => this.sword.hunt(ctx, input) }),
      defineAction({ ...work, name: "analyze_feature_gap", input: z.object({}), run: (ctx) => this.sword.gaps(ctx) }),
      defineAction({ ...work, name: "monitor_pricing", input: z.object({}), run: (ctx) => this.sword.pricing(ctx) }),
      defineAction({ ...work, name: "predict_strike", input: z.object({}), run: (ctx) => this.sword.predict(ctx) }),
      defineAction({
        // Approving in the hub does this by itself. Here it is tried again.
        ...work, name: "execute_action", risk: "critical", input: z.object({ operations_intake_id: id }),
        run: async (ctx, input) => {
          const intake = input.operations_intake_id ? await this.db.operations_intake.findFirst({ where: { id: input.operations_intake_id, organization_id: ctx.organizationId, tag_source: RIM_SOURCE } }) : null;
          if (!intake) throw refuse("INTAKE_NOT_FOUND", "This request was not found.");
          if (!["executed", "approved"].includes(intake.intake_status)) throw refuse("NOT_APPROVED", "Nobody approved this yet. Decide about it in the operations hub.", { intake_status: intake.intake_status });
          const done = await this.executor.run(intake);
          if (done.overall_status === "failed") throw refuse("EXECUTION_FAILED", done.detail, { ...done });
          return { status: "ok", ...done };
        },
      }),
      defineAction({
        ...work, name: "track_outcome",
        input: z.object({ source_skill: z.string().max(60).nullish(), source_record_id: id, outcome: z.enum(OUTCOMES).nullish(), outcome_metrics: z.record(z.string().max(60), z.union([z.string().max(500), z.number(), z.boolean()])).nullish(), learning_tags: z.array(z.string().max(60)).max(10).nullish() }),
        run: async (ctx, input) => {
          const skill = LEARNERS.find((l) => l === input.source_skill);
          if (!skill || !input.source_record_id) throw refuse("MISSING_SOURCE", "Say what this is the outcome of.");
          const about = await this.subject(ctx.organizationId, skill, input.source_record_id);
          const outcome = input.outcome ?? "not_evaluated";
          if (skill === "trigger_recovery" && outcome === "paradox_confirmed") await this.db.rim_recovery_candidates.update({ where: { id: input.source_record_id }, data: { became_advocate: true } });
          const metric = await this.learning.record(ctx.organizationId, skill, input.source_record_id, outcome, { metrics: input.outcome_metrics ?? undefined, tags: input.learning_tags?.length ? input.learning_tags : about.tags, confidence: about.confidence });
          return { status: "ok", rim_learning_metrics_id: metric.id, outcome, confidence_delta: metric.confidence_delta };
        },
      }),
      defineAction({
        ...work, name: "update_learning", input: z.object({ rim_learning_metrics_id: id }),
        run: async (ctx, input) => {
          const metric = input.rim_learning_metrics_id ? await this.db.rim_learning_metrics.findFirst({ where: { id: input.rim_learning_metrics_id, organization_id: ctx.organizationId } }) : null;
          if (!metric) throw refuse("METRIC_NOT_FOUND", "This outcome was not found.");
          return { status: "ok", rim_learning_metrics_id: metric.id, ...(await this.learning.update(metric)) };
        },
      }),
    ]);
  }

  /** Only what is in this workspace can have an outcome. */
  private async subject(org: string, skill: (typeof LEARNERS)[number], recordId: string): Promise<{ tags: string[]; confidence: number | null }> {
    const where = { id: recordId, organization_id: org };
    const none = () => refuse("RECORD_NOT_FOUND", "What this is the outcome of is not here.");
    if (skill === "trigger_recovery") {
      const row = await this.db.rim_recovery_candidates.findFirst({ where });
      if (!row) throw none();
      return { tags: [row.offer_type, ...row.signals], confidence: row.churn_probability };
    }
    if (skill === "hunt_competitor_vulnerability") {
      const row = await this.db.rim_competitor_events.findFirst({ where });
      if (!row) throw none();
      return { tags: [row.type], confidence: row.confidence };
    }
    const found = skill === "analyze_feature_gap" ? await this.db.rim_feature_gaps.count({ where }) : skill === "detect_semantic_drift" ? await this.db.rim_drift_snapshots.count({ where }) : skill === "competitor_auto_discovery" ? await this.db.competitors.count({ where })
      : Number(Boolean(await tableOf(this.db, skill).findFirst({ where, select: { id: true } })));
    if (!found) throw none();
    return { tags: [], confidence: null };
  }
}

