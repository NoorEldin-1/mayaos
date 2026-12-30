import { Injectable, Logger } from "@nestjs/common";
import type { business_settings, email_campaigns, organizations, Prisma } from "@prisma/client";
import { refuse } from "../business/actions/registry";
import { Events } from "../business/events";
import { settingsOf } from "../business/support";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, cut } from "../common/http";
import { Licenses } from "../licensing/licenses.service";
import { appUrl } from "../mail/mail.service";
import { escapeHtml } from "../mail/templates";
import { ChannelSender } from "../messaging/sender.service";

/** Sent in each minute, so the mail server is never flooded. */
const A_MINUTE = 60;
const MOST = 20_000;
const LINK = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)،؛])/g;

export interface Audience {
  status?: string[] | null;
  source?: string[] | null;
  campaign_id?: string | null;
  segment?: Segment | null;
  /** One customer, or one address that is nobody's. */
  customer_id?: string | null;
  to_email?: string | null;
  to_name?: string | null;
}
export const SEGMENTS = ["all", "active", "new", "vip"] as const;
export type Segment = (typeof SEGMENTS)[number];
const TIERS = ["vip", "gold", "platinum"];
/** The customers of the business, not everybody who ever asked something. */
const segmentOf = (segment: Segment): Prisma.crm_contactsWhereInput => {
  const lately = new Date(Date.now() - 30 * 86_400_000);
  return { lifecycle: "customer", ...(segment === "active" ? { last_interaction: { gte: lately } } : segment === "new" ? { created_at: { gte: lately } } : segment === "vip" ? { customer_tier: { in: TIERS, mode: "insensitive" as const } } : {}) };
};
type Content = Pick<email_campaigns, "subject" | "preview" | "body" | "language">;

/** Addresses in the text, in order: a click names one by its place, so nobody can use the link to go elsewhere. */
export const linksOf = (body: string): string[] => [...body.matchAll(LINK)].map((m) => m[2] ?? m[3]);

const named = (text: string, name: string | null): string => text.replace(/\{\{\s*name\s*\}\}/g, () => name?.split(/\s+/)[0] ?? "").replace(/ +([,،!.])/g, "$1");

/** Plain writing becomes an email: paragraphs, links, and [words](address) alone on a line as a button. */
export function emailHtml({ subject, preview, body, language }: Content, to: { name: string | null; token: string }, from: { name: string; address: string }): string {
  let n = 0;
  const go = () => escapeHtml(appUrl(`/e/${to.token}/${n++}`));
  // Names are filled in after the links are found: a name that holds an address must not become one.
  const plain = (text: string) => escapeHtml(named(text, to.name));
  const inline = (text: string) => {
    let out = "";
    let at = 0;
    for (const m of text.matchAll(LINK)) {
      out += plain(text.slice(at, m.index)) + `<a href="${go()}" style="color:#111111;text-decoration:underline;">${m[1] ? plain(m[1]) : escapeHtml(m[3])}</a>`;
      at = m.index + m[0].length;
    }
    return out + plain(text.slice(at));
  };
  const parts = body.split(/\n{2,}/).map((block) => {
    const button = /^\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)$/.exec(block.trim());
    if (button) return `<p style="margin:24px 0;"><a href="${go()}" style="background:#111111;color:#ffffff;padding:13px 26px;border-radius:8px;text-decoration:none;display:inline-block;font-weight:600;font-size:14px;">${plain(button[1])}</a></p>`;
    return `<p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#2b2b31;">${block.split("\n").map(inline).join("<br>")}</p>`;
  });
  const ar = language === "ar";
  const stop = appUrl(`/unsubscribe/${to.token}`);
  return `<!DOCTYPE html><html lang="${language}" dir="${ar ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${plain(subject)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">${plain(preview ?? "")}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:32px 12px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;border:1px solid #e6e6ea;border-radius:12px;max-width:600px;width:100%;"><tr><td style="padding:32px;text-align:${ar ? "right" : "left"};">
<div style="font-size:16px;font-weight:700;color:#111111;margin-bottom:24px;">${escapeHtml(from.name)}</div>
${parts.join("\n")}
<div style="margin-top:32px;padding-top:20px;border-top:1px solid #e6e6ea;color:#6b6b76;font-size:12px;line-height:1.6;">${escapeHtml([from.name, from.address].filter(Boolean).join(" · "))}<br><a href="${escapeHtml(stop)}" style="color:#6b6b76;">${ar ? "إلغاء الاشتراك في هذه الرسائل" : "Unsubscribe from these emails"}</a></div>
</td></tr></table></td></tr></table></body></html>`;
}

