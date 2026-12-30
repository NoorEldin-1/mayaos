import { Body, Controller, Delete, Get, Put, Req, Res } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import { compare, hash } from "bcryptjs";
import type { Request, Response } from "express";
import { z } from "zod";
import { Ability, Org, ownAccount, User } from "../auth/context";
import { ABILITIES } from "../auth/abilities";
import { AuthService } from "../auth/auth.service";
import { refuseLeaked, strongPassword } from "../auth/password";
import { SessionService } from "../auth/session.service";
import { SignInService } from "../auth/sign-in.service";
import { loadPlans } from "../billing/plans";
import { Events } from "../business/events";
import { Db } from "../common/db";
import { found, invalid, parse, pick } from "../common/http";
import { onTrial, tierOf } from "../licensing/config";
import { endOf } from "../licensing/licenses.service";
import { MailService } from "../mail/mail.service";
import { MediaService } from "../media/media.service";

@Controller("api")
export class ProfileController {
  constructor(
    private readonly db: Db, private readonly sessions: SessionService, private readonly signIn: SignInService, private readonly auth: AuthService,
    private readonly mail: MailService, private readonly events: Events, private readonly media: MediaService,
  ) {}

  @Ability(...ABILITIES)
  @Get(["auth/me", "v1/me"])
  async me(@User() user: users, @Req() req: Request) {
    const row = await this.db.users.findUniqueOrThrow({
      where: { id: user.id },
      omit: { password: true, two_factor_secret: true, two_factor_recovery_codes: true, two_factor_last_step: true },
      include: { picture: true, memberships: { include: { organization: true } } },
    });
    const { memberships, ...rest } = row;
    const { organization, role, token } = req.ctx;
    return {
      ...rest,
      workspace: organization ? { ...pick(organization, ["id", "name"]), plan: organization.subscription_tier, status: statusOf(organization), role } : null,
      ...(token ? { token: pick(token, ["name", "abilities"]) } : {}),
      // A key of one workspace says nothing about the others.
      organizations: memberships.filter((m) => !m.disabled && !m.organization.deleted_at && (!token?.organization_id || m.organization_id === token.organization_id)).map((m) => ({ ...m.organization, pivot: pick(m, ["role", "disabled"]) })),
    };
  }

  @Get("profile")
  async show(@User() user: users) {
    return {
      user: {
        ...pick(user, ["id", "name", "email", "timezone", "weekly_digest", "show_welcome_screen"]),
        picture: await this.media.address(user.picture_id),
        email_verified: user.email_verified_at !== null,
        last_login_at: user.last_login_at,
        provider_name: user.provider_name,
        has_password: user.password !== null,
        created_at: user.created_at,
      },
    };
  }

