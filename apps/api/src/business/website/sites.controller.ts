import { Body, Controller, Delete, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { limitAi } from "../../ai/ai.controller";
import { QuotaService } from "../../ai/quota.service";
import { AiSpine } from "../../ai/spine.service";
import { MinRole } from "../../auth/context";
import { Db } from "../../common/db";
import { found, parse } from "../../common/http";
import { Cache } from "../../common/redis";
import { type Actor, Me, settingsOf } from "../support";
import { SiteAccess } from "./access.service";
import { SiteBuilder, imageMax, TIER_KEYS, TIERS } from "./builder.service";
import { FONTS, renderSite } from "./render";
import { addPage, addSection, bag, type Lang, moveSection, patchSection, removePage, removeSection, renamePage, reorderPages, SECTION_TYPES, words } from "./structure";
import { sample, TEMPLATES } from "./templates";

const language = z.enum(["ar", "en"]).default("ar");
const id = z.string().min(1).max(60);
const color = z.string().regex(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, "Write the colour like #1a2b3c.").nullish();
const ask = { template: z.string().max(60).nullish(), tier: z.enum(TIER_KEYS).nullish(), language };
const prompt = z.string("Describe the business in a sentence or two.").min(3, "Describe the business in a sentence or two.").max(6000);

/** The builder. Every answer is the whole site as it stands after the change, with its preview. */
@Controller("api/website")
export class SitesController {
  constructor(private readonly sites: SiteBuilder, private readonly access: SiteAccess, private readonly quota: QuotaService, private readonly ai: AiSpine, private readonly cache: Cache, private readonly db: Db) {}

  @Get("builder")
  async page(@Me() me: Actor) {
    const access = await this.access.of(me.org.id);
    if (!access.builder) return { access, sites: [] };
    const [sites, allowance, ready, settings, setup] = await Promise.all([
      this.sites.list(me.org.id), this.quota.customerView(me.org), this.ai.ready(), settingsOf(this.db, me.org.id), this.db.workspace_onboarding.findUnique({ where: { organization_id: me.org.id }, select: { scene1: true, scene2: true } }),
    ]);
    const [who, what] = [bag(setup?.scene1), bag(setup?.scene2)];
    const does = [what.products_services, what.core_problem_solved, what.differentiator].map(words).filter(Boolean).slice(0, 2).join(" ");
    return {
      access, sites, allowance, ai_ready: ready, image_max: imageMax(), fonts: Object.keys(FONTS), sections: SECTION_TYPES, tiers: TIER_KEYS.map((key) => ({ key, cost: TIERS[key].cost })),
      templates: Object.entries(TEMPLATES).map(([key, { label, category, blurb, brand }]) => ({ key, label, category, blurb, brand })),
      prefill: { name: words(who.name) || me.org.name, description: does || settings.about || "", industry: words(who.industry) },
    };
  }

  @Get("templates/:key")
  async template(@Param("key") key: string, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    const template = found(Object.hasOwn(TEMPLATES, key) ? TEMPLATES[key] : null, "Unknown template.");
    const both = (["en", "ar"] as Lang[]).map((lang) => renderSite({ name: template.label[lang === "ar" ? 1 : 0], language: lang, structure: sample(template, lang), brand: template.brand }));
    return { status: "ok", html: { en: both[0], ar: both[1] } };
  }

  @MinRole("MANAGER")
  @Post("plan")
  @HttpCode(200)
  async plan(@Body() body: unknown, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    const data = parse(z.object({ prompt, ...ask }), body);
    await limitAi(this.cache, me.user.id);
    return this.sites.plan(me, data);
  }

  @MinRole("MANAGER")
  @Post("build-from-plan")
  @HttpCode(200)
  async fromPlan(@Body() body: unknown, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    const page = z.looseObject({ sections: z.array(z.unknown()).max(15).nullish() });
    const data = parse(z.object({ plan: z.looseObject({ pages: z.array(page).min(1).max(8) }), prompt: prompt.nullish(), ...ask }), body);
    await limitAi(this.cache, me.user.id);
    return this.sites.build(me, { ...data, prompt: data.prompt ?? (words(data.plan.name) || "Website") });
  }

  @MinRole("MANAGER")
  @Post("build")
  @HttpCode(200)
  async build(@Body() body: unknown, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    const data = parse(z.object({ prompt, ...ask }), body);
    await limitAi(this.cache, me.user.id);
    return this.sites.build(me, data);
  }

  @Get("sites")
  async list(@Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    return { status: "ok", sites: await this.sites.list(me.org.id) };
  }

  @Get("sites/:id")
  async one(@Param("id") site: string, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    return this.sites.one(me, site);
  }

  @MinRole("MANAGER")
  @Post("sites/:id/duplicate")
  async duplicate(@Param("id") site: string, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    return this.sites.duplicate(me, site);
  }

  @MinRole("ADMIN")
  @Delete("sites/:id")
  async remove(@Param("id") site: string, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    return this.sites.remove(me, site);
  }

  @MinRole("MANAGER")
  @Post("sites/:id/edit")
  @HttpCode(200)
  async edit(@Param("id") site: string, @Body() body: unknown, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    const { instruction } = parse(z.object({ instruction: z.string("Write what to change.").min(2, "Write what to change.").max(2000) }), body);
    await limitAi(this.cache, me.user.id);
    return this.sites.edit(me, site, instruction);
  }

  @MinRole("MANAGER")
  @Post("sites/:id/images")
  @HttpCode(200)
  async images(@Param("id") site: string, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    await limitAi(this.cache, me.user.id);
    return this.sites.images(me, site);
  }

  @MinRole("MANAGER")
  @Post("sites/:id/undo")
  @HttpCode(200)
  async undo(@Param("id") site: string, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    return this.sites.undo(me, site);
  }

  @MinRole("MANAGER")
  @Post("sites/:id/brand")
  @HttpCode(200)
  async brand(@Param("id") site: string, @Body() body: unknown, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    const fonts = Object.keys(FONTS) as [string, ...string[]];
    return this.sites.brand(me, site, parse(z.object({ primary: color, accent: color, font: z.enum(fonts, "Choose a font from the list.").nullish(), name: z.string().max(120).nullish() }), body));
  }

  /** Pages and sections by hand; the AI is not asked. */
  @MinRole("MANAGER")
  @Post("sites/:id/pages/:what")
  @HttpCode(200)
  async pages(@Param("id") site: string, @Param("what") what: string, @Body() body: unknown, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    const title = z.string().max(120).nullish();
    if (what === "add") {
      const data = parse(z.object({ title }), body);
      return this.sites.change(me, site, "Added a page", (s, lang) => addPage(s, data.title, lang));
    }
    if (what === "rename") {
      const data = parse(z.object({ page: id, title, nav_label: z.string().max(60).nullish() }), body);
      return this.sites.change(me, site, "Renamed a page", (s) => renamePage(s, data.page, data.title, data.nav_label));
    }
    if (what === "reorder") {
      const { order } = parse(z.object({ order: z.array(id).min(1).max(50) }), body);
      return this.sites.change(me, site, "Reordered pages", (s) => reorderPages(s, order));
    }
    found(what === "remove" ? what : null);
    const { page } = parse(z.object({ page: id }), body);
    return this.sites.change(me, site, "Removed a page", (s) => removePage(s, page));
  }

  @MinRole("MANAGER")
  @Post("sites/:id/sections/:what")
  @HttpCode(200)
  async sections(@Param("id") site: string, @Param("what") what: string, @Body() body: unknown, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    if (what === "update") {
      const { el, changes } = parse(z.object({ el: id, changes: z.record(z.string(), z.unknown()) }), body);
      return this.sites.change(me, site, "Edited a section", (s) => patchSection(s, el, changes));
    }
    if (what === "add") {
      const data = parse(z.object({ page: id, type: z.enum(SECTION_TYPES) }), body);
      return this.sites.change(me, site, "Added a section", (s, lang) => addSection(s, data.page, data.type, lang));
    }
    if (what === "move") {
      const data = parse(z.object({ el: id, dir: z.union([z.literal(-1), z.literal(1)]) }), body);
      return this.sites.change(me, site, "Moved a section", (s) => moveSection(s, data.el, data.dir));
    }
    found(what === "remove" ? what : null);
    const { el } = parse(z.object({ el: id }), body);
    return this.sites.change(me, site, "Removed a section", (s) => removeSection(s, el));
  }
}
