import type { Json } from "../integrations/meta/graph";
import { cut } from "../common/http";
import { kindOf, type StoredFile } from "./files";

export interface Mail {
  id: string;
  fromAddress: string;
  fromName: string | null;
  date: string;
  /** What a person reads: the plain text, or the designed version without its design. */
  text: string;
  files: StoredFile[];
  /** Kept on the message: the answer needs the ids to join the same thread. */
  meta: Json;
}

const HTML_MAX = 500_000;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rlm: "", lrm: "", zwnj: "", hellip: "…", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

const point = (n: number, all: string): string => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : all);
const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (all, e: string) => {
    if (e[0] !== "#") return Object.hasOwn(ENTITIES, e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : all;
    return point(/^#x/i.test(e) ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)), all);
  });

export function plainText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, "").replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table|blockquote)\s*>/gi, "\n").replace(/<[^>]*>/g, "");
  return decodeEntities(text).replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** "Mona Adel" <mona@example.com> */
export function person(from: string): { address: string; name: string | null } {
  const inside = /<([^<>]+)>/.exec(from);
  const name = inside ? from.slice(0, inside.index).trim().replace(/^"|"$/g, "").trim() : "";
  return { address: (inside ? inside[1] : from).trim().toLowerCase(), name: name && name.toLowerCase() !== (inside?.[1] ?? "").toLowerCase() ? cut(name, 200) : null };
}

const about = (values: Json): Json => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== "" && v !== null && v !== undefined).map(([k, v]) => [k, cut(String(v), HTML_MAX)]));

/** One message of Gmail with everything in it (format=full). */
export function gmailMail(message: Json): Mail {
  const headers: Record<string, string> = {};
  for (const h of (message.payload?.headers ?? []) as Json[]) if (h.name) headers[String(h.name).toLowerCase()] = String(h.value ?? "");
  let [text, html] = ["", ""];
  const files: StoredFile[] = [];
  const walk = (part: Json): void => {
    const mime = String(part.mimeType ?? "").toLowerCase();
    if (part.filename && part.body?.attachmentId) {
      files.push({ kind: kindOf(mime), id: String(part.body.attachmentId), name: cut(String(part.filename), 200), mime: mime || "application/octet-stream", size: Number(part.body.size ?? 0) });
      return;
    }
    if (part.body?.data) {
      const said = Buffer.from(String(part.body.data), "base64url").toString("utf8");
      if (mime === "text/plain" && !text) text = said.trim();
      else if (mime === "text/html" && !html) html = said.trim();
    }
    for (const child of (part.parts ?? []) as Json[]) walk(child);
  };
  walk((message.payload ?? {}) as Json);
  const from = person(headers.from ?? "");
  return {
    id: String(message.id ?? ""), fromAddress: from.address, fromName: from.name, date: headers.date ?? "", files,
    text: text || plainText(html) || decodeEntities(String(message.snippet ?? "")),
    meta: about({
      subject: cut(headers.subject?.trim() || "(no subject)", 500), html: html.length <= HTML_MAX ? html : "", thread_id: message.threadId, from: headers.from, to: headers.to, date: headers.date,
      message_id: headers["message-id"], in_reply_to: headers["in-reply-to"], references: headers.references,
    }),
  };
}

/** One message of Outlook. */
export function outlookMail(message: Json): Mail {
  const { address = "", name = null } = (message.from?.emailAddress ?? {}) as Json;
  const content = String(message.body?.content ?? "").trim();
  const html = message.body?.contentType === "html" ? content : "";
  return {
    id: String(message.id ?? ""), fromAddress: String(address).trim().toLowerCase(), fromName: name && String(name).toLowerCase() !== String(address).toLowerCase() ? cut(String(name), 200) : null, date: String(message.receivedDateTime ?? ""),
    text: (html ? plainText(html) : content) || String(message.bodyPreview ?? ""),
    files: ((message.attachments ?? []) as Json[]).filter((a) => a.id && !a.isInline).map((a) => ({ kind: kindOf(a.contentType), id: String(a.id), name: cut(String(a.name ?? "file"), 200), mime: a.contentType ?? "application/octet-stream", size: Number(a.size ?? 0) })),
    meta: about({
      subject: cut(String(message.subject ?? "").trim() || "(no subject)", 500), html: html.length <= HTML_MAX ? html : "", thread_id: message.conversationId, from: address,
      to: ((message.toRecipients ?? []) as Json[]).map((r) => r.emailAddress?.address).filter(Boolean).join(", "), date: message.receivedDateTime, message_id: message.internetMessageId,
    }),
  };
}

/** What the email service of the platform posts for each email it receives. */
export function postedMail(form: Record<string, string>): Mail & { to: string } {
  const from = person(form.from ?? "");
  const header = (name: string): string => new RegExp(`^${name}:[ \\t]*(.+(?:\\r?\\n[ \\t]+.+)*)$`, "mi").exec(form.headers ?? "")?.[1].replace(/\s+/g, " ").trim() ?? "";
  const subject = (form.subject ?? "").trim();
  const html = (form.html ?? "").trim();
  return {
    id: header("Message-ID"), fromAddress: from.address, fromName: from.name, to: person(form.to ?? "").address, date: header("Date"), files: [], text: (form.text ?? "").trim() || plainText(html) || subject,
    meta: about({ subject: cut(subject || "(no subject)", 500), html: html.length <= HTML_MAX ? html : "", from: form.from, to: form.to, message_id: header("Message-ID"), in_reply_to: header("In-Reply-To"), references: header("References") }),
  };
}
