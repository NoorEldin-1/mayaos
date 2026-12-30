import { Body, Controller, Get, HttpCode, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, cut, invalid, parse } from "../common/http";
import { Cache } from "../common/redis";
import { ReputationAdviser } from "./reputation/adviser.service";
import { ReputationAlerts } from "./reputation/alerts.service";
import { ReputationReporter } from "./reputation/reporter.service";
import { ReputationSources } from "./reputation/sources.service";
import { ReputationService } from "./reputation.service";
import { Actor, FACTS, hasRole, isoDay, LANGUAGE, Me, parseCsv, parseDay } from "./support";

const language = z.enum(["ar", "en"]).default("ar");

@Controller("api/reputation")
export class ReputationController {
  constructor(
    private readonly db: Db, private readonly reputation: ReputationService, private readonly ai: AiService, private readonly cache: Cache, private readonly reporter: ReputationReporter, private readonly alerts: ReputationAlerts, private readonly sources: ReputationSources, private readonly adviser: ReputationAdviser,
  ) {}

  @Get("summary")
  summary(@Me() me: Actor) {
    return this.reputation.summary(me.org.id);
  }

  /** Everything the section shows beside the feedback itself. */
  @Get("desk")
  async desk(@Query() query: unknown, @Me() me: Actor) {
    const org = me.org.id;
    const admin = hasRole(me.role, "ADMIN");
    const said = parse(z.object({ language: z.enum(["ar", "en"]).catch("ar") }), query);
    const [overview, parts, alerts, timeline, sources, reports, channels, employees, ready, competitors, recent] = await Promise.all([
      this.reporter.overview(org, { money: admin }), this.reporter.parts(org), this.alerts.list(org, "all"), this.reporter.timeline(org, 20), this.sources.list(org),
      this.db.reputation_reports.findMany({ where: { organization_id: org }, orderBy: { created_at: "desc" }, take: 20 }), this.reporter.channels(org), admin ? this.reporter.employees(org) : null,
      // Written and not answered: somebody only has to post it.
      this.db.reputation_items.findMany({ where: { organization_id: org, replied: false, source: { not: "inbox" }, reply: { not: null } }, orderBy: { posted_at: "desc" }, take: 10, select: { id: true, author: true, source: true, content: true, reply: true, url: true } }),
      this.db.competitors.findMany({ where: { organization_id: org }, orderBy: { name: "asc" }, take: 20, select: { id: true, name: true, rating: true, reviews: true } }),
      this.adviser.recent({ organizationId: org, me, via: "http" }, said.language),
    ]);
    return { overview, parts, alerts: alerts.filter((a) => a.status === "active" || a.status === "acknowledged"), timeline, sources, reports, channels, employees, ready, competitors: competitors.map((c) => ({ ...c, rating: c.rating && Number(c.rating) })), recent };
  }

  @Post("refresh")
  @HttpCode(200)
  async refresh(@Me() me: Actor) {
    await limitAi(this.cache, me.user.id);
    // The followed places are read on the way; one that does not answer says so on its own line.
    const [inbox, places] = [await this.reputation.collect(me.org.id), await this.reputation.sync(me.org.id)];
    return { collected: inbox + places.reduce((s, p) => s + p.new, 0), analyzed: await this.reputation.analyze(me.org.id) };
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
}
