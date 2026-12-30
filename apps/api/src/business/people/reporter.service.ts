import { Injectable } from "@nestjs/common";
import type { hr_employees } from "@prisma/client";
import { Db } from "../../common/db";
import { round2 } from "../../shared/totals";
import { OPEN_TASK } from "../../shared/people";
import { addDays, isoDay, settingsOf, todayAt, zonedDay } from "../support";
import { LeaveService } from "./leaves.service";

type Counts = Record<string, number>;
const counted = (values: (string | null)[]): Counts => values.reduce<Counts>((all, v) => (v ? { ...all, [v]: (all[v] ?? 0) + 1 } : all), {});

/** The state of the team in numbers. Everything here is counted; the AI only talks about it. */
@Injectable()
export class TeamReporter {
  constructor(private readonly db: Db, private readonly leaves: LeaveService) {}

  async snapshot(org: string) {
    const [people, away, rates, open, done, overdue, waiting] = await Promise.all([
      this.people(org), this.awayToday(org), this.attendance(org),
      this.db.work_tasks.groupBy({ by: ["status"], where: { organization_id: org, status: { in: OPEN_TASK } }, _count: { _all: true } }),
      this.db.work_tasks.count({ where: { organization_id: org, status: "done" } }),
      this.db.work_tasks.count({ where: { organization_id: org, status: { in: OPEN_TASK }, due_at: { lt: new Date() } } }),
      this.db.hr_leaves.count({ where: { organization_id: org, status: "pending" } }),
    ]);
    const known = [...rates.values()];
    const of = (status: string) => open.find((o) => o.status === status)?._count._all ?? 0;
    return {
      headcount: people.length, by_status: counted(people.map((e) => (e.status === "active" && away.has(e.id) ? "on_leave" : e.status))), by_department: counted(people.map((e) => e.department)), by_role: counted(people.map((e) => e.employee_role)),
      on_leave: people.filter((e) => e.status === "on_leave" || away.has(e.id)).length,
      // Nobody can come late to work that was never planned, so without shifts there is no rate.
      attendance_avg: known.length ? Math.round((known.reduce((s, r) => s + r, 0) / known.length) * 10) / 10 : null,
      tasks_open: of("todo"), tasks_in_progress: of("doing"), tasks_done: done, tasks_overdue: overdue, pending_leaves: waiting,
    };
  }

  async workload(org: string) {
    const [people, tasks] = await Promise.all([
      this.people(org), this.db.work_tasks.findMany({ where: { organization_id: org, status: { in: OPEN_TASK } }, select: { employee_id: true, assignee_id: true, status: true, due_at: true } }),
    ]);
    const now = new Date();
    const employees = people.map((e) => {
      const own = tasks.filter((t) => (t.employee_id ? t.employee_id === e.id : t.assignee_id !== null && t.assignee_id === e.user_id));
      const open = own.filter((t) => t.status === "todo").length;
      return { employee_id: e.id, name: e.name, department: e.department, status: e.status, open, in_progress: own.length - open, overdue: own.filter((t) => t.due_at && t.due_at < now).length, active_load: own.length };
    }).sort((a, b) => b.active_load - a.active_load);
    const loads = employees.map((e) => e.active_load);
    return { employees, unassigned_open_tasks: tasks.filter((t) => !t.employee_id && !t.assignee_id).length, avg_active_load: loads.length ? round2(loads.reduce((s, n) => s + n, 0) / loads.length) : 0, max_active_load: Math.max(0, ...loads) };
  }

  /** For the screen: the numbers of the team, and beside each person what is theirs. */
  async overview(org: string) {
    const [snapshot, workload, balances, rates, away, members, people] = await Promise.all([
      this.snapshot(org), this.workload(org), this.leaves.balances(org), this.attendance(org), this.awayToday(org),
      this.db.user_organizations.findMany({ where: { organization_id: org }, select: { user_id: true, role: true, disabled: true } }), this.people(org),
    ]);
    return {
      snapshot, unassigned_open_tasks: workload.unassigned_open_tasks, avg_active_load: workload.avg_active_load,
      people: people.map((e) => {
        const member = members.find((m) => m.user_id === e.user_id);
        const balance = balances.find((b) => b.employee_id === e.id);
        const load = workload.employees.find((w) => w.employee_id === e.id);
        return { id: e.id, name: e.name, access: member ? member.role : null, disabled: member?.disabled ?? false, away: away.has(e.id), attendance_rate: rates.get(e.id) ?? null, leave_used: balance?.annual_used ?? 0, leave_total: e.leave_days, active_load: load?.active_load ?? 0, overdue: load?.overdue ?? 0 };
      }),
    };
  }

  private people(org: string): Promise<hr_employees[]> {
    return this.db.hr_employees.findMany({ where: { organization_id: org, status: { not: "left" } }, orderBy: { name: "asc" } });
  }

  /** Working from home is not being away. */
  private async awayToday(org: string): Promise<Set<string>> {
    const today = await todayAt(this.db, org);
    const rows = await this.db.hr_leaves.findMany({ where: { organization_id: org, status: "approved", kind: { not: "remote" }, from_date: { lte: today }, to_date: { gte: today } }, select: { employee_id: true } });
    return new Set(rows.map((r) => r.employee_id));
  }

  /** Of the days somebody was planned for in the last thirty, how many they came. */
  private async attendance(org: string): Promise<Map<string, number>> {
    const now = new Date();
    const since = addDays(now, -30);
    const { timezone } = await settingsOf(this.db, org);
    const [shifts, days, leaves] = await Promise.all([
      this.db.time_shifts.findMany({ where: { organization_id: org, starts_at: { gte: since }, ends_at: { lt: now } }, select: { employee_id: true, starts_at: true } }),
      this.db.hr_attendance.findMany({ where: { organization_id: org, day: { gte: addDays(since, -1) } }, select: { employee_id: true, day: true } }),
      this.db.hr_leaves.findMany({ where: { organization_id: org, status: "approved", kind: { not: "remote" }, to_date: { gte: addDays(since, -1) } }, select: { employee_id: true, from_date: true, to_date: true } }),
    ]);
    const came = new Set(days.map((d) => `${d.employee_id}:${isoDay(d.day)}`));
    const planned = new Map<string, Set<string>>();
    for (const s of shifts) {
      const day = zonedDay(s.starts_at, timezone);
      if (leaves.some((l) => l.employee_id === s.employee_id && l.from_date <= day && l.to_date >= day)) continue;
      planned.set(s.employee_id, (planned.get(s.employee_id) ?? new Set()).add(isoDay(day)));
    }
    return new Map([...planned].map(([id, all]) => [id, Math.round(([...all].filter((d) => came.has(`${id}:${d}`)).length / all.size) * 1000) / 10]));
  }
}
