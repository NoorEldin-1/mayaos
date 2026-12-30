import { createHmac } from "crypto";
import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Query, Req, UploadedFiles, UseInterceptors } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import { AnyFilesInterceptor } from "@nestjs/platform-express";
import type { integrations } from "@prisma/client";
import type { Request } from "express";
import { Machine, Public } from "../auth/context";
import { hmac, safeEqual } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, cut } from "../common/http";
import { IntegrationsService } from "../integrations/integrations.service";
import { env, type Json } from "../integrations/meta/graph";
import { appUrl } from "../mail/mail.service";
import { PublishQueue } from "../posts/publish.queue";
import { settingsOfCard } from "./drivers/driver";
import { keepFile, kindOf, type StoredFile } from "./files";
import { InboundService, withFiles } from "./inbound.service";
import { postedMail } from "./mail-parser";
import { Mailboxes } from "./mailbox.service";

/** What Telegram must repeat with each call. It is given to Telegram when the bot is connected. */
export const telegramSecret = (cardId: string): string => hmac(`inbound:${cardId}`);

const signed = (secret: string, text: Buffer | string, algorithm = "sha256") => createHmac(algorithm, secret).update(text);
const denied = () => new ApiError(401, "Invalid signature.");
/** Without its secret an address answers nobody. */
function check(secret: string, right: string, given: unknown): void {
  if (!secret || !safeEqual(right, String(given ?? ""))) throw denied();
}
/** The body as it was written: what the server trims on the way in is not what was signed, nor what the customer wrote. */
const raw = (req: RawBodyRequest<Request>): Buffer => req.rawBody ?? Buffer.alloc(0);
function json(req: RawBodyRequest<Request>): Json {
  try {
    const value = JSON.parse(raw(req).toString()) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
  } catch {
    throw new ApiError(400, "Invalid request.");
  }
}
const said = (value: unknown): string | null => (value === null || value === undefined || value === "" ? null : cut(String(value), 100_000));

/** Addresses that Telegram, Twilio, X, TikTok, Google and the email service call when somebody writes to a workspace. */
@Controller("webhooks")
export class ChannelWebhooksController {
  constructor(private readonly db: Db, private readonly store: IntegrationsService, private readonly inbound: InboundService, private readonly mailboxes: Mailboxes, private readonly queue: PublishQueue) {}

  @Machine()
  @Post("telegram/:card")
  @HttpCode(200)
  async telegram(@Param("card") id: string, @Headers("x-telegram-bot-api-secret-token") token: string | undefined, @Req() req: RawBodyRequest<Request>) {
    check("own", telegramSecret(id), token);
    const card = await this.card(id, "telegram");
    const { message } = json(req);
    if (!card || !message?.from?.id || message.from.is_bot) return { ok: true };
    const files: StoredFile[] = [
      ...(message.photo?.length ? [{ kind: "image", id: message.photo.at(-1).file_id }] : []),
      ...["video", "voice", "audio", "document", "video_note"].filter((k) => message[k]?.file_id).map((k) => ({ kind: k === "document" ? kindOf(message[k].mime_type) : k.startsWith("video") ? "video" : "audio", id: message[k].file_id, name: said(message[k].file_name), mime: said(message[k].mime_type), size: message[k].file_size ?? null })),
    ];
    const text = said(message.text ?? message.caption);
    await this.inbound.receive(card, {
      contactId: String(message.from.id), name: said([message.from.first_name, message.from.last_name].filter(Boolean).join(" ")), at: message.date,
      // Telegram counts messages in each chat from one.
      id: `${message.chat?.id ?? message.from.id}:${message.message_id}`, content: withFiles(text ?? (files.length ? null : "[message]"), files),
    });
    return { ok: true };
  }

  /** Twilio reads the answer as instructions, so it gets an empty one. */
  @Machine()
  @Post("sms/:card")
  @HttpCode(200)
  @Header("Content-Type", "text/xml")
  async sms(@Param("card") id: string, @Headers("x-twilio-signature") signature: string | undefined, @Req() req: RawBodyRequest<Request>) {
    const card = await this.card(id, "twilio_sms");
    const secret = (card && this.store.open(card).access_token) ?? "";
    const params = Object.fromEntries(new URLSearchParams(raw(req).toString()));
    const text = appUrl(`/webhooks/sms/${id}`) + Object.keys(params).sort().map((k) => k + params[k]).join("");
    check(secret, signed(secret || "none", text, "sha1").digest("base64"), signature);
    const digits = (params.From ?? "").replace(/\D/g, "");
    if (card && digits) {
      const files = Array.from({ length: Math.min(10, Number(params.NumMedia) || 0) }, (_, i) => ({ kind: kindOf(params[`MediaContentType${i}`]), url: params[`MediaUrl${i}`] ?? null, mime: params[`MediaContentType${i}`] ?? null }));
      await this.inbound.receive(card, { contactId: digits, name: null, id: said(params.MessageSid), content: withFiles(said(params.Body), files) });
    }
    return "<Response/>";
  }

  /** X asks now and then for a proof that the secret is known here. */
  @Public()
  @Get("x")
  challenge(@Query("crc_token") token: unknown) {
    const secret = env("X_CONSUMER_SECRET");
    if (!secret || typeof token !== "string" || !token) throw new ApiError(403, "Forbidden");
    return { response_token: `sha256=${signed(secret, token).digest("base64")}` };
  }

