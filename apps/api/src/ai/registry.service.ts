import { Injectable } from "@nestjs/common";
import { env } from "../integrations/meta/graph";
import { Db } from "../common/db";
import { featureOfModule } from "../business/modules";
import { Known, KnownModel, PlatformService } from "../platform/platform.service";
import { configured } from "./gateway";
import { ProviderKey, providerOfName, serverFallbacks, serverModel } from "./models";

export type ModelKind = "text" | "image";
const PROVIDERS: readonly ProviderKey[] = ["openai", "gemini", "claude", "cloudflare", "cloudflare_run"];
/** Pictures of partners are paid from the same Cloudflare account. */
const account = (provider: string): string => (provider === "cloudflare_run" ? "cloudflare" : provider);

/**
 * Which model serves what. The platform admin decides, and what they left open comes from the settings of the server.
 * AI_REGISTRY_ENABLED=false goes back to the server's settings alone.
 */
@Injectable()
export class AiRegistry {
  constructor(private readonly platform: PlatformService, private readonly db: Db) {}

  private async known(): Promise<Known | null> {
    return env("AI_REGISTRY_ENABLED") === "false" ? null : this.platform.known();
  }
  private async row(model: string): Promise<KnownModel | null> {
    return (await this.known())?.models[model] ?? null;
  }

  async providerFor(model: string): Promise<ProviderKey | null> {
    const chosen = (await this.row(model))?.provider as ProviderKey | undefined;
    return chosen && PROVIDERS.includes(chosen) ? chosen : providerOfName(model);
  }

  /** The section's own model, then the platform's, then the server's. */
  async defaultModel(kind: ModelKind, module?: string | null): Promise<string> {
    const known = await this.known();
    if (!known) return serverModel(kind);
    // A route pins a text model: a picture must not be asked from it.
    const own = kind === "text" && module ? known.routes[module]?.default_model || known.feature_models[featureOfModule(module)] || known.feature_models[module] : null;
    const first = Object.entries(known.models).find(([, m]) => m.kind === kind && m.is_default && m.active)?.[0];
    return own || first || known[`${kind}_model`] || serverModel(kind);
  }

  async fallbacks(kind: ModelKind, module?: string | null): Promise<string[]> {
    const known = await this.known();
    if (!known) return serverFallbacks(kind);
    const own = kind === "text" && module ? known.routes[module]?.fallback_model : null;
    const chain = [...(own ? [own] : []), ...serverFallbacks(kind)].filter((m) => known.models[m]?.active !== false);
    const ranked = await Promise.all(chain.map(async (m) => ({ m, rank: known.providers[account((await this.providerFor(m)) ?? "")]?.priority ?? 100 })));
    return [...new Set(ranked.sort((a, b) => a.rank - b.rank).map((r) => r.m))];
  }

  async modelEnabled(model: string): Promise<boolean> {
    return (await this.row(model))?.active ?? true;
  }
  async providerEnabled(provider: string): Promise<boolean> {
    return (await this.known())?.providers[account(provider)]?.enabled ?? true;
  }

  async providerOverBudget(provider: string): Promise<boolean> {
    const budget = (await this.known())?.providers[account(provider)]?.monthly_budget;
    if (!budget || budget <= 0) return false;
    const now = new Date();
    const { _sum } = await this.db.ai_usage.aggregate({ where: { provider: account(provider), created_at: { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) } }, _sum: { cost: true } });
    return Number(_sum.cost ?? 0) >= budget;
  }

  /** The server can reach it, nobody switched it off, and its money for the month is not gone. */
  async usable(provider: ProviderKey): Promise<boolean> {
    return configured(provider) && (await this.providerEnabled(provider)) && !(await this.providerOverBudget(provider));
  }
}
