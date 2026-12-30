import { Injectable, Logger } from "@nestjs/common";
import { ApiError, cut } from "../common/http";
import { appUrl } from "../mail/mail.service";
import { askTelegram, telegramSecret, twilio } from "./channel-calls";
import { ConnectService } from "./connect.service";
import { bearer, call, facebookGraph, getAs, type GraphResponse, type Json } from "./meta/graph";
import type { AccountData, Connection } from "./provider";
import { Registry } from "./registry";
import type { WhatsAppProvider } from "../messaging/whatsapp.provider";

type Values = Record<string, string>;
/** The channels a workspace connects with keys of its own: a bot, a number or an email service. */
@Injectable()
export class ChannelKeys {
  private readonly log = new Logger("channel-keys");

  constructor(private readonly connect: ConnectService, private readonly registry: Registry) {}

  /** `receives` is false when the messages of customers still have to be pointed here by hand, at `address`. */
  async save(organizationId: string, app: string, v: Values): Promise<{ status: string; checked: boolean | null; account: string | null; receives?: boolean; address?: string }> {
    const { checked, data } = await this.about(app, v);
    const card = await this.connect.saveCard(organizationId, app, { ...data, additional_settings: { ...data.additional_settings, login: "own", connected_at: new Date().toISOString() } });
    const answer = { status: "ok", checked, account: data.username ?? null };
    try {
      if (app === "telegram") {
        const res = await askTelegram(v.bot_token, "setWebhook", { url: appUrl(`/webhooks/telegram/${card.id}`), secret_token: telegramSecret(card.id), allowed_updates: ["message"] });
        return { ...answer, receives: res.ok && res.json.ok !== false };
      }
      if (app === "twilio_sms") {
        const address = appUrl(`/webhooks/sms/${card.id}`);
        const number = await twilio(v.account_sid, v.auth_token, `/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(String(data.additional_settings?.from))}`).then((r) => ((r.json.incoming_phone_numbers ?? []) as Json[]).find((n) => n.phone_number === data.additional_settings?.from));
        const done = number?.sid && /^\w+$/.test(String(number.sid)) ? await twilio(v.account_sid, v.auth_token, `/IncomingPhoneNumbers/${number.sid}.json`, { SmsUrl: address, SmsMethod: "POST" }) : null;
        return { ...answer, receives: Boolean(done?.ok), address };
      }
      if (app === "whatsapp") {
        const waba = String((data.additional_settings as Json).waba_id ?? "");
        const res = waba ? await call(`${facebookGraph()}/${waba}/subscribed_apps`, { method: "POST", headers: bearer(v.access_token) }, 30_000) : null;
        return { ...answer, receives: Boolean(res?.ok) };
      }
    } catch (e) {
      this.log.warn(`${app} ${card.id} receives nothing yet: ${(e as Error).message}`);
      return { ...answer, receives: false };
    }
    return answer;
  }

  /** Whose key this is. A clear no stops here: a channel with a wrong key would swallow the answers to customers. */
  private async about(app: string, v: Values): Promise<{ checked: boolean | null; data: AccountData }> {
    if (app === "telegram") {
      // The token becomes part of an address.
      if (!/^\d+:[\w-]+$/.test(v.bot_token)) throw wrong("bot_token");
      const { json, checked } = await known(askTelegram(v.bot_token, "getMe"), "bot_token");
      const bot = (json.result ?? {}) as Json;
      return { checked, data: { name: cut(String(bot.first_name || "Telegram"), 200), username: bot.username ? String(bot.username) : null, provider_identifier: v.bot_token.split(":")[0], access_token: v.bot_token } };
    }
    if (app === "sendgrid") {
      const address = v.from_address.toLowerCase();
      if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)) throw wrong("from_address", "Write a full email address.");
      const { checked } = await known(getAs(v.api_key, "https://api.sendgrid.com/v3/scopes"), "api_key");
      return { checked, data: { name: "SendGrid", username: address, provider_identifier: address, access_token: v.api_key, additional_settings: { from_address: address } } };
    }
    if (app === "twilio_sms") {
      if (!/^AC\w+$/.test(v.account_sid)) throw wrong("account_sid", "The id of the account starts with AC.");
      const from = `+${v.from.replace(/\D/g, "")}`;
      if (!/^\+\d{8,15}$/.test(from)) throw wrong("from", "Write the number with the code of its country.");
      const { json, checked } = await known(twilio(v.account_sid, v.auth_token), "auth_token");
      return { checked, data: { name: cut(String(json.friendly_name || "Twilio SMS"), 200), username: from, provider_identifier: v.account_sid, access_token: v.auth_token, additional_settings: { from } } };
    }
    if (!/^\d+$/.test(v.phone_number_id)) throw wrong("phone_number_id", "This is a number without spaces.");
    const { json, checked } = await known(getAs(v.access_token, `${facebookGraph()}/${v.phone_number_id}`, { fields: "display_phone_number,verified_name" }), "access_token");
    // The templates belong to the business account above the number.
    const waba_id = await (this.registry.get("whatsapp") as WhatsAppProvider).owner({ provider_identifier: v.phone_number_id, access_token: v.access_token, additional_settings: {} } as Connection).catch(() => null);
    return {
      checked,
      data: {
        name: cut(String(json.verified_name || json.display_phone_number || "WhatsApp"), 200), username: json.display_phone_number ? String(json.display_phone_number) : v.phone_number_id, provider_identifier: v.phone_number_id, access_token: v.access_token,
        additional_settings: { ...(waba_id ? { waba_id } : {}), display_phone_number: json.display_phone_number ?? null, verified_name: json.verified_name ?? null },
      },
    };
  }
}

const wrong = (field: string, message = "This key is not accepted. Check it and paste it again."): ApiError => new ApiError(422, message, { reason_code: "KEY_REJECTED", errors: { [field]: [message] } });

/** A service that is down for a moment says nothing about the key, so it is kept unchecked. */
async function known(asked: Promise<GraphResponse>, field: string): Promise<{ json: Json; checked: boolean | null }> {
  const res = await asked.catch(() => null);
  if (!res || res.status === 429 || res.status >= 500) return { json: {}, checked: null };
  if (!res.ok || res.json.ok === false) throw wrong(field);
  return { json: res.json, checked: true };
}
