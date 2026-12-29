import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, cut, invalid, parse } from "../common/http";
import { Cache } from "../common/redis";
import { RecordsService } from "./records.service";
import { ReputationService } from "./reputation.service";
import { resource } from "./resources";
import { Actor, FACTS, isoDay, LANGUAGE, Me, parseCsv, parseDay } from "./support";

const language = z.enum(["ar", "en"]).default("ar");

@Controller("api/reputation")
export class ReputationController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly reputation: ReputationService, private readonly ai: AiService, private readonly cache: Cache) {}

  @Get("summary")
  summary(@Me() me: Actor) {
    return this.reputation.summary(me.org.id);
  }

  @Post("refresh")
  @HttpCode(200)
  async refresh(@Me() me: Actor) {
    await limitAi(this.cache, me.user.id);
    const collected = await this.reputation.collect(me.org.id);
    return { collected, analyzed: await this.reputation.analyze(me.org.id) };
  }

  /** Columns: date, author, rating, text. */
  @Post("import")
  @HttpCode(200)
  async import(@Body() body: unknown, @Me() me: Actor) {
    const { csv, source } = parse(z.object({ csv: z.string("The file is empty.").min(1).max(1_500_000, "This is too large. Send it in smaller parts."), source: z.enum(["google", "facebook", "instagram", "tripadvisor", "trustpilot", "app_store", "other"]) }), body);
    const rows = parseCsv(csv);
    if (!rows.length) throw invalid({ csv: "The file is empty." });
    if (rows.length > 2001) throw invalid({ csv: "Import at most 2,000 lines at a time." });
    const column = (pattern: RegExp) => rows[0].findIndex((c) => pattern.test(c));
    const at = { date: column(/date|time|تاريخ/i), author: column(/author|name|user|اسم|كاتب/i), rating: column(/rating|star|score|تقييم|نجوم/i), text: column(/text|review|comment|content|نص|تعليق|رأي/i) };
    if (at.text < 0) throw invalid({ csv: "The first line needs a column named text or review." });
    const data = rows.slice(1).flatMap((row) => {
      const content = cut(row[at.text] ?? "", 5000);
      if (!content) return [];
      const rating = Math.round(Number(row[at.rating]));
      const posted_at = parseDay(row[at.date]) ?? new Date();
      const author = cut(row[at.author] ?? "", 255) || null;
      return [{ organization_id: me.org.id, source, external_id: sha256(`${parseDay(row[at.date]) ? isoDay(posted_at) : ""}|${author}|${content}`), author, rating: rating >= 1 && rating <= 5 ? rating : null, content, posted_at }];
    });
    const { count } = await this.db.reputation_items.createMany({ data, skipDuplicates: true });
    return { imported: count };
  }

  @Post("advice")
  @HttpCode(200)
  async advice(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ language }), body);
    const rows = await this.db.reputation_items.findMany({ where: { organization_id: me.org.id, sentiment: { not: null } }, orderBy: { posted_at: "desc" }, take: 60, select: { rating: true, sentiment: true, topic: true, content: true } });
    if (rows.length < 3) throw new ApiError(422, "There is not enough feedback yet.");
    await limitAi(this.cache, me.user.id);
    const answer = await this.ai.json(
      `You read customer feedback and tell the owner what to fix first and what to keep. Up to 5 concrete actions, most useful first, each based on what several customers said. ${FACTS} Write in ${LANGUAGE[data.language]}. Respond ONLY as JSON: {"summary":"","actions":[{"title":"","why":""}]}`,
      JSON.stringify(rows.map((r) => ({ ...r, content: cut(r.content, 300) }))),
    );
    return z.object({ summary: z.string().catch(""), actions: z.array(z.object({ title: z.string().catch(""), why: z.string().catch("") })).catch([]) }).parse(answer);
  }

  @Post("reviews/:id/suggest")
  @HttpCode(200)
  async suggest(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ language }), body);
    const review = await this.records.own(resource("reviews"), id, me);
    await limitAi(this.cache, me.user.id);
    const reply = await this.ai.text(
      `Write a public reply from the business to a review: thank them, address what they said, and for a complaint apologize once and invite them to get in touch. No excuses, no compensation offers, at most 4 sentences. ${FACTS} Write in the language of the review; if unclear, in ${LANGUAGE[data.language]}. Return only the reply.`,
      JSON.stringify({ business: me.org.name, author: review.author, rating: review.rating, review: review.content }),
    );
    await this.db.reputation_items.update({ where: { id }, data: { reply } });
    return { reply };
  }
}
