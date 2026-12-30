import { Injectable } from "@nestjs/common";
import type { time_entries } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { OPEN_TASK } from "../../shared/people";
import { round2 } from "../../shared/totals";
import { type ActionContext, refuse } from "../actions/registry";
import { missing } from "../catalog/core";
import { addDays, hasRole, isoDay, momentIn, zonedDay } from "../support";
import { TimePlanner } from "./planner.service";
import { later, midnight, minutesBetween, type TimeSettings } from "./rules";
import { TimeSettingsStore } from "./settings.service";

export const CATEGORIES = ["billable", "internal", "meeting", "break"] as const;
const WEIGHT: Record<string, number> = { urgent: 4, high: 3, normal: 2, low: 1 };
const DAY_MINUTES = 1440;
const CAPACITY = 480;
const TEXT_MAX = 4000;

const said = z.string().catch("").transform((v) => v.trim());
const count = z.coerce.number().min(0).max(10_000).nullable().catch(null);
const names = z.array(z.unknown()).catch([]).transform((all) => all.filter((v): v is string => typeof v === "string" && v.trim() !== "").slice(0, 30));
const rows = <T>(row: z.ZodType<T>) => z.array(z.unknown()).catch([]).transform((all) => all.flatMap((v) => {
  const read = row.safeParse(v);
  return read.success ? [read.data] : [];
}).slice(0, 30));
const LOAD = z.object({ assessment: said, over_utilized: names, under_utilized: names, recommendations: names });
const PLAN = z.object({ blocks: rows(z.object({ task: z.string().min(1), hours: count, start: z.string().regex(/^\d{1,2}:\d\d$/).nullable().catch(null) })), total_hours: count, notes: said });
const PARTS = z.object({ subtasks: rows(z.object({ title: z.string().min(1), estimate_hours: count, notes: said })), total_estimate_hours: count });

/** An entry the timer or the form wrote has no kind, only whether a client pays for it. */
const kindOf = (e: Pick<time_entries, "category" | "billable">): string => e.category ?? (e.billable ? "billable" : "internal");
const lengthOf = (e: Pick<time_entries, "started_at" | "ended_at">): number => Math.max(1, minutesBetween(e.started_at, e.ended_at!));
const hours = (minutes: number): number => round2(minutes / 60);
const between = (value: number | null | undefined, usual: number, max: number): number => Math.max(1, Math.min(max, Math.trunc(value ?? usual)));

/** The hours people wrote down, what to do next, and plans for a day or a project. The numbers are counted; the AI only talks about them. */
@Injectable()
export class TimeTracking {
  constructor(private readonly db: Db, private readonly settings: TimeSettingsStore, private readonly planner: TimePlanner) {}

  /** People see their own hours; admins see everyone's. */
  async stats(ctx: ActionContext, asked?: number | null) {
    const days = between(asked, 14, 90);
    const s = await this.settings.get(ctx.organizationId);
    const own = ctx.me && !hasRole(ctx.me.role, "ADMIN") ? ctx.me.user.id : null;
    const { entries, first } = await this.entries(ctx.organizationId, days, s, own);
    const sum = (list: time_entries[]): number => list.reduce((t, e) => t + lengthOf(e), 0);
    const [total, billable] = [sum(entries), sum(entries.filter((e) => kindOf(e) === "billable"))];
    const byDay = new Map<string, number>();
    for (const e of entries) {
      const day = isoDay(zonedDay(e.started_at, s.timezone));
      byDay.set(day, (byDay.get(day) ?? 0) + lengthOf(e));
    }
    return {
      status: "ok", window_days: days, total_hours: hours(total), billable_hours: hours(billable), billable_pct: total ? Math.round((1000 * billable) / total) / 10 : 0,
      hours_by_category: Object.fromEntries(CATEGORIES.flatMap((c) => {
        const minutes = sum(entries.filter((e) => kindOf(e) === c));
        return minutes ? [[c, hours(minutes)]] : [];
      })),
      by_employee: await this.byPerson(ctx.organizationId, entries),
      daily: Array.from({ length: days }, (_, i) => isoDay(addDays(first, i))).map((date) => ({ date, hours: hours(byDay.get(date) ?? 0) })),
    };
  }

