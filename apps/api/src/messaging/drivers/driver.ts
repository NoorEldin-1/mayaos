import type { integrations } from "@prisma/client";
import { Json, type GraphResponse } from "../../integrations/meta/graph";
import type { Connection } from "../../integrations/provider";
import type { Outgoing, SendResult } from "../messaging";

export interface Delivery {
  organizationId: string;
  /** The connected account, or null for a channel that works without one. */
  card: Connection | null;
  to: string;
  message: Outgoing;
}
/** Knows how one service wants a message. All the rules about when to send are in ChannelSender. */
export type Driver = (delivery: Delivery) => Promise<SendResult>;

export const settingsOfCard = (card: Pick<integrations, "additional_settings"> | null): Json => (card?.additional_settings ?? {}) as Json;
export const failed = (error: string, code: string | number | null = null): SendResult => ({ id: null, error, code: code === null ? null : String(code) });
export const missing = (service: string): SendResult => failed(`${service} is missing its key or its sender. Connect it again.`);

/** Text channels cannot carry a file, so its address is written under the text. */
export function withLinks({ body, attachments }: Outgoing): string {
  return [body?.trim(), ...(attachments ?? []).map((a) => a.url)].filter(Boolean).join("\n\n");
}

/** Every service names its error differently. */
export function refusal(res: GraphResponse): SendResult {
  const { error, errors, message, description, detail, title, code, error_code } = res.json;
  const text = (typeof error === "object" ? error?.message : (res.json.error_description ?? error)) ?? errors?.[0]?.message ?? message ?? description ?? detail ?? title;
  return failed(String(text ?? `HTTP ${res.status}`), (typeof error === "object" ? error?.code : null) ?? code ?? error_code ?? res.status);
}
