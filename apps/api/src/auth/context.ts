import { CanActivate, createParamDecorator, ExecutionContext, Injectable, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { organizations, personal_access_tokens, sessions, users } from "@prisma/client";
import type { Request, Response } from "express";
import { safeEqual, sha256 } from "../common/crypto";
import { aiScope } from "../common/ai-scope";
import { Cache } from "../common/redis";
import { Db } from "../common/db";
import { abortIf, ApiError } from "../common/http";
import { mailReady } from "../mail/mail.service";
import { closed } from "../licensing/closed";
import { Licenses } from "../licensing/licenses.service";
import { sectionOf } from "../licensing/sections";
import { PlatformService } from "../platform/platform.service";
import { API_PER_MINUTE } from "./abilities";
import { CSRF_COOKIE, SessionService } from "./session.service";

/** Agent, manager, admin and owner of a workspace. The stored names are older than the names on the screens. */
export type Role = "USER" | "MANAGER" | "ADMIN" | "SUPERADMIN";
export const RANK: Record<string, number> = { USER: 1, MANAGER: 2, ADMIN: 3, SUPERADMIN: 4 };
/** A role nobody knows is worth nothing. */
export const hasRole = (role: string | undefined, needed: Role = "USER"): boolean => (RANK[role ?? ""] ?? 0) >= RANK[needed];

export interface Ctx {
  session?: sessions | null;
  user?: users | null;
  organization?: organizations | null;
  role?: Role;
  /** On the team, but their seat is on hold: they keep the account and cannot use the workspace. */
  seatPaused?: boolean;
  token?: personal_access_tokens;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      ctx: Ctx;
    }
  }
}

/** No sign-in needed. */
export const Public = () => SetMetadata("public", true);
/** Called by another server (webhook): no sign-in and no CSRF token; the handler checks a signature. */
export const Machine = () => SetMetadata("machine", true);
/** Lowest workspace role allowed. */
export const MinRole = (role: Role) => SetMetadata("role", role);
/** Platform admins only. */
export const PlatformAdmin = () => SetMetadata("platformAdmin", true);
/** Personal access tokens need this ability (public API v1). */
export const Ability = (...abilities: string[]) => SetMetadata("abilities", abilities);

export const User = createParamDecorator((_: unknown, c: ExecutionContext): users => {
  const user = c.switchToHttp().getRequest<Request>().ctx.user;
  if (!user) throw new ApiError(401, "Unauthenticated.");
  return user;
});

export const Org = createParamDecorator((_: unknown, c: ExecutionContext): organizations => {
  const org = c.switchToHttp().getRequest<Request>().ctx.organization;
  if (!org) throw new ApiError(422, "Organization context is required.");
  return org;
});

/** The keys of an account are only for the person: not for an access token, and not for an admin who looks in. */
export const ownAccount = (req: Request): void => abortIf(req.ctx.token || req.ctx.session?.impersonator_id, 403, "Only the owner of this account can do this.");

/** They changed their address and have not opened the link we sent to the new one. Without a mail server no link was sent. */
export const mustVerify = (ctx: Ctx): boolean => Boolean(ctx.user?.email_changed_at && !ctx.user.email_verified_at && !ctx.session?.impersonator_id && mailReady());

/** Signing out, changing the workspace, paying and going back from another account work even then. */
const ALWAYS = /^\/api\/(auth|billing|admin\/stop-impersonation)(\/|$)/;
/** A person whose seat is paused still reaches their own account and other invitations. */
const WITHOUT_SEAT = /^\/api\/(auth|profile|invitations|admin)(\/|$)/;

/** Paying, the account itself and what the frame of every page asks for stay open when the subscription ended. */
const WITHOUT_PLAN = /^\/api\/(auth|billing|profile|invitations|admin|notice|notifications)(\/|$)/;

