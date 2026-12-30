import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { aboutRequest, reportError } from "./sentry";
import { CORRELATION, safePath, systemLog } from "./system-log";

/** Error with the same JSON body Laravel returned: `{ message, errors? }`. */
export class ApiError extends HttpException {
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super({ message, ...extra }, status);
  }
}

export function abortIf(condition: unknown, status: number, message: string): void {
  if (condition) throw new ApiError(status, message);
}

export function found<T>(value: T | null | undefined, message = "Not found."): T {
  if (value === null || value === undefined) throw new ApiError(404, message);
  return value;
}

export function invalid(errors: Record<string, string>): ApiError {
  const messages = Object.values(errors);
  return new ApiError(422, messages[0], { errors: Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, [v]])) });
}

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  const errors: Record<string, string[]> = {};
  for (const issue of result.error.issues) (errors[issue.path.join(".")] ??= []).push(issue.message);
  throw new ApiError(422, result.error.issues[0].message, { errors });
}

/** Without null characters and broken halves of emoji: the database refuses both. */
export const storable = (text: string): string => text.replace(/\0|\p{Surrogate}/gu, "");

/** A key somebody typed: "constructor" is not one of ours, though every object has it. */
export const known = <T>(map: Record<string, T>, key: string | null | undefined, otherwise: T): T => (key != null && Object.hasOwn(map, key) ? map[key] : otherwise);

/** The first characters of a text, never half an emoji. */
export const cut = (text: string, max: number): string => storable(text.slice(0, max));

const RAW_FIELDS = new Set(["password", "password_confirmation", "current_password"]);

/** Without spaces around it, and nothing instead of an empty text. */
export function clean(value: unknown, key?: string): unknown {
  if (typeof value === "string") {
    if (key && RAW_FIELDS.has(key)) return value;
    // What stands between the items of a list is often a space.
    if (key === "separator") return storable(value);
    const trimmed = storable(value).trim();
    return trimmed === "" ? null : trimmed;
  }
  if (Array.isArray(value)) return value.map((v) => clean(v));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [storable(k), clean(v, k)]));
  return value;
}

/** Trims strings and turns "" into null, as the old backend did before validation. */
export function normalizeInput(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) req.body = clean(req.body);
  if (/%00/.test(req.url)) req.url = req.url.replace(/%00/g, "");
  next();
}

/** `preload` takes months to undo, so it is only said when somebody asked for it. */
const hsts = (): string => `max-age=${Number(process.env.HSTS_MAX_AGE) || 31_536_000}; includeSubDomains${process.env.HSTS_PRELOAD === "true" ? "; preload" : ""}`;

export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(self), camera=(), payment=()");
  res.setHeader("X-XSS-Protection", "0");
  if (req.secure) res.setHeader("Strict-Transport-Security", hsts());
  next();
}

/** The first line of our own code in the trace. */
export function whereIn(error: unknown): { at: string | null; cause: string | null } {
  if (!(error instanceof Error)) return { at: null, cause: null };
  const line = (error.stack ?? "").split("\n").find((l) => /^\s+at /.test(l) && !/node_modules|node:/.test(l));
  return { at: line ? cut(line.trim().replace(/^at /, ""), 300) : null, cause: error.cause ? cut(String((error.cause as Error).message ?? error.cause), 500) : null };
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger("http");

  catch(error: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    if (error instanceof HttpException) {
      const said = error.getResponse();
      const body = typeof said === "string" ? { message: said } : said;
      // Programs read the same few words in every refusal of the public API.
      const open = host.switchToHttp().getRequest<Request>().path.startsWith("/api/v1/");
      res.status(error.getStatus()).json(open ? { status: "error", ...(error.getStatus() === 401 ? { reason_code: "UNAUTHENTICATED" } : {}), ...body } : body);
      return;
    }
    // Errors raised by Express itself (bad JSON, body too large) carry their own 4xx status.
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      res.status(status).json({ message: status === 413 ? "This is too large. Send it in smaller parts." : (error as Error).message });
      return;
    }
    // The row was deleted between reading it and changing it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      res.status(404).json({ message: "Not found." });
      return;
    }
    // The same thing was saved twice at the same moment.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({ message: "This already exists. Refresh the page." });
      return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2024", "P2028", "P2034"].includes(error.code)) {
      this.log.warn(`Database busy: ${error.message}`);
      res.status(503).json({ message: "The server is busy. Please try again in a moment." });
      return;
    }
    const correlation = res.getHeader(CORRELATION);
    const correlation_id = typeof correlation === "string" ? correlation : undefined;
    this.log.error(`${correlation_id ?? "-"} ${error instanceof Error ? error.stack : String(error)}`);
    const req = host.switchToHttp().getRequest<Request>();
    systemLog.write({ type: "error", correlation_id, summary: error instanceof Error ? `${error.name}: ${error.message}` : String(error), method: req.method, path: safePath(req.originalUrl), status: 500, user_id: req.ctx?.user?.id, organization_id: req.ctx?.organization?.id, meta: whereIn(error) });
    reportError(error, aboutRequest(req, safePath(req.originalUrl), correlation_id));
    res.status(500).json({ message: "Server Error" });
  }
}

export function paginated<T>(data: T[], page: number, perPage: number, total: number) {
  return { data, current_page: page, per_page: perPage, last_page: Math.max(1, Math.ceil(total / perPage)), total };
}

export const pageOf = (value: unknown): number => Math.min(1e6, Math.max(1, Number.parseInt(String(value ?? 1), 10) || 1));

/** Text to look for as it is: % and _ mean "anything" to the database. */
export const literal = (text: string): string => text.replace(/[\\%_]/g, "\\$&");

export const pick = <T extends object, K extends keyof T>(row: T, keys: readonly K[]): Pick<T, K> =>
  Object.fromEntries(keys.map((k) => [k, row[k]])) as Pick<T, K>;