  @Machine()
  @Post("x")
  @HttpCode(200)
  async x(@Headers("x-twitter-webhooks-signature") signature: string | undefined, @Req() req: RawBodyRequest<Request>) {
    const secret = env("X_CONSUMER_SECRET");
    check(secret, `sha256=${signed(secret || "none", raw(req)).digest("base64")}`, signature);
    const payload = json(req);
    const card = await this.inbound.resolve("x_dm", payload.for_user_id);
    for (const event of card && Array.isArray(payload.direct_message_events) ? (payload.direct_message_events as Json[]) : []) {
      const sender = String(event.message_create?.sender_id ?? "");
      // Our own messages come back too.
      if (!sender || sender === card!.provider_identifier || sender === String(payload.for_user_id)) continue;
      await this.inbound.receive(card!, { contactId: sender, name: said(payload.users?.[sender]?.name), id: said(event.id), at: event.created_timestamp, content: withFiles(said(event.message_create?.message_data?.text), []) });
    }
    return { ok: true };
  }

  /** Comments and mentions on videos. TikTok lets nobody answer them from outside, so they are only shown. */
  @Machine()
  @Post("tiktok")
  @HttpCode(200)
  async tiktok(@Headers("x-tt-timestamp") time: string | undefined, @Headers("x-tiktok-signature") signature: string | undefined, @Req() req: RawBodyRequest<Request>) {
    const secret = env("TIKTOK_WEBHOOK_SECRET");
    check(secret, signed(secret || "none", Buffer.concat([Buffer.from(`${time ?? ""}.`), raw(req)])).digest("hex"), signature);
    const payload = json(req);
    const event = (payload.event ? payload : Array.isArray(payload.data) ? payload.data[0] : null) as Json | null;
    const card = event && ((await this.inbound.resolve("tiktok", said(event.user_openid))) ?? (await this.inbound.resolve("tiktok", said(event.video_id))));
    const from = said(event?.from_user_id);
    const text = said(event?.content ?? event?.comment_text);
    if (card && event && from && text && from !== card.provider_identifier) {
      await this.inbound.receive(card, { contactId: from, name: said(event.from_user_name), id: said(event.comment_id ?? event.event_id), source: "comment", content: withFiles(text, []), meta: { source: "comment", comment_id: said(event.comment_id), media_id: said(event.video_id) } });
    }
    return { ok: true };
  }

  /** Google only says that something is new in a mailbox. It is read by the worker, so Google never waits. */
  @Machine()
  @Post("gmail")
  @HttpCode(200)
  async gmail(@Headers("x-goog-channel-token") header: string | undefined, @Query("token") query: unknown, @Req() req: RawBodyRequest<Request>) {
    const secret = env("GOOGLE_PUBSUB_TOKEN");
    check(secret, secret, header || query);
    let news = json(req);
    if (news.message?.data) {
      try {
        news = JSON.parse(Buffer.from(String(news.message.data), "base64").toString()) as Json;
      } catch {
        return { ok: true };
      }
    }
    const address = String(news?.emailAddress ?? "").toLowerCase();
    const card = address && (await this.db.integrations.findFirst({ where: { identifier: "gmail", disabled: false, OR: [{ provider_identifier: { equals: address, mode: "insensitive" } }, { username: { equals: address, mode: "insensitive" } }] }, orderBy: { created_at: "desc" } }));
    if (card) await this.queue.queue.add("mail-read", { cardId: card.id }, { attempts: 3, backoff: { type: "exponential", delay: 10_000 } });
    return { ok: true };
  }

  /** The email service signs nothing, so the secret is part of the address. */
  @Machine()
  @Post("email/:secret")
  @HttpCode(200)
  @UseInterceptors(AnyFilesInterceptor({ limits: { fileSize: 25 * 1024 * 1024, files: 10, fieldSize: 5 * 1024 * 1024, fields: 50 } }))
  async email(@Param("secret") given: string, @Body() body: Record<string, unknown> | undefined, @UploadedFiles() files: Express.Multer.File[] | undefined) {
    const secret = env("SENDGRID_INBOUND_SECRET");
    check(secret, secret, given);
    const mail = postedMail(Object.fromEntries(Object.entries(body ?? {}).filter((e): e is [string, string] => typeof e[1] === "string")));
    if (!mail.to || !mail.fromAddress) return { ok: true };
    const cards = await this.db.integrations.findMany({ where: { identifier: "sendgrid", disabled: false }, orderBy: { created_at: "desc" } });
    const card = cards.find((c) => [c.provider_identifier, c.username, settingsOfCard(c).from_address].some((a) => String(a ?? "").toLowerCase() === mail.to));
    if (!card) return { ok: true };
    const kept = await Promise.all((files ?? []).map(async (f) => ({ kind: kindOf(f.mimetype), file: await keepFile(f.buffer), name: cut(Buffer.from(f.originalname, "latin1").toString("utf8"), 200), mime: f.mimetype, size: f.size })));
    await this.mailboxes.land(card, { ...mail, files: kept });
    return { ok: true };
  }

  private card(id: string, identifier: string): Promise<integrations | null> {
    return this.db.integrations.findFirst({ where: { id, identifier, disabled: false } });
  }
}
