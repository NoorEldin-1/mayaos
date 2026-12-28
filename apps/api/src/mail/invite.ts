import { button, escapeHtml, layout, muted, paragraph, rawUrl } from "./templates";

export const invitationHtml = (organization: string, inviter: string, role: string, url: string, expires: Date): string =>
  layout(`You're invited to join ${escapeHtml(organization)}`, [
    paragraph(`${escapeHtml(inviter)} has invited you to join <strong>${escapeHtml(organization)}</strong> on Kha Marketing as a <strong>${role}</strong>.`),
    button("Accept invitation", url),
    muted(`This invitation expires on ${expires.toISOString().slice(0, 16).replace("T", " ")} UTC. If you don't have a Kha Marketing account yet, you'll be prompted to create one with this email.`),
    rawUrl(url),
  ]);
