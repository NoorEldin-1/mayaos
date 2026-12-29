import type { AiCall } from "../common/ai-scope";
import { env } from "../integrations/meta/graph";

export type ProviderKey = "openai" | "gemini" | "claude" | "cloudflare" | "cloudflare_run";

/** Free or nearly so, and always there when Cloudflare is set up. */
export const CF_TEXT = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const CF_IMAGE = "@cf/black-forest-labs/flux-1-schnell";

/** US dollars per million tokens: [input, output]. AI_PRICES (JSON) and the registry of the platform come before these. */
const PRICES: Record<string, [number, number]> = {
  "gpt-4o-mini": [0.15, 0.6],
  "gpt-4o": [2.5, 10],
  "gpt-4.1-nano": [0.1, 0.4],
  "gpt-4.1-mini": [0.4, 1.6],
  "gpt-4.1": [2, 8],
  "gpt-5-nano": [0.05, 0.4],
  "gpt-5-mini": [0.25, 2],
  "gpt-5": [1.25, 10],
  "gemini-2.5-flash": [0.075, 0.3],
  "gemini-3.1-flash-lite": [0.1, 0.4],
  [CF_TEXT]: [0.29, 2.25],
  "@cf/meta/llama-3.1-8b-instruct-fast": [0.028, 0.19],
  "@cf/meta/llama-3.1-8b-instruct": [0.028, 0.19],
  "openai/gpt-4.1": [2, 8],
  "text-embedding-3-small": [0.02, 0],
};

/** US dollars for one picture. */
const IMAGE_PRICES: Record<string, number> = {
  "gemini-3.1-flash-image": 0.039, "gemini-3-pro-image": 0.065, "dall-e-3": 0.04, "dall-e-3-hd": 0.08, "gpt-image-1": 0.042, "gpt-image-2": 0.042,
  [CF_IMAGE]: 0, "openai/gpt-image-2": 0.042, "google/nano-banana-2": 0.04,
};
/** Partner models that make pictures are served at another address of Cloudflare. */
const CF_RUN = ["openai/gpt-image-2", "google/nano-banana-2"];

/** Answers name the dated version: "gpt-4o-mini-2024-07-18". */
export const undated = (model: string): string => model.replace(/-\d{4}-\d{2}-\d{2}$/, "");

/** Null when the price is not known: a made-up cost is worse than none. */
export function costOf({ model, input = 0, output = 0, images = 0 }: Pick<AiCall, "model" | "input" | "output" | "images">): number | null {
  if (images && !input && !output) return null;
  let extra: Record<string, [number, number]> = {};
  try {
    extra = JSON.parse(process.env.AI_PRICES || "{}");
  } catch {
    // A typo in the setting must not stop the AI.
  }
  const prices = { ...PRICES, ...extra };
  const price = prices[model] ?? prices[undated(model)];
  return price ? (input * price[0] + output * price[1]) / 1_000_000 : null;
}
export const imagePrice = (model: string): number | null => IMAGE_PRICES[model] ?? IMAGE_PRICES[undated(model)] ?? null;

/** Who serves a model, read from its name. The registry can say otherwise. */
export function providerOfName(model: string): ProviderKey | null {
  if (CF_RUN.includes(model)) return "cloudflare_run";
  if (model.startsWith("@cf/") || model.includes("/")) return "cloudflare";
  if (/^(gpt|chatgpt|o\d|dall-e|whisper|tts|text-embedding)/.test(model)) return "openai";
  if (model.startsWith("gemini")) return "gemini";
  return model.startsWith("claude") ? "claude" : null;
}

const list = (value: string): string[] => value.split(",").map((v) => v.trim()).filter(Boolean);
export const serverModel = (kind: "text" | "image"): string => (kind === "text" ? env("AI_DEFAULT_TEXT_MODEL", "OPENAI_MODEL") || "gpt-4o-mini" : env("AI_DEFAULT_IMAGE_MODEL", "OPENAI_IMAGE_MODEL") || "gpt-image-2");
export const serverFallbacks = (kind: "text" | "image"): string[] =>
  list(kind === "text" ? (process.env.AI_TEXT_FALLBACKS ?? "gpt-4o-mini,gemini-2.5-flash") : (process.env.AI_IMAGE_FALLBACKS ?? "gpt-image-1,gemini-3.1-flash-image,dall-e-3"));
