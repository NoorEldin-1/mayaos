import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { type AiCallMeta, aiError, AiSpine } from "../../ai/spine.service";
import { refuse } from "../../business/actions/registry";
import { AgentGrounding } from "../../business/knowledge/grounding";
import { WorkspacePrompts } from "../../business/onboarding/prompts.service";
import { sha256 } from "../../common/crypto";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { MediaService } from "../../media/media.service";
import { BrandService } from "./brand.service";
import { captionRequest } from "./caption";
import { withLogo } from "./overlay";
import { directives, findViolation, forbiddenTerms, type Persona, text } from "./persona";
import { ASPECT, pictureRequest, SQUARE } from "./picture";
import { cleanHashtags, PUBLISHABLE } from "./platforms";

/** Whose work it is and who asked for it. */
export interface Who { org: string; user: string | null }
export interface Ask { platform?: string | null; topic?: string | null; goal?: string | null; pillar_id?: string | null; cta_id?: string | null; hook_angle?: string | null; tone?: string | null; visual_style?: string | null }
export type Slide = { slide_number: number; title: string; key_message: string; image_prompt: string; image_url: string | null };
export interface Origin { prompt_id: string; prompt_version: number; prompt_source: "best_performing" | "active_tenant" | "universal_default" }
export type Picture = { id: string; url: string };

const AI_TAGS = 12;
const SLIDES = { min: 3, max: 10, usual: 5 };
const KEY: Record<string, string> = { generate_content: "content", generate_image: "image", generate_carousel: "carousel", generate_batch: "batch", build_campaign: "campaign", generate_plan: "plan", generate_plan_content: "plan_content", generate_content_plan: "content_plan" };
const loose = z.looseObject({});
const said = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const topicOf = (ask: Ask): string => {
  const topic = ask.topic?.trim() ?? "";
  if (!topic) throw refuse("MISSING_TOPIC", "Write what the post is about.");
  return topic;
};

/** Writes and draws. Nothing here saves a post: who asked decides what becomes of the result. */
@Injectable()
export class ContentWriter {
  constructor(
    private readonly db: Db, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly grounding: AgentGrounding, private readonly brand: BrandService, private readonly media: MediaService,
  ) {}

  meta(who: Who, skill: string): AiCallMeta {
    return { organizationId: who.org, userId: who.user, fn: "ai-marketing", module: "marketing", skill };
  }

  /** One question whose answer is data; null when there was none. */
  ask(meta: AiCallMeta, system: string, user: string, options: { temperature?: number; maxTokens?: number } = {}): Promise<Record<string, unknown> | null> {
    return this.ai.json(meta, system, user, loose, options);
  }

  async persona(org: string): Promise<Persona> {
    return ((await this.prompts.active(org)) ?? {}) as Persona;
  }

  /** The channels the AI writes for; any other becomes Instagram. */
  platform(asked: string | null | undefined): string {
    const p = (asked ?? "").toLowerCase();
    return (PUBLISHABLE as readonly string[]).includes(p) ? p : "instagram";
  }

  /** Which instructions made a post. A post that did very well lends its own to the next one of the same kind. */
  async origin(org: string, skill: string, platform: string, goal: string): Promise<Origin> {
    const prefix = `${["mkt", KEY[skill] ?? skill, platform, slug(goal)].filter(Boolean).join("_")}_`;
    const best = await this.db.posts.findFirst({
      where: { organization_id: org, prompt_id: { startsWith: prefix }, metric: { classification: "leading" } }, orderBy: { metric: { score: { sort: "desc", nulls: "last" } } }, select: { prompt_id: true, prompt_version: true },
    });
    if (best?.prompt_id) return { prompt_id: best.prompt_id, prompt_version: best.prompt_version ?? 1, prompt_source: "best_performing" };
    const active = await this.prompts.active(org);
    const version = active?.version ?? 1;
    return { prompt_id: `${prefix}v${version}`, prompt_version: version, prompt_source: active ? "active_tenant" : "universal_default" };
  }

