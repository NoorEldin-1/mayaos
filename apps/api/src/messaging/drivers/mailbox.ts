import { createTransport } from "nodemailer";
import { postJson } from "../../integrations/meta/graph";
import type { IntegrationsService } from "../../integrations/integrations.service";
import { freshToken, GOOGLE, MICROSOFT, ZOOM } from "../../integrations/oauth-token";
import { type Delivery, type Driver, failed, missing, refusal, withLinks } from "./driver";

export { freshToken, GOOGLE, MICROSOFT, ZOOM };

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
