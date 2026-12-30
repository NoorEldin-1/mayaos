import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { MinRole } from "../auth/context";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { AiService } from "../ai/ai.service";
import { ApiError, cut, found, parse } from "../common/http";
import { Cache } from "../common/redis";
import { OPEN_TASK } from "../shared/people";
import { Events } from "./events";
import { MonitorService } from "./monitor.service";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { SiteService } from "./site.service";
import { Actor, addDays, FACTS, isoDay, LANGUAGE, Me, round2, settingsOf, today } from "./support";

const language = z.enum(["ar", "en"]).default("ar");
const address = z.string().min(4, "Write the website address.").max(2048);

/** What a Google business profile should have. The owner ticks these: Google shows them only to the owner. */
export const PROFILE = ["claimed", "category", "hours", "phone", "website", "photos", "description", "services", "posts"] as const;

@Controller("api")
export class WebsiteController {
  constructor(private readonly db: Db, private readonly site: SiteService, private readonly cache: Cache, private readonly events: Events, private readonly monitor: MonitorService, private readonly records: RecordsService, private readonly ai: AiService) {}

  @Get("website/audits")
  async audits(@Me() me: Actor) {
    return { audits: await this.db.site_audits.findMany({ where: { organization_id: me.org.id }, orderBy: { created_at: "desc" }, take: 20 }) };
  }

