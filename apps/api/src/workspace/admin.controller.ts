import { Controller, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { users } from "@prisma/client";
import type { Request, Response } from "express";
import { PlatformAdmin, User } from "../auth/context";
import { SessionService } from "../auth/session.service";
import { Db } from "../common/db";
import { PlatformService } from "../platform/platform.service";
import { abortIf, found, pageOf, paginated, pick } from "../common/http";

@Controller("api/admin")
export class AdminController {
  constructor(private readonly db: Db, private readonly sessions: SessionService, private readonly platform: PlatformService) {}

  @PlatformAdmin()
  @Get("stats")
  async stats() {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const [users, organizations, posts, posts_today, errors] = await Promise.all([
      this.db.users.count(),
      this.db.organizations.count(),
      this.db.posts.count(),
      this.db.posts.count({ where: { created_at: { gte: today } } }),
      this.db.posts.count({ where: { state: "ERROR" } }),
    ]);
    return { users, organizations, posts, posts_today, errors };
  }

  @PlatformAdmin()
  @Get("users")
  async users(@Query("q") q?: string, @Query("page") pageParam?: string) {
    const page = pageOf(pageParam);
    const contains = { contains: q ?? "", mode: "insensitive" as const };
    // Disabled accounts are listed too, otherwise nobody could restore them from here.
    const where = { deleted_at: undefined, ...(q ? { OR: [{ email: contains }, { name: contains }] } : {}) };
    const [rows, total] = await Promise.all([
      this.db.users.findMany({ where, orderBy: { created_at: "desc" }, skip: (page - 1) * 50, take: 50, include: { _count: { select: { memberships: true } } } }),
      this.db.users.count({ where }),
    ]);
    const data = rows.map((u) => ({
      ...pick(u, ["id", "name", "email", "isSuperAdmin", "email_verified_at", "created_at", "deleted_at"]),
      organizations_count: u._count.memberships,
    }));
    return paginated(data, page, 50, total);
  }

  @PlatformAdmin()
  @Post("users/:id/disable")
  @HttpCode(200)
  async disable(@Param("id") id: string, @User() admin: users) {
    const target = await this.find(id);
    abortIf(target.id === admin.id, 422, "Cannot disable your own account.");
    abortIf(target.isSuperAdmin, 422, "Cannot disable another super-admin.");
    await this.db.users.update({ where: { id }, data: { deleted_at: new Date() } });
    await this.sessions.endAllForUser(id);
    await this.platform.log(admin, "disabled", "users", id, target.email);
    return { message: "User disabled." };
  }

  @PlatformAdmin()
  @Post("users/:id/restore")
  @HttpCode(200)
  async restore(@Param("id") id: string, @User() admin: users) {
    const target = found(await this.db.users.findFirst({ where: { id, deleted_at: undefined } }));
    await this.db.users.update({ where: { id }, data: { deleted_at: null } });
    await this.platform.log(admin, "restored", "users", id, target.email);
    return { message: "User restored." };
  }

  @PlatformAdmin()
  @Post("users/:id/impersonate")
  @HttpCode(200)
  async impersonate(@Param("id") id: string, @User() admin: users, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const target = await this.find(id);
    abortIf(target.id === admin.id, 422, "Cannot impersonate yourself.");
    abortIf(target.isSuperAdmin, 422, "Cannot impersonate another super-admin.");
    await this.sessions.start(req, res, { user_id: target.id, impersonator_id: admin.id }, false);
    await this.platform.log(admin, "impersonated", "users", id, target.email);
    return { message: `Now impersonating ${target.email}` };
  }

  /** Called while signed in as the other user, so it cannot require the admin flag. */
  @Post("stop-impersonation")
  @HttpCode(200)
  async stop(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const adminId = found(req.ctx.session?.impersonator_id, "Not currently impersonating.");
    const admin = await this.find(adminId);
    await this.sessions.start(req, res, { user_id: admin.id }, false);
    await this.platform.log(admin, "returned", "users", req.ctx.user?.id, req.ctx.user?.email);
    return { message: `Returned to ${admin.email}` };
  }

  private async find(id: string): Promise<users> {
    return found(await this.db.users.findUnique({ where: { id } }));
  }
}
