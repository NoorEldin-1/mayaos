/** Words of customer support that the API and the screens share. */

/** Somebody still has to do something. "pending" waits for the customer. */
export const OPEN_TICKETS = ["open", "in_progress", "pending", "escalated"];
export const DONE_TICKETS = ["solved", "ai_solved", "closed"];
/** Done, and still opened again by the next message. A closed one stays closed. */
export const CLOSEABLE = ["solved", "ai_solved"];
export const TICKET_STATUSES = [...OPEN_TICKETS, ...DONE_TICKETS] as [string, ...string[]];
export const isOpenTicket = (status: string): boolean => OPEN_TICKETS.includes(status);
export const isDone = (status: string): boolean => DONE_TICKETS.includes(status);

export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const SENTIMENTS = ["positive", "neutral", "negative", "angry"] as const;
export type Sentiment = (typeof SENTIMENTS)[number];
export const INTENTS = ["greeting", "question", "complaint", "cancellation", "request", "other"] as const;
export const RESPONSE_MODES = ["auto", "semi_auto", "manual"] as const;
export const REPLY_TONES = ["professional", "friendly", "empathetic", "concise"] as const;
export const SUPPORT_CHANNELS = ["whatsapp", "email", "sms", "web", "telegram", "messenger", "instagram"];

export const BANDS = ["low", "medium", "high", "critical"] as const;
export type Band = (typeof BANDS)[number];
/** How soon a ticket needs somebody, 0 to 100. What is urgent never falls below its own priority. */
export function bandFor(score: number, priority: string): Band {
  const own = score <= 25 ? 0 : score <= 50 ? 1 : score <= 75 ? 2 : 3;
  return BANDS[Math.max(own, priority === "urgent" ? 3 : priority === "high" ? 2 : 0)];
}
