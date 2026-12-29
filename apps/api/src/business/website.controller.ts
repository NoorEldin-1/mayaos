import { Body, Controller, Get, HttpCode, Post, Put } from "@nestjs/common";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { MinRole } from "../auth/context";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { parse } from "../common/http";
import { Cache } from "../common/redis";
import { Events } from "./events";
import { SiteService } from "./site.service";
import { Actor, Me, round2, settingsOf } from "./support";

const language = z.enum(["ar", "en"]).default("ar");
const address = z.string().min(4, "Write the website address.").max(2048);

/** What a Google business profile should have. The owner ticks these: Google shows them only to the owner. */
export const PROFILE = ["claimed", "category", "hours", "phone", "website", "photos", "description", "services", "posts"] as const;

@Controller("api")
export class WebsiteController {
  constructor(private readonly db: Db, private readonly site: SiteService, private readonly cache: Cache, private readonly events: Events) {}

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
    const products = await this.db.products.findMany({ where: { organization_id: me.org.id, active: true }, take: 20, select: { name: true, description: true } });
    const page = await this.site.write({ name: me.org.name, about, country, products }, data.brief, data.language);
    const row = await this.db.site_pages.create({ data: { organization_id: me.org.id, slug: randomString(10, "abcdefghijkmnpqrstuvwxyz23456789"), title: page.title || me.org.name, content: { ...page.content, language: data.language } } });
    await this.events.record(me.org.id, me.user.id, "created", "pages", row.id, row.title);
    return row;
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