@Injectable()
export class EmailCampaigns {
  private readonly log = new Logger("email-campaigns");

  constructor(private readonly db: Db, private readonly sender: ChannelSender, private readonly events: Events, private readonly licenses: Licenses) {}

  /** Who would get it, each address once, without those who asked to stop. */
  async recipients(organizationId: string, audience: Audience) {
    const direct = audience.to_email?.trim().toLowerCase();
    if (direct) {
      const stopped = await this.db.email_optouts.count({ where: { organization_id: organizationId, email: direct } });
      return { people: stopped ? [] : [{ id: null as string | null, name: audience.to_name?.trim() ?? "", email: direct }], left: { no_email: 0, stopped, repeated: 0 } };
    }
    const where: Prisma.crm_contactsWhereInput = {
      organization_id: organizationId,
      ...(audience.segment ? segmentOf(audience.segment) : {}), ...(audience.customer_id ? { id: audience.customer_id } : {}),
      ...(audience.status?.length ? { status: { in: audience.status } } : {}), ...(audience.source?.length ? { source: { in: audience.source } } : {}), ...(audience.campaign_id ? { campaign_id: audience.campaign_id } : {}),
    };
    const [contacts, optouts] = await Promise.all([
      this.db.crm_contacts.findMany({ where, orderBy: { created_at: "asc" }, take: MOST, select: { id: true, name: true, email: true } }),
      this.db.email_optouts.findMany({ where: { organization_id: organizationId }, select: { email: true } }),
    ]);
    const stopped = new Set(optouts.map((o) => o.email));
    const seen = new Set<string>();
    const left = { no_email: 0, stopped: 0, repeated: 0 };
    const people: { id: string | null; name: string; email: string }[] = [];
    for (const c of contacts) {
      const email = c.email?.trim().toLowerCase();
      if (!email) left.no_email++;
      else if (stopped.has(email)) left.stopped++;
      else if (seen.has(email)) left.repeated++;
      else {
        seen.add(email);
        people.push({ id: c.id, name: c.name, email });
      }
    }
    return { people, left };
  }

  /** How many would get it in each group of customers. */
  async segments(organizationId: string): Promise<Record<Segment, number>> {
    const counts = await Promise.all(SEGMENTS.map(async (segment) => [segment, (await this.recipients(organizationId, { segment })).people.length] as const));
    return Object.fromEntries(counts) as Record<Segment, number>;
  }

  /** Written and sent in one go: to a group of customers, to one of them, or to one address. */
  async broadcast(organizationId: string, userId: string | null, input: { subject: string; body: string; audience: Audience }) {
    await this.require(organizationId);
    const { people } = await this.recipients(organizationId, input.audience);
    if (!people.length) throw refuse("NO_RECIPIENTS", "Nobody in this audience can receive an email.");
    const language = /[\u0600-\u06ff]/.test(input.body) ? "ar" : "en";
    // An email that speaks to nobody by name reads like one for everybody.
    const greeting = /\{\{\s*name\s*\}\}/.test(input.body) ? "" : people.length === 1 && !people[0].name ? "" : language === "ar" ? "مرحبًا {{name}}،\n\n" : "Hi {{name}},\n\n";
    const email = await this.db.email_campaigns.create({
      data: { organization_id: organizationId, user_id: userId, name: cut(input.subject, 255), subject: cut(input.subject, 255), body: cut(greeting + input.body, 20_000), language, audience: Object.fromEntries(Object.entries(input.audience).filter(([, v]) => v)) as Prisma.InputJsonObject },
    });
    await this.start(email, null);
    await this.events.later("email-tick", {});
    return { status: "ok", email_id: email.id, recipients: people.length, segment: input.audience.segment ?? null };
  }

  async test(org: organizations, email: email_campaigns, to: { name: string; email: string }): Promise<void> {
    await this.require(org.id);
    const from = this.letterhead(org, await settingsOf(this.db, org.id));
    const outcome = await this.sender.send(
      org.id, "email", to.email, { subject: `[Test] ${named(email.subject, to.name)}`, body: named(email.body, to.name), html: emailHtml(email, { name: to.name, token: "test" }, from), from_name: from.name }, { reply: true, byPerson: true },
    );
    if (!outcome.sent) throw new ApiError(502, outcome.error!);
  }

