import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { EMPLOYEE_ROLES, LEAVE_KINDS, REFERRAL_STATUSES, REFERRAL_TYPES } from "../../shared/people";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { flag, id, words } from "../catalog/core";
import { parseDay } from "../support";
import { TeamInsights } from "./insights.service";
import { LeaveService } from "./leaves.service";
import { ReferralsService } from "./referrals.service";
import { employeeStatus, RosterService } from "./roster.service";
import { taskPriority, taskStatus, TeamTasks } from "./tasks.service";

const day = z.string().refine((v) => parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!).nullish();
const language = z.enum(["ar", "en"]).nullish();
const person = {
  employee_role: z.enum(EMPLOYEE_ROLES).optional(), department: words(120), job_title: words(255), email: z.email("The email field must be a valid email address.").max(255).nullish(), phone: words(40), status: employeeStatus.optional(),
};
const work = { task_title: words(240), task_description: words(5000), task_priority: taskPriority, task_status: taskStatus, task_due_date: words(40), assignee_id: id.nullish() };
const leave = { employee_id: id.nullish(), start_date: day, end_date: day, from: day, to: day, leave_type: words(20), type: words(20), days: z.coerce.number().min(0).max(366).nullish(), reason: words(1000) };
const referral = { company: words(1000), contact: words(1000), type: words(40), status: words(40), referred_by: words(1000), reward: z.coerce.number().nullish().catch(null), note: words(20_000) };

/** Unknown words fall back to the usual value: an agent may not know the list. */
const oneOf = <T extends string>(list: readonly T[], value: string | null | undefined): T | undefined => list.find((v) => v === value?.trim().toLowerCase().replace(/\s+/g, "_"));
const DECISIONS: Record<string, "approved" | "rejected"> = { approve: "approved", approved: "approved", reject: "rejected", rejected: "rejected" };

/** The team, its work and its days off, for the screens, the agent and the public API. */
@Injectable()
export class HrActions implements OnModuleInit {
  constructor(
    private readonly registry: ActionRegistry, private readonly roster: RosterService, private readonly tasks: TeamTasks, private readonly leaves: LeaveService, private readonly insights: TeamInsights, private readonly referrals: ReferralsService,
  ) {}

