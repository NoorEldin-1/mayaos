import { Body, Controller, HttpCode, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { Machine, Public } from "../auth/context";
import { limitVisitor } from "../business/support";
import { ApiError, parse } from "../common/http";
import { Cache } from "../common/redis";
import { LICENSING } from "./config";
import { LicenseKeys } from "./keys.service";

/** For the systems of a reseller. Whatever is wrong, the answer is the same. */
@Controller("api/v1/licensing")
export class ActivationController {
  constructor(private readonly keys: LicenseKeys, private readonly cache: Cache) {}

  @Machine()
  @Public()
  @Post("activate")
  @HttpCode(200)
  async activate(@Body() body: unknown, @Req() req: Request) {
    if (!LICENSING.keys()) throw new ApiError(404, "Not found.");
    await limitVisitor(this.cache, req, "license-key", LICENSING.keyTriesPerMinute(), 60);
    const { key, workspace, fingerprint } = parse(z.object({ key: z.string().max(64), workspace: z.string().max(64), fingerprint: z.string().max(255).nullish() }), body);
    const license = await this.keys.activate(key, workspace, { fingerprint, ip: req.ip, user_agent: req.headers["user-agent"] });
    if (!license) throw new ApiError(422, "This key could not be activated.", { status: "error", reason_code: "invalid_or_unavailable" });
    const org = await this.keys.owner(license.organization_id);
    return { status: "ok", license: { status: license.state, plan: license.plan, seats: org.seat_limit, valid_until: org.subscription_expires_at ?? org.trial_ends_at } };
  }
}
