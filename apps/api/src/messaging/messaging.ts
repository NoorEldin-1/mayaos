import type { conversations } from "@prisma/client";
import type { Db } from "../common/db";
import { bearer, call, get, GraphResponse, Json, must } from "../integrations/meta/graph";
import type { Connection, Provider } from "../integrations/provider";

export const LABELS = ["lead", "interested", "not_interested", "customer", "vip", "follow_up", "closed", "spam"] as const;
export const CHANNELS: Record<string, string> = { whatsapp: "whatsapp", messenger: "messenger", instagram_dm: "instagram" };

export type Contact = Pick<conversations, "contact_id">;
export interface Outgoing {
  body?: string | null;
  attachments?: { url: string; kind?: string | null }[] | null;
  /** An approved WhatsApp template; `body` then holds the text the customer will see. */
  template?: { name: string; language: string; values: string[] };
  /** A private answer to a comment, instead of a message to a person. */
  comment_id?: string;
  subject?: string;
  /** The designed version of an email. */
  html?: string;
  from_name?: string;
  reply_to?: string;
  unsubscribe?: string;
  in_reply_to?: string;
  references?: string;
  thread_id?: string;
}
export interface SendResult {
  id: string | null;
  error: string | null;
  code?: string | null;
  /** Meta gives the real id of the person after a private answer to a comment. */
  recipient?: string | null;
}
export const NOTHING: SendResult = { id: null, error: "Nothing to send." };

/** A customer's message as the network's own list returns it. */
export interface Received {
  id: string;
  contactId: string;
  at: number;
  text: string | null;
  attachments: { url: string | null; kind: string }[];
}

/** What a provider adds to serve the inbox. */
export interface Messaging {
  sendMessage(connection: Connection, contact: Contact, message: Outgoing): Promise<SendResult>;
  sendTyping?(connection: Connection, contact: Contact, typing: boolean): Promise<void>;
  contactProfile?(connection: Connection, contactId: string): Promise<{ name: string | null; avatar: string | null }>;
  /** The latest messages customers wrote, oldest first. */
  recentMessages?(connection: Connection): Promise<Received[]>;
}

export const isMessaging = (provider: Provider): provider is Provider & Messaging => "sendMessage" in provider;

export function sent(res: GraphResponse, id: (json: Json) => string | undefined): SendResult {
  if (res.ok) return { id: id(res.json) ?? null, error: null, recipient: res.json.recipient_id ?? null };
  const { code, error_subcode, error_user_title, message } = (res.json.error ?? {}) as Json;
  return { id: null, error: error_user_title ?? message ?? "Send failed.", code: String(code ?? error_subcode ?? "") || null };
}

/** Reads the latest conversations of a Page or an Instagram account. */
export async function readConversations(url: string, token: string | null, params: Record<string, string>, isOurs: (person: Json) => boolean): Promise<Received[]> {
  const fields = "messages.limit(10){id,created_time,from,message,attachments}";
  const json = must(await get(url, { fields, limit: 10, access_token: token ?? "", ...params }), "Meta");
  return ((json.data ?? []) as Json[])
    .flatMap((c) => (c.messages?.data ?? []) as Json[])
    .filter((m) => m.id && m.from?.id && !isOurs(m.from as Json))
    .map((m) => ({
      id: String(m.id), contactId: String(m.from.id), at: Date.parse(m.created_time), text: (m.message as string) || null,
      attachments: ((m.attachments?.data ?? []) as Json[]).map(listedFile),
    }))
    .sort((a, b) => a.at - b.at);
}

function listedFile(file: Json): { url: string | null; kind: string } {
  const mime = String(file.mime_type ?? "");
  const kind = file.image_data ? "image" : file.video_data ? "video" : (/^(image|video|audio)\//.exec(mime)?.[1] ?? "file");
  return { url: file.image_data?.url ?? file.video_data?.url ?? file.file_url ?? null, kind };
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
    last = sent(await postWithToken(url, token, { recipient: message.comment_id ? { comment_id: message.comment_id } : { id: contact.contact_id }, ...options.extra, message: part }), (j) => j.message_id);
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
