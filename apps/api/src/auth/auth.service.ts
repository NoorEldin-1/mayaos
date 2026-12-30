import { Injectable } from "@nestjs/common";
import type { users } from "@prisma/client";
import { compare, hash } from "bcryptjs";
import { createHmac, randomInt } from "crypto";
import { randomString, safeEqual } from "../common/crypto";
import { Db } from "../common/db";
import { trialStart } from "../licensing/config";
import { ApiError, invalid } from "../common/http";
import { appUrl, MailService } from "../mail/mail.service";
import { PlatformService } from "../platform/platform.service";

const OTP_TTL = 10 * 60_000;
const OTP_COOLDOWN = 60_000;
const OTP_MAX_ATTEMPTS = 5;
const LINK_TTL = 60 * 60_000;
const ROUNDS = 12;
// Compared against when the account does not exist, so both cases take the same time.
const DUMMY_HASH = hash(randomString(20), ROUNDS);

@Injectable()
export class AuthService {
  constructor(private readonly db: Db, private readonly mail: MailService, private readonly platform: PlatformService) {}

  async login(email: string, password: string): Promise<users> {
    const user = await this.byEmail(email);
    const matches = await compare(password, user?.password ?? (await DUMMY_HASH));
    if (!user?.password || !matches) throw invalid({ email: "The provided credentials are incorrect." });
    return user;
  }

  async sendCode(email: string, theme: "light" | "dark"): Promise<void> {
    await this.assertFree(email);
    const existing = await this.db.registration_otps.findUnique({ where: { email } });
    if (existing?.updated_at && Date.now() - existing.updated_at.getTime() < OTP_COOLDOWN) {
      throw invalid({ email: "A code was just sent. Please wait a minute before requesting another." });
    }
    const code = String(randomInt(100_000, 1_000_000));
    const values = { code_hash: await hash(code, ROUNDS), attempts: 0, expires_at: new Date(Date.now() + OTP_TTL) };
    await this.db.registration_otps.upsert({ where: { email }, create: { email, ...values }, update: values });
    await this.mail.registrationCode(email, code, theme);
  }

  async register(email: string, code: string): Promise<{ user: users; organizationId: string; password: string }> {
    await this.assertFree(email);
    const otp = await this.db.registration_otps.findUnique({ where: { email } });
    if (!otp || otp.expires_at < new Date()) throw invalid({ code: "This code has expired. Please request a new one." });
    // Counted before comparing, so parallel guesses cannot pass the limit.
    const counted = await this.db.registration_otps.updateMany({
      where: { id: otp.id, code_hash: otp.code_hash, attempts: { lt: OTP_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 }, updated_at: otp.updated_at },
    });
    if (counted.count === 0) throw invalid({ code: "Too many incorrect attempts. Please request a new code." });
    if (!(await compare(code, otp.code_hash))) throw invalid({ code: "The code is incorrect." });

    const local = email.split("@")[0];
    const name = local.charAt(0).toUpperCase() + local.slice(1);
    const password = randomString(10, "abcdefghjkmnpqrstuvwxyz23456789");
    const passwordHash = await hash(password, ROUNDS);
    const created = await this.db.$transaction(async (tx) => {
      // Only one of two simultaneous submits gets to use the code.
      const used = await tx.registration_otps.deleteMany({ where: { id: otp.id, code_hash: otp.code_hash } });
      if (used.count === 0) throw invalid({ code: "This code has expired. Please request a new one." });
      const user = await tx.users.create({ data: { name, email, password: passwordHash, email_verified_at: new Date() } });
      const organization = await tx.organizations.create({
        data: { name: `${name}'s Workspace`, ...trialStart(), members: { create: { user_id: user.id, role: "SUPERADMIN" } } },
      });
      return { user, organizationId: organization.id };
    });
    this.mail.later(this.mail.welcome(email, name));
    return { ...created, password };
  }

