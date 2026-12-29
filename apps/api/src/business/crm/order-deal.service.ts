import { Injectable, Logger } from "@nestjs/common";
import type { finance_invoices, orders, Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ActionRegistry } from "../actions/registry";
import { eventsOf, isClosed } from "./deal-rules";

/** Stage of the deal for each state of the order. The order is the truth; this only says it in the words of sales. */
const STAGE: Record<string, string> = { draft: "qualified", confirmed: "qualified", fulfilled: "won", cancelled: "lost" };

/**
 * One deal for each order, written here and nowhere else, so that the file of a customer shows everything they bought.
 * It is marked as coming from an order and has no chance of winning: see PIPELINE.
 */
@Injectable()
export class OrderDealService {
  private readonly log = new Logger("order-deal");

  constructor(private readonly db: Db, private readonly registry: ActionRegistry) {}

  /** Adds or refreshes the deal of an order. Never throws: a line in the CRM must not undo a sale. */
  async project(organizationId: string, orderId: string): Promise<void> {
    try {
      if (!(await this.registry.enabled(organizationId, "sales"))) return;
      await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
        const order = await tx.orders.findFirst({ where: { id: orderId, organization_id: organizationId } });
        if (order) await this.write(tx, order);
      });
    } catch (e) {
      this.log.error(`order ${orderId}: ${(e as Error).message}`);
    }
  }

  /** A payment moved: the deals that wait for it follow. */
  async paid(invoice: finance_invoices): Promise<void> {
    try {
      const own = { organization_id: invoice.organization_id };
      for (const order of await this.db.orders.findMany({ where: { ...own, invoice_id: invoice.id }, select: { id: true } })) await this.project(invoice.organization_id, order.id);
      if (invoice.deal_id) await this.db.crm_deals.updateMany({ where: { ...own, id: invoice.deal_id, origin: "manual" }, data: { payment_status: invoice.status === "paid" ? "paid" : "invoiced" } });
    } catch (e) {
      this.log.error(`invoice ${invoice.id}: ${(e as Error).message}`);
    }
  }

  /** Only a draft order can be deleted, and its deal goes with it. */
  async forget(order: { organization_id: string; deal_id: string | null }): Promise<void> {
    if (order.deal_id) await this.db.crm_deals.deleteMany({ where: { id: order.deal_id, organization_id: order.organization_id, origin: "order" } });
  }

  private async write(tx: Prisma.TransactionClient, order: orders): Promise<void> {
    const own = { organization_id: order.organization_id };
    const [deal, contact, invoice] = await Promise.all([
      order.deal_id ? tx.crm_deals.findFirst({ where: { ...own, id: order.deal_id } }) : null,
      order.contact_id ? tx.crm_contacts.findFirst({ where: { ...own, id: order.contact_id }, select: { lead_number: true } }) : null,
      order.invoice_id ? tx.finance_invoices.findFirst({ where: { ...own, id: order.invoice_id }, select: { status: true, paid_amount: true } }) : null,
    ]);
    const stage = STAGE[order.status] ?? "qualified";
    const payment_status = invoice?.status === "paid" ? "paid" : invoice && Number(invoice.paid_amount) > 0 ? "invoiced" : "open";
    const stamp = (action: string) => ({ at: new Date().toISOString(), action, order_number: order.number, order_status: order.status, stage, payment_status });
    const data = {
      contact_id: order.contact_id, source_lead_id: contact?.lead_number ? order.contact_id : null, origin: "order", title: titleOf(order), value: order.total, stage, probability: null, payment_status,
      closed_at: isClosed(stage) ? (deal?.stage === stage ? deal.closed_at : new Date()) : null,
    };
    if (deal) {
      const events = eventsOf(deal);
      const last = events.at(-1);
      // Written whole each time, so only a real change is added and the oldest go.
      const moved = last?.stage !== stage || last?.payment_status !== payment_status;
      await tx.crm_deals.update({ where: { id: deal.id }, data: { ...data, ...(moved ? { events: [...events, stamp("order_moved")].slice(-20) } : {}) } });
      return;
    }
    const made = await tx.crm_deals.create({ data: { ...own, ...data, events: [stamp("projected_from_order")] } });
    await tx.orders.update({ where: { id: order.id }, data: { deal_id: made.id } });
  }
}

/** The number first, because that is what somebody searches for; then the first line in words. */
function titleOf(order: orders): string {
  const lines = (order.items ?? []) as { name?: string }[];
  const first = lines[0]?.name;
  return cut(`#${order.number}${first ? ` — ${first}` : ""}${first && lines.length > 1 ? ` +${lines.length - 1}` : ""}`, 191);
}
