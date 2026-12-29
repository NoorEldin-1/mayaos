import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, Res } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import { hash } from "bcryptjs";
import type { Request, Response } from "express";
import { z } from "zod";
import { MinRole, Org, Public, User } from "../auth/context";
import { refuseLeaked, strongPassword } from "../auth/password";
import { SessionService } from "../auth/session.service";
import { SignInService } from "../auth/sign-in.service";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { abortIf, found, invalid, parse, pick } from "../common/http";
import { appUrl, MailService } from "../mail/mail.service";
import { SeatsService } from "./seats.service";

const INVITATION_TTL = 7 * 86_400_000;
/** Nobody is made an owner from the team screen. */
const invitable = z.enum(["ADMIN", "MANAGER", "USER"]);
const TITLE = { ADMIN: "admin", MANAGER: "manager", USER: "agent" };
const FULL = "This workspace has reached its seat limit.";

@Controller("api")
export class TeamController {
  constructor(private readonly db: Db, private readonly mail: MailService, private readonly sessions: SessionService, private readonly signIn: SignInService, private readonly seats: SeatsService) {}

  @Get("team")
  async index(@Org() org: organizations, @Req() req: Request) {
    await this.seats.reconcile(org.id);
    const [members, limit, used, invitations] = await Promise.all([
      this.members(org.id),
      this.seats.limit(org.id),
      this.seats.used(org.id),
      this.db.organization_invitations.findMany({
        where: { organization_id: org.id, accepted_at: null, expires_at: { gt: new Date() } },
        orderBy: { created_at: "desc" },
        select: { id: true, email: true, role: true, expires_at: true, created_at: true, token: true },
      }),
    ]);
    // Without a mail server an admin hands the link over; the link lets its holder in, so nobody else sees it.
    const linked = !this.mail.ready && ["ADMIN", "SUPERADMIN"].includes(req.ctx.role ?? "");
    return {
      members,
      invitations: invitations.map(({ token, ...i }) => ({ ...i, link: linked ? linkOf(token) : null })),
      seats: { limit, used, paused: members.filter((m) => m.seat?.status === "paused").length },
    };
  }

  @Get("settings/team")
  async list(@Org() org: organizations) {
    return { members: await this.members(org.id) };
  }

  @MinRole("ADMIN")
  @Post("team/invite")
  async invite(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const data = parse(z.object({ email: z.email("The email field must be a valid email address.").max(255), role: invitable }), body);
    const email = data.email.toLowerCase();
    const values = { invited_by: user.id, role: data.role, token: randomString(48), accepted_at: null, expires_at: new Date(Date.now() + INVITATION_TTL) };
    const invitation = await this.db.$transaction(async (tx) => {
      await this.seats.lock(tx, org.id);
      const members = await tx.user_organizations.count({ where: { organization_id: org.id, user: { email: { equals: email, mode: "insensitive" }, deleted_at: null } } });
      if (members) throw invalid({ email: "This person is already on your team." });
      if (!(await this.seats.canAdd(org.id, tx))) throw invalid({ email: "Your plan seat limit is reached. Upgrade to add more members." });
      const row = await tx.organization_invitations.upsert({
        where: { organization_id_email: { organization_id: org.id, email } },
        create: { organization_id: org.id, email, ...values },
        update: values,
      });
      await this.seats.reserveForInvitation(row, tx);
      return row;
    });
    this.mail.later(this.mail.invitation(email, org.name, user.name, TITLE[data.role], invitation.token, invitation.expires_at));
    const sent = this.mail.ready;
    return { message: sent ? "Invitation sent." : "Invitation created.", sent, link: sent ? null : linkOf(invitation.token), invitation: pick(invitation, ["id", "email", "role", "expires_at"]) };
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
  async changeRole(@Param("userId") userId: string, @Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const member = await this.member(org.id, userId);
    const { role } = parse(z.object({ role: invitable }), body);
    abortIf(member.role === "SUPERADMIN", 403, "The workspace owner role cannot be changed here.");
    abortIf(user.id === userId, 403, "You cannot change your own role.");
    await this.db.user_organizations.update({ where: { id: member.id }, data: { role } });
    return { message: "Role updated.", member: { user_id: userId, role } };
  }

  @MinRole("ADMIN")
  @Delete("team/members/:userId")
  async remove(@Param("userId") userId: string, @Org() org: organizations, @User() user: users) {
    const member = await this.member(org.id, userId);
    abortIf(member.role === "SUPERADMIN", 403, "The workspace owner cannot be removed.");
    abortIf(user.id === userId, 403, "You cannot remove yourself from the workspace.");
    await this.db.user_organizations.delete({ where: { id: member.id } });
    return { message: "Member removed." };
  }

  @MinRole("ADMIN")
  @Post("team/seats/:id/pause")
  @HttpCode(200)
  pauseSeat(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const { reason } = parse(z.object({ reason: z.string().max(255).nullish() }), body);
    return this.seats.pause(org.id, id, user.id, reason ?? null);
  }

  @MinRole("ADMIN")
  @Post("team/seats/:id/resume")
  @HttpCode(200)
  resumeSeat(@Param("id") id: string, @Org() org: organizations, @User() user: users) {
    return this.seats.resume(org.id, id, user.id);
  }

  @MinRole("ADMIN")
  @Post("team/seats/:id/reclaim")
  @HttpCode(200)
  reclaimSeat(@Param("id") id: string, @Org() org: organizations, @User() user: users) {
    return this.seats.reclaim(org.id, id, user.id);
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
      existing_user: (await this.account(invitation.email)) !== null,
    };
  }