  /** The words of a post with two other versions. A forbidden word gets one more try, and then nothing is given at all. */
  async copy(who: Who, ask: Ask, skill = "generate_content") {
    const platform = this.platform(ask.platform);
    const topic = topicOf(ask);
    const persona = await this.persona(who.org);
    const [origin, base, knowledge] = await Promise.all([this.origin(who.org, skill, platform, ask.goal ?? "engagement"), this.prompts.systemFor("marketing", who.org), this.grounding.brandKnowledge(who.org, topic)]);
    const req = captionRequest({ ...ask, platform, topic }, persona);
    const system = base + req.system + knowledge;
    const user = `${req.user}\n\nAlso return two alternative captions in the same voice, as "variation2" and "variation3" (same JSON object).`;
    const options = { temperature: req.temperature, maxTokens: req.maxTokens + 600 };
    const meta = this.meta(who, skill);
    let answer = await this.ai.json(meta, system, user, loose, options);
    const failed = answer === null;
    const terms = forbiddenTerms(persona);
    const first = said(answer?.caption);
    const hit = first && findViolation(first, terms);
    if (hit) {
      const again = await this.ai.json(this.meta(who, skill), system, `The previous attempt used the forbidden term "${hit}". Rewrite WITHOUT it or anything related.\n\n${user}`, loose, options);
      const caption = said(again?.caption);
      if (!caption || findViolation(caption, terms)) throw refuse("FORBIDDEN_TERM", `The AI kept using "${hit}", which your brand does not allow. Change the topic and try again.`, { term: hit, platform });
      answer = { ...again, cta: said(again?.cta) ?? answer?.cta };
    }
    // The other versions are chosen by hand, but a forbidden one is not even shown.
    const others = [answer?.variation2, answer?.variation3].map((v) => { const s = said(v); return s && !findViolation(s, terms) ? s : null; });
    return {
      platform, topic, caption: said(answer?.caption), hashtags: cleanHashtags(answer?.hashtags, AI_TAGS), cta: said(answer?.cta), cta_id: req.cta_id, variation2: others[0], variation3: others[1], ...origin,
      template_matched: req.template_matched, hashtag_fallback: req.hashtag_fallback, regenerated: hit !== null, limit_applied: req.limit, stripped: req.stripped, shape: req.prompt_id, pillar_id: ask.pillar_id ?? null, ai_failure: failed, ai_error: aiError(meta, failed),
    };
  }

  /** One picture for a post, in the brand's own style. */
  async picture(who: Who, ask: Ask & { style?: string | null; lighting?: string | null; color_palette?: string | null; composition?: string | null }) {
    const platform = (ask.platform ?? "instagram").toLowerCase();
    const topic = topicOf(ask);
    const persona = await this.persona(who.org);
    const spec = pictureRequest(persona, platform, topic, ask.pillar_id ?? null, (await this.brand.of(who.org)).primary_color, ask.hook_angle, ask.visual_style);
    const style = ask.style?.trim() || spec.visual_style || text(persona.image_base_style) || "photorealistic";
    const origin = await this.origin(who.org, "generate_image", platform, style);
    const meta = this.meta(who, "generate_image");
    const made = await this.image(meta, spec.prompt);
    return {
      platform, topic, picture: made?.picture ?? null, model: made?.model ?? null, logo_applied: made?.logo_applied ?? false, aspect_ratio: spec.aspect_ratio, image_style: style, lighting: ask.lighting?.trim() || spec.lighting, color_palette: ask.color_palette?.trim() || spec.color_palette,
      composition: ask.composition?.trim() || spec.composition, visual_style_id: spec.visual_style_id, style_fallback: spec.style_fallback, image_template_matched: spec.template_matched, ...origin, ai_failure: made === null, ai_error: aiError(meta, made === null),
    };
  }

