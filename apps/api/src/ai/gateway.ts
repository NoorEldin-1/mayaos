import { env } from "../integrations/meta/graph";
import { AiFailure } from "./failures";
import type { ProviderKey } from "./models";

type Direct = Exclude<ProviderKey, "cloudflare_run"> | "elevenlabs";
const LABEL: Record<Direct, string> = { openai: "OpenAI", gemini: "Gemini", claude: "Anthropic", cloudflare: "Cloudflare Workers AI", elevenlabs: "ElevenLabs" };
const PATH: Record<string, string> = { openai: "openai", gemini: "google-ai-studio/v1beta", claude: "anthropic/v1", cloudflare: "workers-ai/v1" };
const ALIAS: Record<string, string> = { openai: "CF_BYOK_ALIAS_OPENAI", gemini: "CF_BYOK_ALIAS_GOOGLE", claude: "CF_BYOK_ALIAS_ANTHROPIC" };

const on = (name: string, otherwise = false): boolean => (process.env[name] ? /^(1|true|yes|on)$/i.test(process.env[name]!) : otherwise);

/**
 * One Cloudflare gateway in front of every provider, or none (the default).
 * `byok`: the keys of the providers are stored at Cloudflare. `workersOnly`: only the models of Cloudflare can be reached.
 */
export const gateway = () => ({ enabled: on("AI_GATEWAY_ENABLED"), byok: on("AI_GATEWAY_BYOK", true), workersOnly: on("AI_GATEWAY_WORKERS_ONLY") });
/** A single call may use a key stored at Cloudflare even where everything else stays on the models of Cloudflare. */
export const storedKeys = (allowed?: boolean): boolean => Boolean(allowed) && gateway().enabled && gateway().byok;

export function providerKey(provider: Direct): string {
  if (provider === "openai") return env("OPENAI_API_KEY");
  if (provider === "gemini") return env("GEMINI_API_KEY", "GOOGLE_AI_API_KEY");
  if (provider === "claude") return env("ANTHROPIC_API_KEY");
  return provider === "cloudflare" ? env("CF_AI_TOKEN", "CLOUDFLARE_TOKEN") : env("ELEVENLABS_API_KEY");
}

export function baseUrl(provider: Direct): string {
  if (gateway().enabled && provider !== "elevenlabs") {
    const base = (env("CF_AI_GATEWAY_BASE") || "https://gateway.ai.cloudflare.com/v1").replace(/\/+$/, "");
    return `${base}/${env("CF_ACCOUNT_ID")}/${env("AI_GATEWAY_SLUG", "CF_AI_GATEWAY")}/${PATH[provider]}`;
  }
  if (provider === "openai") return env("OPENAI_BASE_URL") || "https://api.openai.com/v1";
  if (provider === "gemini") return env("GEMINI_BASE_URL") || "https://generativelanguage.googleapis.com/v1beta";
  if (provider === "claude") return env("ANTHROPIC_BASE_URL") || "https://api.anthropic.com/v1";
  if (provider === "elevenlabs") return env("ELEVENLABS_BASE_URL") || "https://api.elevenlabs.io/v1";
  const account = env("CF_ACCOUNT_ID", "CLOUDFLARE_ACCOUNT_ID");
  return env("CF_AI_BASE_URL") || (account ? `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1` : "");
}

/** Whether the server can reach a provider at all. The registry may still have it switched off. */
export function configured(provider: ProviderKey): boolean {
  const name = provider === "cloudflare_run" ? "cloudflare" : provider;
  if (name === "cloudflare" && !baseUrl("cloudflare")) return false;
  const { enabled, byok, workersOnly } = gateway();
  if (enabled && workersOnly) return name === "cloudflare";
  return (enabled && byok) || Boolean(providerKey(name));
}

/** The address of one of Cloudflare's own models; without a model, the address its partners' models share. */
export function runUrl(model?: string): string {
  const base = baseUrl("cloudflare");
  const tail = model ? `/${model}` : "";
  if (base.includes("/workers-ai/v1")) return base.replace("/workers-ai/v1", model ? `/workers-ai${tail}` : "/ai/run");
  return base.includes("/ai/v1") ? base.replace("/ai/v1", `/ai/run${tail}`) : `${base.replace(/\/+$/, "")}${tail || "/run"}`;
}

function headers(provider: Direct): Record<string, string> {
  const { enabled, byok } = gateway();
  const own = !(enabled && byok) || provider === "elevenlabs";
  const key = providerKey(provider);
  const token = provider === "elevenlabs" ? "" : env("CF_AIG_TOKEN");
  const alias = enabled && byok && ALIAS[provider] ? env(ALIAS[provider]) : "";
  return {
    ...(token ? { "cf-aig-authorization": `Bearer ${token}` } : {}),
    ...(alias ? { "cf-aig-byok-alias": alias } : {}),
    // Asked for by the protocol itself, also when Cloudflare adds the key.
    ...(provider === "claude" ? { "anthropic-version": env("ANTHROPIC_VERSION") || "2023-06-01" } : {}),
    ...(provider === "claude" && own && key ? { "x-api-key": key } : {}),
    ...(provider === "gemini" && own && key ? { "x-goog-api-key": key } : {}),
    ...(provider === "elevenlabs" && key ? { "xi-api-key": key } : {}),
    // The key of Cloudflare is ours to hold, so it goes along even then.
    ...((provider === "cloudflare" || (provider === "openai" && own)) && key ? { Authorization: `Bearer ${key}` } : {}),
  };
}

/** One request to a provider, tried again when the network or the provider stumbles. */
export async function send(provider: Direct, path: string, body: object | FormData, extra: Record<string, string> = {}): Promise<Response> {
  const url = path.startsWith("http") ? path : baseUrl(provider) + path;
  const form = body instanceof FormData;
  const times = Math.max(1, Number(env("AI_RETRY_TIMES")) || 3);
  const pause = Number(process.env.AI_RETRY_SLEEP_MS || 500);
  for (let attempt = 1; ; attempt++) {
    let res: Response | null = null;
    let error: Error | null = null;
    try {
      res = await fetch(url, {
        method: "POST", headers: { ...headers(provider), ...(form ? {} : { "Content-Type": "application/json" }), ...extra },
        body: form ? body : JSON.stringify(body), signal: AbortSignal.timeout((Number(env("AI_TIMEOUT")) || 120) * 1000),
      });
    } catch (e) {
      error = e as Error;
    }
    if (res && (res.ok || (res.status !== 429 && res.status < 500))) return res;
    // A second long wait would keep the person in front of the screen for minutes.
    if (attempt >= times || error?.name === "TimeoutError") {
      if (res) return res;
      throw new AiFailure(`${LABEL[provider]} did not answer: ${error?.name === "TimeoutError" ? "timed out" : (error?.message ?? "")}`, "provider_down");
    }
    await new Promise((r) => setTimeout(r, pause));
  }
}

export async function refused(provider: Direct, res: Response): Promise<AiFailure> {
  return new AiFailure(`${LABEL[provider]} error ${res.status}: ${(await res.text().catch(() => "")).slice(0, 1000)}`);
}

export const notConfigured = (provider: Direct): AiFailure => new AiFailure(`${LABEL[provider]} is not configured.`, "ai_not_configured");
