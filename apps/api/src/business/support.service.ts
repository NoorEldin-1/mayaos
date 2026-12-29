import { Injectable } from "@nestjs/common";
import type { organizations, support_tickets } from "@prisma/client";
import { Db } from "../common/db";
import { cut } from "../common/http";
import { Events } from "./events";
import { nextNumber, slaFrom } from "./resources";
import { settingsOf } from "./support";

export interface NewTicket {
  subject: string;
  body?: string | null;
  priority?: string;
  channel: string;
  contact_name?: string | null;
  contact_email?: string | null;
  contact_id?: string | null;
  conversation_id?: string | null;
}

/** Tickets are opened by the team, customers, calls and automations. */
@Injectable()
export class SupportService {
  constructor(private readonly db: Db, private readonly events: Events) {}

  async open(org: Pick<organizations, "id">, { body, ...data }: NewTicket, userId: string | null, options: { quiet?: boolean } = {}): Promise<support_tickets> {
    const { sla_hours } = await settingsOf(this.db, org.id);
    const ticket = await this.db.$transaction(async (tx) => {
      const row = await tx.support_tickets.create({
        data: { ...data, subject: cut(data.subject, 255), organization_id: org.id, number: await nextNumber(tx, "support_tickets", org.id), due_at: slaFrom(data.priority, sla_hours) },
      });
      if (body) await tx.support_messages.create({ data: { organization_id: org.id, ticket_id: row.id, author: "customer", body } });
      return row;
    });
    await this.events.record(org.id, userId, "created", "tickets", ticket.id, `#${ticket.number} ${ticket.subject}`);
    // An automation that opens tickets must not start itself again.
    if (!options.quiet) await this.events.emit(org.id, "ticket.created", { ticket_id: ticket.id, conversation_id: ticket.conversation_id, contact_id: ticket.contact_id, name: ticket.contact_name, title: ticket.subject, text: `${ticket.subject}\n${body ?? ""}` });
    return ticket;
  }

  /** What the team wrote down for customers, short enough for a prompt. */
  async knowledge(organizationId: string): Promise<{ title: string; body: string }[]> {
    const rows = await this.db.support_articles.findMany({ where: { organization_id: organizationId, published: true }, orderBy: { views: "desc" }, take: 30, select: { title: true, body: true } });
    let room = 12_000;
    return rows.filter((a) => (room -= a.title.length + a.body.length) > 0);
  }
}
