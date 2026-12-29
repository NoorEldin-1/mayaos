import { AiFailure } from "../../ai/failures";
import { extractJson } from "../../ai/json";
import type { AiMessage, AiOptions, AiResult } from "../../ai/providers";
import { env } from "../../integrations/meta/graph";
import { examplesFor } from "./examples";
import { type PartContext, type PartKey, TEMPLATES } from "./templates";

/**
 * The library is written in eight calls, because one call for everything writes everything too thin.
 * Without a required part the whole run fails and the version in use stays; without another one only its fields are missing.
 * The second wave needs the names of the pillars from b1.
 */
export interface Part {
  key: PartKey;
  wave: number;
  required: boolean;
  temperature: number;
  maxTokens: number;
}
const part = (key: PartKey, wave: number, required: boolean, temperature: number, maxTokens = 10_000): Part => ({ key, wave, required, temperature, maxTokens });
/** In the order they are put together: what comes later wins, so the forbidden lists of d replace those of a1. */
export const PARTS: readonly Part[] = [
  part("a1", 1, true, 0.3), part("a2", 1, true, 0.3), part("a3", 1, false, 0.3), part("b1", 1, true, 0.4), part("b3", 1, false, 0.4, 6000), part("c", 1, true, 0.3), part("b2", 2, false, 0.5), part("d", 2, false, 0.3),
];
export const WAVES = [...new Set(PARTS.map((p) => p.wave))];

/** Scripts that take far more tokens for the same text. */
const WIDE = new Set(["ar", "arabic", "he", "hebrew", "fa", "persian", "farsi", "ur", "urdu", "zh", "chinese", "ja", "japanese", "ko", "korean", "th", "thai", "hi", "hindi", "ru", "russian"]);

export function budgetOf(p: Part, c: PartContext): number {
  // Only this one grows with the business: it writes about every channel.
  const base = p.key === "c" ? Math.min(1500 + 800 * Math.max(1, c.visual.length), 10_000) : p.maxTokens;
  return c.languages.some((l) => WIDE.has(l.toLowerCase())) ? Math.floor(base * 1.5) : base;
}

/** `seed` picks the examples, so that a part tried again sees the same ones. */
export function callFor(p: Part, c: PartContext, seed: string): { skill: string; messages: AiMessage[]; options: AiOptions } {
  const examples = process.env.ONBOARDING_CALIBRATION_ENABLED === "false" ? [] : examplesFor(p.key, c.industry, Number(env("ONBOARDING_CALIBRATION_PER_CALL") || 3), `${seed}:${p.key}`);
  const calibration = examples.length
    ? `\n\n=== EXAMPLES ===\nThese are from finished libraries of OTHER industries. Match how deep and concrete they are; never reuse their words, claims or position.\n${examples.map((e) => `--- ${e.industry} ---\n${JSON.stringify(e.example, null, 2)}`).join("\n\n")}\n=== END OF EXAMPLES ===`
    : "";
  return {
    skill: `prompt_part_${p.key}`,
    messages: [{ role: "system", content: TEMPLATES[p.key](c) + calibration }, { role: "user", content: c.profile }],
    options: { model: env("ONBOARDING_PROMPT_MODEL") || undefined, maxTokens: budgetOf(p, c), temperature: p.temperature, json: true },
  };
}

/** Half an answer can still be read as JSON, and would put half a library in the place of a whole one. */
export function readPart(p: Part, result: AiResult): Record<string, unknown> {
  if (/^(max_tokens|length)$/i.test(result.finish ?? "")) throw new AiFailure(`Prompt part ${p.key} was cut off at the token limit.`, "truncated");
  const value = extractJson(result.text);
  if (!value || Array.isArray(value) || !Object.keys(value).length) throw new AiFailure(`Prompt part ${p.key} returned nothing that can be read.`, "empty_response");
  return value as Record<string, unknown>;
}
