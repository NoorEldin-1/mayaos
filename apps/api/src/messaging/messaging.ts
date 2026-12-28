import type { conversations } from "@prisma/client";
import type { Db } from "../common/db";
import { bearer, call, GraphResponse, Json } from "../integrations/meta/graph";
import type { Connection, Provider } from "../integrations/provider";

export const LABELS = ["lead", "interested", "not_interested", "customer", "vip", "follow_up", "closed", "spam"] as const;
export const CHANNELS: Record<string, string> = { whatsapp: "whatsapp", messenger: "messenger", instagram_dm: "instagram" };

export type Contact = Pick<conversations, "contact_id">;
export interface Outgoing {
  body?: string | null;
  attachments?: { url: string; kind?: string | null }[] | null;
}
export interface SendResult {
  id: string | null;
  error: string | null;
}
export const NOTHING: SendResult = { id: null, error: "Nothing to send." };

/** What a provider adds to serve the inbox. */
export interface Messaging {
  sendMessage(connection: Connection, contact: Contact, message: Outgoing): Promise<SendResult>;
  sendTyping?(connection: Connection, contact: Contact, typing: boolean): Promise<void>;
  contactProfile?(connection: Connection, contactId: string): Promise<{ name: string | null; avatar: string | null }>;
}

export const isMessaging = (provider: Provider): provider is Provider & Messaging => "sendMessage" in provider;

export function sent(res: GraphResponse, id: (json: Json) => string | undefined): SendResult {
  return res.ok ? { id: id(res.json) ?? null, error: null } : { id: null, error: res.json.error?.message ?? "Send failed." };
}

/** Messenger and Instagram take the token inside the JSON body. */
export const postWithToken = (url: string, token: string | null, body: object): Promise<GraphResponse> =>
  call(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, access_token: token }) });

/** One message carries either text or one file, so a caption follows its file. */
export async function sendOneByOne(url: string, token: string | null, contact: Contact, message: Outgoing, options: { kind: string; reusable?: boolean; extra?: object }): Promise<SendResult> {
  const parts: object[] = (message.attachments ?? []).map((a) => ({
    attachment: { type: a.kind ?? options.kind, payload: { url: a.url, ...(options.reusable ? { is_reusable: true } : {}) } },
  }));
  if (message.body) parts.push({ text: message.body });
  let last = NOTHING;
  for (const part of parts) {
    last = sent(await postWithToken(url, token, { recipient: { id: contact.contact_id }, ...options.extra, message: part }), (j) => j.message_id);
    if (last.error) return last;
  }
  return last;
}

export async function typingAction(url: string, token: string | null, contact: Contact, typing: boolean): Promise<void> {
  await postWithToken(url, token, { recipient: { id: contact.contact_id }, sender_action: typing ? "typing_on" : "typing_off" });
}

/** The token goes in the header: Graph ignores body fields on DELETE. */
export async function unsubscribe(base: string, id: string, token: string | null): Promise<void> {
  const res = await call(`${base}/${id}/subscribed_apps`, { method: "DELETE", headers: bearer(token) });
  if (!res.ok) throw new Error(res.json.error?.message ?? `HTTP ${res.status}`);
}

/** Messenger and Instagram share one webhook subscription per Page, in every workspace. */
export async function pageInUse(db: Db, exceptId: string, pageId: string): Promise<boolean> {
  const others = await db.integrations.count({
    where: {
      id: { not: exceptId },
      OR: [
        { identifier: "messenger", provider_identifier: pageId },
        { identifier: "instagram_dm", additional_settings: { path: ["page_id"], equals: pageId } },
      ],
    },
  });
  return others > 0;
}