  async log(ctx: ActionContext, input: { minutes?: number | null; hours?: number | null; employee_id?: string | null; task_id?: string | null; category?: string | null; entry_date?: Date | null; note?: string | null }) {
    const org = ctx.organizationId;
    const minutes = Math.trunc(input.minutes ?? Math.round((input.hours ?? 0) * 60));
    if (minutes <= 0) throw refuse("INVALID_DURATION", "Write how long it took.");
    const [employee, task] = await Promise.all([
      input.employee_id ? this.db.hr_employees.findFirst({ where: { id: input.employee_id, organization_id: org } }) : null,
      input.task_id ? this.db.work_tasks.findFirst({ where: { id: input.task_id, organization_id: org } }) : null,
    ]);
    if (input.employee_id && !employee) throw missing("This employee was not found.");
    if (input.task_id && !task) throw missing("This task was not found.");
    const me = ctx.me;
    if (me && employee && employee.user_id !== me.user.id && !hasRole(me.role, "MANAGER")) throw refuse("permission_denied", "You can only write down your own hours.");
    const user_id = employee?.user_id ?? me?.user.id;
    if (!user_id) throw refuse("MISSING_PERSON", "Say whose hours these are.");
    const category = CATEGORIES.find((c) => c === input.category) ?? "internal";
    const length = Math.min(minutes, DAY_MINUTES);
    const { timezone } = await this.settings.get(org);
    const day = isoDay(input.entry_date ?? zonedDay(new Date(), timezone));
    // Only the length is known. It is put at nine, or at midnight when it would run into the next day.
    const started_at = momentIn(day, length > 15 * 60 ? "00:00" : "09:00", timezone);
    const project = task?.project_id ? await this.db.time_projects.findFirst({ where: { id: task.project_id, organization_id: org } }) : null;
    const entry = await this.db.time_entries.create({
      data: {
        organization_id: org, user_id, employee_id: employee && !employee.user_id ? employee.id : null, task_id: task?.id ?? null, project_id: project?.id ?? null, project: project?.name ?? null,
        category, billable: category === "billable", description: cut(input.note?.trim() || task?.title || "", 500) || null, started_at, ended_at: later(started_at, length),
      },
    });
    return { status: "ok", id: entry.id, name: entry.description, entry_id: entry.id, minutes: length, category };
  }

  /** Hours written down against eight a day. */
  async workload(ctx: ActionContext, input: { days?: number | null; language?: string | null }) {
    const days = between(input.days, 7, 90);
    const s = await this.settings.get(ctx.organizationId);
    const { entries } = await this.entries(ctx.organizationId, days, s);
    const capacity_hours = (days * CAPACITY) / 60;
    const employees = (await this.byPerson(ctx.organizationId, entries)).map((e) => ({ ...e, capacity_hours, utilization_pct: Math.round((1000 * e.hours) / capacity_hours) / 10 }));
    const workload = { window_days: days, capacity_hours_per_employee: capacity_hours, employees };
    const { answer, ...failure } = await this.planner.ask(ctx, s, "analyze_workload", 'Given the hours each person wrote down against their capacity, say who has too much and who has room. Return ONLY JSON: {"assessment":"...","over_utilized":["name"],"under_utilized":["name"],"recommendations":["..."]}', workload, LOAD, 0.4, 1000, input.language);
    return { status: "ok", workload, assessment: answer?.assessment || null, over_utilized: answer?.over_utilized ?? [], under_utilized: answer?.under_utilized ?? [], recommendations: answer?.recommendations ?? [], ...failure };
  }

  /** The next tasks to take, by how important and how close they are. */
  async suggest(ctx: ActionContext, input: { limit?: number | null; with_rationale?: boolean | null; language?: string | null }) {
    const s = await this.settings.get(ctx.organizationId);
    const tasks = (await this.open(ctx.organizationId, s)).sort((a, b) => b.score - a.score).slice(0, between(input.limit, 5, 20));
    if (!tasks.length || !input.with_rationale) return { status: "ok", tasks, rationale: null, ai_failure: false, ai_error: null };
    const { answer, ...failure } = await this.planner.write(ctx, s, "suggest_tasks", "In one short paragraph, explain why these are the next best tasks to work on. Plain text.", JSON.stringify(tasks), input.language);
    return { status: "ok", tasks, rationale: answer, ...failure };
  }

  async day(ctx: ActionContext, input: { capacity_hours?: number | null; language?: string | null }) {
    const capacity = between(input.capacity_hours, 8, 16);
    const s = await this.settings.get(ctx.organizationId);
    const tasks = (await this.open(ctx.organizationId, s)).sort((a, b) => WEIGHT[b.priority] - WEIGHT[a.priority]).slice(0, 20).map(({ title, priority, due_date }) => ({ title, priority, due_date }));
    const { answer, ...failure } = await this.planner.ask(ctx, s, "generate_daily_plan", `Build a realistic plan with times for a workday of ${capacity} hours from these tasks. Do not go over the hours. Return ONLY JSON: {"blocks":[{"task":"...","hours":1.5,"start":"09:00"}],"total_hours":0,"notes":"..."}`, tasks, PLAN, 0.4, 1500, input.language);
    return { status: "ok", capacity_hours: capacity, blocks: answer?.blocks ?? [], total_hours: answer?.total_hours ?? null, notes: answer?.notes || null, ...failure };
  }

