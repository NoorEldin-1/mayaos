import { Injectable } from "@nestjs/common";
import { aiMeter, aiPolicy, aiScope } from "../common/ai-scope";
import { ApiError } from "../common/http";
import { safeFetch } from "../common/ssrf";
import { bearer, call, env, getAs, Json, postJson } from "../integrations/meta/graph";

/** Tests point this at a stand-in. */
export const API = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
const VIDEO_LIMIT_MS = 9 * 60_000;

export const VIDEO_SECONDS = [4, 8, 12];
/** Drafts are published as they are, so nothing may be promised and left out, or made up. */
const COMPLETE = "Every post must be complete on its own: if it announces tips, steps or a list, write them out in the post. Never invent discounts, prices, offers or facts that were not given. Write plain text without Markdown, because social networks show the asterisks.";

export const VIDEO_TIERS: Record<string, { model: string; size: string }> = {
  "720p": { model: "sora-2", size: "720x1280" },
  pro_1024p: { model: "sora-2-pro", size: "1024x1792" },
  pro_1080p: { model: "sora-2-pro", size: "1080x1920" },
};

export interface PlanItem {
  channel: string;
  content?: string;
  day_offset?: number;
  time?: string;
  image_prompt?: string;
}

@Injectable()
export class AiService {
  isEnabled(): boolean {
    return Boolean(env("OPENAI_API_KEY"));
  }

  async generatePosts(topic: string, platform: string, count: number): Promise<string[]> {
    const data = await this.json(`You are a social media content expert. Generate ${count} engaging posts for ${platform} about the given topic. ${COMPLETE} Respond ONLY as JSON: {"posts":["post text"]}`, `Topic: ${topic}`);
    return strings(data.posts ?? data.content);
  }

  improve(content: string, platform: string): Promise<string> {
    return this.text(`You are a social media copywriter. Improve the following post for ${platform}. Return only the improved text.`, content);
  }

