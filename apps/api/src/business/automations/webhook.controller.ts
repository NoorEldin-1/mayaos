import { createHmac } from "crypto";
import { Controller, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { Machine } from "../../auth/context";
import { decryptString, safeEqual } from "../../common/crypto";
import { Db } from "../../common/db";
import { ApiError } from "../../common/http";
import { Cache } from "../../common/redis";
import { ActionRegistry } from "../actions/registry";
import { isBag } from "./graph/values";
import { FlowRuns } from "./runs.service";

const MAX_BYTES = 50_000;
const AN_HOUR = 600;
const answer = (code: number, status: string, message: string) => new ApiError(code, message, { status });

/** The address that starts one drawn automation. */
@Controller("api/webhooks/automation")
export class AutomationWebhookController {
  constructor(private readonly db: Db, private readonly cache: Cache, private readonly registry: ActionRegistry, private readonly runs: FlowRuns) {}

  @Machine()
  @Post(":token")
  @HttpCode(200)
  async handle(@Param("token") given: string, @Req() req: RawBodyRequest<Request>) {
    const token = given.trim();
    const flow = token.length >= 20 && token.length <= 100 ? await this.db.automations.findFirst({ where: { webhook_token: token, trigger: "webhook", kind: "graph" } }) : null;
    // One that is not theirs, or whose section is off, looks like one that never was.
    if (!flow || !(await this.registry.enabled(flow.organization_id, "automations"))) throw answer(404, "not_found", "Not found.");
    if (!flow.active) throw answer(409, "disabled", "This automation is switched off.");
    if (flow.webhook_require_signature && !signed(req, flow.webhook_secret ? decryptString(flow.webhook_secret) : "")) throw answer(401, "invalid_signature", "Invalid signature.");
    if ((await this.cache.hit(`flow-hook:${flow.id}`, 3600)) > AN_HOUR) throw answer(429, "too_many", "Too many requests. Please try again later.");
    const run = await this.runs.start(flow, "webhook", null, payload(req));
    return { status: "queued", run_id: run.id };
  }
}

function signed(req: RawBodyRequest<Request>, secret: string): boolean {
  const given = String(req.headers["x-signature-256"] ?? req.headers["x-hub-signature-256"] ?? req.headers["x-signature"] ?? "").trim().replace(/^sha256=/, "").toLowerCase();
  return Boolean(secret && given) && safeEqual(createHmac("sha256", secret).update(req.rawBody ?? Buffer.alloc(0)).digest("hex"), given);
}

/** What was sent, as an object and not too big to be kept. */
function payload(req: Request): object {
  const body: unknown = Array.isArray(req.body) ? { items: req.body } : req.body;
  if (!isBag(body)) return {};
  const text = JSON.stringify(body);
  return Buffer.byteLength(text) > MAX_BYTES ? { _note: "payload too large; truncated", _raw: text.slice(0, 2000) } : body;
}
