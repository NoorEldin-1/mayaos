import { Injectable } from "@nestjs/common";
import type { crm_contacts, Prisma, sales_proposals } from "@prisma/client";
import { z } from "zod";
import { aiError } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ChannelSender, type Outcome } from "../../messaging/sender.service";
import { refuse } from "../actions/registry";
import { BillingService } from "../billing.service";
import { RESOURCES, withinCredit } from "../resources";
import { type Actor, MAX_MONEY } from "../support";
import { eventsOf } from "./deal-rules";
import { LeadsService } from "./leads.service";
import { type Asker, SalesAiService } from "./sales-ai.service";

/** A price outside these waits for a manager. */
const LIMITS = [0, 999_999] as const;
const MOST_LINES = 50;
export interface Line {
  description: string;
  quantity: number;
  unit_price: number;
}

/** Lines the AI wrote, or a person changed: all of them right, or none is used. */
export function checked(lines: unknown[], needed = false): Line[] {
  if (lines.length > MOST_LINES || (needed && !lines.length)) throw refuse("invalid_line_items", needed && !lines.length ? "The proposal has no lines to invoice." : `A proposal takes at most ${MOST_LINES} lines.`);
  return lines.map((raw, item_index) => {
    const { description, quantity, unit_price } = (raw ?? {}) as Record<string, unknown>;
    const line = { description: cut(String(description ?? "").trim(), 500), quantity: Number(quantity ?? 0), unit_price: Number(unit_price ?? -1) };
    if (!line.description || !(line.quantity > 0) || !(line.unit_price >= 0) || line.quantity > 1e6 || line.unit_price > MAX_MONEY) throw refuse("invalid_line_items", `Line ${item_index + 1} needs a description, a quantity and a price.`, { item_index });
    return line;
  });
}

/** Offers the AI drafts, sent by email, turned into an invoice, or into a quote with a link the customer accepts. */
@Injectable()
export class ProposalsService {
  constructor(private readonly db: Db, private readonly ai: SalesAiService, private readonly sender: ChannelSender, private readonly billing: BillingService, private readonly leads: LeadsService) {}

  async one(organizationId: string, id: string): Promise<sales_proposals> {
    const proposal = await this.db.sales_proposals.findFirst({ where: { id, organization_id: organizationId } });
    if (!proposal) throw refuse("proposal_not_found", "Proposal not found.");
    return proposal;
  }
  private contact = (organizationId: string, id: string | null | undefined): Promise<crm_contacts | null> => (id ? this.db.crm_contacts.findFirst({ where: { id, organization_id: organizationId } }) : Promise.resolve(null));

  async generate(by: Asker, input: { customer_id?: string | null; customer_name?: string | null; deal_id?: string | null; proposal_id?: string | null; product?: string | null; needs?: string | null; budget?: string | number | null; context?: string | null }) {
    const own = { organization_id: by.organizationId };
    const deal = input.deal_id ? await this.db.crm_deals.findFirst({ where: { ...own, id: input.deal_id } }) : null;
    if (input.deal_id && !deal) throw refuse("deal_not_found", "Deal not found.");
    const before = input.proposal_id ? await this.one(by.organizationId, input.proposal_id) : null;
    const customer = await this.contact(by.organizationId, input.customer_id ?? deal?.contact_id ?? before?.contact_id);
    if (input.customer_id && !customer) throw refuse("NOT_FOUND", "Customer not found.");
    const customer_name = customer?.name ?? input.customer_name ?? before?.customer_name ?? null;
    const product = input.product ?? deal?.title ?? before?.title ?? "";
    const meta = this.ai.meta(by, "generate_proposal");
    const answer = await this.ai.json(
      by, meta, 'Draft a sales proposal. When no price is known, use 0 for it and never invent one. Return ONLY JSON: {"proposal_text":"...","price_suggestion":0,"line_items":[{"description":"","quantity":1,"unit_price":0}]}',
      `Customer: ${customer_name ?? ""} Product: ${product} Needs: ${input.needs ?? deal?.needs ?? ""} Budget: ${input.budget ?? (deal?.budget ? Number(deal.budget) : "")} Context: ${input.context ?? ""}`,
      z.object({ proposal_text: z.string().catch(""), price_suggestion: z.coerce.number().catch(0), line_items: z.array(z.unknown()).catch([]) }), { maxTokens: 2000 },
    );
    const lines = checked(answer?.line_items ?? []);
    const asked = answer?.price_suggestion ?? 0;
    const price = Math.min(MAX_MONEY, Math.max(-MAX_MONEY, asked));
    const requires_approval = asked < LIMITS[0] || asked > LIMITS[1];
    // What was typed for the AI is kept on the deal, so that opening it again starts from there.
    const [needs, notes] = [input.needs?.trim(), input.context?.trim()];
    if (deal && (needs || notes)) await this.db.crm_deals.update({ where: { id: deal.id }, data: { ...(needs ? { needs } : {}), ...(notes ? { notes } : {}) } });
    const grounding = { kb_used: false, customer_context_used: customer !== null };
    const result = { proposal_text: cut(answer?.proposal_text ?? "", 20_000), price_suggestion: price, line_items: lines, requires_approval, grounding, items_count: lines.length, ai_failure: !answer, ai_error: aiError(meta, !answer) };
    // Nothing was written, so there is no version to keep.
    if (!answer) return { id: null, proposal_id: null, version: before?.version ?? 0, ...result };
    const made = await this.db.sales_proposals.create({
      data: { ...own, version: (before?.version ?? 0) + 1, contact_id: customer?.id, deal_id: deal?.id ?? before?.deal_id, customer_name, title: cut(product || "Proposal", 255), proposal_text: result.proposal_text, price_suggestion: price, line_items: lines as unknown as Prisma.InputJsonArray, requires_approval, grounding, user_id: by.userId },
    });
    return { id: made.id, proposal_id: made.id, version: made.version, ...result };
  }

