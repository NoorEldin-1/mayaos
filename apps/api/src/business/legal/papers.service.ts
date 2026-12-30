import { Injectable } from "@nestjs/common";
import type { legal_documents } from "@prisma/client";
import { z } from "zod";
import { limitAi } from "../../ai/ai.controller";
import { AiService } from "../../ai/ai.service";
import { AiQuotaError } from "../../ai/failures";
import { Db } from "../../common/db";
import { ApiError, cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { RecordsService } from "../records.service";
import { resource } from "../resources";
import { type Actor, FACTS, LANGUAGE, settingsOf } from "../support";
import type { PaperKind } from "./config";

/** What the AI and the library call them. */
const FULL: Partial<Record<PaperKind, string>> = { nda: "non-disclosure agreement", msa: "master service agreement", dpa: "data processing agreement", sow: "statement of work", terms: "terms and conditions" };
const REFERENCES = "The data may hold \"references\": texts a legal editor checked. Rely on them where they fit, name the title of the one you used, and never claim a legal rule that is not in them.";
const ROOM = 9000;
/** Letters of a contract the AI reads. */
const READ = 60_000;

const list = z.array(z.string()).catch([]);
const review = z.object({
  summary: z.string().catch(""),
  risks: z.array(z.object({ level: z.enum(["high", "medium", "low"]).catch("medium"), category: z.string().catch(""), clause: z.string().catch(""), problem: z.string().catch(""), suggestion: z.string().catch("") })).catch([]),
  missing: list, dates: list, flags: list, recommendations: list,
  risk_level: z.enum(["low", "medium", "high", "critical"]).nullable().catch(null),
  risk_score: z.coerce.number().transform((n) => Math.round(Math.max(0, Math.min(100, n)))).catch(0),
});
export type Review = z.output<typeof review> & { sources: string[] };

/** Contracts of a workspace: writing them with the AI, and what is risky in one. */
@Injectable()
export class LegalPapers {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly ai: AiService, private readonly cache: Cache) {}

  async draft(me: Actor, data: { kind: PaperKind; title: string; party?: string | null; terms: string; country?: string | null; language: "ar" | "en" }) {
    await limitAi(this.cache, me.user.id);
    const settings = await settingsOf(this.db, me.org.id);
    const country = data.country ?? settings.country;
    const references = await this.references(data.kind, country);
    const content = await this.ai.text(
      `You draft business documents for a person to review with a lawyer. Write the full ${FULL[data.kind] ?? data.kind} with numbered clauses: parties, subject, obligations, payment if relevant, duration, termination, confidentiality, liability, governing law, disputes, signatures. Put [square brackets] wherever a detail was not given. Do not cite article numbers of laws that are not in the references. ${references.length ? REFERENCES : ""} ${FACTS} Write in ${LANGUAGE[data.language]}.`,
      JSON.stringify({ title: data.title, first_party: me.org.name, second_party: data.party, terms: data.terms, country, ...(references.length ? { references } : {}) }),
    );
    const document = await this.records.create("documents", { title: data.title, kind: data.kind, party: data.party, content: cut(content, 60_000) }, me);
    return { ...document, sources: references.map((r) => r.title) };
  }

  /** An empty paper to write in. The brackets keep it from being sent as it is. */
  blank(me: Actor, data: { title: string; kind: PaperKind; party?: string | null; language: "ar" | "en" }) {
    return this.records.create("documents", { title: data.title, kind: data.kind, party: data.party, content: `${data.title}\n\n[${data.language === "ar" ? "اكتب النص هنا" : "Write the text here"}]` }, me);
  }

  async review(me: Actor, id: string, language: "ar" | "en"): Promise<Review> {
    const document = (await this.records.own(resource("documents"), id, me)) as legal_documents;
    await limitAi(this.cache, me.user.id);
    const references = await this.references(document.kind, (await settingsOf(this.db, me.org.id)).country);
    const answer = await this.ai.json(
      `You review a contract on behalf of "${me.org.name.replace(/["\n]/g, " ")}" and point out what they should ask a lawyer about. Quote the clause each risk is in. ${references.length ? `After the contract there may be "references" in JSON. ${REFERENCES}` : ""} ${FACTS} Write in ${LANGUAGE[language]}. ` +
        `Respond ONLY as JSON: {"summary":"","risk_level":"low|medium|high|critical","risk_score":0,"risks":[{"level":"high|medium|low","category":"liability, payment, termination...","clause":"","problem":"","suggestion":""}],"missing":["clause that is missing"],"dates":["deadline or renewal to remember"],"flags":["what stands out, in a few words"],"recommendations":["what to do before signing"]}. risk_score is from 0, no risk, to 100.`,
      references.length ? `${cut(document.content, READ)}\n\n--- references ---\n${JSON.stringify(references)}` : cut(document.content, READ),
    );
    const result: Review = { ...review.parse(answer), sources: references.map((r) => r.title) };
    // Written directly: a review is not an edit of the document.
    await this.db.legal_documents.update({ where: { id }, data: { review: result } });
    return result;
  }

  /** Keeps a contract and reviews it. It stays when the AI does not work: the person can ask for the review again. */
  async analyze(me: Actor, data: { title: string; text: string; kind: PaperKind; party?: string | null; ends_on?: string | null; language: "ar" | "en" }): Promise<{ id: string; title: string; review: Review | null }> {
    const row = await this.records.create("documents", { title: data.title, kind: data.kind, party: data.party, content: data.text, ends_on: data.ends_on }, me);
    const id = String(row.id);
    try {
      return { id, title: data.title, review: await this.review(me, id, data.language) };
    } catch (e) {
      if (e instanceof AiQuotaError || (e instanceof ApiError && [403, 429].includes(e.getStatus()))) throw e;
      return { id, title: data.title, review: null };
    }
  }

  /** The texts of the platform's own list that fit this kind of paper and this country, as many as there is room for. */
  private async references(kind: string, country: string | null): Promise<{ title: string; text: string }[]> {
    const place = country?.trim().toLowerCase();
    const rows = (await this.db.legal_sources.findMany({ where: { active: true, kind: { in: ["all", kind] } }, orderBy: [{ reviewed_on: { sort: "desc", nulls: "last" } }, { title: "asc" }], take: 200 }))
      // An editor writes every name of the country: "Egypt, مصر".
      .filter((r) => !r.country || (place && r.country.toLowerCase().split(/[,،]/).some((c) => c.trim() === place)))
      .sort((a, b) => Number(b.kind === kind) - Number(a.kind === kind) || Number(Boolean(b.country)) - Number(Boolean(a.country)));
    let room = ROOM;
    const chosen = rows.flatMap((r) => {
      if (room < 200) return [];
      const text = cut(r.body, room);
      room -= text.length;
      return [{ id: r.id, title: r.title, text }];
    });
    if (chosen.length) await this.db.legal_sources.updateMany({ where: { id: { in: chosen.map((c) => c.id) } }, data: { uses: { increment: 1 } } });
    return chosen.map(({ title, text }) => ({ title, text }));
  }
}