  /** Fixes the list of people now and starts, or waits for the chosen time. */
  async start(email: email_campaigns, at: Date | null): Promise<email_campaigns> {
    await this.require(email.organization_id);
    if (!["draft", "scheduled"].includes(email.status)) throw new ApiError(422, "This email was already sent.");
    if (!(await this.recipients(email.organization_id, (email.audience ?? {}) as Audience)).people.length) throw new ApiError(422, "Nobody in this audience can receive an email.");
    return this.db.email_campaigns.update({ where: { id: email.id }, data: { status: "scheduled", scheduled_at: at ?? new Date(), error: null } });
  }

  /** Every minute: starts what is due and sends the next part of what has started. */
  async tick(): Promise<void> {
    const due = await this.db.email_campaigns.findMany({ where: { status: "scheduled", scheduled_at: { lte: new Date() } }, take: 50 });
    for (const email of due) await this.begin(email).catch((e: Error) => this.log.error(`${email.id}: ${e.message}`));
    const sending = await this.db.email_campaigns.findMany({ where: { status: "sending" }, take: 50 });
    for (const email of sending) await this.next(email).catch((e: Error) => this.log.error(`${email.id}: ${e.message}`));
  }

  private async begin(email: email_campaigns): Promise<void> {
    const { people } = await this.recipients(email.organization_id, (email.audience ?? {}) as Audience);
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.email_campaigns.updateMany({ where: { id: email.id, status: "scheduled" }, data: { status: "sending", started_at: new Date() } });
      if (!count) return;
      await tx.email_sends.createMany({ data: people.map((p) => ({ organization_id: email.organization_id, email_id: email.id, contact_id: p.id, name: p.name, email: p.email, token: randomString(32) })), skipDuplicates: true });
    });
  }

  private async next(email: email_campaigns): Promise<void> {
    const org = await this.db.organizations.findFirst({ where: { id: email.organization_id } });
    if (!org || !(await this.licenses.working(org.id)) || !(await this.sender.enabled()) || !(await this.sender.emailReady(org.id))) return;
    const from = this.letterhead(org, await settingsOf(this.db, org.id));
    const author = email.user_id ? await this.db.users.findFirst({ where: { id: email.user_id } }) : null;
    const batch = await this.db.email_sends.findMany({ where: { email_id: email.id, status: "pending" }, orderBy: { id: "asc" }, take: A_MINUTE });
    for (const send of batch) {
      // Taking the row first means a second worker can never write to the same person.
      const { count } = await this.db.email_sends.updateMany({ where: { id: send.id, status: "pending" }, data: { status: "sending" } });
      if (!count) continue;
      if (await this.db.email_optouts.count({ where: { organization_id: org.id, email: send.email } })) {
        await this.db.email_sends.update({ where: { id: send.id }, data: { status: "skipped" } });
        continue;
      }
      // A person chose the time, so the night does not hold it back; the limit for each customer still does.
      const outcome = await this.sender.send(
        org.id, "email", send.email,
        { subject: named(email.subject, send.name), body: named(email.body, send.name), html: emailHtml(email, send, from), from_name: from.name, reply_to: author?.email, unsubscribe: appUrl(`/api/public/email/${send.token}/one-click`) },
        { ignoreQuiet: true, key: `campaign:${send.id}` },
      );
      await this.db.email_sends.update({ where: { id: send.id }, data: outcome.sent ? { status: "sent", sent_at: new Date() } : { status: "failed", error: cut(outcome.error!, 500) } });
      // Someone pressed stop.
      if (!(await this.db.email_campaigns.count({ where: { id: email.id, status: "sending" } }))) return;
    }
    if (await this.db.email_sends.count({ where: { email_id: email.id, status: "pending" } })) return;
    const failed = await this.db.email_sends.count({ where: { email_id: email.id, status: "failed" } });
    const { count } = await this.db.email_campaigns.updateMany({ where: { id: email.id, status: "sending" }, data: { status: "sent", finished_at: new Date() } });
    if (count) await this.events.tellAdmins(email.organization_id, "email_sent", failed ? `The email "${email.name}" was sent; ${failed} could not be delivered` : `The email "${email.name}" was sent`, "/marketing#email");
  }

  private async require(organizationId: string): Promise<void> {
    if (!(await this.sender.emailReady(organizationId))) throw refuse("MISSING_EXTERNAL_CREDS", "Sending email is not set up yet. Add your mail server in Settings. Your draft is saved and ready.");
  }

  private letterhead(org: organizations, settings: business_settings) {
    const info = (settings.business_info ?? {}) as { street?: string; city?: string };
    return { name: org.name, address: [info.street, info.city].filter(Boolean).join(", ") };
  }
}
