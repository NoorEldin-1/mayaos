import { escapeHtml } from "../../mail/templates";
import { bearer, call, env, postJson } from "../../integrations/meta/graph";
import { type Delivery, type Driver, missing, refusal, settingsOfCard, withLinks } from "./driver";

export const telegram: Driver = async ({ card, to, message }) => {
  const token = card?.access_token;
  if (!token) return missing("Telegram");
  const ask = (method: string, body: object) => call(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: to, ...body }) }, 30_000);
  const files = message.attachments ?? [];
  let res = files.length ? null : await ask("sendMessage", { text: message.body ?? "" });
  for (const [i, file] of files.entries()) {
    const caption = i === 0 && message.body ? { caption: message.body } : {};
    res = file.kind === "image" ? await ask("sendPhoto", { photo: file.url, ...caption }) : await ask("sendDocument", { document: file.url, ...caption });
    if (!res.ok) break;
  }
  return res!.ok ? { id: String(res!.json.result?.message_id ?? "") || null, error: null } : refusal(res!);
};

/** A file a customer sent to the bot. */
export async function telegramFile(token: string | null, id: string): Promise<Buffer | null> {
  const found = await call(`https://api.telegram.org/bot${token ?? ""}/getFile?file_id=${encodeURIComponent(id)}`, {}, 30_000);
  const path = found.json.result?.file_path;
  if (!found.ok || !path) return null;
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${path}`, { signal: AbortSignal.timeout(30_000) });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

/** The account id is the account of the card, the secret is its token, and the number is in its settings. */
async function twilio({ card, to }: Delivery, resource: "Messages" | "Calls", form: Record<string, string>) {
  const { provider_identifier: sid, access_token: secret } = card ?? {};
  const from = settingsOfCard(card ?? null).from;
  if (!sid || !secret || !from) return missing("Twilio");
  const res = await call(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/${resource}.json`,
    { method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${sid}:${secret}`).toString("base64")}` }, body: new URLSearchParams({ To: /^[1-9]\d{7,14}$/.test(to) ? `+${to}` : to, From: String(from), ...form }) }, 30_000,
  );
  return res.ok ? { id: (res.json.sid as string) ?? null, error: null } : refusal(res);
}
export const sms: Driver = (d) => twilio(d, "Messages", { Body: withLinks(d.message) });
/** A phone call that reads the text aloud. */
export const voice: Driver = (d) =>
  twilio(d, "Calls", { Twiml: `<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="${/[\u0600-\u06ff]/.test(d.message.body ?? "") ? "Polly.Zeina" : "Polly.Joanna"}">${escapeHtml(d.message.body ?? "")}</Say></Response>` });

export const sendgrid: Driver = async ({ card, to, message }) => {
  const key = card?.access_token || env("SENDGRID_API_KEY");
  const from = settingsOfCard(card).from_address || (/<([^>]+)>/.exec(env("MAIL_FROM"))?.[1] ?? env("MAIL_FROM"));
  if (!key || !from) return missing("SendGrid");
  const res = await call("https://api.sendgrid.com/v3/mail/send", {
    method: "POST", headers: { ...bearer(key), "Content-Type": "application/json" },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: to }] }], from: { email: from, ...(message.from_name ? { name: message.from_name } : {}) }, subject: message.subject?.trim() || "(no subject)",
      content: [{ type: "text/plain", value: withLinks(message) }, ...(message.html ? [{ type: "text/html", value: message.html }] : [])],
    }),
  }, 30_000);
  return res.ok ? { id: res.headers.get("x-message-id"), error: null } : refusal(res);
};

/** A direct message on X. It only receives until the workspace turns answering on. */
export const x: Driver = async ({ card, to, message }) => {
  if (!card?.access_token) return missing("X");
  const res = await postJson(card.access_token, `https://api.x.com/2/dm_conversations/with/${encodeURIComponent(to)}/messages`, { text: withLinks(message) });
  return res.ok ? { id: res.json.data?.dm_event_id ?? null, error: null } : refusal(res);
};
