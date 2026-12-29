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
      z.object({ kind: z.enum(["contract", "nda", "employment", "service", "lease", "policy", "other"]), title: z.string().min(1).max(255), party: z.string().max(255).nullish(), terms: z.string().min(1).max(5000), country: z.string().max(100).nullish(), language }),
      body,
    );
    await limitAi(this.cache, me.user.id);
    const settings = await settingsOf(this.db, me.org.id);
    const content = await this.ai.text(
      `You draft business documents for a person to review with a lawyer. Write the full ${data.kind} with numbered clauses: parties, subject, obligations, payment if relevant, duration, termination, confidentiality, liability, governing law, disputes, signatures. Put [square brackets] wherever a detail was not given. Do not cite article numbers of laws. ${FACTS} Write in ${LANGUAGE[data.language]}.`,
      JSON.stringify({ title: data.title, first_party: me.org.name, second_party: data.party, terms: data.terms, country: data.country ?? settings.country }),
    );
    return this.records.create("documents", { title: data.title, kind: data.kind, party: data.party, content: cut(content, 60_000) }, me);
  }

  @Post("documents/:id/review")
  @HttpCode(200)
  async review(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ language }), body);
    const document = await this.records.own(resource("documents"), id, me);
    await limitAi(this.cache, me.user.id);
    const answer = await this.ai.json(
      `You review a contract on behalf of "${me.org.name.replace(/["\n]/g, " ")}" and point out what they should ask a lawyer about. Quote the clause each risk is in. ${FACTS} Write in ${LANGUAGE[data.language]}. Respond ONLY as JSON: {"summary":"","risks":[{"level":"high|medium|low","clause":"","problem":"","suggestion":""}],"missing":["clause that is missing"],"dates":["deadline or renewal to remember"]}`,
      document.content,
    );
    const result = review.parse(answer);
    // Written directly: a review is not an edit of the document.
    await this.db.legal_documents.update({ where: { id }, data: { review: result } });
    return result;
  }
}
