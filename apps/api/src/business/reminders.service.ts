import { Injectable, Logger } from "@nestjs/common";
import { Db } from "../common/db";
import { Licenses } from "../licensing/licenses.service";
import { OPEN_TASK } from "../shared/people";
import { BillingService } from "./billing.service";
import { CallsService } from "./calls.service";
import { Events } from "./events";
import { MonitorService } from "./monitor.service";
import { OperationsService } from "./operations.service";
import { ReportsService } from "../marketing/reports.service";
import { OverdueService } from "./finance/overdue.service";
import { addDays, isoDay, today } from "./support";

/** Hourly: tells people about what is due. Each thing is told once, and not about a section that is closed. */
@Injectable()
export class RemindersService {
  private readonly log = new Logger("reminders");

  constructor(private readonly db: Db, private readonly events: Events, private readonly calls: CallsService, private readonly billing: BillingService, private readonly monitor: MonitorService, private readonly operations: OperationsService, private readonly reports: ReportsService, private readonly overdue: OverdueService, private readonly licenses: Licenses) {}

  async run(): Promise<void> {
    // One part that fails must not hide the others.
    for (const [name, work] of Object.entries({
      tasks: () => this.tasks(), recurring: () => this.billing.runRecurring(), invoices: () => this.overdue.run(), budgets: () => this.billing.alertBudgets(), contracts: () => this.contracts(), obligations: () => this.obligations(), papers: () => this.papers(), projects: () => this.projects(), calls: () => this.calls.closeStale(), appointments: () => this.appointments(), sites: () => this.monitor.run(), digest: () => this.operations.digest(), reports: () => this.reports.runScheduled(),
    })) {
      await work().catch((e: Error) => this.log.error(`${name}: ${e.message}`));
    }
  }

  private async tasks(): Promise<void> {
    const where = { status: { in: OPEN_TASK }, reminded_at: null, due_at: { lte: addDays(new Date(), 1) } };
    const open = await this.licenses.opened(await this.db.work_tasks.findMany({ where, distinct: ["organization_id"], select: { organization_id: true } }), "time");
    const rows = await this.db.work_tasks.findMany({ where: { ...where, organization_id: { in: open } }, take: 500 });
    for (const t of rows) {
      await this.db.work_tasks.update({ where: { id: t.id }, data: { reminded_at: new Date() } });
      const text = `${t.due_at! < new Date() ? "Overdue" : "Due within a day"}: ${t.title}`;
      if (t.assignee_id) await this.events.tell(t.organization_id, t.assignee_id, "task_due", text, "/time#tasks");
      else await this.events.tellAdmins(t.organization_id, "task_due", text, "/time#tasks");
    }
  }

  private async appointments(): Promise<void> {
    const where = { status: "booked", reminded_at: null, starts_at: { gt: new Date(), lte: new Date(Date.now() + 2 * 3_600_000) } };
    const open = await this.licenses.opened(await this.db.appointments.findMany({ where, distinct: ["organization_id"], select: { organization_id: true } }), "call-center");
    const rows = await this.db.appointments.findMany({ where: { ...where, organization_id: { in: open } }, take: 500 });
    for (const a of rows) {
      await this.db.appointments.update({ where: { id: a.id }, data: { reminded_at: new Date() } });
      await this.events.tellAdmins(a.organization_id, "appointment_soon", `Soon: an appointment with ${a.name}`, "/call-center#appointments");
    }
  }

  private async obligations(): Promise<void> {
    const where = { done: false, reminded_at: null, due_on: { lte: addDays(today(), 7) } };
    const open = await this.licenses.opened(await this.db.legal_obligations.findMany({ where, distinct: ["organization_id"], select: { organization_id: true } }), "legal");
    const rows = await this.db.legal_obligations.findMany({ where: { ...where, organization_id: { in: open } }, take: 500 });
    for (const o of rows) {
      await this.db.legal_obligations.update({ where: { id: o.id }, data: { reminded_at: new Date() } });
      await this.events.tellAdmins(o.organization_id, "obligation_due", `"${o.title}" is due on ${isoDay(o.due_on)}`, "/legal-advisor#dates");
    }
  }

  private async papers(): Promise<void> {
    const where = { reminded_at: null, expires_on: { lte: addDays(today(), 30) } };
    const open = await this.licenses.opened(await this.db.hr_papers.findMany({ where, distinct: ["organization_id"], select: { organization_id: true } }), "hr");
    const rows = await this.db.hr_papers.findMany({ where: { ...where, organization_id: { in: open } }, take: 500 });
    for (const p of rows) {
      await this.db.hr_papers.update({ where: { id: p.id }, data: { reminded_at: new Date() } });
      const person = await this.db.hr_employees.findFirst({ where: { id: p.employee_id } });
      if (person?.status === "active") await this.events.tellAdmins(p.organization_id, "paper_ending", `${p.title} of ${person.name} ends on ${isoDay(p.expires_on!)}`, "/hr#papers");
    }
  }

  /** Once, when a project has used four fifths of its hours. */
  private async projects(): Promise<void> {
    const where = { status: "active", alerted_at: null, budget_hours: { gt: 0 } };
    const open = await this.licenses.opened(await this.db.time_projects.findMany({ where, distinct: ["organization_id"], select: { organization_id: true } }), "time");
    const rows = await this.db.time_projects.findMany({ where: { ...where, organization_id: { in: open } }, take: 500 });
    for (const p of rows) {
      const entries = await this.db.time_entries.findMany({ where: { project_id: p.id, ended_at: { not: null } }, select: { started_at: true, ended_at: true } });
      const hours = entries.reduce((s, e) => s + (e.ended_at!.getTime() - e.started_at.getTime()), 0) / 3_600_000;
      if (hours < Number(p.budget_hours) * 0.8) continue;
      await this.db.time_projects.update({ where: { id: p.id }, data: { alerted_at: new Date() } });
      await this.events.tellAdmins(p.organization_id, "project_hours", `${p.name} used ${Math.round(hours)} of its ${Number(p.budget_hours)} hours`, "/time#projects");
    }
  }

  private async contracts(): Promise<void> {
    const where = { status: "active", reminded_at: null, ends_on: { gte: today(), lte: addDays(today(), 30) } };
    const open = await this.licenses.opened(await this.db.legal_documents.findMany({ where, distinct: ["organization_id"], select: { organization_id: true } }), "legal");
    const rows = await this.db.legal_documents.findMany({ where: { ...where, organization_id: { in: open } }, take: 500 });
    for (const d of rows) {
      await this.db.legal_documents.update({ where: { id: d.id }, data: { reminded_at: new Date() } });
      await this.events.tellAdmins(d.organization_id, "contract_ending", `"${d.title}" ends on ${isoDay(d.ends_on!)}`, "/legal-advisor");
      await this.events.emit(d.organization_id, "contract.ending", { document_id: d.id, name: d.party, title: d.title });
    }
  }
}
