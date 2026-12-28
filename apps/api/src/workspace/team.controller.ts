import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import type { Request } from "express";
import { z } from "zod";
import { MinRole, Org, Public, User } from "../auth/context";
import { SessionService } from "../auth/session.service";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { abortIf, found, parse, pick } from "../common/http";
import { MailService } from "../mail/mail.service";

const INVITATION_TTL = 7 * 86_400_000;

@Controller("api")
export class TeamController {
  constructor(private readonly db: Db, private readonly mail: MailService, private readonly sessions: SessionService) {}

  @Get("team")
  async index(@Org() org: organizations) {
    const [members, invitations] = await Promise.all([
      this.members(org.id),
      this.db.organization_invitations.findMany({
        where: { organization_id: org.id, accepted_at: null, expires_at: { gt: new Date() } },
        orderBy: { created_at: "desc" },
        select: { id: true, email: true, role: true, expires_at: true, created_at: true },
      }),
    ]);
    return { members, invitations };
  }

  @Get("settings/team")
  async list(@Org() org: organizations) {
    return { members: await this.members(org.id) };
  }

  @MinRole("ADMIN")
  @Post("team/invite")
  async invite(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const data = parse(z.object({ email: z.email("The email field must be a valid email address.").max(255), role: z.enum(["ADMIN", "USER"]) }), body);
    const email = data.email.toLowerCase();
    const members = await this.db.user_organizations.count({
      where: { organization_id: org.id, user: { email: { equals: email, mode: "insensitive" }, deleted_at: null } },
    });
    abortIf(members > 0, 422, "This user is already a member of the organization.");
    const values = { invited_by: user.id, role: data.role, token: randomString(48), accepted_at: null, expires_at: new Date(Date.now() + INVITATION_TTL) };
    const invitation = await this.db.organization_invitations.upsert({
      where: { organization_id_email: { organization_id: org.id, email } },
      create: { organization_id: org.id, email, ...values },
      update: values,
    });
    this.mail.later(this.mail.invitation(email, org.name, user.name, data.role, invitation.token, invitation.expires_at));
    return { message: "Invitation sent.", invitation: pick(invitation, ["id", "email", "role", "expires_at"]) };
  }

  @MinRole("ADMIN")
  @Delete("team/invitations/:id")
  async revoke(@Param("id") id: string, @Org() org: organizations) {
    const { count } = await this.db.organization_invitations.deleteMany({ where: { id, organization_id: org.id } });
    abortIf(count === 0, 404, "Not found.");
    return { message: "Invitation revoked." };
  }

  @MinRole("ADMIN")
  @Patch("team/members/:userId/role")
  async changeRole(@Param("userId") userId: string, @Body() body: unknown, @Org() org: organizations, @User() user: users, @Req() req: Request) {
    const { role } = parse(z.object({ role: z.enum(["SUPERADMIN", "ADMIN", "USER"]) }), body);
    abortIf(user.id === userId, 422, "You cannot change your own role.");
    const member = await this.member(org.id, userId);
    // The old backend let an admin hand out a role above their own.
    abortIf(req.ctx.role !== "SUPERADMIN" && (role === "SUPERADMIN" || member.role === "SUPERADMIN"), 403, "Insufficient permissions.");
    await this.db.user_organizations.update({ where: { id: member.id }, data: { role } });
    return { message: "Role updated.", member: { user_id: userId, role } };
  }

  @MinRole("ADMIN")
  @Delete("team/members/:userId")
  async remove(@Param("userId") userId: string, @Org() org: organizations, @User() user: users, @Req() req: Request) {
    abortIf(user.id === userId, 422, "You cannot remove yourself.");
    const member = await this.member(org.id, userId);
    abortIf(member.role === "SUPERADMIN" && req.ctx.role !== "SUPERADMIN", 403, "Insufficient permissions.");
    await this.db.user_organizations.delete({ where: { id: member.id } });
    return { message: "Member removed." };
  }

  @Public()
  @Get(["invitations/:token", "public/invitations/:token"])
  async show(@Param("token") token: string) {
    const invitation = await this.pending(token);
    return {
      email: invitation.email,
      role: invitation.role,
      organization: pick(invitation.organization, ["id", "name"]),
      inviter: pick(invitation.inviter, ["name", "email"]),
      expires_at: invitation.expires_at,
    };
  }

  @Post("invitations/:token/accept")
  @HttpCode(200)
  async accept(@Param("token") token: string, @User() user: users, @Req() req: Request) {
    const invitation = await this.pending(token);
    abortIf(
      user.email.toLowerCase() !== invitation.email.toLowerCase(),
      403,
      `This invitation was sent to a different email. Please sign in with ${invitation.email}.`,
    );
    const key = { user_id: user.id, organization_id: invitation.organization_id };
    await this.db.$transaction([
      this.db.user_organizations.upsert({ where: { user_id_organization_id: key }, create: { ...key, role: invitation.role }, update: {} }),
      this.db.organization_invitations.update({ where: { id: invitation.id }, data: { accepted_at: new Date() } }),
    ]);
    if (req.ctx.session) await this.sessions.setOrganization(req.ctx.session, invitation.organization_id);
    return { message: "Invitation accepted.", organization_id: invitation.organization_id };
  }

  private async members(organizationId: string) {
    const rows = await this.db.user_organizations.findMany({
      where: { organization_id: organizationId, user: { deleted_at: null } },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { created_at: "asc" },
    });
    return rows.map((m) => pick(m, ["id", "user", "role", "disabled"]));
  }

  private async member(organizationId: string, userId: string) {
    return found(await this.db.user_organizations.findUnique({ where: { user_id_organization_id: { user_id: userId, organization_id: organizationId } } }));
  }

  private async pending(token: string) {
    const invitation = found(
      await this.db.organization_invitations.findUnique({ where: { token }, include: { organization: true, inviter: true } }),
    );
    abortIf(invitation.accepted_at || invitation.expires_at < new Date(), 410, "This invitation has expired or already been accepted.");
    return invitation;
  }
}
