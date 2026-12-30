import { Controller, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { users } from "@prisma/client";
import type { Request, Response } from "express";
import { PlatformAdmin, RANK, User } from "../auth/context";
import { SessionService } from "../auth/session.service";
import { Db } from "../common/db";
import { Impersonation } from "../platform/impersonation.service";
import { PlatformService } from "../platform/platform.service";
import { abortIf, found, literal, pageOf, paginated, pick } from "../common/http";

@Controller("api/admin")
export class AdminController {
  constructor(private readonly db: Db, private readonly sessions: SessionService, private readonly platform: PlatformService, private readonly impersonation: Impersonation) {}

  @PlatformAdmin()
  @Get("stats")
  async stats() {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const [users, organizations, posts, posts_today, errors, verified, active, admins] = await Promise.all([
      this.db.users.count(),
      this.db.organizations.count(),
      this.db.posts.count(),
      this.db.posts.count({ where: { created_at: { gte: today } } }),
      this.db.posts.count({ where: { state: "ERROR" } }),
      this.db.users.count({ where: { email_verified_at: { not: null } } }),
      this.db.users.count({ where: { last_login_at: { gte: new Date(Date.now() - 30 * 86_400_000) } } }),
      this.db.users.count({ where: { isSuperAdmin: true } }),
    ]);
    return { users, organizations, posts, posts_today, errors, verified, active, admins };
  }

  @PlatformAdmin()
  @Get("users")
  async users(@Query("q") q?: string, @Query("page") pageParam?: string, @Query("role") role?: string) {
    const page = pageOf(pageParam);
    const contains = { contains: literal(String(q ?? "")), mode: "insensitive" as const };
    // Disabled accounts are listed too, otherwise nobody could restore them from here.
    const where = {
      deleted_at: undefined, ...(q ? { OR: [{ email: contains }, { name: contains }] } : {}),
      ...(role === "platform" ? { isSuperAdmin: true } : Object.hasOwn(RANK, String(role)) ? { memberships: { some: { role } } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.db.users.findMany({
        where, orderBy: { created_at: "desc" }, skip: (page - 1) * 50, take: 50,
        include: { _count: { select: { memberships: true } }, memberships: { where: { organization: { deleted_at: null } }, orderBy: { created_at: "asc" }, take: 1, select: { role: true, disabled: true, organization: { select: { id: true, name: true } } } } },
      }),
      this.db.users.count({ where }),
    ]);
    const data = rows.map((u) => ({
      ...pick(u, ["id", "name", "email", "isSuperAdmin", "email_verified_at", "last_login_at", "created_at", "deleted_at"]),
      organizations_count: u._count.memberships, role: u.memberships[0]?.role ?? null, workspace: u.memberships[0]?.organization ?? null,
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
    return { message: await this.impersonation.start(admin, await this.find(id), req, res) };
  }

  /** Called while signed in as the other user, so it cannot require the admin flag. */
  @Post("stop-impersonation")
  @HttpCode(200)
  async stop(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return { message: await this.impersonation.stop(req, res) };
  }

  private async find(id: string): Promise<users> {
    return found(await this.db.users.findUnique({ where: { id } }));
  }
}
