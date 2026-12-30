import { captionTemplate, directives, hashtagPool, type Persona, pillarBlock, resolveCta } from "./persona";
import { LIMITS } from "./platforms";

/** Goes up when this file changes what it asks for, not when the library of a workspace does. */
export const CAPTION_VERSION = 1;
const DEFAULT_LIMIT = 2200;

/** What suits each network, where the brand has nothing of its own to say about it. */
const SHAPE: Record<string, { hashtags: string; emoji: string; structure: string }> = {
  instagram: { hashtags: "5-8", emoji: "light — 1–3 as punctuation, not decoration", structure: "Hook line → 2–3 short body lines → CTA → blank line → hashtag block" },
  facebook: { hashtags: "2-4", emoji: "moderate", structure: "Opening line → short context or story → CTA with link" },
  linkedin: { hashtags: "3-5", emoji: "minimal — section markers at most", structure: "Hook → line break → 3–5 short paragraphs → takeaway → CTA → hashtags" },
  tiktok: { hashtags: "3-5", emoji: "higher than other platforms", structure: "Single hook line → hashtags inline, no paragraphs" },
  x: { hashtags: "1-2", emoji: "0–1", structure: "One complete thought — no preamble, no sign-off" },
  whatsapp: { hashtags: "0", emoji: "conversational", structure: "Direct conversational message to one person, one clear ask" },
};

export interface Brief {
  platform: string;
  topic: string;
  pillar_id?: string | null;
  cta_id?: string | null;
  hook_angle?: string | null;
  tone?: string | null;
}

/** Who the brand is goes into the instructions; what this post is about goes into the message. */
export function captionRequest(brief: Brief, persona: Persona) {
  const platform = (brief.platform || "instagram").toLowerCase();
  const shape = SHAPE[platform] ?? SHAPE.instagram;
  const own = captionTemplate(persona, platform);
  const limit = LIMITS[platform] ?? DEFAULT_LIMIT;
  const pool = hashtagPool(persona, brief.pillar_id);
  const cta = resolveCta(persona, brief.cta_id || own.cta, platform, brief.pillar_id);
  const angle = (brief.hook_angle || own.hook || "").trim();
  const count = own.hashtags ?? shape.hashtags;
  const user = [
    pillarBlock(persona, brief.pillar_id),
    `TOPIC: ${brief.topic}${angle ? `\nANGLE: ${angle}` : ""}${brief.tone?.trim() ? `\nTONE OF THIS POST: ${brief.tone.trim()}` : ""}`,
    `STRUCTURE (follow this shape${/<[^>]+>/.test(own.template) ? "; words between < and > say what to write there and are never printed" : ""}):\n${own.template || shape.structure}\n\nHASHTAG COUNT: ${count}\nEMOJI: ${own.emoji ?? shape.emoji}\nMAX CHARACTERS: ${limit}`,
    cta && `CTA (use this exact text): ${cta.text}${cta.context ? `\nCONTEXT: ${cta.context}` : ""}`,
    pool.tags.length ? `HASHTAGS: choose ${count} from this list only, without '#'. Do not invent hashtags.\n${pool.tags.join(" · ")}` : `HASHTAGS: ${count} relevant to the topic, without '#'.`,
    'Return STRICT JSON: {"caption":"...","hashtags":["..."],"cta":"..."}',
  ].filter(Boolean).join("\n\n");
  return {
    system: directives(persona), user, maxTokens: 1500, temperature: 0.6, cta_id: cta?.id || null, hashtag_fallback: pool.fallback, stripped: own.stripped, template_matched: own.matched, limit,
    prompt_id: `mkt_caption_${platform}_v${CAPTION_VERSION}`, prompt_version: CAPTION_VERSION,
  };
}
