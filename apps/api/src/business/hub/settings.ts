import type { operations_hub_settings } from "@prisma/client";
import type { Db } from "../../common/db";
import { canonical, WINDOWED } from "../../messaging/messaging";

export type HubSettings = operations_hub_settings;
export const HUB_MODES = ["lenient", "balanced", "strict"] as const;
export const SUPPORT_MODES = ["off", "ai_first", "human_first"] as const;
/** Where the agent can answer. Unless it was chosen, it stays out of mailboxes and phone numbers. */
export const AGENT_CHANNELS = [...WINDOWED, "telegram", "sms", "email", "x"];

/** The same numbers as the defaults of the table. */
const DEFAULTS: Omit<HubSettings, "organization_id" | "created_at" | "updated_at"> = {
  is_enabled: false, auto_execute: true, auto_reply_enabled: true, chat_orders_enabled: false, enabled_channels: null, routing_config: null, confidence_threshold: 0.7, ops_mode: "balanced",
  reply_debounce_seconds: 3, anti_loop_window_seconds: 600, anti_loop_max_intakes: 60, pending_expiry_minutes: 4320, rate_limit_max_replies: 10, rate_limit_window_seconds: 60, max_reply_chars: 4000, blocked_reply_patterns: null,
  omni_support_mode: null, ai_instructions: null, hours: "always", tone: null, instructions: null, handoff_message: null, max_replies: 8, open_ticket: false,
};

/** A workspace that never touched the hub has it switched off. */
export async function hubOf(db: Pick<Db, "operations_hub_settings">, organizationId: string): Promise<HubSettings> {
  const row = await db.operations_hub_settings.findUnique({ where: { organization_id: organizationId } });
  return row ?? { ...DEFAULTS, organization_id: organizationId, created_at: new Date(), updated_at: new Date() };
}

/** The three ways of the agent as the inbox shows them. A draft is the hub at work with nothing going out by itself. */
export type AgentMode = "off" | "draft" | "auto";
export const agentMode = (s: HubSettings): AgentMode => (!s.is_enabled ? "off" : s.auto_reply_enabled ? "auto" : "draft");
export const ofMode = (mode: AgentMode): Partial<HubSettings> => (mode === "off" ? { is_enabled: false } : { is_enabled: true, auto_reply_enabled: mode === "auto" });

export const criticalityLimit = (s: HubSettings): number => ({ lenient: 0.9, strict: 0.5 })[s.ops_mode] ?? 0.8;
/** The slider counts in the balanced mode only. */
export const confidenceFloor = (s: HubSettings): number => ({ lenient: 0.5, strict: 0.9 })[s.ops_mode] ?? s.confidence_threshold;

/** The saved list decides alone, also when it is empty. */
export const channelsOf = (s: HubSettings): string[] => (Array.isArray(s.enabled_channels) ? [...new Set((s.enabled_channels as string[]).map((c) => canonical(String(c))))] : WINDOWED);
export const channelOn = (s: HubSettings, channel: string): boolean => channelsOf(s).includes(canonical(channel));
