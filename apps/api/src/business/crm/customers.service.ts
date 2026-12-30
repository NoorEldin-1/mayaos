import { Injectable } from "@nestjs/common";
import type { crm_contacts, Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { cut, literal } from "../../common/http";
import { refuse } from "../actions/registry";
import { RESOURCES, unlink } from "../resources";
import { phoneKey } from "./contact-key";
import { LifecycleService } from "./lifecycle.service";

export const LIFECYCLES = ["prospect", "customer"] as const;
type Table = { updateMany(a: object): Promise<{ count: number }> };
/** What the record that stays takes from the other when it has none of its own. */
const FILLED = [
  "company", "conversation_id", "follow_up_on", "campaign_id", "preferred_channel", "timezone", "customer_tier", "credit_limit", "zoho_id", "industry", "lead_number", "lead_status",
  "score", "classification", "last_score", "last_classification", "last_reasoning", "last_scored_at",
] as const;
const earliest = (a: Date | null, b: Date | null): Date | null => (a && b ? (a < b ? a : b) : (a ?? b));
export const leadCode = (n: number | null): string | null => (n ? `LEAD-${String(n).padStart(6, "0")}` : null);

/** The customers of a workspace. There is no erasing here: two files of one person are merged. */
@Injectable()
export class CustomersService {
  constructor(private readonly db: Db, private readonly lifecycle: LifecycleService) {}

  /** What a person looks like to a screen or an agent. Amounts are for admins, as in Finance. */
  row(c: crm_contacts, money: boolean) {
    return {
      id: c.id, name: c.name, company: c.company, email: c.email, phone: c.phone, lifecycle: c.lifecycle, became_customer_at: c.became_customer_at, total_spend: money ? Number(c.total_spend) : null,
      tier: c.customer_tier, preferred_channel: c.preferred_channel, created_at: c.created_at,
    };
  }

  matching(organizationId: string, q: string | null | undefined): Prisma.crm_contactsWhereInput {
    const term = cut((q ?? "").trim(), 100);
    if (!term) return { organization_id: organizationId };
    const like = { contains: literal(term), mode: "insensitive" as const };
    const digits = phoneKey(term);
    return { organization_id: organizationId, OR: [{ name: like }, { email: like }, { phone: like }, { company: like }, ...(digits && digits.length > 3 ? [{ phone_normalized: { contains: digits } }] : [])] };
  }

  async list(organizationId: string, input: { q?: string | null; lifecycle?: string | null; page: number; per_page: number }, money: boolean) {
    const where = { ...this.matching(organizationId, input.q), ...(input.lifecycle ? { lifecycle: input.lifecycle } : {}) };
    const own = { organization_id: organizationId };
    const [rows, total, all, customers, sum] = await Promise.all([
      this.db.crm_contacts.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (input.page - 1) * input.per_page, take: input.per_page }),
      this.db.crm_contacts.count({ where }),
      this.db.crm_contacts.count({ where: own }),
      this.db.crm_contacts.count({ where: { ...own, lifecycle: "customer" } }),
      money ? this.db.crm_contacts.aggregate({ where: own, _sum: { total_spend: true } }) : null,
    ]);
    return {
      items: rows.map((c) => this.row(c, money)), total, page: input.page, per_page: input.per_page,
      kpis: { total: all, customers, prospects: all - customers, lifetime_value: sum ? Number(sum._sum.total_spend ?? 0) : null },
    };
  }

  async one(organizationId: string, id: string): Promise<crm_contacts> {
    const contact = await this.db.crm_contacts.findFirst({ where: { id, organization_id: organizationId } });
    if (!contact) throw refuse("NOT_FOUND", "Customer not found.");
    return contact;
  }

  /** Every conversation of this person: the first, and those of the records merged into it. */
  conversations(contact: crm_contacts) {
    const ids = [contact.conversation_id, ...((contact.merged_conversations ?? []) as string[])].filter((x): x is string => Boolean(x));
    return ids.length ? this.db.conversations.findMany({ where: { id: { in: ids }, organization_id: contact.organization_id }, orderBy: { last_message_at: { sort: "desc", nulls: "last" } }, take: 50, select: { id: true, channel: true, contact_name: true, last_message_at: true, last_message_preview: true } }) : Promise.resolve([]);
  }

  /** One person with everything that names them, the latest fifty of each. */
  async detail(organizationId: string, id: string, money: boolean) {
    const contact = await this.one(organizationId, id);
    const latest = { where: { organization_id: organizationId, contact_id: id }, orderBy: { created_at: "desc" as const }, take: 50 };
    const [orders, deals, quotes, invoices, tickets, conversations] = await Promise.all([
      this.db.orders.findMany({ ...latest, select: { id: true, order_number: true, status: true, payment_status: true, total: true, currency: true, created_at: true } }),
      this.db.crm_deals.findMany({ ...latest, select: { id: true, title: true, stage: true, value: true, created_at: true } }),
      this.db.sales_quotes.findMany({ ...latest, select: { id: true, number: true, title: true, status: true, total: true, currency: true } }),
      money ? this.db.finance_invoices.findMany({ ...latest, select: { id: true, number: true, status: true, total: true, paid_amount: true, currency: true } }) : null,
      this.db.support_tickets.findMany({ ...latest, select: { id: true, number: true, subject: true, status: true, priority: true, created_at: true } }),
      this.conversations(contact),
    ]);
    const leads = contact.lead_status ? [{ id: contact.id, lead_number: leadCode(contact.lead_number), name: contact.name, status: contact.lead_status, source: contact.source }] : [];
    return { customer: this.row(contact, money), leads, orders, deals, quotes, invoices, tickets, conversations };
  }

  /** Removes a file nothing else needs, with what was written in it. */
  async erase(organizationId: string, id: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await unlink(tx, RESOURCES.contacts.links!, organizationId, id);
      await tx.crm_contacts.deleteMany({ where: { id, organization_id: organizationId } });
    });
  }

  /** Moves everything of one record to another, fills what was empty, and only then removes the first. */
  async merge(organizationId: string, id: string, from: string): Promise<{ contact: crm_contacts; moved: Record<string, number> }> {
    if (from === id) throw refuse("VALIDATION", "Choose two different contacts.");
    const own = { organization_id: organizationId };
    const moved: Record<string, number> = {};
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm_contacts WHERE id = ANY(${[id, from].sort()}) ORDER BY id FOR UPDATE`;
      const [keep, gone] = await Promise.all([id, from].map((x) => tx.crm_contacts.findFirst({ where: { ...own, id: x } })));
      if (!keep || !gone) throw refuse("NOT_FOUND", "Customer not found.");
      for (const [table, field] of RESOURCES.contacts.links!) {
        const { count } = await (tx as unknown as Record<string, Table>)[table].updateMany({ where: { ...own, [field]: from }, data: { [field]: id } });
        moved[table] = (moved[table] ?? 0) + count;
      }
      const conversations = [...((keep.merged_conversations ?? []) as string[]), ...((gone.merged_conversations ?? []) as string[]), ...(gone.conversation_id ? [gone.conversation_id] : [])].filter((c) => c !== (keep.conversation_id ?? gone.conversation_id));
      const filled = Object.fromEntries(FILLED.map((k) => [k, keep[k] ?? gone[k]])) as unknown as Pick<crm_contacts, (typeof FILLED)[number]>;
      await tx.crm_contacts.delete({ where: { id: from } });
      await tx.crm_contacts.update({
        where: { id },
        data: {
          ...filled, email: keep.email || gone.email, phone: keep.phone || gone.phone, credit_balance: keep.credit_balance.add(gone.credit_balance), interaction_count: keep.interaction_count + gone.interaction_count,
          last_interaction: keep.last_interaction && gone.last_interaction && keep.last_interaction > gone.last_interaction ? keep.last_interaction : (gone.last_interaction ?? keep.last_interaction),
          lifecycle: [keep.lifecycle, gone.lifecycle].includes("customer") ? "customer" : keep.lifecycle, became_customer_at: earliest(keep.became_customer_at, gone.became_customer_at),
          notes: cut([keep.notes, gone.notes].filter(Boolean).join("\n\n"), 5000) || null, merged_conversations: conversations as Prisma.InputJsonArray,
        },
      });
    });
    await this.lifecycle.recount(organizationId, id);
    return { contact: await this.one(organizationId, id), moved };
  }
}
