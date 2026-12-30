import { Injectable, Logger } from "@nestjs/common";
import type { conversations, crm_contacts, Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ActionRegistry, refuse } from "../actions/registry";
import { Events } from "../events";
import { CHANCE } from "./deal-rules";
import { emailKey, phoneMatches } from "./contact-key";
import { CustomersService, leadCode } from "./customers.service";
import { DECIDED } from "./lifecycle.service";
import { PartyService } from "./party.service";

export const LEAD_STATUSES = ["new", "contacted", "qualified", "proposal_sent", "negotiation", "won", "converted", "lost"] as const;
type Tx = Prisma.TransactionClient;
export interface NewLead {
  name: string;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  source?: string | null;
  industry?: string | null;
  notes?: string | null;
}
/** What the caller knows; the rest comes from the person or the conversation. */
export type LeadHints = Partial<Omit<NewLead, "name">> & { name?: string | null; channel?: string | null; /** The source names a kind of lead and not one request, so it finds nobody. */ oneEach?: boolean };
const isOpen = (c: { lead_status: string | null }): boolean => c.lead_status !== null && !DECIDED.includes(c.lead_status);

/** People who may buy. A lead is a contact with a lead status, so nobody is written twice when they become a customer. */
@Injectable()
export class LeadsService {
  private readonly logger = new Logger("leads");

  constructor(private readonly db: Db, private readonly party: PartyService, private readonly registry: ActionRegistry, private readonly events: Events, private readonly customers: CustomersService) {}

  async one(organizationId: string, id: string): Promise<crm_contacts> {
    const lead = await this.db.crm_contacts.findFirst({ where: { id, organization_id: organizationId, lead_status: { not: null } } });
    if (!lead) throw refuse("NOT_FOUND", "Lead not found.");
    return lead;
  }

  /** One line in the history of a person. */
  async log(organizationId: string, contactId: string, userId: string | null, kind: string, content: string, db: Pick<Tx, "crm_activities"> = this.db): Promise<string> {
    return (await db.crm_activities.create({ data: { organization_id: organizationId, contact_id: contactId, user_id: userId, kind, content: cut(content, 5000) } })).id;
  }

  /** A new lead, or the file of somebody who is already here opened again as a lead. */
  async create(organizationId: string, userId: string | null, input: NewLead): Promise<{ lead: crm_contacts; matched: boolean }> {
    const { lead, matched, opened } = await this.db.$transaction(async (tx) => {
      const { name, email, phone, ...about } = input;
      const { contact, matched } = (await this.party.resolveOrCreate(organizationId, { name, email, phone }, { ...pruned(about), source: about.source || "manual", lead_status: "new", score: 0 }, tx))!;
      if (!matched) return { lead: contact, matched, opened: true };
      const opened = !isOpen(contact);
      const lead = await this.open(tx, contact, { ...about, notes: null });
      // Their file is not changed by what a form says: a different phone is written down for a person to judge.
      const more = [about.notes, phone && !phoneMatches(contact.phone, phone) && phone !== contact.phone ? phone : null, email && emailKey(email) !== contact.email_normalized ? email : null].filter(Boolean).join("\n");
      if (more) await this.log(organizationId, lead.id, userId, "note", more, tx);
      return { lead, matched, opened };
    });
    if (opened) {
      await this.log(organizationId, lead.id, userId, "created", `Lead ${leadCode(lead.lead_number)} created`);
      await this.tell(lead);
    }
    return { lead, matched };
  }

  tell(lead: crm_contacts): Promise<void> {
    return this.events.emit(lead.organization_id, "lead.created", { contact_id: lead.id, conversation_id: lead.conversation_id, name: lead.name, text: lead.notes, email: lead.email, phone: lead.phone });
  }

