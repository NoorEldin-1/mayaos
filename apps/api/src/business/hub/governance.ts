import { randomUUID } from "crypto";
import { Injectable, Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { channelOn, confidenceFloor, criticalityLimit, type HubSettings } from "./settings";

/** What came in, or what somebody asked the hub to look at. */
export interface Incoming {
  organizationId: string;
  userId?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  /** The address of the customer when there is no conversation. */
  contactId?: string | null;
  channel?: string | null;
  content?: string | null;
  correlationId?: string;
  /** Says what would happen, and does nothing. */
  dryRun?: boolean;
  manualOverride?: boolean;
  outbound?: boolean;
}
export interface Blocked {
  status: string;
  reason_code: string;
  reason_human: string;
  retry_after_seconds?: number;
  governance_log_id: string | null;
}
export type PendingReason = "criticality" | "low_confidence" | "manual_override" | "ai_agent_off" | "handover";

/** English, then Arabic: the reader may be either. */
export const both = (en: string, ar: string): string => `${en} / ${ar}`;
export const newCorrelation = (): string => randomUUID();

/** Decides, before a cent is spent, whether a message may be read at all, and afterwards what may happen without a person. */
@Injectable()
export class Governance {
  private readonly logger = new Logger("governance");

  constructor(private readonly db: Db) {}

  /** The order is fixed. The first reason stops everything, and every stop is written down. */
  async gate(s: HubSettings, input: Incoming): Promise<Blocked | null> {
    const own = { organization_id: input.organizationId };
    const stop = async (status: string, event: string, reason_code: string, reason_human: string, retry?: number): Promise<Blocked> => ({
      status, reason_code, reason_human, ...(retry ? { retry_after_seconds: retry } : {}), governance_log_id: await this.log(input, "blocked", event, { code: reason_code, human: reason_human }),
    });
    const org = await this.db.organizations.findFirst({ where: { id: input.organizationId }, select: { suspended_at: true } });
    if (!org || org.suspended_at) return stop("subscription_inactive", "subscription_inactive", "SUBSCRIPTION_INACTIVE", both("This workspace needs an active subscription.", "تحتاج مساحة العمل إلى اشتراك فعّال."));
    if (!s.is_enabled) return stop("hub_disabled", "hub_disabled", "HUB_DISABLED", both("Operations hub is disabled for this tenant.", "مركز العمليات معطّل لهذا الحساب."));
    if (input.channel && !channelOn(s, input.channel)) return stop("channel_disabled", "channel_disabled", "CHANNEL_DISABLED", both(`Channel [${input.channel}] is not enabled.`, `قناة [${input.channel}] غير مفعّلة.`));
    // A cleared message was processed too.
    if (input.messageId && (await this.db.operations_intake.count({ where: { ...own, message_id: input.messageId, deleted_at: undefined } }))) {
      return stop("duplicate_message", "dedup", "DUPLICATE_MESSAGE", both("This message was already processed.", "تمت معالجة هذه الرسالة من قبل."));
    }
    if (!input.conversationId) return null;
    const since = (seconds: number) => ({ gte: new Date(Date.now() - seconds * 1000) });
    const [most, window] = [s.rate_limit_max_replies, s.rate_limit_window_seconds];
    if (most > 0 && window > 0 && (await this.db.messages.count({ where: { ...own, conversation_id: input.conversationId, by_ai: true, created_at: since(window) } })) >= most) {
      return stop("rate_limited", "rate_limited", "RATE_LIMITED", both("Too many messages on this conversation. Please wait before sending another.", "عدد الرسائل تجاوز الحد المسموح. يرجى الانتظار."), window);
    }
    if ((await this.db.operations_intake.count({ where: { ...own, conversation_id: input.conversationId, created_at: since(s.anti_loop_window_seconds) } })) >= s.anti_loop_max_intakes) {
      return stop("anti_loop", "anti_loop", "ANTI_LOOP", both("Too many automated actions on this conversation; cooling down.", "عدد كبير من الإجراءات التلقائية على هذه المحادثة؛ يتم التهدئة."), s.anti_loop_window_seconds);
    }
    return null;
  }

  /** Null: it may happen by itself. */
  route(s: HubSettings, criticality: number, confidence: number, input: Pick<Incoming, "outbound" | "manualOverride">): PendingReason | null {
    if (input.outbound) return null;
    if (criticality >= criticalityLimit(s)) return "criticality";
    if (confidence < confidenceFloor(s)) return "low_confidence";
    return input.manualOverride ? "manual_override" : null;
  }

  /** Never throws: a full log must not stop the work. */
  async log(input: Pick<Incoming, "organizationId" | "correlationId" | "channel">, decision: "allowed" | "blocked", action: string, about: { code?: string; human?: string; intakeId?: string; engine?: string; payload?: Record<string, unknown> } = {}): Promise<string | null> {
    const payload = Object.fromEntries(Object.entries({ reason_human: about.human, intake_id: about.intakeId, channel: input.channel, ...about.payload }).filter(([, v]) => v !== null && v !== undefined));
    try {
      const row = await this.db.governance_logs.create({ data: { organization_id: input.organizationId, engine: about.engine, action, decision, reason_code: about.code, correlation_id: input.correlationId, payload: payload as Prisma.InputJsonObject } });
      return row.id;
    } catch (e) {
      this.logger.warn(`The log could not be written: ${(e as Error).message}`);
      return null;
    }
  }
}