  onModuleInit(): void {
    const all = ["http", "agent", "flow", "api"] as const;
    const asked = ["http", "agent", "api"] as const;
    const hub = { engine: "OperationsHub", role: "USER", risk: "safe", via: all } as const;
    const team = { ...hub, module: "hr" } as const;
    const work_ = { ...hub, module: "time" } as const;
    const hr = { engine: "Hr", module: "hr", role: "USER", risk: "safe", via: all } as const;
    const { roster, tasks, leaves, insights, referrals } = this;
    const task = { task_id: id.nullish() };
    this.registry.register([
      defineAction({ ...team, name: "list_employees", reads: true, input: z.object({}), run: (ctx) => roster.list(ctx.organizationId) }),
      defineAction({ ...team, name: "add_employee", role: "MANAGER", input: z.object({ name: z.string().min(1).max(160), ...person }), run: (ctx, input) => roster.add(ctx.organizationId, input) }),
      defineAction({ ...team, name: "update_employee", role: "MANAGER", input: z.object({ employee_id: id.nullish(), name: z.string().min(1).max(160).optional(), ...person }), run: (ctx, { employee_id, ...input }) => roster.update(ctx.organizationId, employee_id, input) }),
      defineAction({ ...team, name: "delete_employee", role: "ADMIN", risk: "critical", via: asked, input: z.object({ employee_id: id.nullish(), reassign_to: id.nullish() }), run: (ctx, input) => roster.remove(ctx, input.employee_id, input.reassign_to) }),
      defineAction({ ...team, name: "bulk_add_employees", role: "MANAGER", risk: "risky", via: asked, input: z.object({ employees: z.array(z.unknown()).nullish(), mode: words(20), idempotency_key: words(100) }), run: (ctx, input) => roster.addMany(ctx, input) }),

      defineAction({ ...work_, name: "list_hr_tasks", reads: true, input: z.object({ status: taskStatus }), run: (ctx, input) => tasks.list(ctx.organizationId, input.status) }),
      defineAction({ ...work_, name: "get_task_assignments", reads: true, input: z.object({}), run: (ctx) => tasks.assignments(ctx.organizationId) }),
      defineAction({ ...work_, name: "add_hr_task", role: "MANAGER", input: z.object({ ...work, assignee_ids: z.array(id).max(50).nullish() }), run: async (ctx, input) => ({ status: "created", ...(await tasks.add(ctx, input)) }) }),
      defineAction({ ...work_, name: "create_task", input: z.object({ ...work, task_priority: taskPriority.catch(null), task_assignee_id: id.nullish(), assignee_ids: z.array(id).max(50).nullish() }), run: async (ctx, { task_assignee_id, ...input }) => ({ status: "ok", ...(await tasks.add(ctx, { ...input, task_status: null, assignee_id: input.assignee_id ?? task_assignee_id })) }) }),
      defineAction({ ...work_, name: "update_hr_task", role: "MANAGER", input: z.object({ ...task, ...work }), run: (ctx, { task_id, ...input }) => tasks.update(ctx, task_id, input) }),
      defineAction({ ...work_, name: "update_task_assignment", role: "MANAGER", input: z.object({ ...task, assignee_id: id.nullish(), due_date: words(40) }), run: (ctx, input) => tasks.assign(ctx, input.task_id, input.assignee_id, input.due_date) }),
      defineAction({ ...work_, name: "delete_hr_task", role: "MANAGER", risk: "risky", via: asked, input: z.object(task), run: (ctx, input) => tasks.remove(ctx.organizationId, input.task_id) }),
      defineAction({ ...work_, name: "draft_task_email", reads: true, input: z.object({ ...task, assignment_id: id.nullish(), context: words(5000), recipient: words(320), language }), run: (ctx, { assignment_id, ...input }) => tasks.draft(ctx, { ...input, task_id: input.task_id ?? assignment_id }) }),
      defineAction({ ...work_, name: "send_task_email", role: "MANAGER", risk: "risky", via: asked, input: z.object({ recipient: words(320), subject: words(500), body: words(20_000), idempotency_key: words(100) }), run: (ctx, input) => tasks.send(ctx, input) }),
      defineAction({ ...hub, module: "operations-hub", name: "reply_email", reads: true, input: z.object({ original: words(20_000), context: words(20_000), language }), run: (ctx, input) => tasks.reply(ctx, input) }),

      // Who carries too much is for those who hand out the work.
      defineAction({ ...hr, name: "analyze_workload", role: "MANAGER", via: asked, reads: true, input: z.object({ language }), run: (ctx, input) => insights.workload(ctx, input.language) }),
      defineAction({ ...hr, name: "generate_insights", role: "MANAGER", via: asked, reads: true, input: z.object({ language }), run: (ctx, input) => insights.insights(ctx, input.language) }),
      defineAction({ ...hr, name: "optimize_tasks", role: "MANAGER", via: asked, reads: true, input: z.object({ language }), run: (ctx, input) => insights.optimize(ctx, input.language) }),
      defineAction({ ...hr, name: "summarize_discussion", via: asked, reads: true, input: z.object({ text: words(50_000), discussion: words(50_000), language }), run: (ctx, input) => insights.summarize(ctx, input.text ?? input.discussion, input.language) }),

      defineAction({
        ...hr, name: "request_leave", input: z.object(leave),
        run: (ctx, i) => leaves.request(ctx, { employee_id: i.employee_id, leave_type: oneOf(LEAVE_KINDS, i.leave_type ?? i.type) ?? "annual", start_date: i.start_date ?? i.from, end_date: i.end_date ?? i.to, days: i.days, reason: i.reason }),
      }),
      defineAction({
        ...hr, name: "decide_leave", role: "MANAGER", risk: "risky", via: asked, logged: true, input: z.object({ leave_id: id.nullish(), decision: words(20), note: words(1000) }),
        run: (ctx: ActionContext, i) => {
          const status = Object.hasOwn(DECISIONS, i.decision ?? "") ? DECISIONS[i.decision!] : null;
          if (!status) throw refuse("INVALID_DECISION", "Choose approve or reject.");
          // It writes its own line in the activity log, with the answer in it.
          return leaves.decide(ctx.organizationId, ctx.me?.user.id ?? null, i.leave_id, status, i.note);
        },
      }),
      defineAction({ ...hr, name: "list_leaves", reads: true, input: z.object({ status: z.enum(["pending", "approved", "rejected"]).nullish().catch(null), employee_id: id.nullish() }), run: async (ctx, input) => ({ status: "ok", ...(await leaves.list(ctx, input)) }) }),

      defineAction({ ...hr, name: "create_referral", input: z.object(referral), run: (ctx, i) => referrals.create(ctx.organizationId, { ...i, type: oneOf(REFERRAL_TYPES, i.type), status: oneOf(REFERRAL_STATUSES, i.status) }) }),
      defineAction({ ...hr, name: "update_referral", input: z.object({ referral_id: id.nullish(), ...referral }), run: (ctx, { referral_id, ...i }) => referrals.update(ctx.organizationId, referral_id, { ...i, type: oneOf(REFERRAL_TYPES, i.type), status: oneOf(REFERRAL_STATUSES, i.status) }) }),
      defineAction({ ...hr, name: "delete_referral", risk: "risky", via: asked, input: z.object({ referral_id: id.nullish(), confirm: flag }), run: (ctx, i) => referrals.remove(ctx.organizationId, i.referral_id) }),
    ]);
  }
}