  /** Sends the text by email. It is called sent only when it really left. */
  async send(organizationId: string, id: string, input: { recipient_email?: string | null; approve: boolean; force: boolean; byPerson: boolean; userId: string | null }) {
    const proposal = await this.one(organizationId, id);
    if (proposal.requires_approval && !input.approve) throw refuse("requires_approval", "The price of this proposal is outside the limits. A manager approves it first.");
    const customer = await this.contact(organizationId, proposal.contact_id);
    const recipient = (input.recipient_email ?? customer?.email ?? "").trim();
    if (!z.email().safeParse(recipient).success) throw refuse("no_recipient", "Write the email address of the customer.");
    const body = `${customer ? `Hi ${customer.name},\n\n` : ""}${proposal.proposal_text}`;
    const outcome = await this.sender.send(organizationId, await this.sender.emailChannel(organizationId), recipient, { subject: "Your proposal", body }, { key: `proposal:${id}:send`, ignoreQuiet: input.force, byPerson: input.byPerson });
    const row = outcome.sent ? await this.db.sales_proposals.update({ where: { id }, data: { status: "sent", recipient, sent_at: new Date() } }) : proposal;
    if (outcome.sent && customer) await this.leads.log(organizationId, customer.id, input.userId, "proposal_sent", `Proposal v${proposal.version} sent to ${recipient}`);
    return { id, proposal_id: id, status: outcome.sent ? "sent" : outcome.reason === "send_error" ? "send_failed" : "send_blocked", delivered: outcome.sent, reason_code: outcome.reason, message: outcome.error, deferred: outcome.reason === "quiet_hours", proposal_status: row.status, recipient };
  }

  /** One message to a customer. The same `client_message_id` gives the first answer again and never sends twice. */
  async message(organizationId: string, input: { client_message_id: string; customer_id?: string | null; channel?: string | null; subject?: string | null; message: string; force: boolean; byPerson: boolean; userId: string | null; business: string }) {
    const own = { organization_id: organizationId };
    const customer = await this.contact(organizationId, input.customer_id);
    if (input.customer_id && !customer) throw refuse("NOT_FOUND", "Customer not found.");
    const key = { organization_id_client_message_id: { organization_id: organizationId, client_message_id: input.client_message_id } };
    const { count } = await this.db.sales_sends.createMany({ data: [{ ...own, client_message_id: input.client_message_id, contact_id: customer?.id }], skipDuplicates: true });
    if (!count) {
      const first = await this.db.sales_sends.findUniqueOrThrow({ where: key });
      const prior = first.contact_id ? await this.contact(organizationId, first.contact_id) : customer;
      return { sent_via: first.sent_via ?? "none", send_error: first.send_error, customer_name: prior?.name ?? null, customer_email: prior?.email ?? null, idempotent: true, deferred: false };
    }
    const channel = input.channel || customer?.preferred_channel || "email";
    const recipient = (channel === "email" ? customer?.email : channel === "whatsapp" || channel === "sms" ? customer?.phone : (customer?.email ?? customer?.phone)) ?? "";
    let outcome: Outcome;
    try {
      outcome = await this.sender.send(organizationId, channel === "email" ? await this.sender.emailChannel(organizationId) : channel, recipient, { subject: input.subject || input.business, body: input.message }, { key: `sales:msg:${input.client_message_id}`, ignoreQuiet: input.force, byPerson: input.byPerson });
    } catch (e) {
      // Nobody knows the outcome, so the next try is a new one.
      await this.db.sales_sends.delete({ where: key });
      throw e;
    }
    const sent_via = outcome.sent ? channel : "none";
    const send_error = outcome.sent ? null : { code: outcome.reason, message: outcome.error ?? outcome.reason, retryable: outcome.reason === "send_error" };
    await this.db.sales_sends.update({ where: key, data: { sent_via, ...(send_error ? { send_error } : {}) } });
    if (customer) {
      await this.db.crm_contacts.update({ where: { id: customer.id }, data: { interaction_count: { increment: 1 }, last_interaction: new Date() } });
      if (outcome.sent) await this.leads.log(organizationId, customer.id, input.userId, "message_sent", input.message);
    }
    return { sent_via, send_error, customer_name: customer?.name ?? null, customer_email: customer?.email ?? null, idempotent: false, deferred: outcome.reason === "quiet_hours" };
  }

