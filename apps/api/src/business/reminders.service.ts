import { Injectable, Logger } from "@nestjs/common";
import { Db } from "../common/db";
import { BillingService } from "./billing.service";
import { CallsService } from "./calls.service";
import { Events } from "./events";
import { addDays, isoDay, today } from "./support";

/** Hourly: tells people about what is due. Each thing is told once. */
@Injectable()
export class RemindersService {
  private readonly log = new Logger("reminders");

  constructor(private readonly db: Db, private readonly events: Events, private readonly calls: CallsService, private readonly billing: BillingService) {}

  async run(): Promise<void> {
    // One part that fails must not hide the others.
    for (const [name, work] of Object.entries({
      tasks: () => this.tasks(), recurring: () => this.billing.runRecurring(), invoices: () => this.invoices(), budgets: () => this.billing.alertBudgets(), contracts: () => this.contracts(), calls: () => this.calls.closeStale(),
    })) {
      await work().catch((e: Error) => this.log.error(`${name}: ${e.message}`));
    }
  }

  private async tasks(): Promise<void> {
    const rows = await this.db.work_tasks.findMany({ where: { status: { not: "done" }, reminded_at: null, due_at: { lte: addDays(new Date(), 1) } }, take: 500 });
    for (const t of rows) {
      await this.db.work_tasks.update({ where: { id: t.id }, data: { reminded_at: new Date() } });
      const text = `${t.due_at! < new Date() ? "Overdue" : "Due within a day"}: ${t.title}`;
      if (t.assignee_id) await this.events.tell(t.organization_id, t.assignee_id, "task_due", text, "/time#tasks");
      else await this.events.tellAdmins(t.organization_id, "task_due", text, "/time#tasks");
    }
  }

  private async invoices(): Promise<void> {
    const rows = await this.db.finance_invoices.findMany({ where: { status: "sent", reminded_at: null, due_on: { lt: today() } }, take: 500 });
    for (const i of rows) {
      await this.db.finance_invoices.update({ where: { id: i.id }, data: { reminded_at: new Date() } });
      await this.events.tellAdmins(i.organization_id, "invoice_overdue", `Invoice #${i.number} (${i.customer_name}) is overdue`, "/finance");
      await this.events.emit(i.organization_id, "invoice.overdue", { invoice_id: i.id, contact_id: i.contact_id, name: i.customer_name, title: `#${i.number}`, amount: Number(i.total) });
    }
  }

  private async contracts(): Promise<void> {
    const rows = await this.db.legal_documents.findMany({ where: { status: "active", reminded_at: null, ends_on: { gte: today(), lte: addDays(today(), 30) } }, take: 500 });
    for (const d of rows) {
      await this.db.legal_documents.update({ where: { id: d.id }, data: { reminded_at: new Date() } });
      await this.events.tellAdmins(d.organization_id, "contract_ending", `"${d.title}" ends on ${isoDay(d.ends_on!)}`, "/legal-advisor");
      await this.events.emit(d.organization_id, "contract.ending", { document_id: d.id, name: d.party, title: d.title });
    }
  }
}
