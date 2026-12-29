import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { users } from "@prisma/client";
import { compare } from "bcryptjs";
import type { Request } from "express";
import { z } from "zod";
import { Db } from "../common/db";
import { abortIf, ApiError, invalid, parse } from "../common/http";
import { ownAccount, User } from "./context";
import { deviceOf } from "./device";
import { SignInService } from "./sign-in.service";
import { TwoFactorService, WRONG_CODE } from "./two-factor.service";

const digits = z.string({ error: "The code field is required." }).max(40);
const proof = z.object({ password: z.string().max(200).nullish(), code: z.string().max(40).nullish() });

/** Two-factor authentication and the devices a person is signed in on. */
@Controller("api/profile")
export class SecurityController {
  constructor(private readonly db: Db, private readonly twoFactor: TwoFactorService, private readonly signIn: SignInService) {}

  @Get("two-factor")
  async show(@User() user: users) {
    const enabled = this.twoFactor.enabled(user);
    return { enabled, pending: Boolean(user.two_factor_secret) && !enabled, has_password: user.password !== null };
  }

  @Post("two-factor")
  @HttpCode(200)
  start(@User() user: users, @Req() req: Request) {
    ownAccount(req);
    return this.twoFactor.start(user);
  }

  @Post("two-factor/confirm")
  @HttpCode(200)
  async confirm(@Body() body: unknown, @User() user: users, @Req() req: Request) {
    ownAccount(req);
    const { code } = parse(z.object({ code: digits }), body);
    await this.signIn.limitCodes(user.id);
    const recovery_codes = await this.twoFactor.confirm(user, code);
    await this.signIn.rightCode(user.id);
    return { recovery_codes };
  }

  /** Shows the codes again, or makes new ones. */
  @Post("two-factor/recovery-codes")
  @HttpCode(200)
  async codes(@Body() body: unknown, @User() user: users, @Req() req: Request) {
    const { renew, ...given } = parse(proof.extend({ renew: z.boolean().nullish() }), body);
    abortIf(!this.twoFactor.enabled(user), 422, "Two-factor authentication is off.");
    await this.prove(req, user, given);
    return { recovery_codes: renew ? await this.twoFactor.renewCodes(user) : this.twoFactor.codes(user) };
  }

  @Delete("two-factor")
  async disable(@Body() body: unknown, @User() user: users, @Req() req: Request) {
    const given = parse(proof, body);
    // A setup nobody finished protects nothing yet.
    if (this.twoFactor.enabled(user)) await this.prove(req, user, given);
    else ownAccount(req);
    await this.twoFactor.disable(user);
    return { enabled: false };
  }

  @Get("sessions")
  async sessions(@User() user: users, @Req() req: Request) {
    const rows = await this.db.sessions.findMany({ where: { user_id: user.id, expires_at: { gt: new Date() } }, take: 100 });
    const seen = (r: (typeof rows)[number]) => r.last_active_at ?? r.created_at;
    return {
      sessions: rows
        .sort((a, b) => +seen(b) - +seen(a))
        .map((r) => ({ id: r.id, ip: r.ip, device: deviceOf(r.user_agent), last_active: seen(r), current: r.id === req.ctx.session?.id, support: r.impersonator_id !== null })),
    };
  }

  @Post("sessions/revoke-others")
  @HttpCode(200)
  async revokeOthers(@User() user: users, @Req() req: Request) {
    const { count } = await this.db.sessions.deleteMany({ where: { user_id: user.id, ...(req.ctx.session ? { id: { not: req.ctx.session.id } } : {}) } });
    return { status: "ok", revoked: count };
  }

  /** Somebody else's session and one that is already gone answer the same. */
  @Post("sessions/:id/revoke")
  @HttpCode(200)
  async revoke(@Param("id") id: string, @User() user: users, @Req() req: Request) {
    if (id === req.ctx.session?.id) throw new ApiError(422, "You can't sign out the session you're using — use Log out.", { reason_code: "current_session" });
    await this.db.sessions.deleteMany({ where: { id, user_id: user.id } });
    return { status: "ok" };
  }

  /** The password again. Whoever has none gives a code. */
  private async prove(req: Request, user: users, { password, code }: z.infer<typeof proof>): Promise<void> {
    ownAccount(req);
    await this.signIn.limitCodes(user.id);
    if (user.password) {
      if (!(await compare(password ?? "", user.password))) throw invalid({ password: "Password is incorrect." });
    } else if (!(await this.twoFactor.check(user, { code }))) throw invalid({ code: WRONG_CODE });
    await this.signIn.rightCode(user.id);
  }
}
