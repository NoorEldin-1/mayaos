import { safeFetch } from "../common/ssrf";
import type { Json } from "../integrations/meta/graph";
import { AiFailure } from "./failures";
import { refused, runUrl, send } from "./gateway";
import type { ProviderKey } from "./models";

export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string | object[];
}
export interface AiOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** Ask for JSON where the service can promise it. */
  json?: boolean;
  /** This call may use a provider whose key is stored at Cloudflare. */
  allowByok?: boolean;
  source?: "api" | "batch";
}
export interface AiResult {
  text: string;
  model: string;
  provider: ProviderKey;
  input: number;
  output: number;
  /** Why it stopped writing, in the words of the service: "length" or "max_tokens" means the answer was cut off. */
  finish?: string;
}

const isClaude = (model: string): boolean => model.startsWith("anthropic/");
const words = (m: AiMessage): string => (typeof m.content === "string" ? m.content : m.content.map((p) => (p as { text?: string }).text ?? "").join("\n"));
/** Claude and Gemini take the instructions apart from the conversation. */
const split = (messages: AiMessage[]) => ({ system: messages.filter((m) => m.role === "system").map(words).join("\n").trim(), turns: messages.filter((m) => m.role !== "system") });

/** Newer models refuse settings that older ones need, so a refused setting is left out or renamed and the request sent again. */
async function tolerant(provider: "openai" | "claude" | "cloudflare", path: string, first: Json, extra?: Record<string, string>): Promise<Response> {
  let body = first;
  for (;;) {
    const res = await send(provider, path, body, extra);
    if (res.status !== 400) return res;
    const said = await res.clone().text();
    if (body.max_tokens !== undefined && said.includes("max_completion_tokens")) {
      const { max_tokens, ...rest } = body;
      body = { ...rest, max_completion_tokens: max_tokens };
    } else if (body.temperature !== undefined && said.includes("temperature")) {
      const { temperature: _t, ...rest } = body;
      body = rest;
    } else return res;
  }
}

function openAiBody(provider: "openai" | "cloudflare", model: string, messages: AiMessage[], o: AiOptions): Json {
  // OpenAI refuses JSON mode unless the word is somewhere in the request.
  const asked = o.json && provider === "openai" && !messages.some((m) => /json/i.test(words(m))) ? [{ role: "system", content: "Answer as JSON." }, ...messages] : messages;
  return {
    model, messages: asked, ...(o.temperature !== undefined ? { temperature: o.temperature } : {}), ...(o.maxTokens ? { max_tokens: o.maxTokens } : {}),
    // Cloudflare ignores it; its answers are read by extractJson.
    ...(o.json && provider === "openai" ? { response_format: { type: "json_object" } } : {}),
  };
}

const claudeBody = (model: string, messages: AiMessage[], o: AiOptions): Json => {
  const { system, turns } = split(messages);
  return {
    model, max_tokens: o.maxTokens ?? 1024, messages: turns.map((m) => ({ role: m.role, content: words(m) })), ...(system ? { system } : {}), ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
  };
};

export async function chatWith(provider: ProviderKey, model: string, messages: AiMessage[], o: AiOptions): Promise<AiResult> {
  if (provider === "claude" || (provider === "cloudflare" && isClaude(model))) {
    // Through Cloudflare the other address answers for Claude without any text.
    const res = await tolerant(provider, "/messages", claudeBody(model, messages, o), { "anthropic-version": process.env.ANTHROPIC_VERSION || "2023-06-01" });
    if (!res.ok) throw await refused(provider, res);
    const json = (await res.json()) as Json;
    // A model that thinks first answers with the thinking before the text.
    const text = ((json.content ?? []) as Json[]).filter((b) => typeof b?.text === "string").map((b) => b.text).join("");
    return { text, model: provider === "claude" ? String(json.model ?? model) : model, provider, input: Number(json.usage?.input_tokens ?? 0), output: Number(json.usage?.output_tokens ?? 0), finish: json.stop_reason };
  }
  if (provider === "gemini") {
    const { system, turns } = split(messages);
    const res = await send("gemini", `/models/${model}:generateContent`, {
      contents: turns.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: words(m) }] })), ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      ...(o.json || o.temperature !== undefined || o.maxTokens
        ? { generationConfig: { ...(o.json ? { responseMimeType: "application/json" } : {}), ...(o.temperature !== undefined ? { temperature: o.temperature } : {}), ...(o.maxTokens ? { maxOutputTokens: o.maxTokens } : {}) } }
        : {}),
    });
    if (!res.ok) throw await refused("gemini", res);
    const json = (await res.json()) as Json;
    return { text: ((json.candidates?.[0]?.content?.parts ?? []) as Json[]).map((p) => p.text ?? "").join(""), model, provider, input: Number(json.usageMetadata?.promptTokenCount ?? 0), output: Number(json.usageMetadata?.candidatesTokenCount ?? 0), finish: json.candidates?.[0]?.finishReason };
  }
  if (provider === "cloudflare_run") throw new AiFailure(`No provider mapped for model [${model}].`);
  const res = await tolerant(provider, "/chat/completions", openAiBody(provider, model, messages, o));
  if (!res.ok) throw await refused(provider, res);
  const json = (await res.json()) as Json;
  return { text: String(json.choices?.[0]?.message?.content ?? ""), model: String(json.model ?? model), provider, input: Number(json.usage?.prompt_tokens ?? 0), output: Number(json.usage?.completion_tokens ?? 0), finish: json.choices?.[0]?.finish_reason };
}

