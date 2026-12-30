import { Injectable, Logger } from "@nestjs/common";
import type { z } from "zod";
import { featureOfModule } from "../business/modules";
import { aiMeter, aiPolicy, AiCall } from "../common/ai-scope";
import { env, type Json } from "../integrations/meta/graph";
import { AiFailure, AiQuotaError, classify, isTerminal } from "./failures";
import { configured, gateway, notConfigured, refused, runUrl, send, storedKeys } from "./gateway";
import { extractJson } from "./json";
import { CF_IMAGE, CF_TEXT, imagePrice, ProviderKey } from "./models";
import { AiMessage, AiOptions, AiResult, chatWith, imageWith, streamWith } from "./providers";
import { QuotaService } from "./quota.service";
import { AiRegistry } from "./registry.service";

/** Who a call is for and what it does. After a call that gave nothing, `failure` says why. */
export interface AiCallMeta {
  organizationId: string | null;
  userId?: string | null;
  /** "ai-sales": decides which section pays. */
  fn: string;
  /** "sales": decides the model and the rules. */
  module: string;
  /** "generate_message": what exactly was asked. */
  skill?: string;
  failure?: { code: string; message: string };
  /** The model that answered. */
  model?: string;
}
/** For the `ai_error` of an answer: null when the call worked. */
export const aiError = (meta: AiCallMeta, failed: boolean): string | null => (failed ? (meta.failure?.code ?? "empty_response") : null);

const flat = (name: string, otherwise: number): number => Number(process.env[name] || otherwise);
const EMBED_BATCH = 96;

/**
 * The one way to the AI: asks whether the money allows it, tries one model after another, and writes down what it cost.
 * A failure gives null and never breaks the caller; only a refusal over money or a switch is thrown.
 */
@Injectable()
export class AiSpine {
  private readonly log = new Logger("ai");

  constructor(private readonly quota: QuotaService, private readonly registry: AiRegistry) {}

  text(meta: AiCallMeta, system: string, user: string, options: AiOptions = {}): Promise<string | null> {
    return this.quiet(meta, async () => (await this.chat(meta, ask(system, user), { temperature: 0.4, maxTokens: 1000, ...options })).text.trim() || null);
  }

  json<T>(meta: AiCallMeta, system: string, user: string, schema: z.ZodType<T>, options: AiOptions = {}): Promise<T | null> {
    return this.quiet(meta, async () => {
      const { text } = await this.chat(meta, ask(system, user), { temperature: 0.3, maxTokens: 1000, json: true, ...options });
      const read = schema.safeParse(extractJson(text));
      return read.success ? read.data : null;
    });
  }

  /** Throws when every model failed; `text` and `json` are the calm versions. */
  async chat(meta: AiCallMeta, messages: AiMessage[], options: AiOptions = {}): Promise<AiResult> {
    await this.quota.assertCanSpend(meta);
    return this.chain(meta, messages, options);
  }

  /** Independent calls at the same time: one decision about the money, a record for each. */
  async many<K extends string>(meta: AiCallMeta, calls: Record<K, { skill: string; messages: AiMessage[]; options?: AiOptions }>): Promise<Record<K, AiResult>> {
    const entries = Object.entries(calls) as [K, { skill: string; messages: AiMessage[]; options?: AiOptions }][];
    if (!entries.length) return {} as Record<K, AiResult>;
    await this.quota.assertCanSpend(meta);
    return Object.fromEntries(await Promise.all(entries.map(async ([key, c]) => [key, await this.chain({ ...meta, skill: c.skill }, c.messages, c.options ?? {})]))) as Record<K, AiResult>;
  }

  /** Only the first model: half an answer cannot be taken back and started again by another one. */
  async stream(meta: AiCallMeta, messages: AiMessage[], options: AiOptions, onText: (text: string) => void): Promise<AiResult> {
    await this.quota.assertCanSpend(meta);
    const [model] = await this.textModels(meta, options);
    const result = await streamWith(await this.serving(model, options), model, await this.ruled(meta, messages), options, onText);
    await this.record(meta, result, { requested_model: options.model, source: options.source });
    return result;
  }

