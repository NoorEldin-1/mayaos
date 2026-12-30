import { Injectable, Logger } from "@nestjs/common";
import type { conversations } from "@prisma/client";
import { settingsOf } from "../business/support";
import { sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { Cache } from "../common/redis";
import { IntegrationsService } from "../integrations/integrations.service";
import { Registry } from "../integrations/registry";
import { plainHtml } from "../mail/mail.service";
import { WorkspaceMail } from "../mail/workspace-mail.service";
import { PlatformService } from "../platform/platform.service";
import { type Driver, failed, settingsOfCard, withLinks } from "./drivers/driver";
import { gmail, outlook } from "./drivers/mailbox";
import { sendgrid, sms, telegram, voice, x } from "./drivers/services";
import { explain, providerReason, type Refusal, scrub } from "./failures";
import { EMAIL, hasAddress, hasCard, isMessaging, type Outgoing, type SendResult } from "./messaging";

const HOUR = 3600;
const DAY = 86_400;

export interface SendOptions {
  /** An answer to somebody who wrote to us: the night and the limits for unasked messages do not apply. */
  reply?: boolean;
  ignoreQuiet?: boolean;
  ignoreThrottle?: boolean;
  /** A person of the team pressed send, so a trial system lets it through. */
  byPerson?: boolean;
  /** The same key is sent once in a day. */
  key?: string;
  conversation?: Pick<conversations, "id" | "integration_id" | "window_expires_at"> | null;
  messageId?: string;
}
export interface Outcome {
  sent: boolean;
  id: string | null;
  recipient: string | null;
  reason: Refusal | null;
  error: string | null;
}

/** Empty means the usual value; 0 counts. */
const setting = (name: string, usual: number): number => (process.env[name]?.trim() ? Number(process.env[name]) : usual);

function hourAt(timeZone: string): number {
  const read = (zone: string) => Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: zone }).format(new Date()));
  try {
    return read(timeZone);
  } catch {
    return read("UTC");
  }
}

