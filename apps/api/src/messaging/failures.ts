/** Why a message did not reach a customer: one sentence for each reason, the same on every screen. */
export type Refusal = "send_disabled" | "not_in_allowlist" | "quiet_hours" | "throttled" | "duplicate" | "inbound_only" | "outside_24h_window" | "not_connected" | "no_recipient" | "empty_reply" | "ig_not_messageable" | "send_error";

const SENTENCES: Record<string, string> = {
  send_disabled: "Sending is turned off on the platform for now.",
  not_in_allowlist: "This is a trial system, and the recipient is not on its list of allowed addresses.",
  quiet_hours: "It was held back because it is night at your business.",
  throttled: "This customer already got too many messages in a short time.",
  duplicate: "The same message was already sent.",
  inbound_only: "This channel only receives messages. It cannot send.",
  outside_24h_window: "The 24-hour reply window is closed. The customer has to write first.",
  not_connected: "This channel is not connected yet.",
  content_filter: "The content filter held the message back.",
  no_recipient: "There is no address to reach the customer on.",
  empty_reply: "There is nothing to send.",
  ig_not_messageable: "This person can only be reached by replying to their comment, and that reply is already used or the comment is older than 7 days. They need to send a direct message before you can reply here.",
  ai_agent_off: "The AI agent is switched off for this conversation.",
};

export function explain(reason: string, detail?: string | null, channel?: string): string {
  if (reason === "send_error") return detail?.trim().slice(0, 300) || "The channel did not accept the message.";
  if (reason === "outside_24h_window" && channel === "whatsapp") return "The 24-hour reply window is closed. Send a template to open it again.";
  return (SENTENCES[reason] ?? reason.replace(/_/g, " ")) + (detail ? ` (${detail.slice(0, 140)})` : "");
}

/** Error texts can repeat the address they called, and Meta puts the token in it. */
export const scrub = (text: string): string =>
  text.replace(/(access_token|client_secret|token|pin)=[^&\s]+/gi, "$1=[hidden]").replace(/\bEA[A-Za-z0-9]{20,}\b/g, "[hidden]").replace(/\/bot\d+:[\w-]+/g, "/bot[hidden]").slice(0, 500);

const META = ["whatsapp", "messenger", "instagram"];

/** Meta uses one code for several problems, so its own words say which one it is. */
export function providerReason(channel: string, code: string | null | undefined, message: string | null): string | null {
  const text = scrub(message ?? "").trim();
  if (!META.includes(channel)) return text || (code ? `Error ${code}` : null);
  const says = (...words: string[]) => words.some((w) => text.toLowerCase().includes(w));
  if (says("permission", "not have access")) {
    if (channel === "instagram") return "Instagram has not allowed messaging for this connection yet. Reconnect it and allow access to messages. The account must be a professional one.";
    return channel === "whatsapp" ? "WhatsApp has not allowed messaging for this connection yet. Reconnect it and allow access to messages." : "Facebook has not allowed messaging for this Page yet. Reconnect it and allow access to messages.";
  }
  if (says("outside") && says("window")) return "It was sent outside the allowed time. The customer has to write first.";
  if (code === "190" || says("expired", "re-authorize", "invalidated")) return "The connection has expired. Reconnect the account to send again.";
  if (says("isn't available", "not available", "no matching user")) {
    return channel === "instagram"
      ? "This person cannot be reached directly on Instagram. They have to write to you first: a comment allows one private answer, within 7 days."
      : "This person cannot be reached on this channel right now.";
  }
  if (!text) return code ? `Meta error ${code}` : null;
  return code ? `Meta (#${code}): ${text}` : text;
}
