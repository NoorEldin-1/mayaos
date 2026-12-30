import { randomInt } from "crypto";
import { Logger } from "@nestjs/common";
import type { Db } from "../common/db";
import { callbackUrl, debugToken, env, facebookGraph, get, getAs, Json, MetaApp, must, postJson, requireApp } from "../integrations/meta/graph";
import { AccountData, Authorization, Connection, Provider, PublishResult } from "../integrations/provider";
import { Contact, Messaging, NOTHING, Outgoing, refusedToken, sent, SendResult, unsubscribe, type Warning } from "./messaging";

const KINDS = ["image", "video", "audio", "sticker"];
const WITH_CAPTION = ["image", "video", "document"];
const PHONE_FIELDS = "id,display_phone_number,verified_name";

export interface Template {
  name: string;
  language: string;
  category: string;
  body: string;
}

/** WhatsApp Cloud API connection through Meta's Embedded Signup. */
export class WhatsAppProvider extends Provider implements Messaging {
  readonly identifier = "whatsapp";
  readonly name = "WhatsApp";
  private readonly log = new Logger("whatsapp");

  constructor(private readonly db: Db) {
    super();
  }

  app(): MetaApp {
    return { id: env("WHATSAPP_APP_ID", "FACEBOOK_APP_ID"), secret: env("WHATSAPP_APP_SECRET", "FACEBOOK_APP_SECRET") };
  }

  configId(): string {
    return env("WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID");
  }

  redirectUrl(): string {
    const app = requireApp(this.app(), this.name);
    if (!this.configId()) throw new Error("WhatsApp is not configured yet.");
    const extras = JSON.stringify({ version: "v4", sessionInfoVersion: "3", featureType: "whatsapp_business_app_onboarding" });
    return `https://business.facebook.com/messaging/whatsapp/onboard/?${new URLSearchParams({ app_id: app.id, config_id: this.configId(), redirect_uri: callbackUrl(this.identifier), extras })}`;
  }

  handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    return this.signup(code, { redirectUri: callbackUrl(this.identifier) });
  }

  /** Codes from the popup on our own page are exchanged without a redirect address. */
  async signup(code: string, from: { redirectUri?: string; wabaId?: string | null; phoneNumberId?: string | null }): Promise<AccountData> {
    const app = requireApp(this.app(), this.name);
    const { access_token: token } = must(
      await get(`${facebookGraph()}/oauth/access_token`, { client_id: app.id, client_secret: app.secret, code, ...(from.redirectUri ? { redirect_uri: from.redirectUri } : {}) }),
      "WhatsApp",
    );
    if (!token) throw new Error("WhatsApp did not return an access token.");
    const waba = from.wabaId || (await this.grantedWabas(app, token))[0];
    if (!waba) throw new Error("Could not resolve the WhatsApp Business Account. Please retry the connection.");
    const number: Json | undefined = from.phoneNumberId
      ? must(await getAs(token, `${facebookGraph()}/${from.phoneNumberId}`, { fields: PHONE_FIELDS }), "WhatsApp")
      : must(await getAs(token, `${facebookGraph()}/${waba}/phone_numbers`, { fields: PHONE_FIELDS }), "WhatsApp").data?.[0];
    if (!number?.id) throw new Error("No phone number found on the connected WhatsApp Business Account.");
    const id = String(number.id);

    const subscribed = await postJson(token, `${facebookGraph()}/${waba}/subscribed_apps`, {}).catch(() => null);
    if (!subscribed?.ok) this.log.error(`Account ${waba} receives no messages: ${subscribed?.json.error?.message ?? "no answer"}`);
    const person = (await debugToken(app, token).catch(() => null))?.user_id;
    // Fails harmlessly when the number is registered already. The PIN protects the number, so it is kept.
    const pin = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const registered = await postJson(token, `${facebookGraph()}/${id}/register`, { messaging_product: "whatsapp", pin }).catch(() => null);

    return {
      name: number.verified_name ?? number.display_phone_number ?? "WhatsApp",
      username: number.display_phone_number ?? id,
      profile_picture: null,
      provider_identifier: id,
      access_token: token,
      token_expiration: null,
      additional_settings: {
        waba_id: String(waba), display_phone_number: number.display_phone_number ?? null, verified_name: number.verified_name ?? null,
        ...(registered?.ok ? { pin } : {}), ...(person ? { meta_user_id: String(person) } : {}),
      },
    };
  }

  private async grantedWabas(app: MetaApp, token: string): Promise<string[]> {
    const scopes = ((await debugToken(app, token))?.granular_scopes ?? []) as Json[];
    return scopes.filter((s) => s.scope === "whatsapp_business_management").flatMap((s) => (s.target_ids ?? []) as unknown[]).map(String);
  }

  /** The business account that really owns the number. The signup sometimes names the portfolio above it, which has no templates. */
  async owner(card: Connection): Promise<string | null> {
    const owns = async (waba: string) => {
      const res = await getAs(card.access_token, `${facebookGraph()}/${waba}/phone_numbers`, { fields: "id", limit: 100 });
      return res.ok && ((res.json.data ?? []) as Json[]).some((n) => String(n.id) === card.provider_identifier);
    };
    const hint = wabaOf(card);
    if (hint && (await owns(hint))) return hint;
    for (const waba of await this.grantedWabas(this.app(), card.access_token ?? "")) if (waba !== hint && (await owns(waba))) return waba;
    return null;
  }

  async check(card: Connection): Promise<Warning | null> {
    if (!card.access_token) return "token_invalid";
    const res = await getAs(card.access_token, `${facebookGraph()}/${card.provider_identifier}`, { fields: "display_phone_number,verified_name,platform_type" });
    if (!res.ok) return refusedToken(res);
    return res.json.platform_type === "NOT_APPLICABLE" ? "test_number" : null;
  }

  /** Text rides along as the caption of the first file that can carry one. */
  async sendMessage(card: Connection, contact: Contact, message: Outgoing): Promise<SendResult> {
    if (message.template) {
      const { name, language, values } = message.template;
      const components = values.length ? [{ type: "body", parameters: values.map((text) => ({ type: "text", text })) }] : [];
      return this.deliver(card, contact, { type: "template", template: { name, language: { code: language }, ...(components.length ? { components } : {}) } });
    }
    let text = message.body ?? "";
    let last = NOTHING;
    for (const file of message.attachments ?? []) {
      const type = KINDS.includes(file.kind ?? "") ? file.kind! : "document";
      const caption = text && WITH_CAPTION.includes(type) ? { caption: text } : {};
      if ("caption" in caption) text = "";
      last = await this.deliver(card, contact, { type, [type]: { link: file.url, ...caption } });
      if (last.error) return last;
    }
    return text ? this.deliver(card, contact, { type: "text", text: { body: text } }) : last;
  }

  private async deliver(card: Connection, contact: Contact, message: object): Promise<SendResult> {
    const body = { messaging_product: "whatsapp", recipient_type: "individual", to: contact.contact_id, ...message };
    return sent(await postJson(card.access_token, `${facebookGraph()}/${card.provider_identifier}/messages`, body), (j) => j.messages?.[0]?.id);
  }

  async templates(card: Connection): Promise<Json[]> {
    const waba = wabaOf(card);
    if (!waba) return [];
    const res = await getAs(card.access_token, `${facebookGraph()}/${waba}/message_templates`, { fields: "name,status,category,language,components", limit: 200 });
    if (!res.ok) throw new Error(res.json.error?.message ?? "Could not load templates.");
    return (res.json.data as Json[]) ?? [];
  }

  /** Meta reviews every new template and wants a sample for each {{n}}. */
  async createTemplate(card: Connection, { body, ...template }: Template): Promise<Json> {
    const waba = wabaOf(card);
    if (!waba) throw new Error("This WhatsApp connection has no Business Account id.");
    const variables = new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size;
    const example = variables ? { example: { body_text: [Array.from({ length: variables }, (_, i) => `Sample ${i + 1}`)] } } : {};
    const res = await postJson(card.access_token, `${facebookGraph()}/${waba}/message_templates`, { ...template, components: [{ type: "BODY", text: body, ...example }] });
    if (!res.ok) throw new Error(res.json.error?.error_user_msg ?? res.json.error?.message ?? "Template creation failed.");
    return res.json;
  }

  /** WhatsApp sends only an id for a file: it becomes a short-lived address that needs the token. */
  async media(card: Connection, mediaId: string): Promise<{ body: Buffer; type: string } | null> {
    const meta = await getAs(card.access_token, `${facebookGraph()}/${mediaId}`);
    if (!meta.ok || !meta.json.url) return null;
    const file = await fetch(meta.json.url, { headers: { Authorization: `Bearer ${card.access_token}` }, signal: AbortSignal.timeout(30_000) });
    if (!file.ok) return null;
    return { body: Buffer.from(await file.arrayBuffer()), type: meta.json.mime_type ?? file.headers.get("content-type") ?? "application/octet-stream" };
  }

  async disconnect(card: Connection): Promise<void> {
    const waba = wabaOf(card);
    if (!waba) return;
    const shared = await this.db.integrations.count({ where: { id: { not: card.id }, identifier: this.identifier, additional_settings: { path: ["waba_id"], equals: waba } } });
    if (!shared) await unsubscribe(facebookGraph(), waba, card.access_token);
  }

  async publish(): Promise<PublishResult> {
    throw new Error("WhatsApp is a messaging connection and does not publish posts.");
  }
}

const wabaOf = (card: Connection): string => String((card.additional_settings as Json | null)?.waba_id ?? "");

/** A template as the inbox needs it. Only the plain kind can be sent: numbered blanks in the body, nothing to fill in anywhere else. */
export function templatePayload(t: Json) {
  const parts = (t.components ?? []) as Json[];
  const body = String(parts.find((c) => c.type === "BODY")?.text ?? "");
  const blanks = [...new Set([...body.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1].trim()))];
  const elsewhere = parts.some((c) => (c.type === "HEADER" && c.format && c.format !== "TEXT") || (c.type !== "BODY" && JSON.stringify(c).includes("{{")) || (c.type === "BUTTONS" && ((c.buttons ?? []) as Json[]).some((b) => ["OTP", "FLOW", "CATALOG", "MPM"].includes(b.type))));
  const numbered = blanks.every((b, i) => blanks.includes(String(i + 1)) && /^\d+$/.test(b));
  return {
    id: t.id ?? null, name: String(t.name ?? ""), status: String(t.status ?? "UNKNOWN"), category: String(t.category ?? ""), language: String(t.language ?? ""), body,
    variables: blanks.length, sendable: Boolean(body) && !elsewhere && numbered && t.category !== "AUTHENTICATION",
  };
}