  /** From an offer to a draft invoice, once. Two people pressing at the same time get the same one. */
  invoice(organizationId: string, id: string, input: { deal_id?: string | null; customer_id?: string | null; line_items?: unknown[] | null; force_new: boolean; admin: boolean; userId: string | null }) {
    const own = { organization_id: organizationId };
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_proposals WHERE id = ${id} AND organization_id = ${organizationId} FOR UPDATE`;
      const proposal = await tx.sales_proposals.findFirst({ where: { ...own, id } });
      if (!proposal) throw refuse("proposal_not_found", "Proposal not found.");
      const done = { status: "invoice_created", proposal_id: id };
      if (proposal.invoice_id) return { id: proposal.invoice_id, invoice_id: proposal.invoice_id, ...done, items_count: (proposal.line_items as unknown[]).length, idempotent: true };
      const dealId = input.deal_id ?? proposal.deal_id;
      if (dealId) await tx.$queryRaw`SELECT id FROM crm_deals WHERE id = ${dealId} FOR UPDATE`;
      const deal = dealId ? await tx.crm_deals.findFirst({ where: { ...own, id: dealId } }) : null;
      if (input.deal_id && !deal) throw refuse("deal_not_found", "Deal not found.");
      if (deal && ["invoiced", "paid"].includes(deal.payment_status) && !input.force_new) {
        const existing = await tx.finance_invoices.findFirst({ where: { ...own, deal_id: deal.id }, orderBy: { number: "desc" } });
        // The invoice was deleted while it was a draft: nothing stands in the way of a new one.
        if (existing || deal.payment_status === "paid") throw refuse("deal_already_invoiced", "This deal already has an invoice.", { existing_invoice_id: existing?.id ?? null });
      }
      if (input.force_new && !input.admin) throw refuse("permission_denied", "Only an admin can make a second invoice for a deal.");
      const lines = checked(input.line_items ?? (proposal.line_items as unknown[]), true);
      const contactId = input.customer_id ?? proposal.contact_id ?? deal?.contact_id;
      const customer = contactId ? await tx.crm_contacts.findFirst({ where: { ...own, id: contactId } }) : null;
      if (input.customer_id && !customer) throw refuse("NOT_FOUND", "Customer not found.");
      const invoice = await this.billing.createInvoice(tx, organizationId, { contact_id: customer?.id, customer_name: customer ? undefined : (proposal.customer_name ?? proposal.title), items: lines, notes: cut(`Proposal v${proposal.version}: ${proposal.title}`, 5000) }, { deal_id: deal?.id, source_proposal_id: id });
      if (customer && !input.force_new) await withinCredit(tx, organizationId, customer.id, Number(invoice.total), invoice.currency);
      await tx.sales_proposals.update({ where: { id }, data: { invoice_id: invoice.id } });
      if (deal) await tx.crm_deals.update({ where: { id: deal.id }, data: { payment_status: "invoiced", events: [...eventsOf(deal), { at: new Date().toISOString(), actor: input.userId, action: "convert_proposal_to_invoice", proposal_id: id, invoice_id: invoice.id }] } });
      return { id: invoice.id, invoice_id: invoice.id, ...done, items_count: lines.length, idempotent: false };
    });
  }

  /** The same lines as a quote, which has a link the customer accepts from their phone. */
  quote(organizationId: string, id: string): Promise<{ quote_id: string }> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_proposals WHERE id = ${id} AND organization_id = ${organizationId} FOR UPDATE`;
      const proposal = await tx.sales_proposals.findFirst({ where: { organization_id: organizationId, id } });
      if (!proposal) throw refuse("proposal_not_found", "Proposal not found.");
      if (proposal.quote_id) return { quote_id: proposal.quote_id };
      const items = checked(proposal.line_items as unknown[], true);
      const { schema, before } = RESOURCES.quotes;
      const values = await before!(tx, schema.parse({ title: proposal.title, contact_id: proposal.contact_id, deal_id: proposal.deal_id, customer_name: proposal.contact_id ? undefined : (proposal.customer_name ?? proposal.title), items, notes: cut(proposal.proposal_text, 5000) || undefined }), null, { org: { id: organizationId } } as Actor);
      const quote = await tx.sales_quotes.create({ data: { ...(values as Prisma.sales_quotesUncheckedCreateInput), organization_id: organizationId } });
      await tx.sales_proposals.update({ where: { id }, data: { quote_id: quote.id } });
      return { quote_id: quote.id };
    });
  }
}
