import { Injectable } from "@nestjs/common";
import type { hr_employees, Prisma, work_tasks } from "@prisma/client";
import { z } from "zod";
import { aiError, type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { found, invalid, known } from "../../common/http";
import { ChannelSender } from "../../messaging/sender.service";
import { OPEN_TASK } from "../../shared/people";
import { type ActionContext, refuse } from "../actions/registry";
import { Events } from "../events";
import { WorkspacePrompts } from "../onboarding/prompts.service";
import { openNextTurn } from "../resources";
import { FACTS, isTimezone, LANGUAGE, moment, momentIn, settingsOf } from "../support";

/** The words the agent and the public API use, and ours. Both are understood. */
const STATUS: Record<string, string> = { open: "todo", in_progress: "doing", todo: "todo", doing: "doing", done: "done", cancelled: "cancelled" };
const PRIORITY: Record<string, string> = { medium: "normal", low: "low", normal: "normal", high: "high", urgent: "urgent" };
const SAID_STATUS: Record<string, string> = { todo: "open", doing: "in_progress" };
const SAID_PRIORITY: Record<string, string> = { normal: "medium" };
export const taskStatus = z.enum(Object.keys(STATUS)).transform((s) => STATUS[s]).nullish();
export const taskPriority = z.enum(Object.keys(PRIORITY)).transform((p) => PRIORITY[p]).nullish();

const MAIL = z.object({ subject: z.string().catch(""), body: z.string().catch("") });
const LIST_MAX = 500;

export interface TaskInput {
  task_title?: string | null;
  task_description?: string | null;
  task_priority?: string | null;
  task_status?: string | null;
  task_due_date?: string | null;
  assignee_id?: string | null;
  /** One task for each of them. */
  assignee_ids?: string[] | null;
}

/** Work given to people of the team, whether or not they can sign in. */
@Injectable()
export class TeamTasks {
  constructor(private readonly db: Db, private readonly events: Events, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly sender: ChannelSender) {}

  async list(org: string, status?: string | null) {
    const tasks = await this.shown(org, status ? { status } : {});
    return { tasks, count: tasks.length };
  }

  async assignments(org: string) {
    const assignments = await this.shown(org, { OR: [{ employee_id: { not: null } }, { assignee_id: { not: null } }] });
    return { assignments, count: assignments.length };
  }

  /** The same open task for the same person is the same task: an agent that asks twice does not make two. */
  async add(ctx: ActionContext, input: TaskInput) {
    const org = ctx.organizationId;
    const title = input.task_title?.trim();
    if (!title) throw invalid({ task_title: "Task title is required." });
    const due_at = await this.due(org, input.task_due_date);
    const wanted = [...new Set(input.assignee_ids?.length ? input.assignee_ids : input.assignee_id ? [input.assignee_id] : [])];
    const people = await this.people(org, wanted);
    const data = { title, notes: input.task_description, priority: input.task_priority ?? "normal", status: input.task_status ?? "todo", due_at, completed_at: input.task_status === "done" ? new Date() : null };
    const made: { task: work_tasks; idempotent: boolean }[] = [];
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tasks:${org}`}))`;
      for (const e of people.length ? people : [null]) {
        const same = await tx.work_tasks.findFirst({ where: { organization_id: org, title, source: "manual", status: { in: OPEN_TASK }, employee_id: e?.id ?? null, ...(e ? {} : { assignee_id: null }) }, orderBy: { created_at: "desc" } });
        made.push(same ? { task: same, idempotent: true } : { task: await tx.work_tasks.create({ data: { ...data, organization_id: org, source: "manual", employee_id: e?.id, assignee_id: e?.user_id } }), idempotent: false });
      }
    });
    for (const { task, idempotent } of made) {
      if (idempotent) continue;
      await this.tell(ctx, task);
      await this.events.taskAdded(task);
    }
    const [{ task, idempotent }] = made;
    return { task_id: task.id, title: task.title, task_status: said(SAID_STATUS, task.status), ...(idempotent ? { idempotent } : {}), ...(made.length > 1 ? { task_ids: made.map((m) => m.task.id) } : {}), task: { id: task.id, name: task.title } };
  }

  async update(ctx: ActionContext, id: string | null | undefined, input: TaskInput) {
    const task = await this.one(ctx.organizationId, id);
    if (input.task_title === null) throw invalid({ task_title: "Task title is required." });
    const status = input.task_status ?? undefined;
    const data: Prisma.work_tasksUncheckedUpdateInput = {
      title: input.task_title?.trim(), notes: input.task_description, priority: input.task_priority ?? undefined, status,
      ...(status && status !== task.status ? { completed_at: status === "done" ? new Date() : null } : {}),
      ...(input.task_due_date !== undefined ? { due_at: await this.due(ctx.organizationId, input.task_due_date), reminded_at: null } : {}),
    };
    return this.save(ctx, task, data, input.assignee_id);
  }

  /** Nobody named means that nobody does it any more. */
  async assign(ctx: ActionContext, id: string | null | undefined, assigneeId: string | null | undefined, due: string | null | undefined) {
    const task = await this.one(ctx.organizationId, id);
    return this.save(ctx, task, due ? { due_at: await this.due(ctx.organizationId, due), reminded_at: null } : {}, assigneeId ?? null);
  }

  async remove(org: string, id: string | null | undefined) {
    const task = await this.one(org, id);
    await this.db.$transaction([this.db.work_comments.deleteMany({ where: { task_id: task.id } }), this.db.work_tasks.deleteMany({ where: { id: task.id } })]);
    return { status: "deleted", task: { id: task.id, name: task.title } };
  }

  /** About a task the words are always the same, and cost nothing. Without one the AI writes them. */
  async draft(ctx: ActionContext, input: { task_id?: string | null; context?: string | null; recipient?: string | null; language?: string | null }) {
    const org = ctx.organizationId;
    if (!input.task_id) return this.write(ctx, "draft_task_email", "Draft a concise, professional email on behalf of the business.", `Context: ${input.context ?? ""}\nRecipient: ${input.recipient ?? ""}`, input.language);
    const task = await this.db.work_tasks.findFirst({ where: { id: input.task_id, organization_id: org } });
    if (!task) throw refuse("assignment_not_found", "This task no longer exists.", { field: "task_id" });
    const [{ language, timezone }, { name: brand }, who] = await Promise.all([settingsOf(this.db, org), this.db.organizations.findUniqueOrThrow({ where: { id: org }, select: { name: true } }), this.assignee(task)]);
    const ar = (input.language ?? language) === "ar";
    const due = task.due_at?.toLocaleString(ar ? "ar-EG" : "en-US", { dateStyle: "full", timeStyle: "short", timeZone: isTimezone(timezone) ? timezone : "UTC" });
    const body = ar
      ? [`مرحبًا ${who?.name ?? ""}`.trim() + "،", "", "أُسندت إليك مهمة جديدة.", "", `المهمة: ${task.title}`, `الوصف: ${task.notes || "—"}`, `الموعد: ${due ?? "غير محدد"}`, `الأولوية: ${known(ARABIC, task.priority, task.priority)}`, "", "برجاء تأكيد الاستلام وتحديث حالة المهمة عند الانتهاء.", "", "مع التحية،", `فريق ${brand}`]
      : [`Hi ${who?.name ?? "there"},`, "", "You have been assigned a new task.", "", `Task: ${task.title}`, `Description: ${task.notes || "—"}`, `Due date: ${due ?? "Not set"}`, `Priority: ${capital(said(SAID_PRIORITY, task.priority))}`, "", "Please confirm receipt and update the task status once complete.", "", "Best regards,", `${brand} Team`];
    return { subject: ar ? `[${brand}] مهمة جديدة: ${task.title}` : `[${brand}] New Task: ${task.title}`, body: body.join("\n"), task_id: task.id, assignment_id: task.id, assignee_email: who?.email ?? null };
  }

  reply(ctx: ActionContext, input: { original?: string | null; context?: string | null; language?: string | null }) {
    return this.write(ctx, "reply_email", "Draft a professional reply to the email below.", `Original: ${input.original ?? input.context ?? ""}`, input.language);
  }

  /** Written to a colleague by a person, so neither the night nor the limits for customers hold it back. */
  async send(ctx: ActionContext, input: { recipient?: string | null; subject?: string | null; body?: string | null; idempotency_key?: string | null }) {
    const org = ctx.organizationId;
    const outcome = await this.sender.send(org, await this.sender.emailChannel(org), input.recipient ?? "", { subject: input.subject ?? undefined, body: input.body ?? "" }, { ignoreQuiet: true, ignoreThrottle: true, byPerson: ctx.via === "http", key: input.idempotency_key ? `task-email:${input.idempotency_key}` : undefined });
    return { status: outcome.sent ? "sent" : "blocked", reason: outcome.reason, message: outcome.sent ? null : outcome.error };
  }

  private async write(ctx: ActionContext, skill: string, task: string, about: string, language?: string | null) {
    const org = ctx.organizationId;
    const meta: AiCallMeta = { organizationId: org, userId: ctx.me?.user.id ?? null, fn: "ai-operations-hub", module: "operations-hub", skill };
    const system = [await this.prompts.systemFor("operations", org), task, FACTS, `Write in ${LANGUAGE[language ?? (await settingsOf(this.db, org)).language ?? ""] ?? "the language of the text"}.`, 'Respond ONLY with JSON: {"subject":"","body":""}'].join("\n\n");
    const answer = await this.ai.json(meta, system, about, MAIL, { temperature: 0.5, maxTokens: 900 });
    const failed = !answer?.body;
    return { subject: answer?.subject ?? "", body: answer?.body ?? "", ...(failed ? { ai_failure: true, ai_error: aiError(meta, true) } : {}) };
  }

  private async save(ctx: ActionContext, old: work_tasks, data: Prisma.work_tasksUncheckedUpdateInput, assigneeId: string | null | undefined) {
    const to = assigneeId === undefined ? undefined : assigneeId ? (await this.people(ctx.organizationId, [assigneeId]))[0] : null;
    const task = await this.db.$transaction(async (tx) => {
      const next = await tx.work_tasks.update({ where: { id: old.id }, data: { ...data, ...(to === undefined ? {} : { employee_id: to?.id ?? null, assignee_id: to?.user_id ?? null }) } });
      if (next.status === "done" && old.status !== "done") await openNextTurn(tx, next);
      return next;
    });
    if (task.assignee_id !== old.assignee_id) await this.tell(ctx, task);
    return { status: "updated", task_id: task.id, task: { id: task.id, name: task.title } };
  }

  private async tell(ctx: ActionContext, task: work_tasks): Promise<void> {
    if (task.assignee_id && task.assignee_id !== ctx.me?.user.id) await this.events.tell(task.organization_id, task.assignee_id, "task_assigned", `New task: ${task.title}`, "/time#tasks");
  }

  private async one(org: string, id: string | null | undefined): Promise<work_tasks> {
    return found(id ? await this.db.work_tasks.findFirst({ where: { id, organization_id: org } }) : null);
  }

  private async people(org: string, ids: string[]): Promise<hr_employees[]> {
    if (!ids.length) return [];
    const rows = await this.db.hr_employees.findMany({ where: { organization_id: org, id: { in: ids } } });
    if (rows.length < ids.length) throw refuse("EMPLOYEE_NOT_FOUND", "This employee was not found.");
    return ids.map((id) => rows.find((r) => r.id === id)!);
  }

  private async assignee(t: work_tasks): Promise<{ name: string; email: string | null } | null> {
    const e = await this.db.hr_employees.findFirst({ where: { organization_id: t.organization_id, ...(t.employee_id ? { id: t.employee_id } : { user_id: t.assignee_id ?? "" }) }, select: { name: true, email: true } });
    if (e?.email || !t.assignee_id) return e;
    const user = await this.db.users.findFirst({ where: { id: t.assignee_id }, select: { name: true, email: true } });
    return user && { name: e?.name ?? user.name, email: user.email };
  }

  private async shown(org: string, where: Prisma.work_tasksWhereInput) {
    const rows = await this.db.work_tasks.findMany({ where: { ...where, organization_id: org }, orderBy: [{ due_at: { sort: "asc", nulls: "last" } }, { created_at: "desc" }], take: LIST_MAX });
    const logins = [...new Set(rows.flatMap((t) => t.assignee_id ?? []))];
    const [staff, users] = await Promise.all([
      this.db.hr_employees.findMany({ where: { organization_id: org, OR: [{ id: { in: rows.flatMap((t) => t.employee_id ?? []) } }, { user_id: { in: logins } }] }, select: { id: true, name: true, user_id: true } }),
      this.db.users.findMany({ where: { id: { in: logins } }, select: { id: true, name: true } }),
    ]);
    return rows.map((t) => {
      const e = staff.find((s) => (t.employee_id ? s.id === t.employee_id : t.assignee_id !== null && s.user_id === t.assignee_id));
      return { task_id: t.id, title: t.title, status: said(SAID_STATUS, t.status), priority: said(SAID_PRIORITY, t.priority), due_date: t.due_at, assignee: e?.name ?? users.find((u) => u.id === t.assignee_id)?.name ?? null, assignee_id: e?.id ?? null };
    });
  }

  /** "2027-01-31" is the end of that day, and a time without a zone is the clock of the workspace. */
  private async due(org: string, value: string | null | undefined): Promise<Date | null> {
    const text = value?.trim();
    if (!text) return null;
    const bare = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(text);
    const read = moment.safeParse(bare ? `${bare[1]}T${bare[2] ?? "23:59"}:00Z` : text);
    if (!read.success) throw invalid({ task_due_date: "The time is not valid." });
    if (!bare) return read.data;
    const { timezone } = await settingsOf(this.db, org);
    return momentIn(bare[1], bare[2] ?? "23:59", isTimezone(timezone) ? timezone : "UTC");
  }
}

const ARABIC: Record<string, string> = { low: "منخفضة", normal: "عادية", high: "عالية", urgent: "عاجلة" };
const said = (words: Record<string, string>, value: string): string => known(words, value, value);
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
