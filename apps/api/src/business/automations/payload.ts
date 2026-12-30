import type { Db } from "../../common/db";
import type { EventData, Trigger } from "../events";
import { DAY, isoDay, todayAt } from "../support";

/** What a drawing can take from an event: the fields it promises, read from the record itself, beside those the event already carries. */
export async function flowPayload(db: Db, organizationId: string, trigger: Trigger, data: EventData): Promise<EventData> {
  const own = (id: unknown) => ({ id: String(id), organization_id: organizationId });
  const [subject] = trigger.split(".");
  const more = async (): Promise<EventData> => {
    if ((trigger === "lead.created" || trigger === "customer.converted") && data.contact_id) {
      const c = await db.crm_contacts.findFirst({ where: own(data.contact_id) });
      return c ? { id: c.id, name: c.name, email: c.email, phone: c.phone, lead_number: c.lead_number === null ? null : `LEAD-${String(c.lead_number).padStart(6, "0")}`, source: c.source, status: c.lead_status ?? c.status, total_spend: Number(c.total_spend) } : {};
    }
    if (subject === "deal" && data.deal_id) {
      const d = await db.crm_deals.findFirst({ where: own(data.deal_id) });
      const contact = d?.contact_id ? await db.crm_contacts.findFirst({ where: own(d.contact_id), select: { name: true } }) : null;
      return d ? { id: d.id, title: d.title, amount: Number(d.value), stage: d.stage, customer: contact?.name ?? null } : {};
    }
    if (subject === "order" && data.order_id) {
      const o = await db.orders.findFirst({ where: own(data.order_id) });
      return o ? { id: o.id, order_number: o.order_number, total: Number(o.total), currency: o.currency, customer: o.customer_name } : {};
    }
    if (subject === "invoice" && data.invoice_id) {
      const i = await db.finance_invoices.findFirst({ where: own(data.invoice_id) });
      const late = i ? Math.max(0, Math.round((Date.parse(isoDay(await todayAt(db, organizationId))) - i.due_on.getTime()) / DAY)) : 0;
      return i ? { id: i.id, invoice_number: String(i.number), total: Number(i.total), amount: Number(i.total), currency: i.currency, customer: i.customer_name, days_overdue: late } : {};
    }
    if (subject === "ticket" && data.ticket_id) {
      const t = await db.support_tickets.findFirst({ where: own(data.ticket_id) });
      return t ? { id: t.id, ticket_number: String(t.number), summary: t.summary ?? t.subject, category: t.category, priority: t.priority, status: t.status, customer_name: t.contact_name } : {};
    }
    if (subject === "message" || subject === "conversation") return { content: data.text ?? null, contact_name: data.name ?? null, ...(subject === "conversation" ? { id: data.conversation_id } : {}) };
    return {};
  };
  return { ...data, ...(await more()) };
}
