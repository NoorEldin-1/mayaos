import { Injectable } from "@nestjs/common";
import { hmac, safeEqual } from "../../common/crypto";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { appUrl } from "../../mail/mail.service";
import { ChannelSender, type Outcome } from "../../messaging/sender.service";
import { refuse } from "../actions/registry";
import { Events } from "../events";
import { addDays, DAY, isoDay, settingsOf, todayAt } from "../support";
import { leftOf, stateOf } from "./state";

const DAYS_BETWEEN = 3;
export const TONES = ["gentle", "firm", "urgent"] as const;
export type Tone = (typeof TONES)[number];
export const CHANNELS = ["email", "gmail", "outlook", "sendgrid", "whatsapp", "sms"] as const;
const BY_PHONE = ["whatsapp", "sms"];
/** Only these carry a file; the others get its address in the text. */
const WITH_FILE = ["whatsapp"];

const linkDays = (): number => Math.max(1, Number(process.env.FINANCE_PDF_LINK_DAYS) || 30);
const markOf = (id: string, until: string): string => hmac(`invoice-pdf:${id}:${until}`);
/** The customer has no account here, so the address itself proves that we gave it to them, and only for a while. */
export function pdfLink(id: string): string {
  const until = String(Date.now() + linkDays() * DAY);
  return appUrl(`/api/public/invoice/${id}/pdf?until=${until}&mark=${markOf(id, until)}`);
}
export const goodLink = (id: string, until: unknown, mark: unknown): boolean => typeof until === "string" && typeof mark === "string" && /^\d{13}$/.test(until) && Number(until) > Date.now() && safeEqual(mark, markOf(id, until));

const LEAD: Record<Tone, [string, string]> = {
  gentle: ["A friendly reminder about your invoice.", "تذكير ودي بخصوص فاتورتكم."], firm: ["A reminder that your invoice is overdue.", "نذكركم بأن موعد سداد فاتورتكم قد مضى."], urgent: ["URGENT: your invoice is significantly overdue.", "عاجل: تأخر سداد فاتورتكم كثيرًا."],
};

export interface Sent { channel: string; sent: boolean; reason_code: string | null; message: string | null }

/** Brings an invoice to its customer, and reminds them of it. */
@Injectable()
export class InvoiceDelivery {
  constructor(private readonly db: Db, private readonly sender: ChannelSender, private readonly events: Events) {}

  /** From a draft to a bill that can be paid. It is announced once, whoever asks and however often. */
  async issue(organization_id: string, id: string): Promise<boolean> {
    const { count } = await this.db.finance_invoices.updateMany({ where: { id, organization_id, status: "draft" }, data: { status: "sent", sent_at: new Date(), send_failed_at: null } });
    if (!count) return false;
    const i = await this.db.finance_invoices.findUniqueOrThrow({ where: { id } });
    await this.events.emit(organization_id, "invoice.sent", { invoice_id: i.id, contact_id: i.contact_id, name: i.customer_name, title: `#${i.number}`, amount: Number(i.total) });
    return true;
  }

  /** What makes itself is always issued. It goes to the customer by itself only where that was switched on. */
  async auto(organization_id: string, id: string): Promise<{ issued: boolean; delivered: boolean }> {
    if (!(await settingsOf(this.db, organization_id)).finance_auto_send) return { issued: await this.issue(organization_id, id), delivered: false };
    const { issued, delivered } = await this.send(organization_id, id, { byPerson: false });
    return { issued, delivered };
  }

  async send(organization_id: string, id: string, options: { channels?: readonly string[] | null; byPerson: boolean }) {
    const { invoice, contact } = await this.find(organization_id, id);
    if (invoice.status === "void") throw refuse("invalid_invoice_status", "A cancelled invoice cannot be sent.", { invoice_status: "cancelled" });
    const pdf_url = pdfLink(id);
    const file = `invoice-${invoice.number}.pdf`;
    const [total, due] = [money(invoice.total, invoice.currency), isoDay(invoice.due_on)];
    // Who paid already gets a receipt, and is not asked for the money again.
    const paid = invoice.status === "paid";
    const arabic = await this.arabic(organization_id);
    const left = money(leftOf(invoice), invoice.currency);
    const body = arabic
      ? `${contact ? `مرحبًا ${contact.name}،` : "مرحبًا،"}\n\nمرفق فاتورتكم رقم ${invoice.number}.\n\n${paid ? `مدفوعة بالكامل: ${total}` : `المبلغ المستحق: ${left}\nتاريخ الاستحقاق: ${due}`}\n\nشكرًا لتعاملكم معنا.`
      : `${contact ? `Hi ${contact.name},` : "Hello,"}\n\nPlease find your invoice ${invoice.number} below.\n\n${paid ? `Paid in full: ${total}` : `Amount due: ${left}\nDue date: ${due}`}\n\nThank you for your business.`;
    const results = await this.each(organization_id, contact, options.channels, (channel) => ({
      message: { subject: arabic ? `فاتورة رقم ${invoice.number}` : `Invoice ${invoice.number}`, body: WITH_FILE.includes(channel) ? body : `${body}\n\n${file}: ${pdf_url}`, ...(WITH_FILE.includes(channel) ? { attachments: [{ url: pdf_url, kind: "document" }] } : {}) },
      options: { key: `invoice:${id}:send:${channel}`, ignoreQuiet: true, byPerson: options.byPerson },
    }));
    const delivered = results.some((r) => r.sent);
    const broke = results.some((r) => r.reason_code === "send_error");
    // A rule that held the message back is not a failure of the invoice: it is still final and can be paid.
    if (invoice.status === "draft" && !delivered && broke) await this.db.finance_invoices.updateMany({ where: { id, status: "draft" }, data: { send_failed_at: new Date() } });
    else await this.issue(organization_id, id);
    const now = await this.db.finance_invoices.findUniqueOrThrow({ where: { id } });
    return {
      id, name: `#${invoice.number}`, status: delivered ? "sent" : broke ? "send_failed" : "send_blocked", issued: now.status === "sent", delivered, invoice_status: stateOf(now), channels: results.map((r) => r.channel), sent_via: results.filter((r) => r.sent).map((r) => r.channel), results,
      email_sent_to: contact?.email ?? null, pdf_url,
    };
  }