  async breakdown(ctx: ActionContext, input: { project?: string | null; description?: string | null; budget_hours?: number | null; language?: string | null }) {
    const project = (input.project ?? input.description)?.trim();
    if (!project) throw refuse("MISSING_PROJECT", "Describe the project first.");
    const s = await this.settings.get(ctx.organizationId);
    const budget = input.budget_hours ? ` that come to about ${Math.max(1, Math.trunc(input.budget_hours))} hours together` : "";
    const { answer, ...failure } = await this.planner.ask(ctx, s, "breakdown_project", `Break this project into 3 to 10 smaller tasks with hours${budget}. Return ONLY JSON: {"subtasks":[{"title":"...","estimate_hours":4,"notes":"..."}],"total_estimate_hours":0}`, project.slice(0, TEXT_MAX), PARTS, 0.4, 1500, input.language);
    const subtasks = answer?.subtasks ?? [];
    return { status: "ok", subtasks, subtask_count: subtasks.length, total_estimate_hours: answer?.total_estimate_hours ?? null, ...failure };
  }

  async chat(ctx: ActionContext, input: { message?: string | null; language?: string | null }) {
    const message = input.message?.trim();
    if (!message) throw refuse("MISSING_MESSAGE", "Write your question first.");
    const s = await this.settings.get(ctx.organizationId);
    const { answer, ...failure } = await this.planner.write(ctx, s, "chat", "You help with time and planning. Answer the question in a few sentences. Plain text.", message.slice(0, TEXT_MAX), input.language);
    return { status: "ok", reply: answer ?? "", ...failure };
  }

  private async entries(organization_id: string, days: number, s: TimeSettings, user_id?: string | null) {
    const first = addDays(zonedDay(new Date(), s.timezone), 1 - days);
    const mine = user_id ? { user_id, employee_id: null } : {};
    return { first, entries: await this.db.time_entries.findMany({ where: { organization_id, ...mine, ended_at: { not: null }, started_at: { gte: midnight(first, s.timezone) } } }) };
  }

  private async byPerson(organization_id: string, entries: time_entries[]) {
    const [staff, users] = await Promise.all([
      this.db.hr_employees.findMany({ where: { organization_id }, select: { id: true, name: true, user_id: true } }),
      this.db.users.findMany({ where: { id: { in: [...new Set(entries.map((e) => e.user_id))] }, deleted_at: undefined }, select: { id: true, name: true } }),
    ]);
    const people = new Map<string, { employee: string; minutes: number; billable: number }>();
    for (const e of entries) {
      const one = staff.find((p) => (e.employee_id ? p.id === e.employee_id : p.user_id === e.user_id));
      const key = one?.id ?? e.employee_id ?? e.user_id;
      const person = people.get(key) ?? { employee: one?.name ?? (e.employee_id ? "-" : (users.find((u) => u.id === e.user_id)?.name ?? "-")), minutes: 0, billable: 0 };
      person.minutes += lengthOf(e);
      if (kindOf(e) === "billable") person.billable += lengthOf(e);
      people.set(key, person);
    }
    return [...people.values()].sort((a, b) => b.minutes - a.minutes).map((p) => ({ employee: p.employee, hours: hours(p.minutes), billable_hours: hours(p.billable) }));
  }

  private async open(organization_id: string, s: TimeSettings) {
    const rows = await this.db.work_tasks.findMany({ where: { organization_id, status: { in: OPEN_TASK } }, orderBy: [{ due_at: { sort: "asc", nulls: "last" } }, { created_at: "asc" }], take: 1000 });
    const today = zonedDay(new Date(), s.timezone);
    return rows.map((t) => {
      const due = t.due_at && zonedDay(t.due_at, s.timezone);
      const near = !due ? 0 : t.due_at! < new Date() ? 3 : due.getTime() === today.getTime() ? 2 : due <= addDays(today, 7) ? 1 : 0;
      return { task_id: t.id, title: t.title, priority: t.priority, status: t.status, due_date: due && isoDay(due), score: (WEIGHT[t.priority] ?? 2) + near };
    });
  }
}
