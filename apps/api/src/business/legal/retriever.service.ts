import { Injectable, Logger } from "@nestjs/common";
import type { legal_taxonomy } from "@prisma/client";
import { cosine } from "../../ai/embeddings";
import { type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { DAY } from "../support";
import { type Lang, SEARCH } from "./config";
import type { Rules } from "./settings.service";

const ROWS = 1000;
export type Confidence = "high" | "medium" | "low" | "none";
export interface Passage {
  chunk_id: string;
  source_id: string;
  source_title: string;
  article_number: string;
  authority: string;
  text: string;
  similarity: number;
  score: number;
}
export interface Found {
  passages: Passage[];
  top: number;
  confidence: Confidence;
  /** The AI could not read the question, which is not the same as finding nothing. */
  failed: boolean;
}
export interface Question {
  text: string;
  country: string | null;
  industry: string | null;
  topics: string[];
  lang: Lang;
}

/** Finds the articles of the shared library that fit a question. */
@Injectable()
export class LegalRetriever {
  private readonly log = new Logger("legal");

  constructor(private readonly db: Db, private readonly ai: AiSpine) {}

  /** A workspace writes its country as it likes: "SA", "Saudi Arabia" or "السعودية". */
  async country(written: string | null | undefined): Promise<legal_taxonomy | null> {
    const wanted = plain(written);
    if (!wanted) return null;
    const rows = await this.db.legal_taxonomy.findMany({ where: { kind: "countries", active: true } });
    return rows.find((c) => [c.code, c.name_en, c.name_ar].some((n) => plain(n) === wanted)) ?? rows.find((c) => wanted.length > 4 && (plain(c.name_ar).startsWith(`${wanted} `) || plain(c.name_ar).endsWith(` ${wanted}`))) ?? null;
  }

  async search(meta: AiCallMeta, q: Question, rules: Pick<Rules, "answer" | "high">, topK: number): Promise<Found> {
    const nothing: Found = { passages: [], top: 0, confidence: "none", failed: false };
    if (!q.country) return nothing;
    const where = { country: q.country, active: true };
    // A country without a library costs nothing to ask about.
    if (!(await this.db.legal_kb_chunks.findFirst({ where: { ...where, model: { not: null } }, select: { id: true } }))) return nothing;
    const vector = (await this.ai.embed(Object.assign(meta, { skill: "legal_kb" }), [cut(q.text, 4000)]))?.[0];
    if (!vector) return { ...nothing, failed: true };
    const { model } = await this.ai.embedder();
    if (!(await this.db.legal_kb_chunks.findFirst({ where: { ...where, model }, select: { id: true } }))) {
      this.log.error(`The legal library of ${q.country} was read with another model than ${model}: process its sources again.`);
      return { ...nothing, failed: true };
    }
    let best: { id: string; similarity: number; score: number }[] = [];
    // A part at a time: the vectors of a large library do not fit in memory at once.
    for (let after = ""; ; ) {
      const rows = await this.db.legal_kb_chunks.findMany({ where: { ...where, model, id: { gt: after } }, orderBy: { id: "asc" }, take: ROWS, select: { id: true, embedding: true, weight: true, effective_date: true, topics: true, scope: true, industries: true } });
      const fits = rows.filter((c) => this.fits(c, q)).map((c) => {
        const similarity = cosine(vector, c.embedding);
        return { id: c.id, similarity, score: similarity * SEARCH.weights.similarity + c.weight * SEARCH.weights.authority + recency(c.effective_date) * SEARCH.weights.recency };
      });
      best = [...best, ...fits.filter((c) => c.similarity >= Math.min(SEARCH.include, rules.answer))].sort((a, b) => b.score - a.score).slice(0, Math.max(1, topK));
      if (rows.length < ROWS) break;
      after = rows.at(-1)!.id;
    }
    if (!best.length) return nothing;
    const top = best[0].similarity;
    const three = best.slice(0, 3);
    const average = three.reduce((sum, c) => sum + c.similarity, 0) / three.length;
    return { passages: await this.passages(best, q.lang), top: round4(top), confidence: sure(top, average, rules), failed: false };
  }

  private fits(chunk: { scope: string; industries: string[]; topics: string[] }, q: Question): boolean {
    if (chunk.scope === "industry_specific" && !chunk.industries.some((i) => plain(i) === plain(q.industry))) return false;
    // A text nobody sorted may be about anything.
    return !q.topics.length || !chunk.topics.length || chunk.topics.some((t) => q.topics.includes(t));
  }

  private async passages(best: { id: string; similarity: number; score: number }[], lang: Lang): Promise<Passage[]> {
    const chunks = await this.db.legal_kb_chunks.findMany({ where: { id: { in: best.map((b) => b.id) } }, select: { id: true, source_id: true, article_number: true, original_text: true } });
    const sources = await this.db.legal_kb_sources.findMany({ where: { id: { in: chunks.map((c) => c.source_id) } }, select: { id: true, title: true, authority: true } });
    const authorities = await this.db.legal_taxonomy.findMany({ where: { kind: "authorities", code: { in: sources.flatMap((s) => s.authority ?? []) } } });
    return best.flatMap(({ id, similarity, score }) => {
      const chunk = chunks.find((c) => c.id === id);
      const source = sources.find((s) => s.id === chunk?.source_id);
      if (!chunk || !source) return [];
      const authority = authorities.find((a) => a.code === source.authority);
      return [{ chunk_id: id, source_id: source.id, source_title: source.title, article_number: chunk.article_number ?? "", authority: (lang === "ar" ? authority?.name_ar : authority?.name_en) ?? "", text: chunk.original_text, similarity: round4(similarity), score: round4(score) }];
    });
  }
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
export const plain = (text: string | null | undefined): string => (text ?? "").trim().toLowerCase().replace(/\s+/g, " ").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه");

export function sure(top: number, average: number, rules: Pick<Rules, "answer" | "high">): Confidence {
  if (top < rules.answer) return "none";
  if (top >= rules.high && average >= SEARCH.top3) return "high";
  return top >= SEARCH.medium ? "medium" : "low";
}

/** New law weighs more. One without a date counts as old. */
export function recency(date: Date | null): number {
  const years = date ? (Date.now() - date.getTime()) / (365.25 * DAY) : Infinity;
  return years < 5 ? SEARCH.recency.fresh : years < 10 ? SEARCH.recency.known : SEARCH.recency.old;
}