  /** At most once in three days, unless a person insists. A customer who disputes the bill is left alone until that is settled. */
  async remind(organization_id: string, id: string, options: { channels?: readonly string[] | null; tone?: Tone | null; force?: boolean | null; byPerson: boolean; userId?: string | null }) {
    const { invoice, contact } = await this.find(organization_id, id);
    if (invoice.status !== "sent" || !leftOf(invoice)) throw refuse("invalid_invoice_status", "Only an invoice that still has something to pay can be reminded of.", { invoice_status: stateOf(invoice) });
    const row = await this.db.collection_cases.findUnique({ where: { invoice_id: id } });
    if (row?.case_status === "disputed") return { id, status: "deferred", deferred_reason: "disputed", next_eligible_at: null };
    const last = options.force ? null : await this.db.collection_logs.findFirst({ where: { invoice_id: id, action: "reminder_sent", created_at: { gte: addDays(new Date(), -DAYS_BETWEEN) } }, orderBy: { created_at: "desc" } });
    if (last) return { id, status: "deferred", deferred_reason: "cadence", next_eligible_at: addDays(last.created_at, DAYS_BETWEEN) };
    const risk = row?.risk_score ?? 0;
    const tone = options.tone ?? (risk < 40 ? "gentle" : risk <= 70 ? "firm" : "urgent");
    const arabic = await this.arabic(organization_id);
    const [left, due] = [money(leftOf(invoice), invoice.currency), isoDay(invoice.due_on)];
    const body = arabic ? `${LEAD[tone][1]} فاتورة رقم ${invoice.number}، المتبقي ${left}، تاريخ الاستحقاق ${due}.` : `${LEAD[tone][0]} Invoice ${invoice.number}, balance ${left}, due ${due}.`;
    const day = isoDay(await todayAt(this.db, organization_id));
    const results = await this.each(organization_id, contact, options.channels, (channel) => ({
      message: { subject: arabic ? `تذكير بالفاتورة رقم ${invoice.number}` : `Reminder: invoice ${invoice.number}`, body: `${body}\n\n${pdfLink(id)}` }, options: { key: `reminder:${id}:${day}:${channel}`, byPerson: options.byPerson },
    }));
    const sent_via = results.filter((r) => r.sent).map((r) => r.channel);
    // Held for the night is not a try: the morning takes care of it.
    if (!sent_via.length && results.some((r) => r.reason_code === "quiet_hours")) return { id, status: "deferred", deferred_reason: "quiet_hours", next_eligible_at: null, results };
    const log = await this.db.collection_logs.create({ data: { organization_id, case_id: row?.id, invoice_id: id, action: "reminder_sent", user_id: options.userId, idempotency_key: `${row?.id ?? id}:${day}`, tone, message_preview: cut(body, 150), selected_channel: sent_via[0] ?? null, risk_score: risk } });
    if (row) await this.db.collection_cases.updateMany({ where: { id: row.id, case_status: { in: ["pending", "follow_up", "overdue", "reminder_sent"] } }, data: { case_status: "reminder_sent" } });
    return { id, name: `#${invoice.number}`, status: sent_via.length ? "reminder_sent" : "all_channels_failed", sent_via, tone_used: tone, risk_score: risk, collection_log_id: log.id, results };
  }

  private async find(organization_id: string, id: string) {
    const invoice = await this.db.finance_invoices.findFirst({ where: { id, organization_id } });
    if (!invoice) throw refuse("invoice_not_found", "Invoice not found.");
    return { invoice, contact: invoice.contact_id ? await this.db.crm_contacts.findFirst({ where: { id: invoice.contact_id, organization_id }, select: { name: true, email: true, phone: true } }) : null };
  }

  private async each(organization_id: string, contact: { email: string | null; phone: string | null } | null, asked: readonly string[] | null | undefined, make: (channel: string) => { message: Parameters<ChannelSender["send"]>[3]; options: Parameters<ChannelSender["send"]>[4] }): Promise<Sent[]> {
    const results: Sent[] = [];
    for (const wanted of new Set(asked?.length ? asked : ["email", "whatsapp"])) {
      const channel = wanted === "email" ? await this.sender.emailChannel(organization_id) : wanted;
      const { message, options } = make(channel);
      const r: Outcome = await this.sender.send(organization_id, channel, (BY_PHONE.includes(channel) ? contact?.phone : contact?.email) ?? "", message, options);
      results.push({ channel, sent: r.sent, reason_code: r.reason, message: r.error });
    }
    return results;
  }

  private async arabic(organizationId: string): Promise<boolean> {
    return (await settingsOf(this.db, organizationId)).language === "ar";
  }
}

export const money = (value: unknown, currency: string): string => `${Number(value).toFixed(2)} ${currency}`;
