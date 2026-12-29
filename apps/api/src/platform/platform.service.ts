import { Injectable, OnModuleInit } from "@nestjs/common";
import type { Prisma, users } from "@prisma/client";
import { aiPolicy } from "../common/ai-scope";
import { Db } from "../common/db";
import { ApiError, cut } from "../common/http";
import { Cache } from "../common/redis";

export interface PlatformSettings {
  registration_open: boolean;
  /** Everybody can look, only platform admins can change things. */
  maintenance: boolean;
  maintenance_message: string | null;
  support_email: string | null;
  ai_enabled: boolean;
  /** Empty means the model set on the server. */
  text_model: string | null;
  reasoning_model: string | null;
  image_model: string | null;
  /** Feature to model, for sections that need a better or a cheaper one. */
  feature_models: Record<string, string>;
}

const DEFAULTS: PlatformSettings = {
  registration_open: true, maintenance: false, maintenance_message: null, support_email: null, ai_enabled: true, text_model: null, reasoning_model: null, image_model: null, feature_models: {},
};
const KEY = "platform";
const SECONDS = 60;

interface Known extends PlatformSettings {
  rules: { feature: string; body: string }[];
  prices: Record<string, { input: number | null; output: number | null; image: number | null }>;
}

/** What the owner of the platform decided for every workspace. Kept in the cache, because every request asks. */
@Injectable()
export class PlatformService implements OnModuleInit {
  constructor(private readonly db: Db, private readonly cache: Cache) {}

  onModuleInit(): void {
    aiPolicy.check = async () => {
      if (!(await this.known()).ai_enabled) throw new ApiError(503, "The AI is switched off for now. Please try again later.");
    };
    aiPolicy.model = async (kind, feature) => {
      const s = await this.known();
      return (kind === "text" ? s.feature_models[feature] : null) || s[`${kind}_model`] || (kind === "reasoning" ? (s.feature_models[feature] ?? "") : "");
    };
    aiPolicy.rules = async (feature) => (await this.known()).rules.filter((r) => r.feature === "all" || r.feature === feature).map((r) => r.body);
    aiPolicy.price = async (model) => {
      const { prices } = await this.known();
      return prices[model] ?? prices[model.replace(/-\d{4}-\d{2}-\d{2}$/, "")] ?? null;
    };
  }

  async settings(): Promise<PlatformSettings> {
    const { rules: _r, prices: _p, ...settings } = await this.known();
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

  private known(): Promise<Known> {
    return this.cache.remember(KEY, SECONDS, async () => {
      const [row, rules, models] = await Promise.all([
        this.db.platform_settings.findUnique({ where: { id: "main" } }),
        this.db.platform_prompts.findMany({ where: { kind: "rule", active: true }, orderBy: { created_at: "asc" }, take: 50, select: { feature: true, body: true } }),
        this.db.ai_models.findMany({ take: 500 }),
      ]);
      const price = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
      return {
        ...DEFAULTS, ...((row?.values ?? {}) as Partial<PlatformSettings>), rules,
        prices: Object.fromEntries(models.map((m) => [m.name, { input: price(m.input_price), output: price(m.output_price), image: price(m.image_price) }])),
      };
    });
  }
}
