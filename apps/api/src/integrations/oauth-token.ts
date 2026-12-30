import type { IntegrationsService } from "./integrations.service";
import { call, env, expiry, type Json, type MetaApp } from "./meta/graph";
import type { Connection } from "./provider";
import { judge, Refused, UNREACHABLE } from "./verdict";

const MINUTE = 60_000;

/** Where the tokens of a service come from. The first name that is set in the environment counts. */
export interface TokenSource {
  name: string;
  url: string | ((settings: Json) => string);
  id: string[];
  secret: string[];
  /** Wants the keys of the app in the header. */
  basic?: boolean;
  /** Reads JSON instead of a form. */
  json?: boolean;
}

export const GOOGLE: TokenSource = { name: "Google", url: "https://oauth2.googleapis.com/token", id: ["GOOGLE_CLIENT_ID"], secret: ["GOOGLE_CLIENT_SECRET"] };
const tenant = () => env("MICROSOFT_TENANT_ID", "OUTLOOK_TENANT_ID") || "common";
export const microsoftUrl = (step: "authorize" | "token"): string => `https://login.microsoftonline.com/${encodeURIComponent(tenant())}/oauth2/v2.0/${step}`;
export const MICROSOFT: TokenSource = { name: "Outlook", url: () => microsoftUrl("token"), id: ["MICROSOFT_CLIENT_ID", "OUTLOOK_CLIENT_ID"], secret: ["MICROSOFT_CLIENT_SECRET", "OUTLOOK_CLIENT_SECRET"] };
export const ZOOM: TokenSource = { name: "Zoom", url: "https://zoom.us/oauth/token", id: ["ZOOM_CLIENT_ID"], secret: ["ZOOM_CLIENT_SECRET"], basic: true };

export const keysOf = (from: TokenSource): MetaApp => ({ id: env(...from.id), secret: env(...from.secret) });

/** Asks for tokens. Some services answer 200 and write the refusal in the body. */
export async function askTokens(from: TokenSource, params: Record<string, string>, settings: Json = {}): Promise<Json> {
  const { id, secret } = keysOf(from);
  const values = { ...params, ...(from.basic ? {} : { client_id: id, client_secret: secret }) };
  const headers = { Accept: "application/json", ...(from.json ? { "Content-Type": "application/json" } : {}), ...(from.basic ? { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` } : {}) };
  const res = await call(typeof from.url === "string" ? from.url : from.url(settings), { method: "POST", headers, body: from.json ? JSON.stringify(values) : new URLSearchParams(values) }, 30_000).catch(() => null);
  if (!res) throw new Refused(UNREACHABLE);
  if (!res.ok || !res.json.access_token) throw new Refused(judge(res));
  return res.json;
}

/**
 * The connection with a sign-in that still lasts `enough`. Two requests at the same moment renew it once:
 * some services end the old token with the first answer. A refusal for good is written on the card.
 */
export async function renewed(store: IntegrationsService, card: Connection, from: TokenSource, enough = MINUTE): Promise<Connection> {
  const lasts = (c: Connection) => !c.refresh_token || (c.access_token && c.token_expiration && c.token_expiration.getTime() > Date.now() + enough);
  if (lasts(card)) return card;
  const done = await store.once(card.id, async () => {
    const now = (await store.find(card.id)) ?? card;
    if (lasts(now)) return now;
    try {
      const token = await askTokens(from, { grant_type: "refresh_token", refresh_token: now.refresh_token! }, (now.additional_settings ?? {}) as Json);
      return await store.save(now.id, {
        access_token: token.access_token, token_expiration: expiry(token.expires_in ?? 3600),
        // Microsoft and Zoom give a new one each time.
        ...(token.refresh_token ? { refresh_token: token.refresh_token } : {}),
      });
    } catch (e) {
      if (e instanceof Refused) await store.settle(now, e.verdict);
      throw e;
    }
  });
  return done ?? (await store.find(card.id)) ?? card;
}

/** These tokens live for an hour, so one that is about to end is renewed first. Null: it could not be. */
export async function freshToken(store: IntegrationsService, card: Connection, from: TokenSource): Promise<string | null> {
  return (await renewed(store, card, from).catch(() => null))?.access_token ?? null;
}
