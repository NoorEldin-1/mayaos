import { Injectable } from "@nestjs/common";
import { Prisma, type site_domains, type sites } from "@prisma/client";
import { sha256 } from "../../common/crypto";
import { Db } from "../../common/db";
import { found } from "../../common/http";
import { Cache } from "../../common/redis";
import { appUrl } from "../../mail/mail.service";
import { refuse } from "../actions/registry";
import { Events } from "../events";
import { type Actor, addDays, isoDay, today } from "../support";
import { SiteBuilder, structureOf } from "./builder.service";
import { renderSite, type SiteLook } from "./render";
import { bag, type Lang } from "./structure";

export type Live = SiteLook & { published_at?: string };
export interface Visit { organization_id: string; site_id?: string | null; domain_id?: string | null; path: string; referrer: string | null; visitor: string; event: "pageview" | "conversion" }

const ROBOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|monitor|curl|wget/i;
export const isRobot = (agent: unknown): boolean => ROBOT.test(String(agent ?? ""));
/** Counts people without keeping who they are: it changes every day and does not lead back to an address. */
export const visitorOf = (ip: string | undefined, agent: unknown, place: string): string => sha256([ip ?? "", String(agent ?? ""), place, isoDay(new Date())].join("|"));
/** Only the name of the site somebody came from: the rest of an address can say who they are. */
export const hostOf = (url: unknown): string | null => { try { return typeof url === "string" && url ? new URL(url).hostname.toLowerCase().replace(/^www\./, "") || null : null; } catch { return null; } };

/** What visitors see: the site as it was when it was published. */
@Injectable()
export class SitePublisher {
  constructor(private readonly db: Db, private readonly builder: SiteBuilder, private readonly events: Events, private readonly cache: Cache) {}

