import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { Cache } from "../../common/redis";
import { DISCLAIMER, type Lang, MODES, type Refusal, REFUSAL_KEYS, REFUSALS, REFUSED, SEARCH } from "./config";

const KEY = "legal-settings";
const words = z.string().min(10).max(1000).nullable();
const share = z.coerce.number().min(0.2).max(1).nullable();
const flag = z.boolean().nullable();
/** What the platform admin may change without a deploy. Null goes back to the default. */
export const settingsInput = z.object({
  auto_activate_uploads: flag, min_similarity_threshold: share, min_high_confidence_threshold: share, top_k_chunks: z.coerce.number().int().min(1).max(20).nullable(), classifier_mode: z.enum(MODES).nullable(),
  standard_disclaimer_ar: words, standard_disclaimer_en: words, review_disclaimer_ar: words, review_disclaimer_en: words,
  refusal_templates: z.partialRecord(z.enum(REFUSAL_KEYS as [Refusal, ...Refusal[]]), z.object({ ar: words, en: words }).partial()).nullable(),
  notify_admin_on_unanswered: flag, weekly_digest_enabled: flag,
}).partial();
type Stored = z.output<typeof settingsInput>;

/** The rules of the adviser: the same for every workspace. */
@Injectable()
export class LegalSettings {
  constructor(private readonly db: Db, private readonly cache: Cache) {}

  stored(): Promise<Stored> {
    return this.cache.remember(KEY, 900, async () => Object.fromEntries((await this.db.legal_advisor_settings.findMany()).map((r) => [r.key, r.value])) as Stored);
  }

  defaults() {
    return {
      auto_activate_uploads: true, min_similarity_threshold: SEARCH.answer, min_high_confidence_threshold: SEARCH.high, top_k_chunks: SEARCH.topK, classifier_mode: "strict" as const,
      standard_disclaimer_ar: DISCLAIMER.standard.ar, standard_disclaimer_en: DISCLAIMER.standard.en, review_disclaimer_ar: DISCLAIMER.review.ar, review_disclaimer_en: DISCLAIMER.review.en,
      refusal_templates: REFUSED, notify_admin_on_unanswered: false, weekly_digest_enabled: false,
    };
  }

  async save(values: Stored): Promise<string[]> {
    const entries = Object.entries(values).filter(([, v]) => v !== undefined);
    await this.db.$transaction(entries.map(([key, value]) => (value === null
      ? this.db.legal_advisor_settings.deleteMany({ where: { key } })
      : this.db.legal_advisor_settings.upsert({ where: { key }, create: { key, value: value as Prisma.InputJsonValue }, update: { value: value as Prisma.InputJsonValue } }))));
    await this.cache.forget(KEY);
    return entries.map(([key]) => key);
  }

  /** What counts right now. */
  async now() {
    const own = await this.stored();
    const base = this.defaults();
    const mode = own.classifier_mode ?? base.classifier_mode;
    return {
      autoActivate: own.auto_activate_uploads ?? base.auto_activate_uploads,
      answer: own.min_similarity_threshold ?? base.min_similarity_threshold,
      high: own.min_high_confidence_threshold ?? base.min_high_confidence_threshold,
      topK: own.top_k_chunks ?? base.top_k_chunks,
      tellAdmins: own.notify_admin_on_unanswered ?? false,
      digest: own.weekly_digest_enabled ?? false,
      /** How sure the AI must be before a question is refused. */
      refuseAbove: (what: Refusal): number => (mode === "lenient" ? 0.9 : mode === "moderate" ? Math.min(1, REFUSALS[what] + 0.1) : REFUSALS[what]),
      refusal: (what: Refusal, lang: Lang): string => own.refusal_templates?.[what]?.[lang] ?? REFUSED[what][lang],
      disclaimer: (lang: Lang, kind: "standard" | "review" = "standard"): string => own[`${kind}_disclaimer_${lang}`] ?? DISCLAIMER[kind][lang],
    };
  }
}
export type Rules = Awaited<ReturnType<LegalSettings["now"]>>;
