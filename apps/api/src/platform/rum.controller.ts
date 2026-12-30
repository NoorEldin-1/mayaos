import { Body, Controller, HttpCode, Logger, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { Machine } from "../auth/context";
import { SessionService } from "../auth/session.service";
import { ApiError, cut, parse } from "../common/http";
import { Cache } from "../common/redis";
import { CORRELATION, safePath } from "../common/system-log";

const PER_MINUTE = 60;
export const VITALS = ["CLS", "FCP", "INP", "LCP", "TTFB"] as const;
const beacon = z.object({
  nav: z.string().max(32).nullish(),
  conn: z.string().max(32).nullish(),
  metrics: z.array(z.object({
    name: z.enum(VITALS),
    // CLS is a small number of its own; the others are milliseconds. Ten minutes is far past anything real.
    value: z.number().min(0).max(600_000),
    rating: z.enum(["good", "needs-improvement", "poor"]).nullish(),
    path: z.string().max(512).nullish(),
  })).min(1).max(10),
});

/** Whether browsers measure, and how many of the page loads. */
export const RUM = {
  enabled: (): boolean => process.env.RUM_ENABLED !== "false",
  sampleRate: (): number => {
    const rate = Number(process.env.RUM_SAMPLE_RATE ?? 0.25);
    return Number.isFinite(rate) ? Math.min(1, Math.max(0, rate)) : 0.25;
  },
};

/**
 * How fast the pages were for real people. A page that is closing cannot send our CSRF token, and this only writes a line in the log,
 * so what may be written is strict: known measures, believable values, and an address without its query.
 */
@Controller("api/rum")
export class RumController {
  private readonly log = new Logger("rum");

  constructor(private readonly sessions: SessionService, private readonly cache: Cache) {}

  @Machine()
  @Post()
  @HttpCode(204)
  async store(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    if (!RUM.enabled()) throw new ApiError(404, "Not found.");
    if ((await this.cache.hit(`rum:${req.ip}`, 60)) > PER_MINUTE) {
      res.setHeader("Retry-After", "60");
      throw new ApiError(429, "Too many requests. Please wait a minute.");
    }
    const { nav, conn, metrics } = parse(beacon, body);
    const session = await this.sessions.load(req);
    for (const { name, value, rating, path } of metrics) {
      this.log.log(JSON.stringify({
        metric: name, value: Math.round(value * 1000) / 1000, rating: rating ?? null, path: path ? cut(pathOf(path), 512) : null, navigation: nav ?? null, connection: conn ?? null,
        organization_id: session?.organization_id ?? null, user_id: session?.user_id ?? null, correlation_id: res.getHeader(CORRELATION) ?? null,
      }));
    }
  }
}

/** The page is what counts. A query can hold an email address, and a long part of an address can open something. */
const pathOf = (path: string): string => safePath(`/${path.split(/[?#]/)[0].replace(/^\/+/, "")}`);
