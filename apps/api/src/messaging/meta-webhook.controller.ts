import { createHmac } from "crypto";
import { Body, Controller, Get, HttpCode, Logger, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request, Response } from "express";
import { Machine, Public } from "../auth/context";
import { randomString, safeEqual } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError } from "../common/http";
import { ConnectService } from "../integrations/connect.service";
import { env, Json } from "../integrations/meta/graph";
import { appUrl } from "../mail/mail.service";
import { PublishQueue } from "../posts/publish.queue";
import { InboundService } from "./inbound.service";

/** Each login product signs with its own app secret. */
const SECRETS = ["META_MESSAGING_APP_SECRET", "FACEBOOK_APP_SECRET", "MESSENGER_APP_SECRET", "INSTAGRAM_APP_SECRET", "INSTAGRAM_DM_APP_SECRET", "WHATSAPP_APP_SECRET"];
const DELETION: Record<string, { secrets: string[]; cards: string[] }> = {
  facebook: { secrets: ["FACEBOOK_APP_SECRET"], cards: ["facebook", "facebook_page_insights"] },
  instagram: { secrets: ["INSTAGRAM_APP_SECRET", "FACEBOOK_APP_SECRET"], cards: ["instagram", "instagram_page_insights", "instagram_dm"] },
  threads: { secrets: ["THREADS_APP_SECRET", "FACEBOOK_APP_SECRET"], cards: ["threads", "threads_page_insights"] },
};

/** Addresses that Meta calls. */
@Controller()
export class MetaWebhookController {
  private readonly log = new Logger("meta-webhook");

  constructor(private readonly db: Db, private readonly inbound: InboundService, private readonly queue: PublishQueue, private readonly connect: ConnectService) {}

  @Public()
  @Get("webhooks/meta")
  verify(@Query() query: Record<string, unknown>, @Res() res: Response) {
    const expected = env("META_WEBHOOK_VERIFY_TOKEN");
    const allowed = query["hub.mode"] === "subscribe" && expected && safeEqual(expected, String(query["hub.verify_token"] ?? ""));
    res.status(allowed ? 200 : 403).type("text/plain").send(allowed ? String(query["hub.challenge"] ?? "") : "Forbidden");
  }

  /** Handled at once so messages appear immediately; a failure is retried by the worker, not by Meta. */
  @Machine()
  @Post("webhooks/meta")
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<Request>) {
    const raw = req.rawBody ?? Buffer.alloc(0);
    const signature = String(req.headers["x-hub-signature-256"] ?? "");
    const valid = SECRETS.some((name) => process.env[name] && safeEqual(`sha256=${createHmac("sha256", process.env[name]!).update(raw).digest("hex")}`, signature));
    if (!valid) throw new ApiError(403, "Invalid signature.");
    // The parsed body was trimmed on the way in; customers' messages are kept as written.
    const payload = JSON.parse(raw.toString()) as Json;
    await this.inbound.process(payload).catch(async (e: Error) => {
      this.log.error(`Batch failed, queued again: ${e.message}`);
      await this.queue.queue.add("meta-webhook", payload, { attempts: 3, backoff: { type: "exponential", delay: 10_000 } });
    });
    return { received: true };
  }

  /** A person removed the app and asked Meta to have their data deleted. */
  @Machine()
  @Post("data-deletion/:provider/callback")
  @HttpCode(200)
  async deletion(@Param("provider") provider: string, @Body() body: { signed_request?: unknown } | undefined) {
    const rule = Object.hasOwn(DELETION, provider) ? DELETION[provider] : undefined;
    if (!rule) throw new ApiError(404, "Not found.");
    const secret = env(...rule.secrets);
    const signed = body?.signed_request;
    if (typeof signed !== "string" || !secret) throw new ApiError(400, "Invalid request.");
    const userId = signedUser(signed, secret);
    if (!userId) throw new ApiError(400, "Invalid signature.");
    const cards = await this.db.integrations.findMany({ where: { identifier: { in: rule.cards }, provider_identifier: userId } });
    for (const card of cards) await this.connect.remove(card);
    const code = randomString(40);
    await this.db.data_deletion_requests.create({ data: { confirmation_code: code, provider, provider_user_id: userId, integrations_deleted: cards.length, status: "completed" } });
    return { url: appUrl(`/data-deletion/status/${code}`), confirmation_code: code };
  }

  @Public()
  @Get("api/data-deletion/status/:code")
  async status(@Param("code") code: string) {
    const row = await this.db.data_deletion_requests.findUnique({ where: { confirmation_code: code } });
    return { code, found: !!row, status: row?.status ?? null, deleted: row?.integrations_deleted ?? 0, createdAt: row?.created_at ?? null };
  }
}

function signedUser(signed: string, secret: string): string | null {
  const [signature, payload] = signed.split(".", 2);
  if (!payload || !safeEqual(createHmac("sha256", secret).update(payload).digest("base64url"), signature.replace(/=+$/, ""))) return null;
  try {
    const { user_id } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { user_id?: unknown };
    return user_id ? String(user_id) : null;
  } catch {
    return null;
  }
}
