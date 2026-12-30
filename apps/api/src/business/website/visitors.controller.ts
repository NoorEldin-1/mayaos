import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from "@nestjs/common";
import type { sites } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { Machine } from "../../auth/context";
import { Db } from "../../common/db";
import { ApiError, found } from "../../common/http";
import { Cache } from "../../common/redis";
import { appUrl } from "../../mail/mail.service";
import { PlatformService } from "../../platform/platform.service";
import { LeadsService } from "../crm/leads.service";
import { Events } from "../events";
import { limitVisitor } from "../support";
import { hostOf, isRobot, type Live, SitePublisher, visitorOf } from "./publish.service";
import { renderAnswer } from "./render";

/** The site of a client is a stranger to the rest of the platform: it has no origin, no cookies and no scripts. */
const ALONE = "sandbox allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation; default-src 'none'; img-src * data:; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; base-uri 'none'";
const TRACKER = `(function(){var s=document.currentScript;if(!s)return;var id=s.getAttribute("data-site"),to=new URL("/website/track",s.src).href;function send(event){var b=new URLSearchParams({site:id,path:location.pathname,referrer:document.referrer,event:event});if(!(navigator.sendBeacon&&navigator.sendBeacon(to,b)))fetch(to,{method:"POST",mode:"no-cors",keepalive:true,body:b})}send("pageview");window.mayaTrack=function(){send("conversion")}})();`;
const beacon = z.object({ site: z.uuid(), path: z.string().max(2048).nullish(), referrer: z.string().max(2048).nullish(), event: z.enum(["pageview", "conversion"]).nullish() });
const form = z.object({ name: z.string().min(1).max(255), phone: z.string().max(50).nullish(), email: z.email().max(255).nullish(), message: z.string().max(3000).nullish(), website: z.string().nullish() });

/** Sites of businesses, as their visitors see them. Who is signed in here does not matter, so a plain form and a foreign site can write too. */
@Machine()
@Controller()
export class SiteVisitorsController {
  constructor(private readonly db: Db, private readonly publisher: SitePublisher, private readonly leads: LeadsService, private readonly events: Events, private readonly cache: Cache, private readonly platform: PlatformService) {}

  @Get("w/:slug")
  async open(@Param("slug") slug: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    await this.show(found(await this.publisher.bySlug(slug)), `/w/${slug}`, appUrl(`/w/${slug}`), req, res);
  }

  @Post("w/:slug")
  async write(@Param("slug") slug: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    await this.lead(found(await this.publisher.bySlug(slug)), `/w/${slug}`, req, res);
  }

  @Get("website/track.js")
  tracker(@Res() res: Response): void {
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.type("application/javascript").send(TRACKER);
  }

  /** Always the same empty answer, so that nobody learns which sites are here. */
  @Post("website/track")
  @HttpCode(204)
  async track(@Body() body: unknown, @Req() req: Request): Promise<void> {
    if (!(await this.platform.settings()).website_analytics) throw new ApiError(404, "Not found.");
    const said = beacon.safeParse(body);
    if (!said.success || isRobot(req.headers["user-agent"])) return;
    const domain = await this.db.site_domains.findFirst({ where: { id: said.data.site, verified_at: { not: null } } });
    if (!domain) return;
    try {
      await limitVisitor(this.cache, req, "track", 120, 60);
    } catch {
      return;
    }
    const from = hostOf(said.data.referrer);
    await this.publisher.visit({ organization_id: domain.organization_id, domain_id: domain.id, path: said.data.path?.split(/[?#]/)[0] || "/", referrer: from === domain.domain ? null : from, visitor: visitorOf(req.ip, req.headers["user-agent"], domain.id), event: said.data.event ?? "pageview" });
  }

  /** Requests that came through the domain of a business. Nothing else of the platform answers there. */
  atHost = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const host = (req.hostname ?? "").toLowerCase();
      if (!host.includes(".") || /^[\d.]+$/.test(host) || host === new URL(appUrl("/")).hostname) return next();
      const here = await this.publisher.atHost(host);
      if (!here) return next();
      if (req.path === "/.well-known/maya-site") return void res.type("text/plain").send(here.domain.id);
      if (req.path === "/robots.txt") return void res.type("text/plain").send("User-agent: *\nAllow: /\n");
      if (!here.site) return void res.status(404).type("text/plain").send("Not found");
      if (req.method === "POST") return await this.lead(here.site, "/", req, res);
      if (req.path !== "/") return res.redirect("/");
      await this.show(here.site, "/", `https://${here.domain.domain}/`, req, res);
    } catch (e) {
      next(e);
    }
  };

  private async show(site: sites, path: string, url: string, req: Request, res: Response): Promise<void> {
    const code = typeof req.query.utm_campaign === "string" && /^[\w-]{1,100}$/.test(req.query.utm_campaign) ? req.query.utm_campaign : null;
    const html = await this.publisher.page(site, url, code ? `${path}?utm_campaign=${code}` : path);
    if (req.method === "GET" && !isRobot(req.headers["user-agent"])) {
      const from = hostOf(req.headers.referer);
      await this.publisher.visit({ organization_id: site.organization_id, site_id: site.id, path: "/", referrer: from === req.hostname ? null : from, visitor: visitorOf(req.ip, req.headers["user-agent"], site.id), event: "pageview" });
    }
    this.send(res, 200, html);
  }

  /** The form works without scripts, so the answer is a page too. */
  private async lead(site: sites, path: string, req: Request, res: Response): Promise<void> {
    const look = site.live as unknown as Live;
    const data = form.safeParse(req.body);
    // Only a program fills the field that people do not see.
    if (data.success && data.data.website) return this.send(res, 200, renderAnswer(look, path, "thanks"));
    if (!data.success || (!data.data.phone && !data.data.email)) return this.send(res, 422, renderAnswer(look, path, "reach"));
    try {
      await limitVisitor(this.cache, req, "lead", 5);
    } catch {
      return this.send(res, 429, renderAnswer(look, path, "busy"));
    }
    const { name, email, phone, message } = data.data;
    const org = site.organization_id;
    const { lead } = await this.leads.create(org, null, { name, email, phone, notes: message, source: "website" });
    const code = typeof req.query.utm_campaign === "string" ? req.query.utm_campaign : null;
    const campaign = code ? await this.db.marketing_campaigns.findFirst({ where: { code, organization_id: org } }) : null;
    if (campaign && !lead.campaign_id) await this.db.crm_contacts.update({ where: { id: lead.id }, data: { campaign_id: campaign.id } });
    await this.publisher.visit({ organization_id: org, site_id: site.id, path: "/", referrer: null, visitor: visitorOf(req.ip, req.headers["user-agent"], site.id), event: "conversion" });
    await this.events.tellAdmins(org, "lead_created", `New lead from your website: ${name}`, "/sales");
    this.send(res, 200, renderAnswer(look, path, "thanks"));
  }

  private send(res: Response, status: number, html: string): void {
    res.setHeader("Content-Security-Policy", ALONE);
    res.setHeader("Cache-Control", "no-store");
    res.status(status).type("text/html; charset=utf-8").send(html);
  }
}
