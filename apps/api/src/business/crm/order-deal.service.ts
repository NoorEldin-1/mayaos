import { Injectable, Logger } from "@nestjs/common";
import type { finance_invoices, orders, Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ActionRegistry } from "../actions/registry";
import { eventsOf, isClosed } from "./deal-rules";

/** Stage of the deal for each state of the order. The order is the truth; this only says it in the words of sales. */
const STAGE: Record<string, string> = { shipped: "proposal", delivered: "won", completed: "won", cancelled: "lost" };
const PAYMENT: Record<string, string> = { partial: "invoiced", paid: "paid" };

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

  private async write(tx: Prisma.TransactionClient, order: orders): Promise<void> {
    const own = { organization_id: order.organization_id };
    const [deal, contact, lines] = await Promise.all([
      order.deal_id ? tx.crm_deals.findFirst({ where: { ...own, id: order.deal_id } }) : null,
      order.contact_id ? tx.crm_contacts.findFirst({ where: { ...own, id: order.contact_id }, select: { lead_number: true } }) : null,
      tx.order_lines.findMany({ where: { order_id: order.id }, orderBy: [{ sort_order: "asc" }, { id: "asc" }], select: { name: true } }),
    ]);
    const stage = STAGE[order.status] ?? "qualified";
    const payment_status = PAYMENT[order.payment_status] ?? "open";
    const stamp = (action: string) => ({ at: new Date().toISOString(), action, order_number: order.order_number, order_status: order.status, stage, payment_status });
    const data = {
      contact_id: order.contact_id, source_lead_id: contact?.lead_number ? order.contact_id : null, origin: "order", title: titleOf(order, lines), value: order.total, stage, probability: null, payment_status,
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
function titleOf(order: orders, lines: { name: string }[]): string {
  const first = lines[0]?.name;
  return cut(`${order.order_number}${first ? ` — ${first}` : ""}${first && lines.length > 1 ? ` +${lines.length - 1}` : ""}`, 191);
}
