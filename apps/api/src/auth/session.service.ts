import { Injectable } from "@nestjs/common";
import type { Prisma, sessions } from "@prisma/client";
import type { Request, Response } from "express";
import { randomString, sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { seenFrom } from "./device";

export const SESSION_COOKIE = "maya_session";
export const CSRF_COOKIE = "XSRF-TOKEN";
const SHORT_HOURS = 12;
const REMEMBER_DAYS = 30;
/** Written at most this often, or every request would write. */
const TOUCH_MS = 5 * 60_000;

type SessionData = Record<string, Prisma.InputJsonValue>;

@Injectable()
export class SessionService {
  constructor(private readonly db: Db) {}

  async load(req: Request): Promise<sessions | null> {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token !== "string" || token.length < 40) return null;
    const session = await this.db.sessions.findUnique({ where: { id: sha256(token) } });
    return session && session.expires_at > new Date() ? session : null;
  }

  /** Always issues a new token, so logging in never reuses a pre-login session. */
  async start(req: Request, res: Response, fields: { user_id?: string | null; organization_id?: string | null; impersonator_id?: string | null; data?: SessionData }, remember = true): Promise<sessions> {
    const previous = await this.load(req);
    if (previous) await this.db.sessions.deleteMany({ where: { id: previous.id } });
    const token = randomString(64);
    const lifetime = remember ? REMEMBER_DAYS * 86_400_000 : SHORT_HOURS * 3_600_000;
    const session = await this.db.sessions.create({
      data: { id: sha256(token), ...fields, ...(fields.user_id ? seenFrom(req) : {}), data: fields.data ?? {}, expires_at: new Date(Date.now() + lifetime) },
    });
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, secure: secureCookies(), sameSite: "lax", path: "/", ...(remember ? { maxAge: lifetime } : {}) });
    req.ctx = { ...req.ctx, session };
    return session;
  }

  /** Keeps the list of devices true. A visitor is on no list. */
  async touch(session: sessions, req: Request): Promise<void> {
    if (!session.user_id || (session.last_active_at && Date.now() - session.last_active_at.getTime() < TOUCH_MS)) return;
    await this.db.sessions.updateMany({ where: { id: session.id }, data: seenFrom(req) });
  }

  async end(req: Request, res: Response): Promise<void> {
    if (req.ctx?.session) await this.db.sessions.deleteMany({ where: { id: req.ctx.session.id } });
    res.clearCookie(SESSION_COOKIE, { path: "/" });
  }

  async endAllForUser(userId: string, exceptId?: string): Promise<void> {
    await this.db.sessions.deleteMany({ where: { user_id: userId, ...(exceptId ? { id: { not: exceptId } } : {}) } });
  }

  async setOrganization(session: sessions, organizationId: string): Promise<void> {
    if (session.organization_id === organizationId) return;
    await this.db.sessions.updateMany({ where: { id: session.id }, data: { organization_id: organizationId } });
  }

  async put(session: sessions, values: SessionData): Promise<void> {
    const data = { ...(session.data as SessionData), ...values };
    session.data = data as Prisma.JsonObject;
    await this.db.sessions.updateMany({ where: { id: session.id }, data: { data } });
  }

  /** Reads a value once. */
  async pull<T>(session: sessions, key: string): Promise<T | undefined> {
    const data = { ...(session.data as Record<string, unknown>) };
    if (!(key in data)) return undefined;
    const value = data[key] as T;
    delete data[key];
    session.data = data as Prisma.JsonObject;
    await this.db.sessions.updateMany({ where: { id: session.id }, data: { data: data as Prisma.InputJsonValue } });
    return value;
  }

  async flash(session: sessions, values: Record<string, string>): Promise<void> {
    await this.put(session, { flash: { ...((session.data as { flash?: object })?.flash ?? {}), ...values } });
  }

  csrfCookie(req: Request, res: Response): void {
    if (req.cookies?.[CSRF_COOKIE]) return;
    res.cookie(CSRF_COOKIE, randomString(40), { secure: secureCookies(), sameSite: "lax", path: "/" });
  }
}

export const secureCookies = (): boolean => (process.env.APP_URL ?? "").startsWith("https://");
