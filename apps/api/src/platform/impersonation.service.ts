import { Injectable } from "@nestjs/common";
import type { users } from "@prisma/client";
import type { Request, Response } from "express";
import { SessionService } from "../auth/session.service";
import { Db } from "../common/db";
import { abortIf, ApiError, found } from "../common/http";
import { PlatformService } from "./platform.service";

/** A platform admin who looks at the app as somebody else. Both ends are written down, and so is a refusal. */
@Injectable()
export class Impersonation {
  constructor(private readonly db: Db, private readonly sessions: SessionService, private readonly platform: PlatformService) {}

  async start(admin: users, target: users, req: Request, res: Response, organization?: { id: string; name: string }): Promise<string> {
    abortIf(req.ctx.session?.impersonator_id, 409, "Go back to your own account first.");
    abortIf(target.id === admin.id, 422, "Cannot impersonate yourself.");
    if (target.isSuperAdmin) {
      await this.platform.log(admin, "impersonate_denied", "users", target.id, target.email, { reason: "target_is_super_admin", workspace: organization?.name });
      throw new ApiError(422, "Cannot impersonate another super-admin.");
    }
    // Written first: after the change this session belongs to somebody else.
    await this.platform.log(admin, "impersonated", "users", target.id, target.email, { ...(organization ? { workspace: organization.name, workspace_id: organization.id } : {}), user_agent: req.headers["user-agent"] ?? null, ip: req.ip });
    await this.sessions.start(req, res, { user_id: target.id, impersonator_id: admin.id, organization_id: organization?.id }, false);
    return `Now impersonating ${target.email}`;
  }

  /** Its owner, else the first one who can sign in. */
  async startIn(admin: users, organizationId: string, req: Request, res: Response): Promise<string> {
    const organization = found(await this.db.organizations.findFirst({ where: { id: organizationId }, select: { id: true, name: true } }));
    const members = await this.db.user_organizations.findMany({ where: { organization_id: organizationId, disabled: false, user: { deleted_at: null } }, orderBy: { created_at: "asc" }, include: { user: true } });
    const target = (members.find((m) => m.role === "SUPERADMIN") ?? members[0])?.user;
    if (!target) throw new ApiError(422, "Nobody in this workspace can sign in.");
    return this.start(admin, target, req, res, organization);
  }

  async stop(req: Request, res: Response): Promise<string> {
    const session = req.ctx.session;
    const adminId = found(session?.impersonator_id, "Not currently impersonating.");
    const admin = await this.db.users.findUnique({ where: { id: adminId } });
    const about = { duration_seconds: Math.round((Date.now() - session!.created_at.getTime()) / 1000) };
    const { user } = req.ctx;
    if (!admin?.isSuperAdmin) {
      // They lost their rights meanwhile, so there is no account to go back to.
      await this.platform.log({ id: adminId, email: admin?.email ?? "" }, "impersonate_stop_failed", "users", user?.id, user?.email, { ...about, reason: admin ? "impersonator_not_super_admin" : "impersonator_missing" });
      await this.sessions.end(req, res);
      throw new ApiError(403, "Your administrator account is no longer active. Sign in again.", { reason_code: "signed_out" });
    }
    await this.sessions.start(req, res, { user_id: admin.id }, false);
    await this.platform.log(admin, "returned", "users", user?.id, user?.email, about);
    return `Returned to ${admin.email}`;
  }
}