  /** The words of every slide; their pictures come from `slidePicture`, one at a time. */
  async carousel(who: Who, ask: Ask & { style?: string | null; slide_count?: number | null }) {
    const platform = (ask.platform ?? "instagram").toLowerCase();
    const topic = topicOf(ask);
    const style = ask.style === "Realistic" ? "Realistic" : "Storytelling";
    const persona = await this.persona(who.org);
    const [origin, base, knowledge] = await Promise.all([this.origin(who.org, "generate_carousel", platform, style), this.prompts.systemFor("marketing", who.org), this.grounding.brandKnowledge(who.org, topic)]);
    const arc = arcOf(persona);
    const count = Math.max(SLIDES.min, Math.min(Math.trunc(Number(arc.slide_count)) || ask.slide_count || SLIDES.usual, SLIDES.max));
    const task = [
      "\n\n--- TASK: generate_carousel ---", `Design a ${count}-slide ${platform} carousel for the topic in the "${style}" style.`, `${arcBrief(arc)}Slide 1 is the Hook, the middle slides deliver Value, the last is a clear CTA.`,
      "For each slide give a concise title, key_message, and a vivid image_prompt.", "Return STRICT JSON:",
      '{"caption": "...", "hashtags": ["..."], "slides": [{"slide_number": 1, "title": "...", "key_message": "...", "image_prompt": "..."}]}',
    ].join("\n");
    const meta = this.meta(who, "generate_carousel");
    const answer = await this.ai.json(meta, base + directives(persona) + knowledge + task, `Topic: ${topic}\nPlatform: ${platform}\nStyle: ${style}${ask.tone?.trim() ? `\nTone: ${ask.tone.trim()}` : ""}`, loose, { maxTokens: 3000, temperature: 0.5 });
    const hit = findViolation([answer?.caption, ...slidesOf(answer?.slides, count).flatMap((s) => [s.title, s.key_message])].map(text).join("\n"), forbiddenTerms(persona));
    if (hit) throw refuse("FORBIDDEN_TERM", `The AI kept using "${hit}", which your brand does not allow. Change the topic and try again.`, { term: hit, platform });
    return {
      platform, topic, style, caption: said(answer?.caption), hashtags: cleanHashtags(answer?.hashtags, AI_TAGS), slides: slidesOf(answer?.slides, count), aspect_ratio: ASPECT, ...origin, ai_failure: answer === null, ai_error: aiError(meta, answer === null),
      look: pictureRequest(persona, platform, topic, null, (await this.brand.of(who.org)).primary_color, null, ask.visual_style).prompt,
    };
  }

  /** Every slide gets the same look after its own words. */
  async slidePicture(who: Who, slide: Slide, topic: string, look: string): Promise<Picture | null> {
    return (await this.image(this.meta(who, "generate_carousel"), `${slide.image_prompt || topic} ${look}`))?.picture ?? null;
  }

  /** Square, with the logo, in the library: every picture made for a post comes through here. */
  async image(meta: AiCallMeta, prompt: string): Promise<{ picture: Picture; model: string; logo_applied: boolean } | null> {
    const made = await this.ai.image(meta, `${prompt.trimEnd()} ${SQUARE}`, { aspect: ASPECT, allowByok: true });
    if (!made) return null;
    const { bytes, applied } = await this.stamp(meta.organizationId!, made.bytes);
    const item = await this.media.store(meta.organizationId!, "ai-image.png", bytes);
    return { picture: { id: item.id, url: this.media.url(item) }, model: made.model, logo_applied: applied };
  }

  async stamp(org: string, bytes: Buffer): Promise<{ bytes: Buffer; applied: boolean }> {
    return withLogo(bytes, await this.brand.logo(org));
  }

