import { Injectable } from "@nestjs/common";
import type { users } from "@prisma/client";
import type { Request, Response } from "express";
import { hmac, sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError } from "../common/http";
import { Cache } from "../common/redis";
import { MailService } from "../mail/mail.service";
import { NotificationService } from "../workspace/notifications";
import { effectivePrefs } from "../workspace/prefs";
import { deviceOf } from "./device";
import { secureCookies, SessionService } from "./session.service";
import { TwoFactorService } from "./two-factor.service";

const KNOWN_COOKIE = "maya_known";
const PENDING_MS = 10 * 60_000;
const YEAR_MS = 365 * 86_400_000;

interface Pending {
  id: string;
  remember: boolean;
  at: number;
  stamp: string;
}

/** The one way in: every sign-in with a password or another account goes through here, so none steps around the second step. */
@Injectable()
export class SignInService {
  constructor(
    private readonly db: Db, private readonly sessions: SessionService, private readonly twoFactor: TwoFactorService,
    private readonly cache: Cache, private readonly notifications: NotificationService, private readonly mail: MailService,
  ) {}

  /** The person proved who they are. Answers the page they go to: with two-factor on, nobody is signed in yet. */
  async enter(req: Request, res: Response, user: users, remember = true): Promise<string> {
    if (!this.twoFactor.enabled(user)) return this.open(req, res, user, remember);
    const login: Pending = { id: user.id, remember, at: Date.now(), stamp: stampOf(user) };
    await this.sessions.start(req, res, { data: { login: { ...login } } }, false);
    return "/two-factor-challenge";
  }

  async open(req: Request, res: Response, user: users, remember = true, organizationId?: string): Promise<string> {
    const session = await this.sessions.start(req, res, { user_id: user.id, organization_id: organizationId }, remember);
    const mark = hmac(`known|${user.id}`).slice(0, 32);
    const known = String(req.cookies?.[KNOWN_COOKIE] ?? "").split(".").filter((m) => /^[0-9a-f]{32}$/.test(m));
    // The first sign-in ever has nothing to compare with.
    if (user.last_login_at && !known.includes(mark)) {
      await this.notifications.notify(user, null, "signin", `New sign-in from ${deviceOf(session.user_agent)}. If this was not you, change your password.`, "/profile?section=security");
    }
    res.cookie(KNOWN_COOKIE, [mark, ...known.filter((m) => m !== mark)].slice(0, 5).join("."), { httpOnly: true, secure: secureCookies(), sameSite: "lax", path: "/", maxAge: YEAR_MS });
    await this.db.users.update({ where: { id: user.id }, data: { last_login_at: new Date() } });
    return "/dashboard";
  }

  /** Whoever gave the right password and still owes a code. A password changed meanwhile ends it. */
  async pending(req: Request): Promise<{ user: users; remember: boolean } | null> {
    const login = (req.ctx.session?.data as { login?: Pending } | null)?.login;
    if (!login || req.ctx.user || Date.now() - login.at > PENDING_MS) return null;
    const user = await this.db.users.findUnique({ where: { id: login.id } });
    return user && this.twoFactor.enabled(user) && login.stamp === stampOf(user) ? { user, remember: login.remember } : null;
  }

  /** Six codes a minute and a hundred a day, whatever the address they come from. */
  async limitCodes(userId: string): Promise<void> {
    const [minute, day] = [await this.cache.hit(`2fa:${userId}`, 60), await this.cache.hit(`2fa-day:${userId}`, 86_400)];
    const message = "Too Many Attempts.";
    if (minute > 6 || day > 100) throw new ApiError(429, message, { errors: { code: [message] } });
  }

  /** Only wrong tries add up within the minute. The day still counts all of them. */
  async rightCode(userId: string): Promise<void> {
    await this.cache.forget(`hit:2fa:${userId}`);
  }

  async passwordChanged(user: users): Promise<void> {
    const text = "Your password was changed. If this was not you, reset it now.";
    await this.notifications.notify(user, null, "password_changed", text, "/profile?section=security");
    if (effectivePrefs(user).account.password) this.mail.later(this.mail.passwordChanged(user.email));
  }
}

const stampOf = (user: users): string => sha256(`${user.password}|${user.two_factor_secret}`).slice(0, 16);
