import { Injectable } from "@nestjs/common";
import type { hr_employees, hr_leaves, Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { ApiError, cut, found, invalid } from "../../common/http";
import { type ActionContext, refuse } from "../actions/registry";
import { Events } from "../events";
import { addDays, DAY, hasRole, isoDay, todayAt } from "../support";
import { employeeOf } from "./team";

export interface LeaveWish { kind: string; from_date: Date; to_date: Date; days?: number | null; reason?: string | null }
type Counted = Pick<hr_leaves, "kind" | "status" | "from_date" | "to_date" | "days">;

const span = (l: { from_date: Date; to_date: Date }): number => Math.round((l.to_date.getTime() - l.from_date.getTime()) / DAY) + 1;
/** Half a day counts as half; otherwise every day between the two dates. */
export const daysOf = (l: { from_date: Date; to_date: Date; days?: Prisma.Decimal | number | null }): number => (l.days == null ? span(l) : Number(l.days));
/** The part of a leave inside these days, to the half day. */
export const daysWithin = (l: { from_date: Date; to_date: Date; days?: Prisma.Decimal | number | null }, from: Date, to: Date): number => {
  const inside = Math.round((Math.min(+l.to_date, +to) - Math.max(+l.from_date, +from)) / DAY) + 1;
  return inside <= 0 ? 0 : Math.min(inside, Math.round(((daysOf(l) * inside) / span(l)) * 2) / 2);
};
/** Approved annual leave, counted in the year it starts in. */
export const usedDays = (rows: Counted[], year: number): number =>
  rows.filter((l) => l.kind === "annual" && l.status === "approved" && l.from_date.getUTCFullYear() === year).reduce((s, l) => s + daysOf(l), 0);

/** Asking for days off, and answering. One set of rules for the screens, the agent and the public API. */
@Injectable()
export class LeaveService {
  constructor(private readonly db: Db, private readonly events: Events) {}

  /** More days than are left is said, not refused: whoever decides sees it and decides. */
  async ask(org: string, employee: hr_employees, wish: LeaveWish, how: { status: "pending" | "approved"; userId: string | null }): Promise<{ row: hr_leaves; balance_warning: boolean }> {
    if (wish.to_date < wish.from_date) throw invalid({ to_date: "The last day is before the first day." });
    if (span(wish) > 366) throw invalid({ to_date: "A leave cannot be longer than a year." });
    if (wish.days != null && wish.days > span(wish)) throw invalid({ days: "These are more days than there are between the two dates." });
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM hr_employees WHERE id = ${employee.id} FOR UPDATE`;
      const clash = await tx.hr_leaves.count({ where: { employee_id: employee.id, status: { not: "rejected" }, from_date: { lte: wish.to_date }, to_date: { gte: wish.from_date } } });
      if (clash) throw invalid({ from_date: "There is already a leave in these days." });
      const balance_warning = wish.kind === "annual" && daysOf(wish) > (await this.left(tx, employee, wish.from_date.getUTCFullYear()));
      const { kind, from_date, to_date, days, reason } = wish;
      const row = await tx.hr_leaves.create({
        data: { organization_id: org, employee_id: employee.id, kind, from_date, to_date, days, reason, status: how.status, ...(how.status === "approved" ? { decided_by: how.userId, decided_at: new Date() } : {}) },
      });
      return { row, balance_warning };
    });
  }

  /** For people who ask: the managers hear of it. */
  async request(ctx: ActionContext, input: { employee_id?: string | null; leave_type?: string | null; start_date?: Date | null; end_date?: Date | null; days?: number | null; reason?: string | null }) {
    const org = ctx.organizationId;
    const own = ctx.me ? await this.mine(org, ctx.me.user.id) : null;
    const wanted = input.employee_id && input.employee_id !== own?.id ? input.employee_id : null;
    if (wanted && ctx.me && !hasRole(ctx.me.role, "MANAGER")) throw refuse("permission_denied", "Insufficient permissions.");
    const employee = wanted ? await employeeOf(this.db, org, wanted) : own;
    if (!employee) throw refuse("EMPLOYEE_NOT_FOUND", input.employee_id ? "This employee was not found." : "Your account is not linked to an employee yet. Ask an admin to link it.");
    const from_date = input.start_date ?? null;
    if (!from_date) throw invalid({ start_date: "Choose the first day." });
    const days = input.days == null ? null : Math.max(0.5, Math.round(input.days * 2) / 2);
    const to_date = input.end_date ?? addDays(from_date, Math.ceil(days ?? 1) - 1);
    const { row, balance_warning } = await this.ask(org, employee, { kind: input.leave_type ?? "annual", from_date, to_date, days, reason: input.reason }, { status: "pending", userId: null });
    await this.announce(employee, row);
    return { status: "ok", leave_id: row.id, leave_status: "pending", leave_type: row.kind, days: daysOf(row), balance_warning, leave: { id: row.id, name: employee.name } };
  }

  announce(employee: hr_employees, row: hr_leaves): Promise<void> {
    return this.events.tellManagers(employee.organization_id, "leave_requested", `${employee.name} asked for leave: ${daysOf(row)} days from ${isoDay(row.from_date)}`, "/hr#leaves");
  }

  /** Decided once. Whoever comes second is told what the answer was. */
  async decide(org: string, userId: string | null, id: string | null | undefined, status: "approved" | "rejected", note?: string | null) {
    const row = id ? await this.db.hr_leaves.findFirst({ where: { id, organization_id: org } }) : null;
    if (!row) throw new ApiError(404, "This leave request was not found.", { reason_code: "LEAVE_NOT_FOUND" });
    const { count } = await this.db.hr_leaves.updateMany({ where: { id: row.id, status: "pending" }, data: { status, decided_by: userId, decided_at: new Date(), decision_note: note ? cut(note, 1000) : null } });
    if (!count) throw refuse("ALREADY_DECIDED", "This request was already decided.", { leave_status: (await this.db.hr_leaves.findUnique({ where: { id: row.id }, select: { status: true } }))?.status });
    const employee = found(await employeeOf(this.db, org, row.employee_id));
    await this.events.record(org, userId, `leave_${status}`, "leaves", row.id, employee.name);
    if (employee.user_id) await this.events.tell(org, employee.user_id, "leave_decided", `Your leave request was ${status}.${note ? ` ${cut(note, 200)}` : ""}`, "/hr");
    return { status: "ok", leave_id: row.id, leave_status: status };
  }

  /** Everybody for those who run a team; for others only what is theirs. */
  async list(ctx: ActionContext, input: { status?: string | null; employee_id?: string | null }) {
    const org = ctx.organizationId;
    const all = !ctx.me || hasRole(ctx.me.role, "MANAGER");
    const only = all ? input.employee_id : ((await this.mine(org, ctx.me!.user.id))?.id ?? "");
    const rows = await this.db.hr_leaves.findMany({ where: { organization_id: org, ...(input.status ? { status: input.status } : {}), ...(only != null ? { employee_id: only } : {}) }, orderBy: { created_at: "desc" }, take: 100 });
    const balances = (await this.balances(org)).filter((b) => all || b.employee_id === only);
    const names = await this.db.hr_employees.findMany({ where: { id: { in: rows.map((l) => l.employee_id) } }, select: { id: true, name: true } });
    return {
      leaves: rows.map((l) => ({ leave_id: l.id, employee: names.find((n) => n.id === l.employee_id)?.name ?? null, type: l.kind, status: l.status, days: daysOf(l), start_date: isoDay(l.from_date), end_date: isoDay(l.to_date), reason: l.reason })),
      balances,
    };
  }

  /** What is left of this year's days for everybody who is on the team. */
  async balances(org: string) {
    const year = (await todayAt(this.db, org)).getUTCFullYear();
    const [people, leaves] = await Promise.all([
      this.db.hr_employees.findMany({ where: { organization_id: org, status: { not: "left" } }, orderBy: { name: "asc" }, select: { id: true, name: true, leave_days: true } }),
      this.db.hr_leaves.findMany({ where: { organization_id: org, kind: "annual", status: "approved", from_date: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } } }),
    ]);
    return people.map((e) => {
      const annual_used = usedDays(leaves.filter((l) => l.employee_id === e.id), year);
      return { employee_id: e.id, name: e.name, entitlement: e.leave_days, annual_used, annual_balance: Math.max(0, e.leave_days - annual_used) };
    });
  }

  mine(org: string, userId: string): Promise<hr_employees | null> {
    return this.db.hr_employees.findFirst({ where: { organization_id: org, user_id: userId } });
  }

  private async left(db: Prisma.TransactionClient, employee: hr_employees, year: number): Promise<number> {
    return employee.leave_days - usedDays(await db.hr_leaves.findMany({ where: { employee_id: employee.id, kind: "annual", status: "approved" } }), year);
  }
}