  /** One list of numbers for each text, in the same order. */
  embed(meta: AiCallMeta, texts: string[]): Promise<number[][] | null> {
    return this.quiet(meta, async () => {
      if (!texts.length) return [];
      await this.quota.assertCanSpend(meta);
      const { provider, model } = await this.embedder();
      const all: number[][] = [];
      for (let i = 0; i < texts.length; i += EMBED_BATCH) {
        const part = texts.slice(i, i + EMBED_BATCH);
        const res = provider === "openai" ? await send("openai", "/embeddings", { model, input: part }) : await send("cloudflare", runUrl(model), { text: part });
        if (!res.ok) throw await refused(provider, res);
        const json = (await res.json()) as Json;
        const vectors = (provider === "openai" ? [...((json.data ?? []) as Json[])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding) : json.result?.data) as number[][] | undefined;
        await this.record(meta, { provider, model, input: Number(json.usage?.prompt_tokens ?? 0), output: 0 }, provider === "cloudflare" ? { cost: 0 } : {});
        if (vectors?.length !== part.length) throw new AiFailure("The AI service answered with too few vectors.", "empty_response");
        all.push(...vectors.map((v) => v.map(Number)));
      }
      return all;
    });
  }

  /** Kept beside each vector, because vectors of two models cannot be compared. */
  async embedder(): Promise<{ provider: "openai" | "cloudflare"; model: string }> {
    const provider = await this.either();
    return { provider, model: provider === "openai" ? env("AI_EMBEDDING_MODEL") || "text-embedding-3-small" : env("AI_EMBEDDING_CF_MODEL") || "@cf/baai/bge-base-en-v1.5" };
  }

  /** `cost`, in dollars, for who knows how long the sound is. */
  transcribe(meta: AiCallMeta, audio: Buffer, filename: string, cost?: number): Promise<string | null> {
    return this.quiet(meta, async () => {
      await this.quota.assertCanSpend(meta);
      const provider = await this.either();
      let model = "whisper-1";
      let text: unknown;
      if (provider === "openai") {
        const form = new FormData();
        form.set("file", new Blob([new Uint8Array(audio)]), filename);
        form.set("model", model);
        const res = await send("openai", "/audio/transcriptions", form);
        if (!res.ok) throw await refused("openai", res);
        text = ((await res.json()) as Json).text;
      } else {
        model = env("AI_WHISPER_CF_MODEL") || "@cf/openai/whisper-large-v3-turbo";
        // The two models of Cloudflare take the sound in different shapes.
        const res = await send("cloudflare", runUrl(model), { audio: model.includes("turbo") ? audio.toString("base64") : [...audio] });
        if (!res.ok) throw await refused("cloudflare", res);
        text = ((await res.json()) as Json).result?.text;
      }
      // Paid by the minute, and the length is not known here: a careful flat price keeps the limits honest.
      await this.record(meta, { provider, model, input: 0, output: 0 }, { cost: Math.max(cost ?? 0, flat("AI_WHISPER_FLAT_COST", 0.05)) });
      return String(text ?? "").trim() || null;
    });
  }

  /** The most natural voice that is set up. An empty text gives an empty sound. */
  speak(meta: AiCallMeta, text: string, _language: "ar" | "en"): Promise<Buffer | null> {
    return this.quiet(meta, async () => {
      await this.quota.assertCanSpend(meta);
      const words = text.slice(0, flat("AI_TTS_MAX_CHARS", 1200)).trim();
      if (!words) return Buffer.alloc(0);
      const cost = flat("AI_TTS_FLAT_COST", 0.02);
      const voices: { provider: "elevenlabs" | "openai" | "cloudflare"; ready: boolean; model: string; ask: (model: string) => Promise<Response> }[] = [
        {
          provider: "elevenlabs", ready: Boolean(env("ELEVENLABS_API_KEY")), model: env("AI_TTS_ELEVENLABS_MODEL") || "eleven_flash_v2_5",
          ask: (model) => send("elevenlabs", `/text-to-speech/${env("AI_TTS_ELEVENLABS_VOICE") || "21m00Tcm4TlvDq8ikWAM"}?output_format=mp3_44100_128`, { text: words, model_id: model }, { Accept: "audio/mpeg" }),
        },
        { provider: "openai", ready: await this.registry.usable("openai"), model: env("AI_TTS_OPENAI_MODEL") || "gpt-4o-mini-tts", ask: (model) => send("openai", "/audio/speech", { model, voice: env("AI_TTS_OPENAI_VOICE") || "alloy", input: words, response_format: "mp3" }) },
        { provider: "cloudflare", ready: await this.registry.usable("cloudflare"), model: env("AI_TTS_CF_MODEL") || "@cf/deepgram/aura-1", ask: (model) => send("cloudflare", runUrl(model), { text: words }) },
      ];
      let last: Error = new AiFailure("No speech provider is configured: not configured.", "ai_not_configured");
      for (const v of voices.filter((x) => x.ready)) {
        try {
          const res = await v.ask(v.model);
          if (!res.ok) throw await refused(v.provider, res);
          const sound = Buffer.from(await res.arrayBuffer());
          await this.record(meta, { provider: v.provider, model: v.model, input: 0, output: 0 }, { cost });
          return sound;
        } catch (e) {
          last = e as Error;
          this.log.warn(`${meta.fn}: ${v.provider} could not speak (${classify(e)})`);
        }
      }
      throw last;
    });
  }

