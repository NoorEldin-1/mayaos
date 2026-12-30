import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { Db } from "../../common/db";
import { ActionRegistry, defineAction, refuse } from "../actions/registry";
import { AUDITS, ticksOf, weightsOf } from "./scoring";
import { GoogleScoring, scoreRow, TASK_STATUSES, taskRow } from "./scoring.service";

/** Left out stays as it is, null empties it. */
const text = z.string().nullish();
const weight = z.coerce.number().min(0).max(1000).catch(25);

/** How well the business is found on Google, for a person, the agent or an automation. */
@Injectable()
export class GoogleScoringActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly db: Db, private readonly scoring: GoogleScoring) {}

  onModuleInit(): void {
    const all = { engine: "GoogleScoring", module: "google-scoring", via: ["http", "agent", "flow", "api"], risk: "safe", role: "USER" } as const;
    const look = { ...all, reads: true } as const;
    this.registry.register([
      defineAction({
        ...all, name: "setup_profile", role: "MANAGER",
        input: z.object({
          business_name: text, business_address: text, business_phone: text, business_category: text, google_place_id: text, website_url: text,
          local_seo_config: z.object({ target_keywords: z.array(z.unknown()).catch([]).transform((all) => all.filter((k): k is string => typeof k === "string" && k.trim() !== "").map((k) => k.trim().slice(0, 100)).slice(0, 50)), citations_count: z.coerce.number().int().min(0).max(100_000).catch(0) }).nullish(),
          scoring_weights: z.object({ reviews: weight, website_seo: weight, gbp: weight, local_seo: weight }).nullish(),
        }),
        run: async (ctx, input) => {
          const p = await this.scoring.setup(ctx.organizationId, input);
          return { status: "ok", profile: { ...subset(p), business_address: p.business_address, business_phone: p.business_phone, auto_refresh_hours: p.auto_refresh_hours } };
        },
      }),
      defineAction({
        ...all, name: "update_gbp_checklist", role: "MANAGER", input: z.object({ checklist: z.record(z.string(), z.unknown()).nullish(), item: z.string().max(40).nullish(), done: z.boolean().catch(true).default(true) }),
        run: async (ctx, input) => ({ status: "ok", gbp_checklist: await this.scoring.tick(ctx.organizationId, input) }),
      }),
      defineAction({ ...all, name: "calculate_score", input: z.object({}), run: async (ctx) => ({ status: "ok", ...scoreRow(await this.scoring.measure(ctx.organizationId)) }) }),
      defineAction({
        ...all, name: "run_audit", input: z.object({ audit_type: z.enum(AUDITS).catch("full") }),
        run: async (ctx, { audit_type }) => { const a = await this.scoring.audit(ctx.organizationId, audit_type); return { status: "ok", audit_id: a.id, audit_type: a.audit_type, issues: a.issues }; },
      }),
      defineAction({
        ...all, name: "update_task", input: z.object({ task_id: z.string().max(64).nullish(), status: z.string().max(40).nullish() }),
        run: async (ctx, { task_id, status }) => {
          const to = TASK_STATUSES.find((s) => s === status);
          if (!to) throw refuse("INVALID_STATUS", "Choose one of the listed statuses.");
          await this.scoring.move(ctx, task_id ?? "", to);
          return { status: "ok", task_id, task_status: to };
        },
      }),
      defineAction({ ...all, name: "generate_tasks", input: z.object({ language: z.enum(["ar", "en"]).catch("ar") }), run: (ctx, { language }) => this.scoring.suggest(ctx, language) }),
      defineAction({
        ...look, name: "get_dashboard", input: z.object({}),
        run: async (ctx) => {
          const org = ctx.organizationId;
          const [profile, latest, history, tasks] = await Promise.all([this.db.google_profiles.findUnique({ where: { organization_id: org } }), this.scoring.latest(org), this.scoring.history(org, 30), this.scoring.tasks(org, { status: ["open", "in_progress"], limit: 5 })]);
          return { status: "ok", profile: profile && subset(profile), latest: latest && scoreRow(latest), history, tasks: tasks.map(taskRow) };
        },
      }),
      defineAction({ ...look, name: "get_history", input: z.object({ limit: z.coerce.number().int().catch(30).transform((n) => Math.max(1, Math.min(100, n))) }), run: async (ctx, { limit }) => ({ status: "ok", history: await this.scoring.history(ctx.organizationId, limit) }) }),
      defineAction({
        ...look, name: "get_tasks", input: z.object({ status: z.enum(TASK_STATUSES).nullish().catch(null) }),
        run: async (ctx, { status }) => { const tasks = (await this.scoring.tasks(ctx.organizationId, { ...(status ? { status: [status] } : {}), limit: 100 })).map(taskRow); return { status: "ok", tasks, count: tasks.length }; },
      }),
    ]);
  }
}

const subset = (p: { business_name: string | null; business_category: string | null; google_place_id: string | null; website_url: string | null; gbp_checklist: unknown; local_seo_config: unknown; scoring_weights: unknown }) => ({
  business_name: p.business_name, business_category: p.business_category, google_place_id: p.google_place_id, website_url: p.website_url, gbp_checklist: ticksOf(p.gbp_checklist), local_seo_config: p.local_seo_config, scoring_weights: weightsOf(p.scoring_weights),
});
