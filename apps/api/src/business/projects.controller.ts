import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { time_entries } from "@prisma/client";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { ON_THE_TEAM } from "../shared/people";
import { BillingService } from "./billing.service";
import { Events } from "./events";
import { Actor, addDays, DAY, isoDay, Me, moment, round2, settingsOf } from "./support";

const hoursOf = (rows: Pick<time_entries, "started_at" | "ended_at">[]): number =>
  round2(rows.reduce((s, r) => s + (r.ended_at ? Math.max(1, Math.round((r.ended_at.getTime() - r.started_at.getTime()) / 60_000)) : 0), 0) / 60);

/** What each project used of its hours, and the invoice for them. */
@MinRole("ADMIN")
@Controller("api/time")
export class ProjectsController {
  constructor(private readonly db: Db, private readonly billing: BillingService, private readonly events: Events) {}

  @Get("projects")
  async projects(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [projects, entries, { currency }] = await Promise.all([
      this.db.time_projects.findMany({ where: own }),
      this.db.time_entries.findMany({ where: { ...own, project_id: { not: null }, ended_at: { not: null } }, select: { project_id: true, billable: true, invoice_id: true, started_at: true, ended_at: true } }),
      settingsOf(this.db, me.org.id),
    ]);
    return {
      currency,
      projects: projects.map((p) => {
        const mine = entries.filter((e) => e.project_id === p.id);
        const open = hoursOf(mine.filter((e) => e.billable && !e.invoice_id));
        const used = hoursOf(mine);
        return { id: p.id, hours: used, percent: p.budget_hours ? Math.round((used / Number(p.budget_hours)) * 100) : null, open_hours: open, open_value: round2(open * Number(p.rate ?? 0)) };
      }),
    };
  }

  /** One draft invoice for every billable hour not billed before. Two presses never bill an hour twice. */
  @Post("projects/:id/invoice")
  @HttpCode(200)
  async invoice(@Param("id") id: string, @Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const result = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM time_projects WHERE id = ${id} FOR UPDATE`;
      const project = found(await tx.time_projects.findFirst({ where: { ...own, id } }));
      if (!Number(project.rate)) throw new ApiError(422, "Give the project an hourly price first.");
      const rows = await tx.time_entries.findMany({ where: { ...own, project_id: id, billable: true, invoice_id: null, ended_at: { not: null } }, orderBy: { started_at: "asc" } });
      const hours = hoursOf(rows);
      if (!hours) throw new ApiError(422, "There are no billable hours to invoice.");
      const invoice = await this.billing.createInvoice(tx, me.org.id, {
        contact_id: project.contact_id, customer_name: project.contact_id ? null : project.name,
        items: [{ description: `${project.name}: ${isoDay(rows[0].started_at)} – ${isoDay(rows.at(-1)!.started_at)}`.slice(0, 500), quantity: hours, unit_price: Number(project.rate) }],
      });
      await tx.time_entries.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { invoice_id: invoice.id } });
      return { invoice_id: invoice.id, number: invoice.number, hours };
    });
    await this.events.record(me.org.id, me.user.id, "created", "invoices", result.invoice_id, `#${result.number}`);
    return result;
  }

  /** Repeats last week. Shifts that clash with another one or with a leave are left out. */
  @Post("shifts/copy")
  @HttpCode(200)
  async copy(@Body() body: unknown, @Me() me: Actor) {
    const { from } = parse(z.object({ from: moment }), body);
    const own = { organization_id: me.org.id };
    const copied = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`shifts:${me.org.id}`}))`;
      const end = addDays(from, 7);
      const [last, planned, leaves, active] = await Promise.all([
        tx.time_shifts.findMany({ where: { ...own, starts_at: { gte: addDays(from, -7), lt: from } } }),
        tx.time_shifts.findMany({ where: { ...own, starts_at: { lt: addDays(end, 1) }, ends_at: { gt: from } } }),
        tx.hr_leaves.findMany({ where: { ...own, status: "approved", from_date: { lte: end }, to_date: { gte: addDays(from, -1) } } }),
        tx.hr_employees.findMany({ where: { ...own, status: { in: ON_THE_TEAM } }, select: { id: true } }),
      ]);
      const moved = last.map((s) => ({ ...own, employee_id: s.employee_id, note: s.note, starts_at: addDays(s.starts_at, 7), ends_at: addDays(s.ends_at, 7) }));
      const free = moved.filter((s) =>
        active.some((e) => e.id === s.employee_id) && !planned.some((p) => p.employee_id === s.employee_id && p.starts_at < s.ends_at && p.ends_at > s.starts_at) &&
        !leaves.some((l) => l.employee_id === s.employee_id && +l.from_date <= +s.ends_at && +l.to_date + DAY > +s.starts_at));
      await tx.time_shifts.createMany({ data: free });
      return { copied: free.length, skipped: moved.length - free.length };
    });
    if (copied.copied) await this.events.record(me.org.id, me.user.id, "created", "shifts", null, `${copied.copied}`);
    return copied;
  }
}