  /** The words in a picture, or a short description when it holds none. */
  ocr(meta: AiCallMeta, image: Buffer): Promise<string | null> {
    const prompt = "Transcribe ALL text visible in this image, verbatim. If there is no readable text, briefly describe what the image shows.";
    return this.quiet(meta, async () => {
      await this.quota.assertCanSpend(meta);
      if ((await this.either()) === "openai") {
        const url = `data:${typeOf(image)};base64,${image.toString("base64")}`;
        // Asked directly: the next model of the chain might not see the picture and make something up.
        const result = await chatWith("openai", env("AI_VISION_MODEL") || "gpt-4o-mini", [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url } }] }], { maxTokens: 1024 });
        await this.record(meta, result);
        return result.text.trim() || null;
      }
      const model = env("AI_VISION_CF_MODEL") || "@cf/llava-hf/llava-1.5-7b-hf";
      const res = await send("cloudflare", runUrl(model), { image: [...image], prompt, max_tokens: 1024 });
      if (!res.ok) throw await refused("cloudflare", res);
      const said = ((await res.json()) as Json).result?.description;
      await this.record(meta, { provider: "cloudflare", model, input: 0, output: 0 }, { cost: flat("AI_WHISPER_FLAT_COST", 0.05) });
      return String(said ?? "").trim() || null;
    });
  }

  /** The bytes of the picture; where to keep them is up to the caller. */
  image(meta: AiCallMeta, prompt: string, options: { model?: string; aspect?: string; allowByok?: boolean } = {}): Promise<{ bytes: Buffer; model: string } | null> {
    return this.quiet(meta, async () => {
      await this.quota.assertCanSpend(meta);
      return this.each(meta, await this.imageModels(meta, options), options, async (provider, model) => {
        const bytes = await imageWith(provider, model, prompt, options.aspect);
        await this.record(meta, { provider, model, input: 0, output: 0 }, { images: 1, cost: imagePrice(model) ?? undefined, requested_model: options.model });
        return { bytes, model };
      }, false);
    });
  }

  /** Whether anything that writes text can be reached: for screens that say the AI needs setting up. */
  async ready(): Promise<boolean> {
    for (const model of [await this.registry.defaultModel("text"), ...(await this.registry.fallbacks("text"))]) {
      const provider = await this.registry.providerFor(model);
      if (provider && (await this.registry.usable(provider))) return true;
    }
    return false;
  }

  /* ── Which model ────────────────────────────────────────────────────── */

  /** The model and the ones to try after it. */
  async textModels(meta: Pick<AiCallMeta, "organizationId" | "module">, options: AiOptions = {}): Promise<string[]> {
    const first = options.model ?? (await this.quota.economyModel("text", meta.organizationId)) ?? (await this.registry.defaultModel("text", meta.module));
    const chain = [first, ...(await this.registry.fallbacks("text", meta.module))];
    if (storedKeys(options.allowByok)) return [...new Set([...chain, CF_TEXT])];
    return [...new Set(await Promise.all(chain.map((m) => this.usableModel(m))))];
  }

  async imageModels(meta: Pick<AiCallMeta, "organizationId" | "module">, options: { model?: string; allowByok?: boolean } = {}): Promise<string[]> {
    const first = options.model ?? (await this.quota.economyModel("image", meta.organizationId)) ?? (await this.registry.defaultModel("image", meta.module));
    const chain = [...new Set([first, ...(await this.registry.fallbacks("image", meta.module))])];
    if (storedKeys(options.allowByok)) return [...new Set([...chain, CF_IMAGE])];
    const providers = await Promise.all(chain.map((m) => this.registry.providerFor(m)));
    if (gateway().enabled && gateway().workersOnly) {
      const ours = chain.filter((_, i) => providers[i] === "cloudflare" || providers[i] === "cloudflare_run");
      return ours.length ? ours : [CF_IMAGE];
    }
    const reachable = await Promise.all(providers.map((p) => p !== null && this.registry.usable(p)));
    return !reachable.some(Boolean) && (await this.registry.usable("cloudflare")) ? [...chain, CF_IMAGE] : chain;
  }

  /** A model whose service is not set up gives way to the default one, so that the request still runs. */
  async usableModel(model: string): Promise<string> {
    const provider = await this.registry.providerFor(model);
    if (provider && (await this.registry.usable(provider))) return model;
    const instead = await this.registry.defaultModel("text");
    return gateway().enabled && gateway().workersOnly && (await this.registry.providerFor(instead)) !== "cloudflare" ? CF_TEXT : instead;
  }

  /** Sound and vectors: Cloudflare where the whole server runs on it, or where nothing else is set up. */
  private async either(): Promise<"openai" | "cloudflare"> {
    const cloudflare = await this.registry.usable("cloudflare");
    if (cloudflare && (await this.registry.providerFor(await this.registry.defaultModel("text"))) === "cloudflare") return "cloudflare";
    if (await this.registry.usable("openai")) return "openai";
    if (cloudflare) return "cloudflare";
    throw notConfigured("openai");
  }

  private async serving(model: string, options: { allowByok?: boolean }): Promise<ProviderKey> {
    const provider = await this.registry.providerFor(model);
    if (!provider) throw new AiFailure(`No provider mapped for model [${model}].`, "ai_not_configured");
    if (!storedKeys(options.allowByok) && !(await this.registry.usable(provider))) throw new AiFailure(`${provider} is ${configured(provider) ? "switched off or over its budget" : "not configured"}.`, "ai_not_configured");
    return provider;
  }

  /* ── Doing it ───────────────────────────────────────────────────────── */

  private async chain(meta: AiCallMeta, messages: AiMessage[], options: AiOptions): Promise<AiResult> {
    const ready = await this.ruled(meta, messages);
    return this.each(meta, await this.textModels(meta, options), options, async (provider, model) => {
      const result = await chatWith(provider, model, ready, options);
      await this.record(meta, result, { requested_model: options.model, source: options.source });
      meta.model = result.model;
      return result;
    }, true);
  }

  private async each<T>(meta: AiCallMeta, models: string[], options: { allowByok?: boolean }, work: (provider: ProviderKey, model: string) => Promise<T>, stopWhenWrong: boolean): Promise<T> {
    let last: unknown;
    for (const model of models) {
      try {
        return await work(await this.serving(model, options), model);
      } catch (e) {
        if (e instanceof AiQuotaError) throw e;
        last = e;
        const code = classify(e);
        this.log.warn(`${meta.fn}${meta.skill ? `:${meta.skill}` : ""}: ${model} failed (${code})`);
        if (stopWhenWrong && isTerminal(code)) break;
      }
    }
    throw new AiFailure(last instanceof Error ? last.message : "No AI model could be tried.", classify(last));
  }

  /** The rules of the platform come last, so they win over everything above them. */
  private async ruled(meta: AiCallMeta, messages: AiMessage[]): Promise<AiMessage[]> {
    const rules = await aiPolicy.rules(featureOfModule(meta.module));
    if (!rules.length) return messages;
    const text = `Rules of the platform, always followed (keep the answer format asked for above):\n${rules.map((r) => `- ${r}`).join("\n")}`;
    const at = messages.map((m) => m.role).lastIndexOf("system");
    return at < 0 ? [{ role: "system", content: text }, ...messages] : messages.map((m, i) => (i === at && typeof m.content === "string" ? { ...m, content: `${m.content}\n\n${text}` } : m));
  }

  private record(meta: AiCallMeta, r: { provider: string; model: string; input: number; output: number }, extra: Partial<AiCall> = {}): Promise<void> {
    const requested = extra.requested_model && extra.requested_model !== r.model ? extra.requested_model : undefined;
    return aiMeter.record({ ...r, ...extra, requested_model: requested, by: { organizationId: meta.organizationId, userId: meta.userId ?? null, feature: featureOfModule(meta.module) }, fn: meta.fn, skill: meta.skill });
  }

  private async quiet<T>(meta: AiCallMeta, work: () => Promise<T | null>): Promise<T | null> {
    meta.failure = undefined;
    try {
      const result = await work();
      if (result === null) meta.failure = { code: "empty_response", message: "The AI returned an empty result." };
      return result;
    } catch (e) {
      // A refusal over money must be seen by the person who asked. Everything else has a plan B.
      if (e instanceof AiQuotaError || (e as { getStatus?: () => number }).getStatus?.() === 403) throw e;
      meta.failure = { code: classify(e), message: (e as Error).message };
      return null;
    }
  }
}

const ask = (system: string, user: string): AiMessage[] => [{ role: "system", content: system }, { role: "user", content: user }];

function typeOf(image: Buffer): string {
  if (image[0] === 0x89 && image[1] === 0x50) return "image/png";
  if (image.subarray(0, 4).toString("latin1") === "RIFF") return "image/webp";
  return image.subarray(0, 3).toString("latin1") === "GIF" ? "image/gif" : "image/jpeg";
}
