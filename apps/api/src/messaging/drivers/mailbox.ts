import { createTransport } from "nodemailer";
import { call, env, postJson } from "../../integrations/meta/graph";
import type { IntegrationsService } from "../../integrations/integrations.service";
import type { Connection } from "../../integrations/provider";
import { type Delivery, type Driver, failed, missing, refusal, withLinks } from "./driver";

const MINUTE = 60_000;
interface TokenSource {
  url: string;
  id: string;
  secret: string;
  /** Wants the keys of the app in the header. */
  basic?: boolean;
}
export const GOOGLE: TokenSource = { url: "https://oauth2.googleapis.com/token", id: "GOOGLE_CLIENT_ID", secret: "GOOGLE_CLIENT_SECRET" };
export const MICROSOFT: TokenSource = { url: "https://login.microsoftonline.com/common/oauth2/v2.0/token", id: "MICROSOFT_CLIENT_ID", secret: "MICROSOFT_CLIENT_SECRET" };
export const ZOOM: TokenSource = { url: "https://zoom.us/oauth/token", id: "ZOOM_CLIENT_ID", secret: "ZOOM_CLIENT_SECRET", basic: true };

/** These tokens live for an hour, so one that is about to end is renewed first. */
export async function freshToken(store: IntegrationsService, card: Connection, from: TokenSource): Promise<string | null> {
  const ends = card.token_expiration?.getTime();
  if (!card.refresh_token || (card.access_token && ends && ends > Date.now() + MINUTE)) return card.access_token;
  const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: card.refresh_token, ...(from.basic ? {} : { client_id: env(from.id), client_secret: env(from.secret) }) });
  const headers = from.basic ? { Authorization: `Basic ${Buffer.from(`${env(from.id)}:${env(from.secret)}`).toString("base64")}` } : undefined;
  const res = await call(from.url, { method: "POST", body, headers }, 30_000);
  if (!res.ok || !res.json.access_token) return null;
  const saved = await store.save(card.id, {
    access_token: res.json.access_token, token_expiration: new Date(Date.now() + Number(res.json.expires_in ?? 3600) * 1000),
    // Microsoft and Zoom give a new one each time.
    ...(res.json.refresh_token ? { refresh_token: res.json.refresh_token } : {}),
  });
  return saved.access_token;
}

const EXPIRED = failed("The connection has expired. Reconnect the account to send again.");
const subjectOf = ({ message }: Delivery): string => (message.subject ?? "").replace(/[\r\n]+/g, " ").trim() || "(no subject)";

/** The mailbox of the business itself: the answer joins the thread the customer knows. */
export const gmail = (store: IntegrationsService): Driver => async (d) => {
  if (!d.card) return missing("Gmail");
  const token = await freshToken(store, d.card, GOOGLE);
  if (!token) return EXPIRED;
  const { in_reply_to, references, thread_id, html } = d.message;
  // Builds the message without sending it; names and subjects in Arabic need their own encoding.
  const built = await createTransport({ streamTransport: true, buffer: true, newline: "windows" }).sendMail({
    from: d.card.username ?? undefined, to: d.to, subject: subjectOf(d), text: withLinks(d.message), ...(html ? { html } : {}), ...(in_reply_to ? { inReplyTo: in_reply_to } : {}), ...(references ? { references } : {}),
  });
  const raw = (built.message as Buffer).toString("base64url");
  const res = await postJson(token, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { raw, ...(thread_id ? { threadId: thread_id } : {}) });
  return res.ok ? { id: res.json.id ?? null, error: null } : refusal(res);
};

export const outlook = (store: IntegrationsService): Driver => async (d) => {
  if (!d.card) return missing("Outlook");
  const token = await freshToken(store, d.card, MICROSOFT);
  if (!token) return EXPIRED;
  const res = await postJson(token, "https://graph.microsoft.com/v1.0/me/sendMail", {
    message: { subject: subjectOf(d), body: { contentType: "Text", content: withLinks(d.message) }, toRecipients: [{ emailAddress: { address: d.to } }] }, saveToSentItems: true,
  });
  // It is accepted without an id.
  return res.ok ? { id: null, error: null } : refusal(res);
};