  /** Puts the site as it is now in front of visitors, on our address and, if there is one, on a domain of the business. */
  async publish(me: Actor, id: string, ask: { address?: string | null; domain?: string | null } = {}) {
    const site = await this.builder.own(me, id);
    if (!structureOf(site).pages.some((p) => p.sections.some((s) => s.hidden !== true))) throw refuse("PUBLISH_FAILED", "This site has nothing to show yet.");
    let domain: site_domains | null = null;
    if (ask.domain) {
      domain = await this.db.site_domains.findFirst({ where: { organization_id: me.org.id, domain: ask.domain.toLowerCase() } });
      if (!domain?.verified_at) throw refuse("DOMAIN_NOT_VERIFIED", "Verify that this domain is yours first, in the Domains tab.");
    }
    let slug = site.slug;
    if (ask.address) {
      slug = ask.address.normalize("NFKD").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
      if (slug.length < 3) throw refuse("PUBLISH_FAILED", "Write an address of 3 to 40 English letters, numbers or hyphens.");
    }
    const live: Live = { name: site.name, language: site.language as Lang, structure: site.structure, brand: site.brand, published_at: new Date().toISOString() };
    const saved = await this.db.$transaction(async (tx) => {
      if (domain) {
        await tx.site_domains.updateMany({ where: { site_id: id, id: { not: domain.id } }, data: { site_id: null } });
        await tx.site_domains.update({ where: { id: domain.id }, data: { site_id: id } });
      }
      const own = domain ?? (await tx.site_domains.findFirst({ where: { site_id: id, status: "live" } }));
      return tx.sites.update({ where: { id }, data: { slug, status: "live", live: live as unknown as Prisma.InputJsonValue, published_at: new Date(), published_url: own?.status === "live" ? `https://${own.domain}` : appUrl(`/w/${slug}`) } });
    }).catch((e: unknown) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw refuse("PUBLISH_FAILED", "This address is taken. Choose another one.");
      throw e;
    });
    await this.events.record(me.org.id, me.user.id, "published", "sites", id, site.name);
    return this.builder.show(saved);
  }

  /** The site stays in the builder; its address answers no more. */
  async unpublish(me: Actor, id: string) {
    const site = await this.builder.own(me, id);
    const [saved] = await this.db.$transaction([
      this.db.sites.update({ where: { id }, data: { status: "draft", live: Prisma.DbNull, published_url: null, published_at: null } }),
      this.db.site_domains.updateMany({ where: { site_id: id }, data: { site_id: null } }),
    ]);
    await this.events.record(me.org.id, me.user.id, "unpublished", "sites", id, site.name);
    return this.builder.show(saved);
  }

  /** Makes a site out of a page of the older kind. Its address stays, and once the site is published it leads there. */
  async adopt(me: Actor, pageId: string) {
    const page = found(await this.db.site_pages.findFirst({ where: { id: pageId, organization_id: me.org.id } }));
    const before = await this.db.sites.findFirst({ where: { page_id: pageId } });
    return this.builder.show(before ?? (await this.builder.fromPage(me, page)));
  }

  async bySlug(slug: string): Promise<sites | null> {
    return this.db.sites.findFirst({ where: { slug, status: "live" } });
  }

  /** The site behind a domain of a business, if that domain is ours to answer for. */
  async atHost(host: string): Promise<{ domain: site_domains; site: sites | null } | null> {
    const name = host.toLowerCase().replace(/^www\./, "");
    // Every request with a name that is not ours comes through here.
    const id = await this.cache.remember(`site-host:${name}`, 30, async () => (await this.db.site_domains.findFirst({ where: { domain: name, verified_at: { not: null } }, select: { id: true } }))?.id ?? "");
    const domain = id ? await this.db.site_domains.findUnique({ where: { id } }) : null;
    if (!domain) return null;
    return { domain, site: domain.site_id ? await this.db.sites.findFirst({ where: { id: domain.site_id, status: "live" } }) : null };
  }

  async page(site: sites, url: string, form: string): Promise<string> {
    const live = bag(site.live) as unknown as Live;
    return renderSite(live, { ...(await this.builder.extras({ organization_id: site.organization_id, structure: live.structure as Prisma.JsonValue })), url, form });
  }

  async visit(visit: Visit): Promise<void> {
    await this.db.site_visits.create({ data: { ...visit, path: visit.path.slice(0, 500), referrer: visit.referrer?.slice(0, 255) ?? null } });
  }

  /** The last 30 days, for everything together, one site or one connected domain. */
  async stats(org: string, only: { site?: string; domain?: string } = {}) {
    const from = addDays(today(), -29);
    const where = { organization_id: org, created_at: { gte: from }, ...(only.site ? { site_id: only.site } : {}), ...(only.domain ? { domain_id: only.domain } : {}) };
    const seen = { ...where, event: "pageview" };
    const [pageviews, conversions, pages, sources, people, days] = await Promise.all([
      this.db.site_visits.count({ where: seen }), this.db.site_visits.count({ where: { ...where, event: "conversion" } }),
      this.db.site_visits.groupBy({ by: ["path"], where: seen, _count: { _all: true }, orderBy: { _count: { path: "desc" } }, take: 5 }),
      this.db.site_visits.groupBy({ by: ["referrer"], where: { ...seen, referrer: { not: null } }, _count: { _all: true }, orderBy: { _count: { referrer: "desc" } }, take: 5 }),
      this.db.site_visits.groupBy({ by: ["visitor"], where: seen }),
      this.db.$queryRaw<{ day: string; views: number; visitors: number }[]>`SELECT to_char(created_at, 'YYYY-MM-DD') AS day, count(*)::int AS views, count(DISTINCT visitor)::int AS visitors FROM site_visits WHERE organization_id = ${org} AND created_at >= ${from} AND event = 'pageview' AND (${only.site ?? null}::text IS NULL OR site_id = ${only.site ?? null}) AND (${only.domain ?? null}::text IS NULL OR domain_id = ${only.domain ?? null}) GROUP BY 1`,
    ]);
    return {
      pageviews, conversions, visitors: people.length,
      top_pages: pages.map((p) => ({ path: p.path, count: p._count._all })), top_sources: sources.map((s) => ({ host: s.referrer, count: s._count._all })),
      days: Array.from({ length: 30 }, (_, i) => isoDay(addDays(from, i))).map((day) => { const r = days.find((d) => d.day === day); return { day, views: r?.views ?? 0, visitors: r?.visitors ?? 0 }; }),
    };
  }
}
