import { Injectable, Logger } from "@nestjs/common";
import { Db } from "../../common/db";
import { ActionRegistry } from "../actions/registry";
import { Events } from "../events";
import { addDays, round2, settingsOf, today, todayAt } from "../support";
import { CLOSED, note, openCase } from "./cases";
import { InvoiceDelivery, money } from "./delivery.service";

/** Nobody is written to by itself about these. */
const LEAVE = [...CLOSED, "disputed", "legal"];

/** What time does to an invoice: it becomes late, it gets a case, and a promise that was not kept is noticed. */
@Injectable()
export class OverdueService {
  private readonly log = new Logger("overdue");

  constructor(private readonly db: Db, private readonly events: Events, private readonly registry: ActionRegistry, private readonly delivery: InvoiceDelivery) {}

  /** Every hour. Each workspace has its own day, and one that fails does not hold back the others. */
  async run(): Promise<void> {
    const rows = await this.db.finance_invoices.findMany({ where: { status: "sent", due_on: { lte: addDays(today(), 8) } }, distinct: ["organization_id"], select: { organization_id: true } });
    for (const { organization_id: org } of rows) {
      try {
        if (!(await this.registry.enabled(org, "finance"))) continue;
        await this.sweep(org);
        await this.promises(org);
        if ((await settingsOf(this.db, org)).finance_auto_remind) await this.remind(org);
      } catch (e) {
        this.log.error(`${org}: ${(e as Error).message}`);
      }
    }
  }

  /** Marks what is late, each once, and opens its case. Only who really changed the invoice announces it. */
  async sweep(org: string, asOf?: Date | null): Promise<string[]> {
    const day = asOf ?? (await todayAt(this.db, org));
    const late = { organization_id: org, status: "sent", due_on: { lt: day } };
    const marked: string[] = [];
    for (const { id } of await this.db.finance_invoices.findMany({ where: { ...late, overdue_at: null }, orderBy: { due_on: "asc" }, select: { id: true }, take: 1000 })) {
      const i = await this.db.$transaction(async (tx) => {
        const { count } = await tx.finance_invoices.updateMany({ where: { ...late, id, overdue_at: null }, data: { overdue_at: new Date(), reminded_at: new Date() } });
        if (!count) return null;
        const row = await tx.finance_invoices.findUniqueOrThrow({ where: { id } });
        await openCase(tx, row, day);
        return row;
      });
      if (!i) continue;
      marked.push(id);
      await this.events.tellAdmins(org, "invoice_overdue", `Invoice #${i.number} (${i.customer_name}) is overdue`, "/finance#collections");
      await this.events.emit(org, "invoice.overdue", { invoice_id: i.id, contact_id: i.contact_id, name: i.customer_name, title: `#${i.number}`, amount: Number(i.total) });
    }
    // What was late before there were cases, and what grew older since yesterday.
    const known = (await this.db.collection_cases.findMany({ where: { organization_id: org }, select: { invoice_id: true } })).map((c) => c.invoice_id);
    for (const i of await this.db.finance_invoices.findMany({ where: { ...late, id: { notIn: known } }, take: 1000 })) await this.db.$transaction((tx) => openCase(tx, i, day));
    await this.db.$executeRaw`UPDATE collection_cases c SET days_overdue = ${day}::date - i.due_on, outstanding_amount = GREATEST(0, i.total - i.paid_amount), updated_at = now() FROM finance_invoices i
      WHERE i.id = c.invoice_id AND c.organization_id = ${org} AND i.status = 'sent' AND i.due_on < ${day}::date AND c.days_overdue <> ${day}::date - i.due_on`;
    return marked;
  }

  /** The day of a promise has passed. What came in since then says whether it was kept. */
  private async promises(org: string): Promise<void> {
    const day = await todayAt(this.db, org);
    for (const p of await this.db.collection_promises.findMany({ where: { organization_id: org, status: "open", promise_on: { lt: day } }, take: 500 })) {
      const row = await this.db.collection_cases.findUnique({ where: { id: p.case_id } });
      const invoice = row && (await this.db.finance_invoices.findUnique({ where: { id: row.invoice_id } }));
      if (!row || !invoice) continue;
      const { _sum } = await this.db.finance_payments.aggregate({ where: { invoice_id: invoice.id, created_at: { gte: p.created_at } }, _sum: { amount: true } });
      const came = round2(Number(_sum.amount ?? 0));
      const status = came >= Number(p.promise_amount) - 0.01 ? "kept" : came > 0 ? "partial" : "broken";
      const changed = await this.db.$transaction(async (tx) => {
        const { count } = await tx.collection_promises.updateMany({ where: { id: p.id, status: "open" }, data: { status } });
        if (!count) return false;
        const back = status !== "kept" && ["pending", "reminder_sent", "overdue"].includes(row.case_status);
        await tx.collection_cases.update({ where: { id: row.id }, data: { promise_status: status, ...(back ? { case_status: "follow_up" } : {}) } });
        if (status !== "kept") await note(tx, row, "promise_broken", { message_preview: `${came} / ${Number(p.promise_amount)}` });
        return true;
      });
      if (changed && status !== "kept") await this.events.tellAdmins(org, "promise_broken", `${invoice.customer_name} did not keep the promise to pay ${money(p.promise_amount, invoice.currency)} on #${invoice.number}`, "/finance#collections");
    }
  }

  /** Only where it was switched on: what is due within a week or late already. The three days between two reminders are kept by the delivery itself. */
  private async remind(org: string): Promise<void> {
    const day = await todayAt(this.db, org);
    const rows = await this.db.finance_invoices.findMany({ where: { organization_id: org, status: "sent", due_on: { lte: addDays(day, 7) } }, orderBy: { due_on: "asc" }, select: { id: true }, take: 200 });
    const cases = await this.db.collection_cases.findMany({ where: { organization_id: org, invoice_id: { in: rows.map((r) => r.id) } } });
    for (const { id } of rows) {
      const about = cases.find((c) => c.invoice_id === id);
      if (about && (LEAVE.includes(about.case_status) || about.promise_status === "active")) continue;
      await this.delivery.remind(org, id, { byPerson: false }).catch((e: Error) => this.log.error(`reminder of ${id}: ${e.message}`));
    }
  }
}
