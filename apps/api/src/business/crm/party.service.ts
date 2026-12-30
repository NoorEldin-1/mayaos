import { Injectable } from "@nestjs/common";
import type { crm_contacts, Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { emailKey, phoneMatches, phoneTail } from "./contact-key";

type Reader = Pick<Db, "crm_contacts">;
export interface Person {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  zohoId?: string | null;
  /** Match by the exact name when there is no email and no phone. Two people can share a name, so only where a name is all there is. */
  nameFallback?: boolean;
}

/** Channels where the customer's id is a phone number. A Messenger id is digits too, and is not one. */
const PHONE_CHANNELS = ["whatsapp", "sms", "twilio_sms"];
const OLDEST = [{ created_at: "asc" as const }, { id: "asc" as const }];

/**
 * "Who is this?", asked in one place. It never changes or merges whoever it finds: a different phone on one
 * order is not an edit of the person's file.
 */
@Injectable()
export class PartyService {
  constructor(private readonly db: Db) {}

  /** Strongest evidence first: the id in Zoho, the email, the phone, then the name if asked. The oldest record wins. */
  async find(organizationId: string, person: Person, db: Reader = this.db): Promise<crm_contacts | null> {
    const first = (where: Prisma.crm_contactsWhereInput) => db.crm_contacts.findFirst({ where: { ...where, organization_id: organizationId }, orderBy: OLDEST });
    const zoho = person.zohoId?.trim();
    const byZoho = zoho ? await first({ zoho_id: zoho }) : null;
    if (byZoho) return byZoho;
    const email = emailKey(person.email);
    const byEmail = email ? await first({ email_normalized: email }) : null;
    if (byEmail) return byEmail;
    const tail = phoneTail(person.phone);
    if (tail) {
      const candidates = await db.crm_contacts.findMany({ where: { organization_id: organizationId, phone_tail: tail }, orderBy: OLDEST, take: 20 });
      const byPhone = candidates.find((c) => phoneMatches(c.phone_normalized, person.phone));
      if (byPhone) return byPhone;
    }
    const name = person.name?.trim();
    return person.nameFallback && !email && !tail && name ? first({ name }) : null;
  }

  /** Finds them, or adds them as a prospect. Null only when there is no name to add. */
  async resolveOrCreate(organizationId: string, person: Person, extra: Partial<Prisma.crm_contactsUncheckedCreateInput> = {}, within?: Prisma.TransactionClient): Promise<{ contact: crm_contacts; matched: boolean } | null> {
    const work = async (tx: Prisma.TransactionClient) => {
      // Two orders of a new customer at the same moment make one record.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`party:${organizationId}`}))`;
      const known = await this.find(organizationId, person, tx);
      if (known) return { contact: known, matched: true };
      const name = person.name?.trim();
      if (!name) return null;
      const contact = await tx.crm_contacts.create({
        data: { lead_status: null, ...extra, organization_id: organizationId, name: cut(name, 255), email: emailKey(person.email), phone: person.phone?.trim() || null, zoho_id: person.zohoId?.trim() || null },
      });
      return { contact, matched: false };
    };
    return within ? work(within) : this.db.$transaction(work);
  }

  /** Whoever is behind a conversation, sure enough to put an order or a ticket in their name. */
  async ofChannel(organizationId: string, contactId: string | null | undefined, channel: string, db: Reader = this.db): Promise<crm_contacts | null> {
    const id = contactId?.trim();
    // Written down by hand in the inbox: there is only a name.
    if (!id || id.startsWith("manual:")) return null;
    if (id.includes("@")) return this.find(organizationId, { email: id }, db);
    return PHONE_CHANNELS.includes(channel) ? this.find(organizationId, { phone: id }, db) : null;
  }
}
