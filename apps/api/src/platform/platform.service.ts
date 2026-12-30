import { Injectable, OnModuleInit } from "@nestjs/common";
import type { Prisma, users } from "@prisma/client";
import { aiPolicy } from "../common/ai-scope";
import { Db } from "../common/db";
import { AiQuotaError } from "../ai/failures";
import { undated } from "../ai/models";
import { cut } from "../common/http";
import { Cache } from "../common/redis";

export interface PlatformSettings {
  registration_open: boolean;
  /** Everybody can look, only platform admins can change things. */
  maintenance: boolean;
  maintenance_message: string | null;
  support_email: string | null;
  /** Off holds back every message to customers, in every workspace. */
  send_enabled: boolean;
  ai_enabled: boolean;
  /** The agent that works in the whole workspace, on every page. */
  agent_enabled: boolean;
  /** The three parts of the website section. A single workspace can still be closed. */
  website_builder: boolean;
  website_hosting: boolean;
  website_analytics: boolean;
  /** Dollars a month for the builder in all workspaces together. Empty means no limit. */
  website_monthly_usd: number | null;
  /** Empty means the model set on the server. */
  text_model: string | null;
  reasoning_model: string | null;
  image_model: string | null;
  /** Feature to model, for sections that need a better or a cheaper one. */
  feature_models: Record<string, string>;
  /** Stops every AI call at once, apart from the switch above. */
  ai_emergency_stop: boolean;
  /** Dollars a day for the whole platform. Empty means what the server says, 0 means no limit. */
  ai_global_daily_usd: number | null;
  ai_rate_limit_per_min: number | null;
  /** Dollars a month for one section in all workspaces together. */
  module_caps: Record<string, number>;
  /** Near the end of its allowance a workspace gets the cheaper models. */
  ai_auto_switch: boolean;
  ai_auto_switch_at: number;
  ai_economy_text_model: string | null;
  ai_economy_image_model: string | null;
  /** What customers pay for a dollar of AI. */
  ai_markup: number;
  /** A line when the AI of a customer costs more than they pay. Empty address means every platform admin. */
  ops_alerts_enabled: boolean;
  ops_alert_email: string | null;
}

const DEFAULTS: PlatformSettings = {
  registration_open: true, maintenance: false, maintenance_message: null, support_email: null, send_enabled: true, ai_enabled: true, agent_enabled: true, website_builder: true, website_hosting: true, website_analytics: true, website_monthly_usd: null, text_model: null, reasoning_model: null, image_model: null, feature_models: {},
  ai_emergency_stop: false, ai_global_daily_usd: null, ai_rate_limit_per_min: null, module_caps: {}, ai_auto_switch: false, ai_auto_switch_at: 90, ai_economy_text_model: null, ai_economy_image_model: null, ai_markup: 3, ops_alerts_enabled: true, ops_alert_email: null,
};
const KEY = "platform:5";
const SECONDS = 60;

export interface KnownModel {
  provider: string | null;
  kind: string;
  active: boolean;
  is_default: boolean;
  multiplier: number;
  input: number | null;
  output: number | null;
  image: number | null;
}
export interface Known extends PlatformSettings {
  rules: { feature: string; body: string }[];
  models: Record<string, KnownModel>;
  providers: Record<string, { enabled: boolean; priority: number; monthly_budget: number | null }>;
  routes: Record<string, { default_model: string | null; fallback_model: string | null }>;
}

/** What the owner of the platform decided for every workspace. Kept in the cache, because every request asks. */
@Injectable()
export class PlatformService implements OnModuleInit {
  constructor(private readonly db: Db, private readonly cache: Cache) {}

  onModuleInit(): void {
    aiPolicy.check = async () => {
      if (!(await this.known()).ai_enabled) throw new AiQuotaError("ai_disabled", "The AI is switched off for now. Please try again later.", 503);
    };
    aiPolicy.model = async (kind, feature) => {
      const s = await this.known();
      return (kind === "text" ? s.feature_models[feature] : null) || s[`${kind}_model`] || (kind === "reasoning" ? (s.feature_models[feature] ?? "") : "");
    };
    aiPolicy.rules = async (feature) => (await this.known()).rules.filter((r) => r.feature === "all" || r.feature === feature).map((r) => r.body);
    aiPolicy.price = async (model) => {
      const { models } = await this.known();
      return models[model] ?? models[undated(model)] ?? null;
    };
  }

  async settings(): Promise<PlatformSettings> {
    const { rules: _r, models: _m, providers: _p, routes: _o, ...settings } = await this.known();
    return settings;
  }

  async save(values: Partial<PlatformSettings>): Promise<PlatformSettings> {
    const row = await this.db.platform_settings.findUnique({ where: { id: "main" } });
    const next = { ...DEFAULTS, ...((row?.values ?? {}) as object), ...values } as unknown as Prisma.InputJsonObject;
    await this.db.platform_settings.upsert({ where: { id: "main" }, create: { id: "main", values: next }, update: { values: next } });
    await this.changed();
    return this.settings();
  }

  /** Call after changing anything `known` reads. */
  changed(): Promise<void> {
    return this.cache.forget(KEY);
  }

  /** Keeps what a platform admin did. Nothing in the program changes or deletes these rows. */
  async log(admin: Pick<users, "id" | "email"> | null, action: string, entity: string, id?: string | null, label?: string | null, details?: object): Promise<void> {
    // Dates and amounts become plain text here, the way the screen shows them.
    const plain = details && (JSON.parse(JSON.stringify(details)) as Prisma.InputJsonObject);
    await this.db.platform_log.create({ data: { user_id: admin?.id, user_email: admin?.email, action, entity, entity_id: id, label: label ? cut(label, 200) : null, details: plain } });
  }

  known(): Promise<Known> {
    return this.cache.remember(KEY, SECONDS, async () => {
      const [row, rules, models, providers, routes] = await Promise.all([
        this.db.platform_settings.findUnique({ where: { id: "main" } }),
        this.db.platform_prompts.findMany({ where: { kind: "rule", active: true }, orderBy: { created_at: "asc" }, take: 50, select: { feature: true, body: true } }),
        this.db.ai_models.findMany({ take: 500, orderBy: [{ sort: "asc" }, { name: "asc" }] }),
        this.db.ai_providers.findMany(),
        this.db.ai_feature_routes.findMany(),
      ]);
      const price = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
      return {
        ...DEFAULTS, ...((row?.values ?? {}) as Partial<PlatformSettings>), rules,
        models: Object.fromEntries(models.map((m) => [m.name, { provider: m.provider, kind: m.kind, active: m.active, is_default: m.is_default, multiplier: Number(m.cost_multiplier), input: price(m.input_price), output: price(m.output_price), image: price(m.image_price) }])),
        providers: Object.fromEntries(providers.map((p) => [p.key, { enabled: p.enabled, priority: p.priority, monthly_budget: price(p.monthly_budget) }])),
        routes: Object.fromEntries(routes.map((r) => [r.module_key, { default_model: r.default_model, fallback_model: r.fallback_model }])),
      };
    });
  }
}
