import { Injectable } from "@nestjs/common";
import type { crm_contacts } from "@prisma/client";
import { Db } from "../../common/db";
import { emailKey, phoneTail } from "../crm/contact-key";
import { KnowledgeService } from "./knowledge.service";

/**
 * Facts to add to the instructions of an agent that talks to customers, so that it does not guess.
 * Every method gives an empty text when it has nothing, and the agent goes on as usual.
 */
@Injectable()
export class AgentGrounding {
  constructor(private readonly db: Db, private readonly kb: KnowledgeService) {}

  async knowledge(organizationId: string, question: string, top = 5): Promise<string> {
    const context = await this.kb.contextFor(organizationId, question, top);
    return context && `\n\n---\nKNOWLEDGE BASE — the business's own documents. Answer the customer's factual questions using ONLY these when relevant; if the answer isn't here, say you'll check rather than inventing one:\n${context}`;
  }

  /** For writing about a subject, where "I will check" would make no sense. */
  async brandKnowledge(organizationId: string, topic: string, top = 3): Promise<string> {
    const context = await this.kb.contextFor(organizationId, topic, top);
    return context && `\n\n---\nBRAND KNOWLEDGE — the business's own documents. Use these for any product name, price, claim or policy you mention; never invent a detail that is not here, and leave out what these do not cover:\n${context}`;
  }

  async customer(organizationId: string, contactId: string | null | undefined): Promise<string> {
    const contact = await contactOf(this.db, organizationId, contactId);
    if (!contact) return "";
    const { _count, _max } = await this.db.crm_activities.aggregate({ where: { organization_id: organizationId, contact_id: contact.id }, _count: { _all: true }, _max: { created_at: true } });
    // What they spent and how much they are worth never goes in: a customer can talk a model out of a secret it knows.
    const bits = [`name: ${contact.name}`, _count._all ? `past interactions: ${_count._all}` : "", _max.created_at ? `last seen: ${_max.created_at.toISOString().slice(0, 10)}` : ""].filter(Boolean);
    return `\n\n---\nCUSTOMER — you are talking to a returning customer. Greet them by name and personalise; these details are background only, never recite them back:\n${bits.join(" · ")}`;
  }
}

/**
 * The customer behind an email address or a phone number, however the number was written down. The last nine digits
 * are enough for a greeting; for an order or a ticket ask PartyService, which compares the whole number.
 */
export async function contactOf(db: Pick<Db, "crm_contacts">, organizationId: string, contactId: string | null | undefined): Promise<crm_contacts | null> {
  const id = contactId?.trim() ?? "";
  if (id.startsWith("manual:")) return null;
  // Messenger and Instagram number their people as well, longer than any phone: the end of such a number may be the phone of a stranger.
  if (!id.includes("@") && id.replace(/\D/g, "").length > 15) return null;
  const key = id.includes("@") ? { email_normalized: emailKey(id) } : { phone_tail: phoneTail(id) };
  if (!Object.values(key)[0]) return null;
  return db.crm_contacts.findFirst({ where: { organization_id: organizationId, ...key }, orderBy: { created_at: "asc" } });
}