  /** The link proves the address is theirs, so a new person only writes a name and a password. */
  @Public()
  @Post("invitations/:token/register")
  @HttpCode(200)
  async register(@Param("token") token: string, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const invitation = await this.pending(token);
    // Somebody who has an account must sign in: the link alone would step around their password.
    abortIf(await this.account(invitation.email), 403, `Please sign in as ${invitation.email} to accept this invitation.`);
    const data = parse(
      z.object({ name: z.string({ error: "The name field is required." }).min(1).max(120), password: strongPassword, password_confirmation: z.string().nullish() })
        .refine((v) => v.password === v.password_confirmation, { path: ["password"], message: "The password field confirmation does not match." }),
      body,
    );
    await refuseLeaked(data.password);
    const password = await hash(data.password, 12);
    const user = await this.db.$transaction(async (tx) => {
      await this.seats.lock(tx, invitation.organization_id);
      const used = await tx.organization_invitations.updateMany({ where: { id: invitation.id, accepted_at: null }, data: { accepted_at: new Date() } });
      abortIf(!used.count, 410, "This invitation has expired or already been accepted.");
      if (await tx.users.count({ where: { email: { equals: invitation.email, mode: "insensitive" }, deleted_at: undefined } })) throw invalid({ email: "The email has already been taken." });
      abortIf(!(await this.seats.canAccept(invitation.organization_id, tx)), 422, FULL);
      const created = await tx.users.create({ data: { name: data.name, email: invitation.email, password, email_verified_at: new Date() } });
      const member = await tx.user_organizations.create({ data: { user_id: created.id, organization_id: invitation.organization_id, role: invitation.role } });
      await this.seats.convertInvitation(invitation, member, tx);
      return created;
    });
    await this.signIn.open(req, res, user, true, invitation.organization_id);
    return { redirect: "/dashboard" };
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
    await this.db.$transaction(async (tx) => {
      await this.seats.lock(tx, invitation.organization_id);
      const already = await tx.user_organizations.findUnique({ where: { user_id_organization_id: key } });
      // An invitation can outlive a change to a smaller plan.
      abortIf(!already && !(await this.seats.canAccept(invitation.organization_id, tx)), 422, FULL);
      const used = await tx.organization_invitations.updateMany({ where: { id: invitation.id, accepted_at: null }, data: { accepted_at: new Date() } });
      abortIf(!used.count, 410, "This invitation has expired or already been accepted.");
      const member = already ?? (await tx.user_organizations.create({ data: { ...key, role: invitation.role } }));
      await this.seats.convertInvitation(invitation, member, tx);
    });
    if (req.ctx.session) await this.sessions.setOrganization(req.ctx.session, invitation.organization_id);
    return { message: "Invitation accepted.", organization_id: invitation.organization_id };
  }

  private async members(organizationId: string) {
    const rows = await this.db.user_organizations.findMany({
      where: { organization_id: organizationId, user: { deleted_at: null } },
      include: { user: { select: { id: true, name: true, email: true } }, seat: { select: { id: true, status: true, paused_at: true, paused_reason: true } } },
      orderBy: { created_at: "asc" },
    });
    return rows.map((m) => pick(m, ["id", "user", "role", "disabled", "seat"]));
  }

  private async member(organizationId: string, userId: string) {
    return found(await this.db.user_organizations.findUnique({ where: { user_id_organization_id: { user_id: userId, organization_id: organizationId } } }));
  }

  private account(email: string) {
    return this.db.users.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
  }

  private async pending(token: string) {
    const invitation = found(
      await this.db.organization_invitations.findUnique({ where: { token }, include: { organization: true, inviter: true } }),
    );
    abortIf(invitation.accepted_at || invitation.expires_at < new Date(), 410, "This invitation has expired or already been accepted.");
    return invitation;
  }
}

const linkOf = (token: string): string => appUrl(`/invitations/${token}`);
