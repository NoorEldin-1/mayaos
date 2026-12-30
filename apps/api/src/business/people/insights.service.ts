import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { aiError, type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { OPEN_TASK } from "../../shared/people";
import { type ActionContext, refuse } from "../actions/registry";
import { WorkspacePrompts } from "../onboarding/prompts.service";
import { FACTS, LANGUAGE, settingsOf } from "../support";
import { TeamReporter } from "./reporter.service";

const said = z.string().catch("");
const list = z.array(z.unknown()).catch([]).transform((all) => all.filter((v): v is string => typeof v === "string" && v.trim() !== "").slice(0, 30));
const LOAD = z.object({ assessment: said, overloaded: list, underloaded: list, recommendations: list });
const INSIGHTS = z.object({ summary: said, insights: list, recommendations: list });
const MOVES = z.object({
  suggestions: z.array(z.unknown()).catch([]).transform((all) => all.slice(0, 30).flatMap((s) => {
    const read = z.object({ task: said, from: said, to: said, reason: said }).safeParse(s);
    return read.success ? [read.data] : [];
  })),
});
const TALK = z.object({ summary: said, key_points: list, action_items: list, sentiment: z.enum(["positive", "neutral", "negative"]).catch("neutral") });

const TEXT_MAX = 6000;
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What the AI says about the team. The numbers are counted first and are there even when it does not answer. */
@Injectable()
export class TeamInsights {
  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly reporter: TeamReporter) {}

  async workload(ctx: ActionContext, language?: string | null) {
    const workload = await this.reporter.workload(ctx.organizationId);
    const { answer, ...failure } = await this.ask(ctx, "analyze_workload", 'Given the active tasks of each employee, assess the balance. Return ONLY JSON: {"assessment":"...","overloaded":["name"],"underloaded":["name"],"recommendations":["..."]}', JSON.stringify(workload), LOAD, language);
    return { status: "ok", workload, ...(answer ?? { assessment: "", overloaded: [], underloaded: [], recommendations: [] }), ...failure };
  }

  async insights(ctx: ActionContext, language?: string | null) {
    const snapshot = await this.reporter.snapshot(ctx.organizationId);
    const { answer, ...failure } = await this.ask(ctx, "generate_insights", 'Given the numbers of the team, return ONLY JSON: {"summary":"...","insights":["..."],"recommendations":["..."]}', JSON.stringify(snapshot), INSIGHTS, language);
    return { status: "ok", snapshot, ...(answer ?? { summary: "", insights: [], recommendations: [] }), ...failure };
  }

  /** Advice only. A suggestion that names a real task and a real person carries their ids, so that somebody can follow it with one press. */
  async optimize(ctx: ActionContext, language?: string | null) {
    const org = ctx.organizationId;
    const [workload, tasks] = await Promise.all([
      this.reporter.workload(org), this.db.work_tasks.findMany({ where: { organization_id: org, status: { in: OPEN_TASK } }, orderBy: { created_at: "asc" }, take: 200, select: { id: true, title: true, priority: true, employee_id: true, assignee_id: true } }),
    ]);
    const free = tasks.filter((t) => !t.employee_id && !t.assignee_id);
    const names = new Map(workload.employees.map((e) => [e.employee_id, e.name]));
    const facts = {
      workload, unassigned: free.map(({ title, priority }) => ({ title, priority })),
      assigned: tasks.flatMap((t) => (t.employee_id && names.has(t.employee_id) ? [{ title: t.title, priority: t.priority, from: names.get(t.employee_id) }] : [])).slice(0, 60),
    };
    const { answer, ...failure } = await this.ask(ctx, "optimize_tasks", 'Suggest which tasks to give to whom, to balance the load and to hand out the unassigned ones. Advisory only. Write task titles and names exactly as given. Return ONLY JSON: {"suggestions":[{"task":"...","from":"...","to":"...","reason":"..."}]}', JSON.stringify(facts), MOVES, language);
    const suggestions = (answer?.suggestions ?? []).map((s) => {
      const task = [...free, ...tasks].filter((t) => same(t.title, s.task));
      const to = workload.employees.filter((e) => same(e.name, s.to));
      // Two people of one name: a person has to choose.
      return { ...s, task_id: task[0]?.id ?? null, to_employee_id: to.length === 1 ? to[0].employee_id : null };
    });
    return { status: "ok", suggestions, unassigned_count: workload.unassigned_open_tasks, ...failure };
  }

  async summarize(ctx: ActionContext, text: string | null | undefined, language?: string | null) {
    if (!text?.trim()) throw refuse("MISSING_TEXT", "Paste the discussion first.");
    const { answer, ...failure } = await this.ask(ctx, "summarize_discussion", 'Summarize this discussion or review. Return ONLY JSON: {"summary":"...","key_points":["..."],"action_items":["..."],"sentiment":"positive|neutral|negative"}', text.trim().slice(0, TEXT_MAX), TALK, language);
    return { status: "ok", ...(answer ?? { summary: "", key_points: [], action_items: [], sentiment: "neutral" }), ...failure };
  }

  private async ask<T>(ctx: ActionContext, skill: string, task: string, facts: string, schema: z.ZodType<T>, language?: string | null) {
    const org = ctx.organizationId;
    const meta: AiCallMeta = { organizationId: org, userId: ctx.me?.user.id ?? null, fn: "ai-hr", module: "hr", skill };
    const inWords = LANGUAGE[language ?? (await settingsOf(this.db, org)).language ?? ""];
    const system = [await this.prompts.systemFor("hr", org), task, FACTS, inWords && `Write in ${inWords}.`].filter(Boolean).join("\n\n");
    const answer = await this.ai.json(meta, system, facts, schema, { temperature: 0.4, maxTokens: 1000 });
    return { answer, ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }
}