/** The one door for every message to a customer. Each section sends through here, so nothing can pass by the rules. */
@Injectable()
export class ChannelSender {
  private readonly log = new Logger("sender");
  /** Which connected account a channel needs, and who delivers. */
  private readonly channels: Record<string, { card?: string; optional?: boolean; receivesOnly?: boolean; window?: boolean; driver: Driver }>;

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly store: IntegrationsService, private readonly registry: Registry, private readonly mail: WorkspaceMail, private readonly platform: PlatformService) {
    const meta: Driver = async ({ card, to, message }) => {
      // Without its token Meta would refuse it anyway.
      if (card && !card.access_token) return failed("The connection has expired. Reconnect the account to send again.");
      const provider = card && this.registry.get(card.identifier);
      return provider && isMessaging(provider) ? provider.sendMessage(card, { contact_id: to }, message) : failed("This channel cannot send messages.");
    };
    this.channels = {
      whatsapp: { card: "whatsapp", window: true, driver: meta }, messenger: { card: "messenger", window: true, driver: meta }, instagram: { card: "instagram_dm", window: true, driver: meta },
      telegram: { card: "telegram", driver: telegram }, sms: { card: "twilio_sms", driver: sms }, voice: { card: "twilio_voice", driver: voice },
      email: { driver: (d) => this.email(d) }, gmail: { card: "gmail", driver: gmail(store) }, outlook: { card: "outlook", driver: outlook(store) }, sendgrid: { card: "sendgrid", optional: true, driver: sendgrid },
      x: { card: "x_dm", receivesOnly: true, driver: x }, tiktok: { card: "tiktok", receivesOnly: true, driver: async () => failed("This channel cannot send messages.") },
    };
  }

  async enabled(): Promise<boolean> {
    return process.env.SEND_ENABLED !== "false" && (await this.platform.settings()).send_enabled;
  }

  async emailReady(organizationId: string): Promise<boolean> {
    return (await this.mail.ready(organizationId)) || (await this.emailChannel(organizationId)) !== "email";
  }

  /** What the business connected itself goes before the server of the platform: its mailbox, its mail server, then its SendGrid. */
  async emailChannel(organizationId: string): Promise<"gmail" | "outlook" | "sendgrid" | "email"> {
    // "gmail" < "outlook" < "sendgrid" is also the order that we want.
    const card = await this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier: { in: ["gmail", "outlook", "sendgrid"] }, disabled: false }, orderBy: { identifier: "asc" }, select: { identifier: true } });
    const found = card?.identifier as "gmail" | "outlook" | "sendgrid" | undefined;
    return found && !(found === "sendgrid" && (await this.mail.own(organizationId))) ? found : "email";
  }

  /** The order of the checks is fixed. A refusal is an answer, never an exception. */
  async send(organizationId: string, channel: string, recipient: string, message: Outgoing, options: SendOptions = {}): Promise<Outcome> {
    // Somebody who was only written down by hand has no address.
    const to = hasAddress(recipient) ? recipient.trim() : "";
    const blocked = async (reason: Refusal): Promise<Outcome> => {
      await this.record({ organization_id: organizationId, channel, recipient: to, status: "blocked", reason, message_id: options.messageId });
      return refused(reason, explain(reason, null, channel));
    };
    // Not recorded: it stops everything, and would only fill the log.
    if (!(await this.enabled())) return refused("send_disabled", explain("send_disabled"));
    if (!to && !message.comment_id) return blocked("no_recipient");
    if (!message.body?.trim() && !message.html && !message.attachments?.length && !message.template) return blocked("empty_reply");

    const allowed = (process.env.SEND_ALLOWLIST ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);
    if (allowed.length && !options.byPerson && !allowed.includes(to.toLowerCase())) return blocked("not_in_allowlist");
    if (!options.reply && !options.ignoreQuiet && (await this.isNight(organizationId))) return blocked("quiet_hours");

    const counted = !options.reply && !options.ignoreThrottle;
    const now = new Date().toISOString();
    const who = `send:${organizationId}:${sha256(to.toLowerCase()).slice(0, 32)}`;
    const limits: [key: string, seconds: number, most: number][] = [[`${who}:${now.slice(0, 13)}`, HOUR, setting("SEND_THROTTLE_PER_HOUR", 3)], [`${who}:${now.slice(0, 10)}`, DAY, setting("SEND_THROTTLE_PER_DAY", 5)]];
    if (counted) for (const [key, , most] of limits) if ((await this.cache.hits(key)) >= most) return blocked("throttled");

    // Taken before sending, so two workers cannot send it both; given back when nothing went out.
    const key = options.key && `send-once:${organizationId}:${sha256(options.key)}`;
    if (key && !(await this.cache.add(key, 1, DAY))) return blocked("duplicate");
    const outcome = await this.pass(organizationId, channel, to, message, options, counted ? limits : [], blocked);
    if (key && !outcome.sent) await this.cache.forget(key);
    return outcome;
  }

  private async pass(organizationId: string, channel: string, to: string, message: Outgoing, options: SendOptions, limits: [string, number, number][], blocked: (reason: Refusal) => Promise<Outcome>): Promise<Outcome> {
    const how = this.channels[channel];
    if (!how) return blocked("not_connected");
    const row = how.card
      ? await this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier: how.card, disabled: false, ...(options.conversation && hasCard(options.conversation.integration_id) ? { id: options.conversation.integration_id } : {}) }, orderBy: { created_at: "asc" } })
      : null;
    if (how.receivesOnly && settingsOfCard(row).inbound_only !== false) return blocked("inbound_only");
    if (how.window && options.conversation && !(channel === "whatsapp" && message.template) && !(channel === "instagram" && message.comment_id)) {
      const ends = options.conversation.window_expires_at;
      if (!ends || ends <= new Date()) return blocked("outside_24h_window");
    }
    if (how.card && !row && !how.optional) return blocked("not_connected");
    if (channel === "email" && !(await this.mail.ready(organizationId))) return blocked("not_connected");
    for (const [key, seconds, most] of limits) if ((await this.cache.hit(key, seconds)) > most) return blocked("throttled");

    const started = Date.now();
    const result = await how.driver({ organizationId, card: row && this.store.open(row), to, message }).catch((e: Error): SendResult => {
      this.log.warn(`${channel}: ${scrub(e.message)}`);
      return failed("The channel did not answer. Please try again.");
    });
    const detail = result.error === null ? null : providerReason(channel, result.code, result.error);
    await this.record({
      organization_id: organizationId, channel, recipient: to, status: result.error === null ? "sent" : "failed", reason: result.error === null ? null : "send_error", error_code: result.code, detail: result.error && scrub(result.error),
      provider_message_id: result.id, message_id: options.messageId, duration_ms: Date.now() - started,
    });
    return result.error === null ? { sent: true, id: result.id, recipient: result.recipient ?? null, reason: null, error: null } : refused("send_error", explain("send_error", detail));
  }

  private async isNight(organizationId: string): Promise<boolean> {
    const [from, until] = [setting("SEND_QUIET_START", 21), setting("SEND_QUIET_END", 9)];
    const hour = hourAt((await settingsOf(this.db, organizationId)).timezone);
    return from <= until ? hour >= from && hour < until : hour >= from || hour < until;
  }

  private async email({ organizationId, to, message }: Parameters<Driver>[0]): Promise<SendResult> {
    const { name } = await this.db.organizations.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } });
    const text = withLinks(message);
    try {
      const id = await this.mail.send(organizationId, to, message.subject?.trim() || `Message from ${name}`, message.html ?? plainHtml(name, text), {
        from: message.from_name ?? name, text, replyTo: message.reply_to, unsubscribe: message.unsubscribe, inReplyTo: message.in_reply_to, references: message.references,
      });
      return { id, error: null };
    } catch (e) {
      return failed((e as Error).message);
    }
  }

  /** A full log must never stop a message. */
  private async record(data: { organization_id: string; channel: string; recipient: string; status: string; reason: string | null; error_code?: string | null; detail?: string | null; provider_message_id?: string | null; message_id?: string; duration_ms?: number }): Promise<void> {
    await this.db.send_log.create({ data }).catch((e: Error) => this.log.warn(`The send log could not be written: ${e.message}`));
  }

  /** The subject and the ids of the customer's last email, so the answer joins the same thread. */
  async threading(conversation: Pick<conversations, "id" | "channel">): Promise<Partial<Outgoing>> {
    if (!EMAIL.includes(conversation.channel)) return {};
    const latest = (direction: string) => this.db.messages.findFirst({ where: { conversation_id: conversation.id, direction }, orderBy: [{ created_at: "desc" }, { id: "desc" }], select: { meta: true } });
    const last = (await latest("in")) ?? (await latest("out"));
    const { subject, message_id, references, thread_id } = (last?.meta ?? {}) as Record<string, string | undefined>;
    return {
      ...(subject?.trim() ? { subject: /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}` } : {}),
      ...(message_id ? { in_reply_to: message_id, references: `${references ?? ""} ${message_id}`.trim() } : {}), ...(thread_id ? { thread_id } : {}),
    };
  }
}

const refused = (reason: Refusal, error: string): Outcome => ({ sent: false, id: null, recipient: null, reason, error });
