import { Body, Controller, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { ABILITIES } from "../../auth/abilities";
import { Ability, MinRole, Public } from "../../auth/context";
import { ApiError, parse } from "../../common/http";
import { Cache } from "../../common/redis";
import { Licenses } from "../../licensing/licenses.service";
import { appUrl } from "../../mail/mail.service";
import { type Actor, Me } from "../support";
import { openapi } from "./openapi";
import { ActionRegistry, refuse } from "./registry";
import { SURFACE } from "./surface";

const CALL = z.object({ action: z.string({ error: "The action field is required." }).max(80), input: z.record(z.string(), z.unknown()).nullish() });

/** The sections for other programs, with a key. Every call passes the checks of the screens: the section, the role of the owner, and the limits of the plan. */
@Controller("api/v1")
export class V1Controller {
  private spec?: Record<string, unknown>;

  constructor(private readonly registry: ActionRegistry, private readonly licenses: Licenses, private readonly cache: Cache) {}

  @Public()
  @Get("openapi.json")
  async docs(@Req() req: Request) {
    if ((await this.cache.hit(`openapi:${req.ip}`, 60)) > 120) throw new ApiError(429, "Too many requests. Please wait a minute.", { reason_code: "RATE_LIMITED" });
    return (this.spec ??= openapi(this.registry, appUrl("")));
  }

  @Ability(...ABILITIES)
  @Get("engines")
  async engines(@Me() me: Actor) {
    const open = await Promise.all(Object.entries(SURFACE).map(async ([slug, e]) => ((await this.licenses.verdict(me.org.id, slug)) === "allowed" ? { engine: slug, actions: e.actions, run_url: appUrl(`/api/v1/${slug}/run`) } : null)));
    return { engines: open.filter((e) => e !== null) };
  }

  @Ability("read", "write")
  @MinRole("ADMIN")
  @Get("usage")
  usage(@Me() me: Actor) {
    return this.registry.get("Usage", "summary")!.run({ organizationId: me.org.id, me, via: "api" }, { period: "month" });
  }

  @Ability("read", "write")
  @Post(":engine/run")
  @HttpCode(200)
  async run(@Param("engine") slug: string, @Body() body: unknown, @Me() me: Actor, @Req() req: Request) {
    if (!Object.hasOwn(SURFACE, slug)) throw new ApiError(404, `Unknown engine [${slug.slice(0, 80)}].`, { reason_code: "UNKNOWN_ENGINE" });
    const open = SURFACE[slug];
    const verdict = await this.licenses.verdict(me.org.id, slug);
    if (verdict !== "allowed" && verdict !== "overflow_read_only") throw closedTo(slug, verdict === "not_in_plan");
    const { action, input } = parse(CALL, body);
    if (!open.actions.includes(action)) throw refuse("UNKNOWN_ACTION", `Action [${action}] is not available on [${slug}].`);
    const granted = (req.ctx.token?.abilities as string[] | null | undefined) ?? ["*"];
    if (!granted.includes("*") && !granted.includes("write") && !open.reads.includes(action)) throw new ApiError(403, "This key may only look things up.", { reason_code: "INSUFFICIENT_ABILITY" });
    try {
      return await this.registry.run({ organizationId: me.org.id, me, via: "api" }, open.engine, action, input ?? {});
    } catch (e) {
      // The same words whatever part of the system refused.
      if (!(e instanceof ApiError)) throw e;
      const { message, reason_code, ...extra } = e.getResponse() as { message: string; reason_code?: unknown };
      throw new ApiError(e.getStatus(), message, typeof reason_code === "string" ? { ...extra, reason_code: reason_code.toUpperCase() } : extra);
    }
  }
}

const closedTo = (slug: string, plan: boolean): ApiError =>
  new ApiError(403, plan ? `Module [${slug}] is not included in this workspace's plan.` : `Module [${slug}] is not enabled for this workspace.`, { reason_code: "MODULE_DISABLED" });