  /** Several subjects that lead up to one theme. The theme itself when the AI gives none. */
  async topics(who: Who, theme: string, count: number): Promise<string[]> {
    const n = Math.max(1, Math.min(count, 14));
    const system = `${await this.prompts.systemFor("marketing", who.org)}${directives(await this.persona(who.org))}\n\nGiven a weekly content theme, propose ${n} distinct, specific social post topics that ladder up to it. Return STRICT JSON: {"topics":["...","..."]}`;
    const answer = await this.ai.json(this.meta(who, "generate_batch"), system, `Theme: ${theme}\nCount: ${n}`, loose);
    const topics = (Array.isArray(answer?.topics) ? answer.topics : []).map(text).filter(Boolean).slice(0, n);
    return topics.length ? topics : [theme];
  }

  /** Whether a picture can be made at all. It is not kept and has no logo. */
  async test(who: Who) {
    const meta = this.meta(who, "test_gemini");
    const made = await this.ai.image(meta, "A simple test image: a single blue circle on a white background.", { aspect: ASPECT, allowByok: true });
    const key = made !== null || meta.failure?.code !== "ai_not_configured";
    return { ok: made !== null, key_present: key, model: made?.model ?? null, reason: made ? null : key ? "image_generation_failed" : "no_image_key_configured" };
  }
}

/** What is kept beside a post about how it was made. */
export function lineage(copy: Partial<Awaited<ReturnType<ContentWriter["copy"]>>> | null, picture: Partial<Awaited<ReturnType<ContentWriter["picture"]>>> | null, version: number | null): Prisma.InputJsonObject {
  const kept = {
    library_version: version, cta_id: copy?.cta_id, caption_prompt: copy?.shape, hashtag_fallback: copy?.hashtag_fallback, regenerated: copy?.regenerated, template_matched: copy?.template_matched, limit_applied: copy?.limit_applied,
    aspect_ratio: picture?.aspect_ratio, image_style: picture?.image_style, lighting: picture?.lighting, color_palette: picture?.color_palette, composition: picture?.composition, visual_style_id: picture?.visual_style_id, style_fallback: picture?.style_fallback,
    image_template_matched: picture?.image_template_matched, image_model: picture?.model, logo_applied: picture?.logo_applied,
  };
  return Object.fromEntries(Object.entries(kept).filter(([, v]) => v !== undefined && v !== null)) as Prisma.InputJsonObject;
}

/** Short and always the same for the same goal, so that posts of one kind can be compared. */
function slug(goal: string): string {
  const g = goal.trim().toLowerCase();
  if (!g) return "";
  return (g.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || sha256(g).slice(0, 12)).slice(0, 40);
}

function arcOf(persona: Persona): Record<string, unknown> {
  const arc = persona.narrative_arc;
  if (typeof arc === "string") return arc.trim() ? { primary_style: arc } : {};
  return arc && typeof arc === "object" && !Array.isArray(arc) ? (arc as Record<string, unknown>) : {};
}

function arcBrief(arc: Record<string, unknown>): string {
  const roles = Object.entries((arc["7_slide"] ?? arc.slides ?? {}) as Record<string, unknown>).filter(([, role]) => said(role)).map(([slide, role]) => `${slide}: ${said(role)}`);
  const lines = [text(arc.primary_style) && `Narrative style: ${text(arc.primary_style)}.`, text(arc.text_density) && `Text per slide: ${text(arc.text_density)}.`, roles.length && `Slide roles — ${roles.join("; ")}.`].filter(Boolean);
  return lines.length ? `${lines.join(" ")}\n` : "";
}

function slidesOf(raw: unknown, limit: number): Slide[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, limit).flatMap((s, i) => (s && typeof s === "object" && !Array.isArray(s)
    ? [{ slide_number: Math.trunc(Number(s.slide_number)) || i + 1, title: cut(text(s.title), 120), key_message: cut(text(s.key_message), 400), image_prompt: cut(text(s.image_prompt), 600), image_url: null }]
    : []));
}
