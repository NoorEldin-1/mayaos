import { Injectable } from "@nestjs/common";
import type { hr_employees, hr_payslips, Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../common/db";
import { ApiError, found, invalid } from "../common/http";
import { ON_THE_TEAM } from "../shared/people";
import { daysWithin } from "./people/leaves.service";
import { addDays, DAY, isoDay, MAX_MONEY, round2, settingsOf, today, zonedDay } from "./support";

export const PAY_LINES = ["allowance", "bonus", "deduction", "advance"] as const;
export const payLine = z.object({ kind: z.enum(PAY_LINES), label: z.string().min(1).max(255), amount: z.coerce.number().min(0).max(MAX_MONEY).transform(round2) });
type PayLine = z.infer<typeof payLine>;
type Tx = Prisma.TransactionClient;

/** A few minutes are not being late. */
const GRACE = 5;

/** Attendance and payslips: what the people's screens and the salaries share. */
@Injectable()
export class PeopleService {
  constructor(private readonly db: Db) {}

  async checkIn(employee: hr_employees, now = new Date()) {
    const { timezone } = await settingsOf(this.db, employee.organization_id);
    const { count } = await this.db.hr_attendance.createMany({
      data: [{ organization_id: employee.organization_id, employee_id: employee.id, day: zonedDay(now, timezone), in_at: now, late_minutes: await this.late(employee, now) }], skipDuplicates: true,
    });
    if (!count) throw new ApiError(422, "You already checked in today.");
  }

  /** The last time wins: someone may come back for an hour. A night shift ends on the next day. */
  async checkOut(employee: hr_employees, now = new Date()) {
    const row = found(await this.db.hr_attendance.findFirst({ where: { employee_id: employee.id, in_at: { gte: new Date(now.getTime() - DAY) } }, orderBy: { in_at: "desc" } }), "Check in first.");
    await this.db.hr_attendance.update({ where: { id: row.id }, data: { out_at: now } });
  }

  /** An admin writes or corrects one day. */
  async enter(employee: hr_employees, in_at: Date, out_at: Date | null | undefined) {
    if (in_at > new Date()) throw invalid({ in_at: "This time has not come yet." });
    if (out_at && (out_at <= in_at || out_at.getTime() - in_at.getTime() > DAY)) throw invalid({ out_at: "The end must be after the start, within a day." });
    const { timezone } = await settingsOf(this.db, employee.organization_id);
    const day = zonedDay(in_at, timezone);
    const data = { in_at, out_at: out_at ?? null, late_minutes: await this.late(employee, in_at) };
    return this.db.hr_attendance.upsert({ where: { employee_id_day: { employee_id: employee.id, day } }, create: { ...data, organization_id: employee.organization_id, employee_id: employee.id, day }, update: data });
  }

  /** Minutes after the start of the shift this belongs to; without a shift nobody is late. */
  private async late(employee: hr_employees, at: Date): Promise<number> {
    const shift = await this.db.time_shifts.findFirst({ where: { employee_id: employee.id, starts_at: { lt: new Date(at.getTime() + 4 * 3_600_000) }, ends_at: { gt: at } }, orderBy: { starts_at: "asc" } });
    const minutes = shift ? Math.floor((at.getTime() - shift.starts_at.getTime()) / 60_000) : 0;
    return minutes > GRACE ? minutes : 0;
  }

  async month(organizationId: string, month: string) {
    const own = { organization_id: organizationId };
    const { from, to } = monthRange(month);
    const { timezone } = await settingsOf(this.db, organizationId);
    const [rows, employees, shifts, leaves] = await Promise.all([
      this.db.hr_attendance.findMany({ where: { ...own, day: { gte: from, lte: to } }, orderBy: [{ day: "desc" }, { in_at: "desc" }], take: 5000 }),
      this.db.hr_employees.findMany({ where: { ...own, status: { in: ON_THE_TEAM } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      this.db.time_shifts.findMany({ where: { ...own, ends_at: { gt: from, lt: new Date() }, starts_at: { lt: addDays(to, 2) } }, select: { employee_id: true, starts_at: true } }),
      this.db.hr_leaves.findMany({ where: { ...own, status: "approved", kind: { not: "remote" }, from_date: { lte: to }, to_date: { gte: from } }, select: { employee_id: true, from_date: true, to_date: true } }),
    ]);
    const people = employees.map((e) => {
      const mine = rows.filter((r) => r.employee_id === e.id);
      const came = new Set(mine.map((r) => isoDay(r.day)));
      const planned = new Set(shifts.filter((s) => s.employee_id === e.id).map((s) => zonedDay(s.starts_at, timezone)).filter((d) => d >= from && d <= to && !leaves.some((l) => l.employee_id === e.id && l.from_date <= d && l.to_date >= d)).map(isoDay));
      return {
        ...e, days: mine.length, minutes: mine.reduce((s, r) => s + (r.out_at ? Math.round((r.out_at.getTime() - r.in_at.getTime()) / 60_000) : 0), 0),
        late: mine.filter((r) => r.late_minutes > 0).length, late_minutes: mine.reduce((s, r) => s + r.late_minutes, 0), absent: [...planned].filter((d) => !came.has(d)).length,
      };
    });
    return { month, people, days: rows.slice(0, 300).map((r) => ({ ...r, employee_name: employees.find((e) => e.id === r.employee_id)?.name ?? null })) };
  }

  /** A draft payslip for everyone who is paid that month. Drafts that exist keep their lines and learn of new leave. */
  async prepare(tx: Tx, organizationId: string, month: string): Promise<hr_payslips[]> {
    const { from, to } = monthRange(month);
    const own = { organization_id: organizationId };
    const people = await tx.hr_employees.findMany({ where: { ...own, status: { in: ON_THE_TEAM }, salary: { gt: 0 }, OR: [{ start_date: null }, { start_date: { lte: to } }] } });
    const leaves = await tx.hr_leaves.findMany({ where: { ...own, kind: "unpaid", status: "approved", from_date: { lte: to }, to_date: { gte: from } } });
    const unpaidDays = (id: string) => leaves.filter((l) => l.employee_id === id).reduce((s, l) => s + daysWithin(l, from, to), 0);
    await tx.hr_payslips.createMany({ data: people.map((p) => ({ ...own, employee_id: p.id, month, base: p.salary!, net: p.salary! })), skipDuplicates: true });
    for (const slip of await tx.hr_payslips.findMany({ where: { ...own, month, status: "draft" } })) {
      const person = people.find((p) => p.id === slip.employee_id);
      // Someone who left, or whose salary was taken away, is not paid from an old draft.
      if (person) await tx.hr_payslips.update({ where: { id: slip.id }, data: payOf(Number(person.salary), slip.lines as unknown as PayLine[], unpaidDays(person.id)) });
      else await tx.hr_payslips.delete({ where: { id: slip.id } });
    }
    return tx.hr_payslips.findMany({ where: { ...own, month } });
  }

  async change(organizationId: string, id: string, lines: PayLine[]): Promise<hr_payslips> {
    const slip = found(await this.db.hr_payslips.findFirst({ where: { id, organization_id: organizationId } }));
    const { count } = await this.db.hr_payslips.updateMany({ where: { id, status: "draft" }, data: payOf(Number(slip.base), lines, Number(slip.unpaid_days)) });
    if (!count) throw new ApiError(422, "This payslip was already paid, so it cannot change.");
    return this.db.hr_payslips.findUniqueOrThrow({ where: { id } });
  }
}

/** A month is thirty days, as salaries here are counted. */
function payOf(base: number, lines: PayLine[], days: number) {
  const unpaid_days = Math.min(30, days);
  const unpaid = round2((base / 30) * unpaid_days);
  const sum = (kinds: string[]) => lines.filter((l) => kinds.includes(l.kind)).reduce((s, l) => s + l.amount, 0);
  const net = round2(base + sum(["allowance", "bonus"]) - sum(["deduction", "advance"]) - unpaid);
  if (net < 0) throw invalid({ lines: "The deductions are more than the pay." });
  if (net > MAX_MONEY) throw invalid({ lines: "The total is too large." });
  return { base, lines: lines as unknown as Prisma.InputJsonArray, unpaid_days, unpaid, net };
}

export function monthRange(month: string): { from: Date; to: Date } {
  const [y, m] = month.split("-").map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 0)) };
}
export const thisMonth = (): string => isoDay(today()).slice(0, 7);
