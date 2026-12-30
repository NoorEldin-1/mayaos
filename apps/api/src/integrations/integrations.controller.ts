import { Body, Controller, Delete, Get, HttpCode, Logger, Param, Patch, Post, Query, Req, Res } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import type { Request, Response } from "express";
import { z } from "zod";
import { Ability, hasRole, MinRole, Org, Public, User } from "../auth/context";
import { SessionService } from "../auth/session.service";
import { randomString, safeEqual } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { Cache } from "../common/redis";
import { APP_GROUPS, CONNECTED, CONNECTORS, SERVED, SERVICES } from "../shared/connectors";
import { cardPayload, ConnectService } from "./connect.service";
import { IntegrationsService, NON_ORGANIC } from "./integrations.service";
import { ConnectionHealth } from "./health.service";
import { isReady } from "./needs";
import { Registry } from "./registry";
import { AppProvider } from "./apps.providers";
import { TikTokProvider } from "./tiktok.provider";

interface OAuthAttempt {
  state: string;
  identifier: string;
  organizationId: string;
}

/** To post on, ads, messages and numbers. */
const NETWORK_GROUPS = 4;

/** TikTok's review rejects redirect addresses that contain its name. */
const CALLBACK_ALIASES: Record<string, string> = { oauth: "tiktok", analytics: "tiktok_page_insights" };

@Controller()
export class IntegrationsController {
  private readonly log = new Logger("integrations");

  constructor(
    private readonly db: Db,
    private readonly registry: Registry,
    private readonly connect: ConnectService,
    private readonly sessions: SessionService,
    private readonly store: IntegrationsService,
    private readonly health: ConnectionHealth,
    private readonly cache: Cache,
  ) {}

  @Ability("integrations:read")
  @Get(["api/integrations", "api/v1/integrations"])
  async index(@Org() org: organizations, @Query("organic") organic?: string) {
    const only = ["1", "true"].includes(organic ?? "") ? { identifier: { notIn: NON_ORGANIC } } : { identifier: { notIn: [...CONNECTED, ...SERVED] } };
    const rows = await this.db.integrations.findMany({ where: { organization_id: org.id, ...only }, orderBy: { created_at: "asc" } });
    return rows.map(cardPayload);
  }

  @Get("api/integrations/providers")
  providers() {
    return this.registry.all().filter((p) => !p.service).map((p) => ({ identifier: p.identifier, name: p.name, ready: isReady(p.identifier) }));
  }

  /** The numbers above the page. They count what the page shows below them. */
  @Get("api/integrations/overview")
  async overview(@Org() org: organizations) {
    const rows = await this.db.integrations.findMany({ where: { organization_id: org.id, disabled: false, status: "connected" }, distinct: ["identifier"], select: { identifier: true } });
    const live = new Set(rows.map((r) => r.identifier));
    const apps = APP_GROUPS.flatMap((g) => g.apps);
    const networks = this.registry.all().filter((p) => !p.service && !apps.includes(p.identifier)).map((p) => p.identifier);
    const byKey = (app: string) => Boolean(({ ...SERVICES, ...CONNECTORS })[app]?.fields.length);
    const open = [...networks.filter(isReady), ...apps.filter((a) => { const p = this.registry.has(a) ? this.registry.get(a) : null; return byKey(a) || (p instanceof AppProvider && p.ready()); })];
    const all = [...networks, ...apps];
    return { connected: all.filter((i) => live.has(i)).length, available: open.filter((i) => !live.has(i)).length, catalogue: all.length, categories: APP_GROUPS.length + NETWORK_GROUPS };
  }

  /** How each connection is doing right now. */
  @MinRole("ADMIN")
  @Get("api/integrations/health")
  check(@Org() org: organizations) {
    return this.health.all(org.id);
  }

  @MinRole("ADMIN")
  @Post("api/integrations/:id/test")
  @HttpCode(200)
  async test(@Param("id") id: string, @Org() org: organizations) {
    const row = await this.own(id, org.id);
    if ((await this.cache.hit(`connection-test:${org.id}`, 60)) > 20) throw new ApiError(429, "Too many requests. Please slow down.");
    return this.health.test(row);
  }

  @MinRole("ADMIN")
  @Get("api/integrations/pending")
  async pending(@Org() org: organizations, @User() user: users, @Res() res: Response) {
    // Nest sends an empty body for null; the frontend expects JSON.
    res.json(await this.connect.pending(org.id, user.id));
  }

  @MinRole("ADMIN")
  @Post("api/integrations/pending")
  @HttpCode(200)
  async confirmPending(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const { ids } = parse(z.object({ ids: z.array(z.coerce.string()).default([]) }), body);
    return { message: await this.connect.confirm(org.id, user.id, ids) };
  }

  @MinRole("ADMIN")
  @Delete("api/integrations/pending")
  async discardPending(@Org() org: organizations, @User() user: users) {
    await this.connect.discard(org.id, user.id);
    return { message: "Discarded." };
  }

