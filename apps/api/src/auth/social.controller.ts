import { Controller, Get, Logger, Param, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { randomString, safeEqual } from "../common/crypto";
import { found } from "../common/http";
import { bearer, call, env, facebookGraph, get, getAs, Json, post } from "../integrations/meta/graph";
import { appUrl } from "../mail/mail.service";
import { AuthService } from "./auth.service";
import { Public } from "./context";
import { secureCookies, SessionService } from "./session.service";
import { SignInService } from "./sign-in.service";

const COOKIE = "maya_social";
const TEN_MINUTES = 600_000;

export interface SocialUser {
  id: string;
  name: string;
  /** Only an address the provider has verified: it decides which account opens. */
  email: string | null;
}

interface SocialProvider {
  name: string;
  app: () => { id: string; secret: string };
  authorizeUrl: string;
  scope: string;
  tokenUrl: string;
  user: (token: string) => Promise<SocialUser>;
}

const PROVIDERS: Record<string, SocialProvider> = {
  google: {
    name: "Google",
    app: () => ({ id: env("GOOGLE_CLIENT_ID"), secret: env("GOOGLE_CLIENT_SECRET") }),
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    scope: "openid profile email",
    tokenUrl: "https://oauth2.googleapis.com/token",
    async user(token) {
      const { json } = await getAs(token, "https://www.googleapis.com/oauth2/v3/userinfo");
      return { id: String(json.sub), name: json.name ?? "", email: json.email_verified ? json.email : null };
    },
  },
  github: {
    name: "GitHub",
    app: () => ({ id: env("GITHUB_CLIENT_ID"), secret: env("GITHUB_CLIENT_SECRET") }),
    authorizeUrl: "https://github.com/login/oauth/authorize",
    scope: "user:email",
    tokenUrl: "https://github.com/login/oauth/access_token",
    async user(token) {
      const [profile, emails] = await Promise.all(["user", "user/emails"].map((path) => call(`https://api.github.com/${path}`, { headers: bearer(token) })));
      const list = Array.isArray(emails.json) ? (emails.json as Json[]) : [];
      return { id: String(profile.json.id), name: profile.json.name ?? profile.json.login ?? "", email: list.find((e) => e.primary && e.verified)?.email ?? null };
    },
  },
  facebook: {
    name: "Facebook",
    // Signing in is an app of its own: the one that connects pages asks for much more.
    app: () => ({ id: env("FACEBOOK_LOGIN_CLIENT_ID"), secret: env("FACEBOOK_LOGIN_CLIENT_SECRET") }),
    authorizeUrl: "https://www.facebook.com/dialog/oauth",
    scope: "email public_profile",
    tokenUrl: "https://graph.facebook.com/oauth/access_token",
    async user(token) {
      const { json } = await get(`${facebookGraph()}/me`, { fields: "id,name,email", access_token: token });
      return { id: String(json.id), name: json.name ?? "", email: json.email && json.email_verified !== false ? json.email : null };
    },
  },
};

/** The buttons the sign-in page shows: only what has its keys. */
export const socialLogins = (): string[] => Object.keys(PROVIDERS).filter((key) => PROVIDERS[key].app().id && PROVIDERS[key].app().secret);

/** Sign in with Google, Facebook or GitHub. */
@Controller("api/auth/social")
export class SocialController {
  private readonly log = new Logger("social");

  constructor(private readonly auth: AuthService, private readonly sessions: SessionService, private readonly signIn: SignInService) {}

  @Public()
  @Get(":provider")
  async start(@Param("provider") key: string, @Req() req: Request, @Res() res: Response) {
    const provider = found(PROVIDERS[key]);
    const { id, secret } = provider.app();
    if (!id || !secret) return this.fail(req, res, `${provider.name} sign-in is not set up yet. Please sign in with email instead.`);
    const state = randomString(40);
    res.cookie(COOKIE, `${key}:${state}`, { httpOnly: true, secure: secureCookies(), sameSite: "lax", path: "/api/auth/social", maxAge: TEN_MINUTES });
    const params = { client_id: id, redirect_uri: redirectUri(key), response_type: "code", scope: provider.scope, state };
    return res.redirect(`${provider.authorizeUrl}?${new URLSearchParams(params)}`);
  }

  @Public()
  @Get(":provider/callback")
  async callback(@Param("provider") key: string, @Query("code") code: unknown, @Query("state") state: unknown, @Req() req: Request, @Res() res: Response) {
    const provider = found(PROVIDERS[key]);
    const expected = req.cookies?.[COOKIE];
    res.clearCookie(COOKIE, { path: "/api/auth/social" });
    const failed = `${provider.name} sign-in failed. Please try again.`;
    if (typeof code !== "string" || typeof expected !== "string" || !safeEqual(expected, `${key}:${String(state)}`)) return this.fail(req, res, failed);
    let user: SocialUser;
    try {
      const { id, secret } = provider.app();
      const { json } = await post(provider.tokenUrl, { client_id: id, client_secret: secret, code, grant_type: "authorization_code", redirect_uri: redirectUri(key) }, { Accept: "application/json" });
      if (!json.access_token) throw new Error(json.error_description ?? "no access token");
      user = await provider.user(json.access_token);
    } catch (e) {
      this.log.warn(`${key}: ${(e as Error).message}`);
      return this.fail(req, res, failed);
    }
    if (!user.email) return this.fail(req, res, `${provider.name} did not share an email address with us. Please sign up with email instead.`);
    const account = await this.auth.socialAccount(key, { ...user, email: user.email.toLowerCase() });
    if (!account) return this.fail(req, res, "This account is no longer available.");
    const next = await this.signIn.enter(req, res, account.user);
    return res.redirect(account.isNew ? "/onboarding" : next);
  }

  private async fail(req: Request, res: Response, error: string) {
    if (req.ctx.session) await this.sessions.flash(req.ctx.session, { error });
    else await this.sessions.start(req, res, { data: { flash: { error } } }, false);
    return res.redirect("/login");
  }
}

const redirectUri = (key: string) => appUrl(`/api/auth/social/${key}/callback`);