  @Post("website/audit")
  async audit(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ url: address, language }), body);
    await limitAi(this.cache, me.user.id);
    return this.run(data.url, data.language, me);
  }

  @MinRole("ADMIN")
  @Post("website/pages")
  async write(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ brief: z.string().min(10, "Describe the business in a sentence or two.").max(3000), language }), body);
    await limitAi(this.cache, me.user.id);
    const { about, country } = await settingsOf(this.db, me.org.id);
    const products = await this.db.products.findMany({ where: { organization_id: me.org.id, active: true, deleted_at: null }, take: 20, select: { name: true, description: true } });
    const page = await this.site.write({ name: me.org.name, about, country, products }, data.brief, data.language);
    const row = await this.db.site_pages.create({ data: { organization_id: me.org.id, slug: randomString(10, "abcdefghijkmnpqrstuvwxyz23456789"), title: page.title || me.org.name, content: { ...page.content, language: data.language } } });
    await this.events.record(me.org.id, me.user.id, "created", "pages", row.id, row.title);
    return row;
  }

  /** The same words under a new address, not published. */
  @MinRole("ADMIN")
  @Post("website/pages/:id/copy")
  async copy(@Param("id") id: string, @Me() me: Actor) {
    const { title, content } = await this.records.own(resource("pages"), id, me);
    const row = await this.db.site_pages.create({ data: { organization_id: me.org.id, slug: randomString(10, "abcdefghijkmnpqrstuvwxyz23456789"), title, content } });
    await this.events.record(me.org.id, me.user.id, "created", "pages", row.id, title);
    return row;
  }

  @Get("website/pages/:id/stats")
  async stats(@Param("id") id: string, @Me() me: Actor) {
    const page = await this.records.own(resource("pages"), id, me);
    const from = addDays(today(), -29);
    const rows = await this.db.site_page_days.findMany({ where: { organization_id: me.org.id, page_id: id, day: { gte: from } } });
    const days = Array.from({ length: 30 }, (_, i) => isoDay(addDays(from, i))).map((day) => { const r = rows.find((x) => isoDay(x.day) === day); return { day, views: r?.views ?? 0, leads: r?.leads ?? 0 }; });
    return { views: page.views, leads: page.leads, days };
  }

  @Get("website/monitors")
  async monitors(@Me() me: Actor) {
    return { monitors: await this.db.site_monitors.findMany({ where: { organization_id: me.org.id }, orderBy: { created_at: "asc" } }) };
  }

  @MinRole("ADMIN")
  @Post("website/monitors")
  async watch(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ url: address }), body);
    await limitAi(this.cache, me.user.id);
    if ((await this.db.site_monitors.count({ where: { organization_id: me.org.id } })) >= 5) throw new ApiError(422, "You can watch five websites at most.");
    const { url, score } = await this.site.audit(data.url, "en", false);
    await this.db.site_monitors.createMany({ data: [{ organization_id: me.org.id, url, score, checked_at: new Date(), history: [{ day: isoDay(new Date()), score }] }], skipDuplicates: true });
    return found(await this.db.site_monitors.findFirst({ where: { organization_id: me.org.id, url } }));
  }

  @Post("website/monitors/:id/check")
  @HttpCode(200)
  async check(@Param("id") id: string, @Me() me: Actor) {
    const row = found(await this.db.site_monitors.findFirst({ where: { id, organization_id: me.org.id } }));
    await limitAi(this.cache, me.user.id);
    return this.monitor.check(row);
  }

  @MinRole("ADMIN")
  @Delete("website/monitors/:id")
  async unwatch(@Param("id") id: string, @Me() me: Actor) {
    await this.db.site_monitors.deleteMany({ where: { id, organization_id: me.org.id } });
    return { message: "Deleted." };
  }

  /** What is left to fix, as tasks. A point that already has an open task is left out. */
  @Post("google/tasks")
  @HttpCode(200)
  async tasks(@Body() body: unknown, @Me() me: Actor) {
    const { items } = parse(z.object({ items: z.array(z.object({ key: z.string().regex(/^[a-z0-9_]{1,40}$/), title: z.string().min(1).max(255) })).min(1).max(40) }), body);
    const created = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`google-tasks:${me.org.id}`}))`;
      const open = await tx.work_tasks.findMany({ where: { organization_id: me.org.id, status: { in: OPEN_TASK }, source: { in: items.map((i) => `google:${i.key}`) } }, select: { source: true } });
      const fresh = [...new Map(items.map((i) => [i.key, i])).values()].filter((i) => !open.some((t) => t.source === `google:${i.key}`));
      return (await tx.work_tasks.createMany({ data: fresh.map((i, n) => ({ organization_id: me.org.id, title: i.title, source: `google:${i.key}`, due_at: addDays(new Date(), 7 + n) })) })).count;
    });
    if (created) await this.events.record(me.org.id, me.user.id, "created", "tasks", null, `${created}`);
    return { created };
  }

  /** Short posts for the business profile, to copy there. */
  @Post("google/posts")
  @HttpCode(200)
  async posts(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ topic: z.string().max(1000).nullish(), language }), body);
    await limitAi(this.cache, me.user.id);
    const { about, currency } = await settingsOf(this.db, me.org.id);
    const products = await this.db.products.findMany({ where: { organization_id: me.org.id, active: true, deleted_at: null }, take: 20, select: { name: true, price: true, description: true } });
    const answer = await this.ai.json(
      `Write 3 different posts for a Google Business Profile: each 150 to 300 letters, one clear offer or piece of news, and end with what to do next. No hashtags, no phone numbers in the text. ${FACTS} Write in ${LANGUAGE[data.language]}. Respond ONLY as JSON: {"posts":["","",""]}`,
      JSON.stringify({ business: me.org.name, about, currency, products, topic: data.topic }),
    );
    const posts = (Array.isArray(answer.posts) ? answer.posts : []).filter((p: unknown): p is string => typeof p === "string" && Boolean(p.trim())).slice(0, 3).map((p: string) => cut(p.trim(), 1500));
    if (!posts.length) throw new ApiError(502, "The AI answer could not be read. Please try again.");
    return { posts };
  }

  @Post("google/competitors/:id/check")
  @HttpCode(200)
  async rival(@Param("id") id: string, @Me() me: Actor) {
    const row = await this.records.own(resource("competitors"), id, me);
    if (!row.website) throw new ApiError(422, "Write their website address first.");
    await limitAi(this.cache, me.user.id);
    const { score, local_score } = await this.site.audit(row.website, "en", false);
    await this.db.competitors.update({ where: { id }, data: { site_score: score, local_score, checked_at: new Date() } });
    return this.records.get("competitors", id, me);
  }

  @Get("google/score")
  async score(@Me() me: Actor) {
    const [history, settings] = await Promise.all([
      this.db.google_scores.findMany({ where: { organization_id: me.org.id }, orderBy: { created_at: "desc" }, take: 12 }),
      settingsOf(this.db, me.org.id),
    ]);
    return { history, checklist: settings.google_checklist ?? {}, items: PROFILE, website: me.org.website };
  }

  @MinRole("ADMIN")
  @Put("google/checklist")
  async checklist(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object(Object.fromEntries(PROFILE.map((k) => [k, z.boolean().optional()]))), body) as Record<string, boolean>;
    await settingsOf(this.db, me.org.id);
    await this.db.business_settings.update({ where: { organization_id: me.org.id }, data: { google_checklist: data } });
    return { checklist: data };
  }

  /** One number from four parts. Each part says where it came from, and an empty part counts as zero. */
  @Post("google/score")
  @HttpCode(200)
  async measure(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ url: address, language }), body);
    await limitAi(this.cache, me.user.id);
    const audit = await this.run(data.url, data.language, me);
    const [settings, reviews] = await Promise.all([
      settingsOf(this.db, me.org.id),
      this.db.reputation_items.findMany({ where: { organization_id: me.org.id, source: "google", rating: { not: null } }, select: { rating: true, replied: true } }),
    ]);
    const ticked = (settings.google_checklist ?? {}) as Record<string, boolean>;
    const average = reviews.length ? reviews.reduce((s, r) => s + r.rating!, 0) / reviews.length : null;
    const answered = reviews.length ? reviews.filter((r) => r.replied).length / reviews.length : 0;
    const parts = {
      // Rating counts most, then how many there are (20 is enough), then how many got a reply.
      reviews: { weight: 35, score: average === null ? 0 : Math.round(((average - 1) / 4) * 60 + Math.min(reviews.length / 20, 1) * 25 + answered * 15), average: average && round2(average), count: reviews.length, replied: Math.round(answered * 100) },
      seo: { weight: 25, score: audit.seo_score },
      profile: { weight: 25, score: Math.round((PROFILE.filter((k) => ticked[k]).length / PROFILE.length) * 100), missing: PROFILE.filter((k) => !ticked[k]) },
      local: { weight: 15, score: audit.local_score },
    };
    const total = Math.round(Object.values(parts).reduce((s, p) => s + (p.score * p.weight) / 100, 0));
    const row = await this.db.google_scores.create({ data: { organization_id: me.org.id, url: audit.url, total, parts: { ...parts, failed: (audit.checks as { key: string; ok: boolean }[]).filter((c) => !c.ok).map((c) => c.key) } } });
    return row;
  }

  private async run(url: string, lang: string, me: Actor) {
    const { profile, checks, ...audit } = await this.site.audit(url, lang);
    return this.db.site_audits.create({ data: { ...audit, organization_id: me.org.id, checks: checks as object[], ...(profile ? { profile } : {}) } });
  }
}