  @MinRole("ADMIN")
  @Post("api/integrations/connect/bluesky")
  async bluesky(@Body() body: unknown, @Org() org: organizations) {
    const field = (name: string) => z.string({ error: `The ${name} field is required.` });
    const data = parse(z.object({ handle: field("handle"), app_password: field("app password") }), body);
    const account = await this.registry.get("bluesky").handleCallback(data).catch((e: Error) => { throw new ApiError(422, e.message); });
    return cardPayload(await this.connect.saveCard(org.id, "bluesky", account));
  }

  @Ability("integrations:read")
  @Get(["api/integrations/:id", "api/v1/integrations/:id"])
  async show(@Param("id") id: string, @Org() org: organizations) {
    return cardPayload(await this.own(id, org.id));
  }

  /** What this TikTok account may post right now; TikTok requires asking before every post. */
  @Get("api/integrations/:id/tiktok/creator-info")
  async creatorInfo(@Param("id") id: string, @Org() org: organizations) {
    const row = await this.own(id, org.id);
    const provider = this.registry.get(row.identifier);
    if (row.identifier !== "tiktok" || !(provider instanceof TikTokProvider)) throw new ApiError(422, "Not a TikTok account.");
    try {
      let connection = this.store.open(row);
      if (connection.token_expiration && connection.token_expiration < new Date()) connection = await provider.refreshToken(connection);
      return await provider.creatorInfo(connection);
    } catch (e) {
      throw new ApiError(422, (e as Error).message);
    }
  }

  @MinRole("ADMIN")
  @Patch("api/integrations/:id/disable")
  disable(@Param("id") id: string, @Org() org: organizations) {
    return this.setDisabled(id, org.id, true);
  }

  @MinRole("ADMIN")
  @Patch("api/integrations/:id/enable")
  enable(@Param("id") id: string, @Org() org: organizations) {
    return this.setDisabled(id, org.id, false);
  }

  @MinRole("ADMIN")
  @Delete("api/integrations/:id")
  async destroy(@Param("id") id: string, @Org() org: organizations) {
    await this.connect.remove(await this.own(id, org.id));
    return { message: "Integration removed." };
  }

  /** The browser opens this address, so problems go back to the page as a message. */
  @Public()
  @Get("integrations/connect/:identifier")
  async start(@Param("identifier") name: string, @Req() req: Request, @Res() res: Response) {
    const { session, organization } = req.ctx;
    if (!session?.user_id || !organization) return res.redirect("/login");
    if (!hasRole(req.ctx.role, "ADMIN")) {
      await this.sessions.flash(session, { error: "Only admins of this workspace can connect accounts." });
      return res.redirect("/integrations");
    }
    // The mailbox is a part of the sign-in of Google.
    const identifier = name === "gmail" ? "google" : name;
    try {
      const state = randomString(40);
      const url = await this.registry.get(identifier).redirectUrl(state);
      await this.sessions.put(session, { oauth: { state, identifier, organizationId: organization.id } });
      return res.redirect(url);
    } catch (e) {
      await this.sessions.flash(session, { error: (e as Error).message });
      return res.redirect("/integrations");
    }
  }

  @Public()
  @Get("integrations/callback/:identifier")
  async callback(@Param("identifier") name: string, @Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    const { session, user } = req.ctx;
    if (!session || !user) return res.redirect("/login");
    const params = Object.fromEntries(Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string"));
    const outcome = await this.finish(CALLBACK_ALIASES[name] ?? name, params, req).catch((e: Error) => {
      this.log.warn(`${name} connection failed: ${e.message}`);
      return { error: `Connection failed: ${e.message}` };
    });
    await this.sessions.flash(session, outcome as Record<string, string>);
    return res.redirect(this.registry.has(name) && this.registry.get(name).service ? "/integrations#apps" : "/integrations");
  }

  private async finish(identifier: string, params: Record<string, string>, req: Request) {
    const attempt = await this.sessions.pull<OAuthAttempt>(req.ctx.session!, "oauth");
    if (params.error) return { error: `Connection cancelled: ${params.error_description ?? params.error}` };
    // TikTok for Business names its code differently.
    if (!params.code && !(identifier === "tiktok_ads" && params.auth_code)) return { error: "Connection failed: missing authorization code." };
    // Meta's WhatsApp signup page does not send the state back, so there only the open attempt counts.
    const returned = identifier === "whatsapp" ? attempt?.state : params.state;
    if (!attempt || attempt.identifier !== identifier || !safeEqual(attempt.state, returned ?? "")) {
      return { error: "Connection failed: this sign-in link has expired. Please try connecting again." };
    }
    // The card belongs to the workspace that started the connection, if the user is still in it.
    const member = await this.db.user_organizations.findFirst({ where: { user_id: req.ctx.user!.id, organization_id: attempt.organizationId, disabled: false } });
    if (!hasRole(member?.role, "ADMIN")) return { error: "Connection failed: you no longer have access to that workspace." };
    return this.connect.complete(attempt.organizationId, req.ctx.user!.id, identifier, params);
  }

  private async setDisabled(id: string, organizationId: string, disabled: boolean) {
    await this.own(id, organizationId);
    return cardPayload(await this.db.integrations.update({ where: { id }, data: { disabled } }));
  }

  private async own(id: string, organizationId: string) {
    return found(await this.db.integrations.findFirst({ where: { id, organization_id: organizationId } }));
  }
}
