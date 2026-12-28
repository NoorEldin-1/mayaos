import { Body, Controller, Delete, Get, Put, Req, Res } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import { compare, hash } from "bcryptjs";
import type { Request, Response } from "express";
import { z } from "zod";
import { Ability, Org, User } from "../auth/context";
import { SessionService } from "../auth/session.service";
import { Db } from "../common/db";
import { found, invalid, parse, pick } from "../common/http";

@Controller("api")
export class ProfileController {
  constructor(private readonly db: Db, private readonly sessions: SessionService) {}

  @Ability("posts:read", "integrations:read")
  @Get(["auth/me", "v1/me"])
  async me(@User() user: users) {
    const row = await this.db.users.findUniqueOrThrow({
      where: { id: user.id },
      omit: { password: true },
      include: { picture: true, memberships: { include: { organization: true } } },
    });
    const { memberships, ...rest } = row;
    return { ...rest, organizations: memberships.filter((m) => !m.disabled && !m.organization.deleted_at).map((m) => ({ ...m.organization, pivot: pick(m, ["role", "disabled"]) })) };
  }

  @Get("profile")
  async show(@User() user: users) {
    return {
      user: {
        ...pick(user, ["id", "name", "email", "timezone", "weekly_digest", "show_welcome_screen"]),
        picture: await this.picture(user.picture_id),
        provider_name: user.provider_name,
        has_password: user.password !== null,
        created_at: user.created_at,
      },
    };
  }

  @Put("profile")
  async update(@Body() body: unknown, @User() user: users) {
    const schema = z.object({
      name: z.string({ error: "The name field is required." }).max(100),
      email: z.email("The email field must be a valid email address.").max(255),
      timezone: z.string().max(64).nullish(),
      weekly_digest: z.boolean().nullish(),
    });
    const data = parse(schema, body);
    const taken = await this.db.users.count({
      where: { email: { equals: data.email, mode: "insensitive" }, id: { not: user.id }, deleted_at: undefined },
    });
    if (taken > 0) throw invalid({ email: "The email has already been taken." });
    const saved = await this.db.users.update({
      where: { id: user.id },
      data: { name: data.name, email: data.email, timezone: data.timezone ?? undefined, weekly_digest: data.weekly_digest ?? undefined },
    });
    return { message: "Profile updated successfully.", user: pick(saved, ["id", "name", "email", "timezone", "weekly_digest"]) };
  }

  @Put("profile/password")
  async updatePassword(@Body() body: unknown, @User() user: users, @Req() req: Request) {
    const schema = z
      .object({
        password: z.string({ error: "The password field is required." }).min(8, "The password field must be at least 8 characters."),
        password_confirmation: z.string().nullish(),
        current_password: z.string().nullish(),
      })
      .refine((v) => v.password === v.password_confirmation, { path: ["password"], message: "The password field confirmation does not match." });
    const data = parse(schema, body);
    await this.confirmPassword(user, data.current_password, "current_password", "Current password is incorrect.");
    await this.db.users.update({ where: { id: user.id }, data: { password: await hash(data.password, 12) } });
    await this.sessions.endAllForUser(user.id, req.ctx.session?.id);
    return { message: "Password updated successfully." };
  }

  @Put("profile/picture")
  async updatePicture(@Body() body: unknown, @User() user: users, @Org() org: organizations) {
    const { picture_id } = parse(z.object({ picture_id: z.string().nullish() }), body);
    if (picture_id) found(await this.db.media.findFirst({ where: { id: picture_id, organization_id: org.id } }));
    await this.db.users.update({ where: { id: user.id }, data: { picture_id: picture_id ?? null } });
    return { picture: await this.picture(picture_id ?? null) };
  }

  @Delete("profile")
  async destroy(@Body() body: unknown, @User() user: users, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const data = parse(z.object({ password: z.string().nullish(), confirm: z.literal("DELETE", { error: "The selected confirm is invalid." }) }), body);
    await this.confirmPassword(user, data.password, "password", "Password is incorrect.");
    await this.db.users.update({ where: { id: user.id }, data: { deleted_at: new Date() } });
    await this.sessions.endAllForUser(user.id);
    await this.sessions.end(req, res);
    return { message: "Account deleted." };
  }

  private async confirmPassword(user: users, given: string | null | undefined, field: string, message: string): Promise<void> {
    if (user.password && !(await compare(given ?? "", user.password))) throw invalid({ [field]: message });
  }

  private async picture(id: string | null) {
    return id ? this.db.media.findFirst({ where: { id }, select: { id: true, path: true } }) : null;
  }
}
