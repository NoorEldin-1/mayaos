import { hmac } from "../common/crypto";
import { call, type GraphResponse } from "./meta/graph";

/** What Telegram must repeat with each call. It is given to Telegram when the bot is connected. */
export const telegramSecret = (cardId: string): string => hmac(`inbound:${cardId}`);

export const askTelegram = (token: string, method: string, body: object = {}): Promise<GraphResponse> =>
  call(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, 30_000);
export const twilio = (sid: string, token: string, path = ".json", form?: Record<string, string>): Promise<GraphResponse> =>
  call(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}${path}`, { ...(form ? { method: "POST", body: new URLSearchParams(form) } : {}), headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}` } }, 30_000);