  /** The account with this verified address, created on first sign-in; null when it was deleted. */
  async socialAccount(provider: string, social: { id: string; name: string; email: string }): Promise<{ user: users; isNew: boolean } | null> {
    const existing = await this.byEmail(social.email);
    // The provider just proved the address, so no letter is waited for any more.
    if (existing && !existing.email_verified_at) return { user: await this.db.users.update({ where: { id: existing.id }, data: { email_verified_at: new Date() } }), isNew: false };
    if (existing) return { user: existing, isNew: false };
    if (await this.isTaken(social.email)) return null;
    await this.assertOpen(social.email);
    const name = social.name || "New User";
    const user = await this.db.users.create({
      data: {
        name, email: social.email, provider_name: provider, provider_id: social.id, email_verified_at: new Date(),
        memberships: { create: { role: "SUPERADMIN", organization: { create: { name: `${name}'s Workspace`, ...trialStart() } } } },
      },
    });
    this.mail.later(this.mail.welcome(user.email, name));
    return { user, isNew: true };
  }

  /** Never reveals whether the address has an account. */
  async sendResetLink(email: string): Promise<void> {
    const user = await this.byEmail(email);
    if (!user) return;
    const token = randomString(64);
    const values = { token: await hash(token, ROUNDS), created_at: new Date() };
    await this.db.password_reset_tokens.upsert({ where: { email: user.email }, create: { email: user.email, ...values }, update: values });
    this.mail.later(this.mail.passwordReset(user.email, user.name, appUrl(`/reset-password/${token}?email=${encodeURIComponent(user.email)}`)));
  }

  async resetPassword(email: string, token: string, password: string): Promise<users> {
    const failed = invalid({ email: "This password reset token is invalid." });
    const user = await this.byEmail(email);
    if (!user) throw failed;
    const row = await this.db.password_reset_tokens.findUnique({ where: { email: user.email } });
    if (!row?.created_at || Date.now() - row.created_at.getTime() > LINK_TTL || !(await compare(token, row.token))) throw failed;
    const newHash = await hash(password, ROUNDS);
    await this.db.$transaction(async (tx) => {
      const used = await tx.password_reset_tokens.deleteMany({ where: { email: user.email, token: row.token } });
      if (used.count === 0) throw failed;
      await tx.users.update({ where: { id: user.id }, data: { password: newHash } });
      await tx.sessions.deleteMany({ where: { user_id: user.id } });
    });
    return user;
  }

  async sendVerification(user: users): Promise<void> {
    const expires = Date.now() + LINK_TTL;
    await this.mail.verifyEmail(user.email, appUrl(`/email/verify/${user.id}/${this.sign(user, expires)}?expires=${expires}`));
  }

  async verifyEmail(user: users, id: string, signature: string, expires: number): Promise<void> {
    if (id !== user.id || !(expires > Date.now()) || !safeEqual(signature, this.sign(user, expires))) throw new ApiError(403, "Invalid signature.");
    if (!user.email_verified_at) await this.db.users.update({ where: { id: user.id }, data: { email_verified_at: new Date() } });
  }

  private sign(user: users, expires: number): string {
    return createHmac("sha256", process.env.APP_KEY ?? "").update(`verify-email|${user.id}|${user.email}|${expires}`).digest("hex");
  }

  private byEmail(email: string): Promise<users | null> {
    return this.db.users.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, orderBy: { created_at: "asc" } });
  }

  /** Deleted accounts keep their address, as before. */
  private async isTaken(email: string): Promise<boolean> {
    return (await this.db.users.count({ where: { email: { equals: email, mode: "insensitive" }, deleted_at: undefined } })) > 0;
  }

  private async assertFree(email: string): Promise<void> {
    if (await this.isTaken(email)) throw invalid({ email: "The email has already been taken." });
    await this.assertOpen(email);
  }

  /** People who were invited can always come in. */
  private async assertOpen(email: string): Promise<void> {
    if ((await this.platform.settings()).registration_open) return;
    if (await this.db.organization_invitations.count({ where: { email: { equals: email, mode: "insensitive" }, accepted_at: null, expires_at: { gt: new Date() } } })) return;
    throw invalid({ email: "New accounts are closed for now. Ask a team that uses MayaOS to invite you." });
  }
}