/** Hands over each piece as it arrives. Services that cannot do that hand over everything at the end. */
export async function streamWith(provider: ProviderKey, model: string, messages: AiMessage[], o: AiOptions, onText: (text: string) => void): Promise<AiResult> {
  if ((provider !== "openai" && provider !== "cloudflare") || isClaude(model)) {
    const whole = await chatWith(provider, model, messages, o);
    if (whole.text) onText(whole.text);
    return whole;
  }
  const res = await tolerant(provider, "/chat/completions", { ...openAiBody(provider, model, messages, o), stream: true, stream_options: { include_usage: true } });
  if (!res.ok || !res.body) throw await refused(provider, res);
  const result: AiResult = { text: "", model, provider, input: 0, output: 0 };
  const decoder = new TextDecoder();
  let rest = "";
  const read = (line: string) => {
    const data = /^data:\s*(\{.*)/.exec(line)?.[1];
    if (!data) return;
    let piece: Json;
    try {
      piece = JSON.parse(data) as Json;
    } catch {
      return;
    }
    const text = piece.choices?.[0]?.delta?.content;
    if (text) {
      result.text += text;
      onText(text);
    }
    if (piece.model) result.model = String(piece.model);
    if (piece.usage) Object.assign(result, { input: Number(piece.usage.prompt_tokens ?? 0), output: Number(piece.usage.completion_tokens ?? 0) });
  };
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop()!;
    lines.forEach(read);
  }
  read(rest);
  return result;
}

async function download(url: string): Promise<Buffer> {
  const { status, body } = await safeFetch(url);
  if (status !== 200 || !body.length) throw new AiFailure("The picture could not be downloaded.", "provider_error");
  return body;
}
const fromBase64 = (text: string): Buffer => Buffer.from(text.replace(/^data:[^,]*,/, ""), "base64");

export async function imageWith(provider: ProviderKey, model: string, prompt: string, aspect?: string): Promise<Buffer> {
  if (provider === "openai") {
    // Square is the one size that every model takes.
    const res = await send("openai", "/images/generations", { model, prompt, n: 1, size: "1024x1024", ...(model.startsWith("gpt-image") ? { quality: process.env.OPENAI_IMAGE_QUALITY || "medium" } : {}) });
    if (!res.ok) throw await refused("openai", res);
    const image = ((await res.json()) as Json).data?.[0];
    if (image?.b64_json) return fromBase64(image.b64_json);
    if (image?.url) return download(image.url);
  } else if (provider === "gemini") {
    const res = await send("gemini", `/models/${model}:generateContent`, { contents: [{ parts: [{ text: prompt }] }] });
    if (!res.ok) throw await refused("gemini", res);
    const parts = (((await res.json()) as Json).candidates?.[0]?.content?.parts ?? []) as Json[];
    const data = parts.find((p) => p.inlineData?.data)?.inlineData.data;
    if (data) return fromBase64(data);
  } else if (provider === "cloudflare" || provider === "cloudflare_run") {
    const partner = provider === "cloudflare_run";
    const res = await send("cloudflare", runUrl(partner ? undefined : model), partner ? { model, input: { prompt, ...(aspect ? { aspect_ratio: aspect } : {}) } } : { prompt });
    if (!res.ok) throw await refused("cloudflare", res);
    const json = (await res.json()) as Json;
    let found = json.result?.result ?? json.result?.image ?? json.result?.response ?? json.result?.b64_json ?? json.image;
    if (found && typeof found === "object") found = found.b64_json ?? found.image ?? found.url ?? found.data ?? found[0];
    // The link they answer with stops working, so the picture itself is fetched.
    if (typeof found === "string" && found) return found.startsWith("http") ? download(found) : fromBase64(found);
  } else throw new AiFailure(`No provider mapped for model [${model}].`);
  throw new AiFailure("The AI service returned no picture.", "empty_response");
}