  /**
   * "Is there a lead for this person yet?", for messages, orders and automations. One for a conversation, then one for
   * a person, then one for a source. Never throws, and null is a normal answer: a workspace without sales still takes orders.
   */
  async ensure(organizationId: string, party: crm_contacts | null, conversation: conversations | null, hints: LeadHints = {}): Promise<{ lead: crm_contacts; made: boolean } | null> {
    try {
      if (!(await this.registry.enabled(organizationId, "sales"))) return null;
      return await this.db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`party:${organizationId}`}))`;
        const own = { organization_id: organizationId };
        const order = [{ created_at: "asc" as const }, { id: "asc" as const }];
        const byConversation = conversation && (await tx.crm_contacts.findFirst({ where: { ...own, OR: [{ conversation_id: conversation.id }, { merged_conversations: { array_contains: [conversation.id] } }] }, orderBy: order }));
        const bySource = !conversation && !party && hints.source && !hints.oneEach ? await tx.crm_contacts.findFirst({ where: { ...own, source: hints.source, lead_status: { not: null } }, orderBy: order }) : null;
        // Of the conversation we have the address or the number, and a Messenger id is neither.
        const known = byConversation ?? party ?? bySource ?? (conversation && (await this.party.ofChannel(organizationId, conversation.contact_id, conversation.channel, tx)));
        if (known) {
          const lead = await this.open(tx, known, hints, false, known.conversation_id ? undefined : conversation?.id);
          return { lead, made: known.lead_status === null };
        }
        const contact = conversation?.contact_id ?? "";
        const email = hints.email ?? (contact.includes("@") ? contact : null);
        const phone = hints.phone ?? (contact && ["whatsapp", "sms", "twilio_sms"].includes(conversation!.channel) ? contact : null);
        const name = hints.name?.trim() || conversation?.contact_name?.trim() || `Lead from ${hints.channel ?? conversation?.channel ?? "inbound"}`;
        const { contact: lead, matched } = (await this.party.resolveOrCreate(organizationId, { name, email, phone }, {
          ...pruned({ company: hints.company, industry: hints.industry, notes: hints.notes && cut(hints.notes, 5000) }), source: hints.source || conversation?.channel || "manual", conversation_id: conversation?.id, lead_status: "new", score: 0,
        }, tx))!;
        return matched ? { lead: await this.open(tx, lead, hints, false, lead.conversation_id ? undefined : conversation?.id), made: lead.lead_status === null } : { lead, made: true };
      });
    } catch (e) {
      this.logger.error(`ensure ${organizationId}: ${(e as Error).message}`);
      return null;
    }
  }

  /** Makes a lead of somebody known, and fills only what was empty in their file. `again`: also when the last lead was decided. */
  private open(tx: Tx, c: crm_contacts, about: Pick<LeadHints, "company" | "industry" | "notes">, again = true, conversationId?: string): Promise<crm_contacts> {
    const status = c.lead_status === null || (again && !isOpen(c)) ? "new" : undefined;
    return tx.crm_contacts.update({
      where: { id: c.id },
      data: { ...pruned({ company: c.company ? null : about.company, industry: c.industry ? null : about.industry, notes: c.notes ? null : about.notes && cut(about.notes, 5000) }), ...(status ? { lead_status: status } : {}), ...(conversationId ? { conversation_id: conversationId } : {}) },
    });
  }

  /** Opens a deal for the lead, once. Asked again, it answers with the same deal. */
  async convert(organizationId: string, userId: string | null, id: string, input: { product?: string | null; value?: number | null }) {
    await this.one(organizationId, id);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm_contacts WHERE id = ${id} FOR UPDATE`;
      const lead = await tx.crm_contacts.findUniqueOrThrow({ where: { id } });
      const before = await tx.crm_deals.findFirst({ where: { organization_id: organizationId, source_lead_id: id, origin: "manual", ...(lead.lead_status === "converted" ? {} : { stage: { notIn: ["won", "lost"] } }) }, orderBy: { created_at: "desc" } });
      const lead_number = leadCode(lead.lead_number);
      if (before) return { id: before.id, deal_id: before.id, customer_id: before.contact_id, lead_number, idempotent: true };
      const title = cut(input.product?.trim() || (lead.company ? `${lead.company} — ${lead.name}` : lead.name), 255);
      const deal = await tx.crm_deals.create({
        data: {
          organization_id: organizationId, contact_id: id, source_lead_id: id, title, value: input.value ?? 0, stage: "qualified", probability: CHANCE.qualified, notes: lead.notes, owner_id: userId,
          events: [{ at: new Date().toISOString(), action: "converted_from_lead", lead_number, lead_id: id }],
        },
      });
      await tx.crm_contacts.update({ where: { id }, data: { lead_status: "converted" } });
      await this.log(organizationId, id, userId, "converted", `Converted to deal (${title})`, tx);
      return { id: deal.id, deal_id: deal.id, customer_id: id, lead_number, idempotent: false };
    });
  }

  /** What happened, what was written, and what the AI drafted. */
  async detail(organizationId: string, id: string) {
    const lead = await this.one(organizationId, id);
    const mine = { where: { organization_id: organizationId, contact_id: id }, orderBy: [{ created_at: "desc" as const }, { id: "desc" as const }], take: 200 };
    const [rows, outreach] = await Promise.all([this.db.crm_activities.findMany(mine), this.db.crm_outreach.findMany(mine)]);
    const users = await this.db.users.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.user_id ?? []))] }, deleted_at: undefined }, select: { id: true, name: true } });
    const by = (userId: string | null) => users.find((u) => u.id === userId)?.name ?? "System";
    return {
      lead_id: lead.id,
      lead: { id: lead.id, lead_number: leadCode(lead.lead_number), name: lead.name, company: lead.company, email: lead.email, phone: lead.phone, industry: lead.industry, source: lead.source, status: lead.lead_status, notes: lead.notes, score: lead.score, classification: lead.classification, reasoning: lead.last_reasoning, scored_at: lead.last_scored_at, conversation_id: lead.conversation_id, created_at: lead.created_at },
      activities: rows.filter((r) => r.kind !== "note").map((r) => ({ id: r.id, type: r.kind, description: r.content, user: by(r.user_id), at: r.created_at })),
      notes: rows.filter((r) => r.kind === "note").map((r) => ({ id: r.id, content: r.content, author: by(r.user_id), at: r.created_at })),
      outreach: outreach.map((o) => ({ id: o.id, channel: o.channel, type: o.type, subject: o.subject, body: o.body, at: o.created_at })),
    };
  }

  async note(organizationId: string, id: string) {
    const note = await this.db.crm_activities.findFirst({ where: { id, organization_id: organizationId, kind: "note", contact_id: { not: null } } });
    if (!note) throw refuse("NOT_FOUND", "Note not found.");
    return note;
  }

  /** Somebody who bought, or has a file in another section, stops being a lead. Anybody else goes. */
  async remove(organizationId: string, id: string): Promise<void> {
    const lead = await this.one(organizationId, id);
    const mine = { where: { organization_id: organizationId, contact_id: id } };
    const used = lead.lifecycle === "customer" || (await Promise.all([this.db.orders.count(mine), this.db.finance_invoices.count(mine), this.db.crm_deals.count(mine), this.db.sales_quotes.count(mine), this.db.support_tickets.count(mine), this.db.appointments.count(mine), this.db.calls.count(mine)])).some(Boolean);
    if (used) await this.db.crm_contacts.update({ where: { id }, data: { lead_status: null } });
    else await this.customers.erase(organizationId, id);
  }
}

/** Without the fields nobody filled, so that they never empty what is there. */
const pruned = <T extends object>(values: T): { [K in keyof T]?: NonNullable<T[K]> } => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined && v !== "")) as { [K in keyof T]?: NonNullable<T[K]> };
