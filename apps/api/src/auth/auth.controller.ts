import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { users } from "@prisma/client";
import type { Request, Response } from "express";
import { z } from "zod";
import { Licenses } from "../licensing/licenses.service";
import { AgentCatalog } from "../business/agent/catalog.service";
import { ApiError, invalid, parse, pick } from "../common/http";
import { Cache } from "../common/redis";
import { MediaService } from "../media/media.service";
import { RUM } from "../platform/rum.controller";
import { AuthService } from "./auth.service";
import { mustVerify, Public, User } from "./context";
import { refuseLeaked, strongPassword } from "./password";
import { SessionService } from "./session.service";
import { SignInService } from "./sign-in.service";
import { socialLogins } from "./social.controller";
import { TwoFactorService, WRONG_CODE } from "./two-factor.service";

const email = z
  .string({ error: "The email field is required." })
  .max(255, "The email field must not be greater than 255 characters.")
  .pipe(z.email("The email field must be a valid email address."))
  .transform((v) => v.toLowerCase());
const required = (name: string) => z.string({ error: `The ${name} field is required.` }).min(1, `The ${name} field is required.`);

/** Form posts answer `{ redirect }`; the frontend navigates there. */
@Controller("api")
export class AuthController {
  constructor(
    private readonly auth: AuthService, private readonly sessions: SessionService, private readonly signIn: SignInService,
    private readonly twoFactor: TwoFactorService, private readonly media: MediaService, private readonly cache: Cache, private readonly agent: AgentCatalog, private readonly licenses: Licenses,
  ) {}

  @Public()
  @Post("auth/login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const data = parse(z.object({ email, password: required("password"), remember: z.boolean().nullish() }), body);
    await this.throttle(req, data.email);
    const user = await this.auth.login(data.email, data.password);
    return { redirect: await this.signIn.enter(req, res, user, data.remember ?? false) };
  }

  /** The second step. Nobody is signed in before it. */
  @Public()
  @Post("auth/two-factor")
  @HttpCode(200)
  async challenge(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const data = parse(z.object({ code: z.string().max(40).nullish(), recovery_code: z.string().max(60).nullish() }), body);
    const waiting = await this.signIn.pending(req);
    if (!waiting) return { redirect: "/login" };
    await this.signIn.limitCodes(waiting.user.id);
    if (!(await this.twoFactor.check(waiting.user, data))) throw invalid({ code: WRONG_CODE });
    await this.signIn.rightCode(waiting.user.id);
    return { redirect: await this.signIn.open(req, res, waiting.user, waiting.remember) };
  }

  @Public()
  @Post("auth/register/otp")
  @HttpCode(200)
  async sendCode(@Body() body: unknown, @Req() req: Request) {
    const data = parse(z.object({ email, theme: z.enum(["light", "dark"]).nullish() }), body);
    await this.throttle(req, data.email);
    await this.auth.sendCode(data.email, data.theme ?? "dark");
    return {};
  }

  @Public()
  @Post("auth/register")
  @HttpCode(200)
  async register(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const data = parse(z.object({ email, code: required("code").regex(/^\d{6}$/, "The code field must be 6 digits.") }), body);
    await this.throttle(req, data.email);
    const { user, organizationId, password } = await this.auth.register(data.email, data.code);
    await this.signIn.open(req, res, user, true, organizationId);
    // Returned once instead of being stored in the session.
    return { redirect: "/onboarding", flash: { new_account_password: password } };
  }

  @Public()
  @Post("auth/forgot-password")
  @HttpCode(200)
  async forgot(@Body() body: unknown, @Req() req: Request) {
    const data = parse(z.object({ email }), body);
    await this.throttle(req, data.email);
    await this.auth.sendResetLink(data.email);
    return { flash: { success: "If that email has an account, we have sent a password reset link." } };
  }

  @Public()
  @Post("auth/reset-password")
  @HttpCode(200)
  async reset(@Body() body: unknown, @Req() req: Request) {
    const schema = z
      .object({
        token: required("token"),
        email,
        password: strongPassword,
        password_confirmation: z.string().nullish(),
      })
      .refine((v) => v.password === v.password_confirmation, { path: ["password"], message: "The password field confirmation does not match." });
    const data = parse(schema, body);
    await this.throttle(req, data.email);
    await refuseLeaked(data.password);
    await this.signIn.passwordChanged(await this.auth.resetPassword(data.email, data.token, data.password));
    return { redirect: "/login", flash: { success: "Your password has been reset." } };
  }

  @Post("auth/logout")
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.end(req, res);
    return { redirect: "/login" };
  }

  @Post("auth/email/verification-notification")
  @HttpCode(200)
  async resend(@User() user: users, @Req() req: Request) {
    if (user.email_verified_at) return { redirect: "/dashboard" };
    await this.throttle(req, user.email);
    await this.auth.sendVerification(user);
    return { flash: { success: "Verification link sent. Check your inbox." } };
  }

  @Post("auth/email/verify/:id/:hash")
  @HttpCode(200)
  async verify(@User() user: users, @Param("id") id: string, @Param("hash") hash: string, @Query("expires") expires: string) {
    await this.auth.verifyEmail(user, id, hash, Number(expires));
    return { redirect: "/dashboard?verified=1" };
  }

  /** Data every page needs: the shared Inertia props of the old app. */
  @Public()
  @Get("page-props")
  async pageProps(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.sessions.csrfCookie(req, res);
    res.setHeader("Cache-Control", "no-store");
    const { user, organization, session } = req.ctx;
    const asked = user && organization && !user.isSuperAdmin ? organization : null;
    const verdicts = asked ? await this.licenses.verdicts(asked.id) : {};
    return {
      auth: {
        user: user ? pick(user, ["id", "name", "email", "isSuperAdmin", "timezone", "show_welcome_screen", "weekly_digest", "picture_id"]) : null,
        picture: user ? await this.media.address(user.picture_id) : null,
      },
      organization: organization ? pick(organization, ["id", "name", "subscription_tier", "subscription_expires_at", "shortlink", "suspended_at"]) : null,
      role: req.ctx.role ?? null,
      seat_paused: req.ctx.seatPaused ?? false,
      email_unverified: mustVerify(req.ctx),
      social_logins: user ? [] : socialLogins(),
      /** Why this workspace is locked, and the sections that are not fully open. */
      blocked: asked ? await this.licenses.blockReason(asked) : null,
      sections: Object.fromEntries(Object.entries(verdicts).filter(([, v]) => v !== "allowed")),
      agent: user && organization ? await this.agent.isOpen(organization.id) : false,
      two_factor: !user && (await this.signIn.pending(req)) !== null,
      flash: (session && (await this.sessions.pull<Record<string, string>>(session, "flash"))) ?? {},
      impersonating: Boolean(session?.impersonator_id),
      rum: { enabled: RUM.enabled(), sample_rate: RUM.sampleRate() },
    };
  }

  private async throttle(req: Request, key: string): Promise<void> {
    const message = "Too Many Attempts.";
    if ((await this.cache.hit(`login:${key}|${req.ip}`, 60)) > 5) throw new ApiError(429, message, { errors: { email: [message] } });
  }
}