  /** The plan of the workspace and how many conversations it opened this month. */
  @Get("profile/subscription")
  async subscription(@Org() org: organizations) {
    const now = new Date();
    const conversations_used = await this.db.conversations.count({ where: { organization_id: org.id, created_at: { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) } } });
    const plan = (await loadPlans(this.db))[tierOf(org)] ?? null;
    return {
      workspace: org.name, plan: org.subscription_tier, status: statusOf(org), expires_at: endOf(org) ?? org.subscription_expires_at, conversations_used,
      price_monthly: plan?.amount_monthly ?? null, channels: plan?.channels ?? null, posts_per_month: plan?.posts_per_month ?? null, team_members: plan?.team_members ?? null,
    };
  }

  @Put("profile")
  async update(@Body() body: unknown, @User() user: users, @Req() req: Request) {
    const schema = z.object({
      name: z.string({ error: "The name field is required." }).max(120),
      email: z.email("The email field must be a valid email address.").max(190).transform((v) => v.toLowerCase()),
      current_password: z.string().max(200).nullish(),
      timezone: z.string().max(64).nullish(),
      weekly_digest: z.boolean().nullish(),
    });
    const data = parse(schema, body);
    const taken = await this.db.users.count({
      where: { email: { equals: data.email, mode: "insensitive" }, id: { not: user.id }, deleted_at: undefined },
    });
    if (taken > 0) throw invalid({ email: "The email has already been taken." });
    const email_changed = data.email !== user.email.toLowerCase();
    if (email_changed) {
      ownAccount(req);
      if (!user.password) throw invalid({ email: "Set a password first, then change your email." });
      await this.signIn.limitCodes(user.id);
      await this.confirmPassword(user, data.current_password, "current_password", "Current password is incorrect.");
    }
    const saved = await this.db.users.update({
      where: { id: user.id },
      data: { name: data.name, ...(email_changed ? { email: data.email, email_verified_at: null, email_changed_at: new Date() } : {}), timezone: data.timezone ?? undefined, weekly_digest: data.weekly_digest ?? undefined },
    });
    if (email_changed) {
      // The change is saved; a mail server that does not answer cannot undo it.
      this.mail.later(this.auth.sendVerification(saved));
      this.mail.later(this.mail.emailChanged(user.email, saved.email));
      await this.db.password_reset_tokens.deleteMany({ where: { email: user.email } });
      if (req.ctx.organization) await this.events.record(req.ctx.organization.id, user.id, "account.email_changed", "users", user.id, saved.email);
    }
    return { message: "Profile updated successfully.", email_changed, user: pick(saved, ["id", "name", "email", "timezone", "weekly_digest"]) };
  }

  @Put("profile/password")
  async updatePassword(@Body() body: unknown, @User() user: users, @Req() req: Request) {
    const schema = z
      .object({
        password: strongPassword,
        password_confirmation: z.string().nullish(),
        current_password: z.string().nullish(),
      })
      .refine((v) => v.password === v.password_confirmation, { path: ["password"], message: "The password field confirmation does not match." });
    const data = parse(schema, body);
    ownAccount(req);
    await this.signIn.limitCodes(user.id);
    await this.confirmPassword(user, data.current_password, "current_password", "Current password is incorrect.");
    await this.signIn.rightCode(user.id);
    await refuseLeaked(data.password);
    await this.db.users.update({ where: { id: user.id }, data: { password: await hash(data.password, 12) } });
    await this.sessions.endAllForUser(user.id, req.ctx.session?.id);
    await this.signIn.passwordChanged(user);
    return { message: "Password updated successfully." };
  }

  @Put("profile/picture")
  async updatePicture(@Body() body: unknown, @User() user: users, @Org() org: organizations) {
    const { picture_id } = parse(z.object({ picture_id: z.string().nullish() }), body);
    if (picture_id) {
      const file = found(await this.db.media.findFirst({ where: { id: picture_id, organization_id: org.id } }));
      if (!/\.(jpe?g|png|gif|webp)$/i.test(file.path)) throw invalid({ picture_id: "Choose a picture." });
    }
    await this.db.users.update({ where: { id: user.id }, data: { picture_id: picture_id ?? null } });
    return { picture: await this.media.address(picture_id ?? null) };
  }

  @Delete("profile")
  async destroy(@Body() body: unknown, @User() user: users, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const data = parse(z.object({ password: z.string().nullish(), confirm: z.literal("DELETE", { error: "Type DELETE in capital letters." }) }), body);
    ownAccount(req);
    await this.signIn.limitCodes(user.id);
    await this.confirmPassword(user, data.password, "password", "Password is incorrect.");
    await this.db.users.update({ where: { id: user.id }, data: { deleted_at: new Date() } });
    await this.sessions.endAllForUser(user.id);
    await this.sessions.end(req, res);
    return { message: "Account deleted." };
  }

  private async confirmPassword(user: users, given: string | null | undefined, field: string, message: string): Promise<void> {
    if (user.password && !(await compare(given ?? "", user.password))) throw invalid({ [field]: message });
  }
}

/** What the plan of a workspace is worth today. */
function statusOf(org: organizations): "suspended" | "free" | "trial" | "expired" | "active" {
  if (org.suspended_at) return "suspended";
  if (org.subscription_tier === "FREE") return onTrial(org) ? "trial" : endOf(org) ? "expired" : "free";
  return org.subscription_expires_at && org.subscription_expires_at < new Date() ? "expired" : "active";
}