/** What a platform admin cannot do while they are signed in as a customer: pay, and make a key that outlives the visit. */
const NOT_AS_ANOTHER = /^\/api\/(billing|tokens)(\/|$)/;

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly db: Db, private readonly sessions: SessionService, private readonly platform: PlatformService, private readonly licenses: Licenses, private readonly cache: Cache) {}

  async canActivate(c: ExecutionContext): Promise<boolean> {
    const req = c.switchToHttp().getRequest<Request>();
    const meta = <T>(key: string) => this.reflector.getAllAndOverride<T | undefined>(key, [c.getHandler(), c.getClass()]);
    req.ctx = {};
    if (meta<boolean>("machine")) return true;

    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (bearer) await this.byToken(req, bearer);
    else await this.bySession(req);

    if (req.ctx.user) await this.organization(req);
    if (meta<boolean>("public")) return true;
    if (!req.ctx.user) throw new ApiError(401, "Unauthenticated.");
    if (req.ctx.token) await this.byKey(req, c.switchToHttp().getResponse<Response>());
    if (req.ctx.seatPaused && !WITHOUT_SEAT.test(req.path)) throw new ApiError(403, "Your seat in this workspace is paused. Ask an admin to resume it.", { reason_code: "seat_paused" });

    if (mustVerify(req.ctx) && !WITHOUT_SEAT.test(req.path)) throw new ApiError(403, "Verify your new email address first.", { reason_code: "email_unverified" });

    const writes = !["GET", "HEAD", "OPTIONS"].includes(req.method);
    if (req.ctx.session?.impersonator_id && NOT_AS_ANOTHER.test(req.path) && (writes || req.path.startsWith("/api/billing/portal"))) throw new ApiError(403, "You are signed in as somebody else. Go back to your own account first.", { reason_code: "impersonating" });

    await this.plan(req);

    if (writes && !req.ctx.user.isSuperAdmin && !ALWAYS.test(req.path)) {
      if (req.ctx.role && !hasRole(req.ctx.role) && !WITHOUT_SEAT.test(req.path)) throw new ApiError(403, "Insufficient permissions.");
      await this.writable(req);
    }

    if (meta<boolean>("platformAdmin") && (!req.ctx.user.isSuperAdmin || req.ctx.token)) throw new ApiError(403, "Forbidden.");
    const role = meta<Role>("role");
    if (role) {
      if (!req.ctx.organization) throw new ApiError(403, "Organization context required.");
      if (!hasRole(req.ctx.role, role)) throw new ApiError(403, "Insufficient permissions.");
    }
    if (req.ctx.token) {
      const granted = (req.ctx.token.abilities as string[] | null) ?? [];
      const needed = meta<string[]>("abilities") ?? [];
      // A limited token only reaches endpoints that declare an ability it holds.
      if (!granted.includes("*") && !needed.some((a) => granted.includes(a))) throw new ApiError(403, "Invalid ability provided.");
    }
    return true;
  }

  /** Whether the subscription still runs, and whether the section is open to this workspace. The platform's own people are not asked. */
  private async plan(req: Request): Promise<void> {
    const { organization, user } = req.ctx;
    if (!organization || user!.isSuperAdmin) return;
    if (!WITHOUT_PLAN.test(req.path)) {
      const reason_code = await this.licenses.blockReason(organization);
      if (reason_code) throw new ApiError(402, "An active subscription is required.", { error: "An active subscription is required.", reason_code });
    }
    const writes = !["GET", "HEAD", "OPTIONS"].includes(req.method);
    const section = sectionOf(req.path, writes);
    if (!section) return;
    const verdict = await this.licenses.verdict(organization.id, section);
    if (verdict !== "allowed" && !(verdict === "overflow_read_only" && !writes)) throw closed(section, verdict);
  }

  private async writable(req: Request): Promise<void> {
    if (req.ctx.organization?.suspended_at) throw new ApiError(403, "This workspace is suspended. Contact support.");
    const { maintenance, maintenance_message } = await this.platform.settings();
    if (maintenance) throw new ApiError(503, maintenance_message || "The platform is being updated. You can look around, but nothing can be saved right now.");
  }

  /** A key stops with the place of its owner in the workspace, and with the workspace. */
  private async byKey(req: Request, res: Response): Promise<void> {
    const { token, organization } = req.ctx;
    if (token!.organization_id && !organization) throw new ApiError(403, "This key no longer opens a workspace.", { reason_code: "NO_TENANT_ACCESS" });
    if (!req.path.startsWith("/api/v1/")) return;
    if (organization?.suspended_at) throw new ApiError(403, "This workspace is suspended. Contact support.", { reason_code: "ACCOUNT_SUSPENDED" });
    const mine = await this.cache.hit(`api-key:${token!.id}`, 60);
    const all = await this.cache.hit(`api:${organization?.id ?? token!.user_id}`, 60);
    if (all <= API_PER_MINUTE && mine <= (token!.rate_limit ?? API_PER_MINUTE)) return;
    res.setHeader("Retry-After", "60");
    throw new ApiError(429, "Too many requests. Please wait a minute.", { reason_code: "RATE_LIMITED" });
  }

  private async byToken(req: Request, bearer: string): Promise<void> {
    const plain = bearer.includes("|") ? bearer.slice(bearer.indexOf("|") + 1) : bearer;
    const token = await this.db.personal_access_tokens.findUnique({ where: { token: sha256(plain) } });
    if (!token || (token.expires_at && token.expires_at < new Date())) return;
    req.ctx.user = await this.db.users.findUnique({ where: { id: token.user_id } });
    req.ctx.token = token;
    await this.db.personal_access_tokens.update({ where: { id: token.id }, data: { last_used_at: new Date() } });
  }

  private async bySession(req: Request): Promise<void> {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const cookie = req.cookies?.[CSRF_COOKIE];
      const header = req.headers["x-xsrf-token"];
      if (typeof cookie !== "string" || typeof header !== "string" || !safeEqual(cookie, header)) {
        throw new ApiError(419, "The page expired, please try again.");
      }
    }
    req.ctx.session = await this.sessions.load(req);
    if (!req.ctx.session?.user_id) return;
    req.ctx.user = await this.db.users.findUnique({ where: { id: req.ctx.session.user_id } });
    await this.sessions.touch(req.ctx.session, req);
  }

  /** Only workspaces the user belongs to can be selected; the old backend accepted any id here. */
  private async organization(req: Request): Promise<void> {
    const bound = req.ctx.token?.organization_id;
    const asked = req.headers["x-organization-id"] ?? req.query.organization_id;
    const memberships = await this.db.user_organizations.findMany({
      where: { user_id: req.ctx.user!.id, disabled: false, ...(bound ? { organization_id: bound } : {}), organization: { deleted_at: null } },
      include: { organization: true, seat: { select: { status: true } } },
      orderBy: { created_at: "asc" },
    });
    const usable = (m: (typeof memberships)[number]) => !m.seat || m.seat.status === "active" || req.ctx.user!.isSuperAdmin;
    const remembered = memberships.find((m) => m.organization_id === req.ctx.session?.organization_id);
    // Nobody is kept in a workspace that paused them while another one is open to them.
    const chosen = memberships.find((m) => m.organization_id === asked) ?? (remembered && usable(remembered) ? remembered : undefined) ?? memberships.find(usable) ?? remembered ?? memberships[0];
    if (!chosen) return;
    req.ctx.seatPaused = !usable(chosen);
    req.ctx.organization = chosen.organization;
    req.ctx.role = chosen.role as Role;
    const scope = aiScope.getStore();
    if (scope) Object.assign(scope, { organizationId: chosen.organization_id, userId: req.ctx.user!.id });
    if (req.ctx.session) await this.sessions.setOrganization(req.ctx.session, chosen.organization_id);
  }
}
