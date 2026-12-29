import { Body, Controller, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { cut, parse } from "../common/http";
import { Cache } from "../common/redis";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, FACTS, LANGUAGE, Me, settingsOf } from "./support";

const KINDS = ["contract", "nda", "employment", "service", "lease", "policy", "other"] as const;
const REFERENCES = "The data may hold \"references\": texts a legal editor checked. Rely on them where they fit, name the title of the one you used, and never claim a legal rule that is not in them.";
const ROOM = 9000;

const language = z.enum(["ar", "en"]).default("ar");
const review = z.object({
  summary: z.string().catch(""),
  risks: z.array(z.object({ level: z.enum(["high", "medium", "low"]).catch("medium"), clause: z.string().catch(""), problem: z.string().catch(""), suggestion: z.string().catch("") })).catch([]),
  missing: z.array(z.string()).catch([]),
  dates: z.array(z.string()).catch([]),
});

@MinRole("ADMIN")
@Controller("api/legal")
export class LegalController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly ai: AiService, private readonly cache: Cache) {}

  @Post("draft")
  async draft(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(
      z.object({ kind: z.enum(KINDS), title: z.string().min(1).max(255), party: z.string().max(255).nullish(), terms: z.string().min(1).max(5000), country: z.string().max(100).nullish(), language }),
      body,
    );
    await limitAi(this.cache, me.user.id);
    const settings = await settingsOf(this.db, me.org.id);
    const country = data.country ?? settings.country;
    const references = await this.references(data.kind, country);
    const content = await this.ai.text(
      `You draft business documents for a person to review with a lawyer. Write the full ${data.kind} with numbered clauses: parties, subject, obligations, payment if relevant, duration, termination, confidentiality, liability, governing law, disputes, signatures. Put [square brackets] wherever a detail was not given. Do not cite article numbers of laws that are not in the references. ${references.length ? REFERENCES : ""} ${FACTS} Write in ${LANGUAGE[data.language]}.`,
      JSON.stringify({ title: data.title, first_party: me.org.name, second_party: data.party, terms: data.terms, country, ...(references.length ? { references } : {}) }),
    );
    const document = await this.records.create("documents", { title: data.title, kind: data.kind, party: data.party, content: cut(content, 60_000) }, me);
    return { ...document, sources: references.map((r) => r.title) };
  }

  /** The texts of the platform's legal library that fit this kind of paper and this country, as many as there is room for. */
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

  @Post("documents/:id/review")
  @HttpCode(200)
  async review(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ language }), body);
    const document = await this.records.own(resource("documents"), id, me);
    await limitAi(this.cache, me.user.id);
    const references = await this.references(document.kind, (await settingsOf(this.db, me.org.id)).country);
    const answer = await this.ai.json(
      `You review a contract on behalf of "${me.org.name.replace(/["\n]/g, " ")}" and point out what they should ask a lawyer about. Quote the clause each risk is in. ${references.length ? `After the contract there may be "references" in JSON. ${REFERENCES}` : ""} ${FACTS} Write in ${LANGUAGE[data.language]}. Respond ONLY as JSON: {"summary":"","risks":[{"level":"high|medium|low","clause":"","problem":"","suggestion":""}],"missing":["clause that is missing"],"dates":["deadline or renewal to remember"]}`,
      references.length ? `${document.content}\n\n--- references ---\n${JSON.stringify(references)}` : document.content,
    );
    const result = { ...review.parse(answer), sources: references.map((r) => r.title) };
    // Written directly: a review is not an edit of the document.
    await this.db.legal_documents.update({ where: { id }, data: { review: result } });
    return result;
  }
}