  async summarizePage(url: string): Promise<string> {
    this.key();
    const page = await safeFetch(url, {}, 5 * 1024 * 1024);
    const text = page.body.toString("utf8").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 3000);
    return this.text("Extract the main content from this webpage text and summarize it in 2-3 paragraphs.", text);
  }

  /** Exactly `perChannel` posts per channel for the next seven days; anything for another channel is dropped. */
  async contentPlan(brief: object, channels: string[], perChannel: number): Promise<PlanItem[]> {
    const data = await this.json(
      `You are an expert social media strategist. Build a content plan for the upcoming 7 days, with EXACTLY ${perChannel} posts per channel — no more, no fewer — for these channels: ${channels.join(", ")}. ` +
        `${COMPLETE} ` +
        "Match the brand voice, audience, and goals in the brief. Spread posts across different days and times. " +
        'Respond ONLY as JSON of the form: {"posts":[{"channel":"<one of the listed channels>","content":"caption text including relevant hashtags","day_offset":1,"time":"HH:MM","pillar":"the content theme","image_prompt":"a short image description, or empty string if no image"}]}',
      `Brand brief: ${JSON.stringify(brief)}`,
      "reasoning",
    );
    const counts = new Map<string, number>();
    return (Array.isArray(data.posts) ? (data.posts as PlanItem[]) : []).filter((p) => {
      if (!channels.includes(p?.channel)) return false;
      counts.set(p.channel, (counts.get(p.channel) ?? 0) + 1);
      return counts.get(p.channel)! <= perChannel;
    });
  }

  async reviewPerformance(context: object, rows: object[]): Promise<{ summary: string; recommendations: string[] }> {
    const data = await this.json(
      "You are a social media performance analyst. Given a brand context and a list of published posts with their engagement metrics, identify what is working and what to change. " +
        'Respond ONLY as JSON: {"summary":"2-4 sentence plain-language summary of what performed best (channels, times, themes) and why","recommendations":["concrete next-week change", "..."]}',
      `Context: ${JSON.stringify(context)}\nPosts: ${JSON.stringify(rows)}`,
      "reasoning",
    );
    return { summary: String(data.summary ?? "No clear pattern yet."), recommendations: strings(data.recommendations) };
  }

  async image(prompt: string): Promise<Buffer> {
    const json = await this.post("/images/generations", {
      model: (await aiPolicy.model("image", featureNow())) || env("OPENAI_IMAGE_MODEL") || "gpt-image-2", prompt, n: 1, size: "1024x1024", quality: env("OPENAI_IMAGE_QUALITY") || "medium",
    });
    const image = json.data?.[0];
    if (image?.b64_json) return Buffer.from(image.b64_json, "base64");
    if (image?.url) return (await safeFetch(image.url)).body;
    throw new Error("Image generation returned no image.");
  }

  /** Takes minutes, so only the worker calls it. */
  async video(prompt: string, seconds: number, tier: { model: string; size: string }): Promise<Buffer> {
    const { id } = await this.post("/videos", { ...tier, prompt, seconds: String(seconds) });
    if (!id) throw new Error("The video service did not return an id.");
    const deadline = Date.now() + VIDEO_LIMIT_MS;
    for (;;) {
      const { json } = await getAs(this.key(), `${API}/videos/${id}`);
      if (json.status === "completed") break;
      if (json.status === "failed") throw new Error(`Video generation failed: ${json.error?.message ?? "unknown error"}`);
      if (Date.now() > deadline) throw new Error("The video was not ready in time.");
      await new Promise((r) => setTimeout(r, 6000));
    }
    const file = await fetch(`${API}/videos/${id}/content?variant=video`, { headers: bearer(this.key()), signal: AbortSignal.timeout(120_000) });
    if (!file.ok) throw new Error(`Video download failed: HTTP ${file.status}`);
    return Buffer.from(await file.arrayBuffer());
  }

  /** The text of one post, piece by piece. */
  async *stream(topic: string, platform: string): AsyncGenerator<string> {
    await aiPolicy.check();
    await aiMeter.check();
    const res = await fetch(`${API}/chat/completions`, {
      method: "POST",
      headers: { ...bearer(this.key()), "Content-Type": "application/json" },
      body: JSON.stringify({ ...(await this.chat(`Generate an engaging ${platform} post about the topic. Be concise and impactful.`, topic)), stream: true, stream_options: { include_usage: true } }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok || !res.body) throw new ApiError(502, "The AI service did not answer.");
    for await (const piece of this.pieces(res)) {
      const text = piece.choices?.[0]?.delta?.content;
      if (text) yield text;
    }
  }

  /** What the service sends while it is still writing. */
  private async *pieces(res: Response): AsyncGenerator<Json> {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop()!;
      for (const line of lines) {
        const data = /^data: ?(\{.*)/.exec(line)?.[1];
        if (!data) continue;
        const piece = JSON.parse(data) as Json;
        if (piece.usage) await aiMeter.record({ model: String(piece.model ?? ""), input: piece.usage.prompt_tokens, output: piece.usage.completion_tokens });
        yield piece;
      }
    }
  }

  async json(system: string, user: string, kind: "text" | "reasoning" = "text"): Promise<Json> {
    const answer = await this.post("/chat/completions", { ...(await this.chat(system, user, kind)), response_format: { type: "json_object" } });
    try {
      return (JSON.parse(answer.choices?.[0]?.message?.content ?? "{}") as Json) ?? {};
    } catch {
      throw new ApiError(502, "The AI answer could not be read. Please try again.");
    }
  }

  /** One step of a conversation in which the model may ask for a tool. With `onText` its words are handed on while they are written. */
  async withTools(messages: object[], tools: object[], onText?: (text: string) => void): Promise<Json> {
    const { model } = await this.chat("", "");
    const [first, ...rest] = messages as { role: string; content: string }[];
    const body = { model, messages: first?.role === "system" ? [{ ...first, content: await this.ruled(first.content) }, ...rest] : messages, tools };
    if (!onText) return ((await this.post("/chat/completions", body)).choices?.[0]?.message as Json) ?? {};
    this.key();
    await aiPolicy.check();
    await aiMeter.check();
    const res = await fetch(`${API}/chat/completions`, { method: "POST", headers: { ...bearer(this.key()), "Content-Type": "application/json" }, body: JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } }), signal: AbortSignal.timeout(120_000) });
    // Some services answer in one piece, whatever was asked; and every one of them does so when it refuses.
    if (!res.ok || !res.headers.get("content-type")?.includes("event-stream")) {
      const json = ((await res.json().catch(() => null)) ?? {}) as Json;
      if (!res.ok) throw new ApiError(502, `AI: ${json.error?.message ?? `HTTP ${res.status}`}`);
      await aiMeter.record({ model: String(json.model ?? model), input: json.usage?.prompt_tokens, output: json.usage?.completion_tokens });
      const message = (json.choices?.[0]?.message as Json) ?? {};
      if (message.content) onText(String(message.content));
      return message;
    }
    let content = "";
    const calls: { id: string; type: "function"; function: { name: string; arguments: string } }[] = [];
    for await (const piece of this.pieces(res)) {
      if (piece.error) throw new ApiError(502, `AI: ${piece.error.message ?? "The answer broke off."}`);
      const delta = piece.choices?.[0]?.delta as Json | undefined;
      if (delta?.content) {
        content += delta.content;
        onText(String(delta.content));
      }
      for (const part of (Array.isArray(delta?.tool_calls) ? delta?.tool_calls : []) as Json[]) {
        const call = (calls[Number(part.index ?? 0)] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
        call.id ||= String(part.id ?? "");
        call.function.name += part.function?.name ?? "";
        call.function.arguments += part.function?.arguments ?? "";
      }
    }
    return { content: content || null, ...(calls.length ? { tool_calls: calls.filter(Boolean) } : {}) };
  }

  async text(system: string, user: string): Promise<string> {
    return String((await this.post("/chat/completions", await this.chat(system, user))).choices?.[0]?.message?.content ?? "").trim();
  }

  /** Asks a named model for one word; throws what the service says when it does not know it. */
  async probe(model: string): Promise<void> {
    await this.post("/chat/completions", { model, messages: [{ role: "user", content: "Answer with the word OK." }] });
  }

  private async chat(system: string, user: string, kind: "text" | "reasoning" = "text") {
    const model = (await aiPolicy.model(kind, featureNow())) || (kind === "reasoning" && env("OPENAI_REASONING_MODEL")) || env("OPENAI_MODEL") || "gpt-5.4-mini";
    return { model, messages: [{ role: "system", content: await this.ruled(system) }, { role: "user", content: user }] };
  }

  /** First who the AI is in this workspace, then the task. The rules of the platform come last, so they win over everything above them. */
  private async ruled(task: string): Promise<string> {
    const [rules, persona] = await Promise.all([aiPolicy.rules(featureNow()), aiPolicy.persona(aiScope.getStore()?.organizationId ?? null, featureNow())]);
    const system = persona && task ? `${persona}\n\n---\nTASK (its rules and its answer format come before the style above):\n${task}` : task;
    return rules.length ? `${system}\n\nRules of the platform, always followed (keep the answer format asked for above):\n${rules.map((r) => `- ${r}`).join("\n")}` : system;
  }

  private async post(path: string, body: object): Promise<Json> {
    this.key();
    await aiPolicy.check();
    await aiMeter.check();
    const res = path.startsWith("/images")
      ? await call(API + path, { method: "POST", headers: { ...bearer(this.key()), "Content-Type": "application/json" }, body: JSON.stringify(body) }, 180_000)
      : await postJson(this.key(), API + path, body);
    if (!res.ok) throw new ApiError(502, `AI: ${res.json.error?.message ?? `HTTP ${res.status}`}`);
    const { usage } = res.json;
    await aiMeter.record({
      model: String(res.json.model ?? (body as { model?: string }).model ?? ""), input: usage?.prompt_tokens ?? usage?.input_tokens, output: usage?.completion_tokens ?? usage?.output_tokens,
      images: path.startsWith("/images") ? 1 : 0,
    });
    return res.json;
  }

  private key(): string {
    const key = env("OPENAI_API_KEY");
    if (!key) throw new ApiError(503, "AI features require an OpenAI API key.");
    return key;
  }
}

const featureNow = (): string => aiScope.getStore()?.feature ?? "other";
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
