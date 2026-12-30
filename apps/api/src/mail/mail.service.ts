import { Injectable, Logger } from "@nestjs/common";
import { createTransport, Transporter } from "nodemailer";
import { safeSubject, systemLog } from "../common/system-log";
import { invitationHtml } from "./invite";
import { button, code, escapeHtml, layout, muted, paragraph, rawUrl } from "./templates";

const BRAND = "Kha Marketing";
export const appUrl = (path = ""): string => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "") + path;

export const mailReady = (): boolean => Boolean(process.env.SMTP_HOST);

export interface LetterExtras {
  text?: string;
  replyTo?: string;
  unsubscribe?: string;
  inReplyTo?: string;
  references?: string;
}

export const letter = (from: { name: string; address: string }, to: string, subject: string, html: string, { unsubscribe, ...rest }: LetterExtras) => ({
  from, to, subject: subject.replace(/[\r\n]+/g, " "), html, ...rest,
  ...(unsubscribe ? { headers: { "List-Unsubscribe": `<${unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
});

export const ticketHtml = (organization: string, number: number, body: string): string =>
  layout(escapeHtml(organization), [paragraph(escapeHtml(body).replace(/\n/g, "<br>")), muted(`Ticket #${number}`)], "light");
export const plainHtml = (organization: string, body: string): string => layout(escapeHtml(organization), [paragraph(escapeHtml(body).replace(/\n/g, "<br>"))], "light");

@Injectable()
export class MailService {
  private readonly log = new Logger("mail");
  private readonly transport: Transporter | null = process.env.SMTP_HOST
    ? createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        secure: Number(process.env.SMTP_PORT) === 465,
        ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } } : {}),
      })
    : null;

  async registrationCode(to: string, value: string, theme: "light" | "dark"): Promise<void> {
    await this.send(to, `${value} is your ${BRAND} verification code`, layout("Verify your email", [
      paragraph(`Use the code below to finish creating your ${BRAND} account.`, theme),
      code(value, theme),
      muted("This code expires in 10 minutes. If you didn't request it, you can safely ignore this email."),
    ], theme));
  }

  async passwordReset(to: string, name: string, url: string): Promise<void> {
    await this.send(to, `Reset your ${BRAND} password`, layout("Reset your password", [
      paragraph(`Hi ${escapeHtml(name)},`),
      paragraph(`You're receiving this email because we got a request to reset the password on your ${BRAND} account. Click the button below to set a new one.`),
      button("Reset password", url),
      muted("This link expires in 60 minutes. If you didn't request a reset, you can safely ignore this email."),
      rawUrl(url),
    ]));
  }

  async verifyEmail(to: string, url: string): Promise<void> {
    await this.send(to, `Verify your email — ${BRAND}`, layout("Confirm your email", [
      paragraph(`Click the button below to verify your email address and finish setting up your ${BRAND} account.`),
      button("Verify email", url),
      muted(`This link expires in 60 minutes. If you didn't create a ${BRAND} account, you can safely ignore this email.`),
      rawUrl(url),
    ]));
  }

  /** To the old address: the early warning when somebody else changed it. */
  async emailChanged(to: string, next: string): Promise<void> {
    await this.send(to, `Your ${BRAND} email was changed`, layout("Your email was changed", [
      paragraph(`The email address on your ${BRAND} account was changed from ${escapeHtml(to)} to ${escapeHtml(next)}.`),
      paragraph("If you made this change, no action is needed."),
      paragraph("If you did NOT make this change, your account may be compromised — reset your password immediately and contact support."),
    ]));
  }

  async passwordChanged(to: string): Promise<void> {
    await this.send(to, `Your ${BRAND} password was changed`, layout("Your password was changed", [
      paragraph(`The password of your ${BRAND} account was just changed, and your other devices were signed out.`),
      paragraph("If you did NOT make this change, reset your password immediately and contact support."),
      button("Reset password", appUrl("/forgot-password")),
    ]));
  }

  async welcome(to: string, name: string): Promise<void> {
    await this.send(to, `Welcome to ${BRAND} 🚀`, layout(`Welcome to ${BRAND}, ${escapeHtml(name)} 👋`, [
      paragraph(`We're glad you're here. ${BRAND} lets you plan, generate, and schedule posts across 10+ social networks — powered by AI agents.`),
      paragraph("Get started by connecting your first account:"),
      button("Connect an account", appUrl("/integrations")),
    ]));
  }

  async invitation(to: string, organization: string, inviter: string, role: string, token: string, expires: Date): Promise<void> {
    await this.send(to, `You've been invited to ${organization} on ${BRAND}`, invitationHtml(organization, inviter, role, appUrl(`/invitations/${token}`), expires));
  }

  async postPublished(to: string, account: string, content: string | null, releaseUrl: string | null): Promise<void> {
    await this.send(to, "✅ Your post was published", layout("✅ Your post is live", [
      paragraph(`Your post on <strong>${escapeHtml(account)}</strong> has been published successfully.`),
      ...(content ? [paragraph(escapeHtml(content.slice(0, 280)))] : []),
      ...(releaseUrl ? [button("View post", releaseUrl)] : []),
    ]));
  }

  async postFailed(to: string, account: string, postId: string, error: string): Promise<void> {
    await this.send(to, "⚠️ Post publishing failed", layout("⚠️ Your post couldn't be published", [
      paragraph(`We tried to publish your post to <strong>${escapeHtml(account)}</strong> but it failed.`),
      paragraph(escapeHtml(error.slice(0, 600))),
      paragraph("You can review and retry the post from your dashboard."),
      button("Open post", appUrl(`/posts/${postId}`)),
    ]));
  }

  /** False until SMTP is set up: nothing can be sent. */
  get ready(): boolean {
    return this.transport !== null;
  }

  /** An email of a workspace to its own customers, sent by the platform: its name, its answers address, and a way to stop. */
  async campaign(to: string, subject: string, html: string, { from, ...rest }: { from: string } & LetterExtras): Promise<void> {
    if (!this.transport) throw new Error("SMTP_HOST is not set.");
    const address = /<([^>]+)>/.exec(process.env.MAIL_FROM ?? "")?.[1] ?? process.env.MAIL_FROM ?? "";
    await this.transport.sendMail(letter({ name: from, address }, to, subject, html, rest));
  }

  /** A few plain lines to somebody of the workspace itself. */
  async note(to: string, subject: string, organization: string, body: string): Promise<void> {
    await this.send(to, subject, plainHtml(organization, body));
  }

  /** The platform's own bill for a plan. */
  async invoice(to: string, { number, amount, hosted, pdf }: { number: string | null; amount: string; hosted: string | null; pdf: string | null }, paid: boolean): Promise<void> {
    const safe = (url: string | null) => (url && /^https:\/\//.test(url) ? escapeHtml(url) : null);
    const [page, file] = [safe(hosted), safe(pdf)];
    if (!paid) {
      return this.send(to, `${BRAND} — payment failed`, layout("Payment could not be processed", [
        paragraph(`We could not charge your card for your ${BRAND} subscription${amount && ` (${escapeHtml(amount)})`}.`),
        paragraph("Please update your payment method to keep your workspace active."), ...(page ? [button("Update payment", page)] : []), muted("Need a hand? Just reply to this email."),
      ]));
    }
    await this.send(to, `${BRAND} invoice${number ? ` ${number}` : ""}`, layout("Thanks for your payment", [
      paragraph(`Your ${BRAND} invoice${number ? ` ${escapeHtml(number)}` : ""}${amount && ` for ${escapeHtml(amount)}`} has been paid.`),
      ...(page ? [button("View invoice", page)] : []), ...(file ? [paragraph(`<a href="${file}">Download a PDF copy</a>`)] : []), muted(`Thank you for using ${BRAND}.`),
    ]));
  }

  /** A notice about the account of a workspace: what happened, what follows from it, one button. */
  async notice(to: string, subject: string, heading: string, lines: string[], [label, path]: [string, string]): Promise<void> {
    await this.send(to, `${BRAND} — ${subject}`, layout(escapeHtml(heading), [...lines.map((l) => paragraph(escapeHtml(l))), button(label, appUrl(path))]));
  }

  /** Sends without making the caller wait; a failure is only logged. */
  later(work: Promise<void>): void {
    work.catch((e: Error) => this.log.error(`Email failed: ${e.message}`));
  }

  private async send(to: string, subject: string, html: string): Promise<void> {
    if (!this.transport) {
      // The subject can hold a sign-in code, so it is never logged.
      this.log.warn("SMTP_HOST is not set: an email was not sent.");
      return;
    }
    await this.transport.sendMail({ from: process.env.MAIL_FROM, to, subject, html });
    systemLog.write({ type: "mail_sent", summary: safeSubject(subject), meta: { to } });
  }
}
