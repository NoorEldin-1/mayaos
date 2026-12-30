import { createHmac } from "crypto";
import { Body, Controller, Get, Header, HttpCode, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { Machine, Public } from "../../auth/context";
import { randomString, safeEqual } from "../../common/crypto";
import { Db } from "../../common/db";
import { escapeHtml } from "../../mail/templates";
import { appUrl } from "../../mail/mail.service";
import { ConnectService } from "../connect.service";
import { env, type Json } from "./graph";

const PAGE = "/api/webhooks/meta-data-deletion";
/** Each app of Meta signs with its own secret. */
const SECRETS = ["FACEBOOK", "FACEBOOK_PAGE_INSIGHTS", "INSTAGRAM", "INSTAGRAM_DM", "MESSENGER", "WHATSAPP", "META_ADS", "THREADS"].map((name) => `${name}_APP_SECRET`);
/** Their account number is that of the person, not of a Page. */
const OF_PERSON = ["facebook", "facebook_page_insights", "instagram", "instagram_page_insights", "threads", "threads_page_insights", "meta_ads"];
const META = [...OF_PERSON, "messenger", "instagram_dm", "whatsapp"];

/** The person of a request that Meta signed, or null. */
export function signedUser(given: unknown): string | null {
  const [signature, payload] = typeof given === "string" ? given.split(".") : [];
  if (!signature || !payload) return null;
  const right = SECRETS.map((name) => env(name)).filter(Boolean).some((secret) => safeEqual(createHmac("sha256", secret).update(payload).digest("base64url"), signature.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")));
  if (!right) return null;
  try {
    const { user_id } = JSON.parse(Buffer.from(payload, "base64url").toString()) as Json;
    return user_id ? String(user_id) : null;
  } catch {
    return null;
  }
}

/** Somebody removed the app from their Facebook account: what they connected is cut off, and Meta gets a page that says so. */
@Controller()
export class MetaDeletionController {
  constructor(private readonly db: Db, private readonly connect: ConnectService) {}

  @Machine()
  @Post(PAGE.slice(1))
  @HttpCode(200)
  async remove(@Body() body: Json | undefined, @Res({ passthrough: true }) res: Response) {
    const person = signedUser(body?.signed_request);
    if (!person) {
      res.status(400);
      return { error: "invalid_signed_request" };
    }
    const cards = await this.db.integrations.findMany({ where: { identifier: { in: META }, OR: [{ additional_settings: { path: ["meta_user_id"], equals: person } }, { identifier: { in: OF_PERSON }, provider_identifier: person }] } });
    for (const card of cards) await this.connect.remove(card);
    const confirmation_code = `del_${randomString(24)}`;
    await this.db.meta_deletion_requests.create({ data: { meta_user_id: person, confirmation_code, status: "completed", completed_at: new Date(), detail: { removed: [...new Set(cards.map((c) => c.identifier))], count: cards.length } } });
    return { url: appUrl(`${PAGE}?id=${confirmation_code}`), confirmation_code };
  }

  @Public()
  @Get(PAGE.slice(1))
  @Header("Content-Type", "text/html; charset=utf-8")
  async status(@Query("id") id: unknown, @Res({ passthrough: true }) res: Response): Promise<string> {
    const row = typeof id === "string" && id ? await this.db.meta_deletion_requests.findUnique({ where: { confirmation_code: id } }) : null;
    if (!row) res.status(404);
    const text = row ? `Data deletion request ${row.confirmation_code}: ${row.status} on ${(row.completed_at ?? row.created_at).toUTCString()}.` : "Unknown data deletion request.";
    return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Data deletion status</title><body style="font-family:system-ui;max-width:40rem;margin:4rem auto;padding:0 1rem"><h1>Data deletion status</h1><p>${escapeHtml(text)}</p></body></html>`;
  }
}
