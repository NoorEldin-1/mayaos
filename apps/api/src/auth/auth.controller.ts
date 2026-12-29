import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { users } from "@prisma/client";
import type { Request, Response } from "express";
import { z } from "zod";
import { ApiError, parse, pick } from "../common/http";
import { Cache } from "../common/redis";
import { AuthService } from "./auth.service";
import { Public, User } from "./context";
import { SessionService } from "./session.service";

const email = z
  .string({ error: "The email field is required." })
  .max(255, "The email field must not be greater than 255 characters.")
  .pipe(z.email("The email field must be a valid email address."))
  .transform((v) => v.toLowerCase());
const required = (name: string) => z.string({ error: `The ${name} field is required.` }).min(1, `The ${name} field is required.`);

/** Form posts answer `{ redirect }`; the frontend navigates there. */
@Controller("api")
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly sessions: SessionService, private readonly cache: Cache) {}

  @Public()
  @Post("auth/login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const data = parse(z.object({ email, password: required("password"), remember: z.boolean().nullish() }), body);
    await this.throttle(req, data.email);
    const user = await this.auth.login(data.email, data.password);
    await this.sessions.start(req, res, { user_id: user.id }, data.remember ?? false);
    return { redirect: "/dashboard" };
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
    await this.sessions.start(req, res, { user_id: user.id, organization_id: organizationId });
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
        password: required("password").min(8, "The password field must be at least 8 characters."),
        password_confirmation: z.string().nullish(),
      })
      .refine((v) => v.password === v.password_confirmation, { path: ["password"], message: "The password field confirmation does not match." });
    const data = parse(schema, body);
    await this.throttle(req, data.email);
    await this.auth.resetPassword(data.email, data.token, data.password);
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
    return {
      auth: {
        user: user ? pick(user, ["id", "name", "email", "isSuperAdmin", "timezone", "show_welcome_screen", "weekly_digest", "picture_id"]) : null,
      },
      organization: organization ? pick(organization, ["id", "name", "subscription_tier", "subscription_expires_at", "shortlink", "suspended_at"]) : null,
      role: req.ctx.role ?? null,
      seat_paused: req.ctx.seatPaused ?? false,
      flash: (session && (await this.sessions.pull<Record<string, string>>(session, "flash"))) ?? {},
      impersonating: Boolean(session?.impersonator_id),
    };
  }

  private async throttle(req: Request, key: string): Promise<void> {
    const message = "Too Many Attempts.";
    if ((await this.cache.hit(`login:${key}|${req.ip}`, 60)) > 5) throw new ApiError(429, message, { errors: { email: [message] } });
  }
}
