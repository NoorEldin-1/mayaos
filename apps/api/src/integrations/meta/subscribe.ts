import { appUrl } from "../../mail/mail.service";
import { appToken, env, facebookGraph, post } from "./graph";

/** What Meta sends us, by the kind of thing it is about. */
const OBJECTS: Record<string, [object: string, fields: string]> = {
  whatsapp: ["whatsapp_business_account", "messages,message_template_status_update"],
  page: ["page", "messages,messaging_postbacks,message_deliveries,message_reads,feed,mention"],
  instagram: ["instagram", "messages,comments,mentions"],
};

/**
 * Tells Meta to send the messages of every connected account to this server, instead of filling that in by hand in its
 * dashboard. An app has one address only: run on a test server, this takes the messages away from the live one.
 */
export async function subscribeApp(only?: string): Promise<{ object: string; ok: boolean; error: string | null }[]> {
  const app = { id: env("FACEBOOK_APP_ID"), secret: env("FACEBOOK_APP_SECRET") };
  const verify_token = env("META_WEBHOOK_VERIFY_TOKEN");
  if (!app.id || !app.secret || !verify_token) throw new Error("FACEBOOK_APP_ID, FACEBOOK_APP_SECRET and META_WEBHOOK_VERIFY_TOKEN must all be set.");
  if (only && !Object.hasOwn(OBJECTS, only)) throw new Error(`Unknown kind "${only}". Use one of: ${Object.keys(OBJECTS).join(", ")}.`);
  const out = [];
  for (const [object, fields] of only ? [OBJECTS[only]] : Object.values(OBJECTS)) {
    const res = await post(`${facebookGraph()}/${app.id}/subscriptions`, { object, callback_url: appUrl("/webhooks/meta"), verify_token, fields, access_token: appToken(app) });
    out.push({ object, ok: res.ok && res.json.success === true, error: res.ok ? null : String(res.json.error?.message ?? `HTTP ${res.status}`) });
  }
  return out;
}
