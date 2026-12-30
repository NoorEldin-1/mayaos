import { Injectable } from "@nestjs/common";
import { aiError } from "../../ai/spine.service";
import { WorkspacePrompts } from "../../business/onboarding/prompts.service";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { directives, findViolation, forbiddenTerms, rowsOf, text } from "../../marketing/content/persona";
import { ContentWriter, type Who } from "../../marketing/content/writer.service";
import { AI_CTAS, ANGLES, angleOf, LENGTH, type Patterns, provenLine, webUrl } from "./rules";

export type Slot = { headline: string; primary_text: string; description: string; cta: string; angle: string; link_url?: string | null; image_prompt: string; image_url: string | null };
export interface Brief { product: string; objective: string; platform: string; description?: string | null; countries: string[] }

/** Writes the ads of a campaign and draws their pictures. Nothing is saved here, so a stop in the middle leaves nothing behind. */
@Injectable()
export class AdWriter {
  constructor(private readonly db: Db, private readonly writer: ContentWriter, private readonly prompts: WorkspacePrompts) {}

  origin(who: Who, brief: Pick<Brief, "platform" | "objective">) {
    return this.writer.origin(who.org, "build_campaign", brief.platform, brief.objective.toLowerCase());
  }

  /** Always as many as were asked for: what the AI leaves out is made from the brief itself. */
  async write(who: Who, brief: Brief, count: number): Promise<{ ads: Slot[]; name: string | null; ai_failure: boolean; ai_error: string | null }> {
    const [persona, base, proven] = await Promise.all([this.writer.persona(who.org), this.prompts.systemFor("marketing", who.org), this.proven(who.org, brief.objective, brief.platform)]);
    const task = [
      "\n\n--- TASK: build_campaign ---", `Create a ${brief.platform} ad campaign for objective ${brief.objective}, in the brand voice.`, `Produce ${count} ad variants, each using a DISTINCT angle from: ${ANGLES.join("|")}.`,
      `Constraints: headline ≤ ${LENGTH.headline} chars, primary_text ≤ ${LENGTH.primary_text} chars, description ≤ ${LENGTH.description} chars.`, `cta must be one of: ${AI_CTAS.join("|")}. Give each ad a vivid image_prompt.`,
      'Return STRICT JSON: {"name":"...","ads":[{"headline":"...","primary_text":"...","description":"...","cta":"...","angle":"...","image_prompt":"..."}]}',
    ].join("\n");
    const user = [`Product/Topic: ${brief.product}`, `Objective: ${brief.objective}`, `Platform: ${brief.platform}`, brief.countries.length && `Target countries: ${brief.countries.join(", ")}`, brief.description?.trim() && `Brief: ${cut(brief.description.trim(), 1000)}`].filter(Boolean).join("\n");
    const meta = this.writer.meta(who, "build_campaign");
    const answer = await this.writer.ask(meta, base + directives(persona) + task + proven, user, { maxTokens: 1500 });
    const terms = forbiddenTerms(persona);
    const written = rowsOf(answer?.ads).slice(0, count).map((a) => this.clean(a)).filter((a) => a.headline && a.primary_text && !findViolation(`${a.headline}\n${a.primary_text}\n${a.description}`, terms));
    // Together, because a person is waiting at the screen.
    const pictures = await Promise.all(written.map((a) => (a.image_prompt ? this.writer.image(this.writer.meta(who, "build_campaign"), a.image_prompt) : null)));
    const ads = written.map((a, i) => ({ ...a, image_url: pictures[i]?.picture.url ?? null }));
    return { ads: [...ads, ...this.plain(brief, count - ads.length, ads.length)], name: text(answer?.name) || null, ai_failure: answer === null, ai_error: aiError(meta, answer === null) };
  }

  private clean(a: Record<string, unknown>): Slot {
    return {
      headline: cut(text(a.headline), LENGTH.headline), primary_text: cut(text(a.primary_text), LENGTH.primary_text), description: cut(text(a.description), LENGTH.description),
      cta: AI_CTAS.find((c) => c === a.cta) ?? "LEARN_MORE", angle: angleOf(a.angle), image_prompt: cut(text(a.image_prompt), LENGTH.image_prompt), image_url: webUrl(a.image_url, 2000),
    };
  }

  /** From the lines of the brief, each with another angle, so that three of them do not read as one. */
  private plain({ product, description }: Brief, count: number, from: number): Slot[] {
    const lines = (description ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
    return Array.from({ length: Math.max(0, count) }, (_, i) => from + i).map((n) => ({
      headline: cut(product, LENGTH.headline), primary_text: cut(lines[n] ?? lines[0] ?? `Discover ${product}.`, LENGTH.primary_text), description: cut(product, LENGTH.description),
      cta: AI_CTAS[n % AI_CTAS.length], angle: ANGLES[n % ANGLES.length], image_prompt: "", image_url: null,
    }));
  }

  /** What the last campaigns taught: the same goal first, then the same network, then the newest. */
  private async proven(org: string, objective: string, platform: string): Promise<string> {
    const rows = await this.db.ad_campaigns.findMany({ where: { organization_id: org, evolved_at: { not: null } }, orderBy: { evolved_at: "desc" }, take: 50, select: { winning_patterns: true, goal: true, platform: true } });
    const known = rows.filter((r) => r.winning_patterns);
    const fit = (r: (typeof known)[number]): number => (r.goal === objective ? 2 : 0) + (r.platform === platform ? 1 : 0);
    const best = known.reduce<(typeof known)[number] | null>((top, r) => (!top || fit(r) > fit(top) ? r : top), null);
    return provenLine((best?.winning_patterns ?? null) as unknown as Patterns | null);
  }
}
