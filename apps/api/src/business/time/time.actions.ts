import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { type ActionContext, ActionRegistry, defineAction } from "../actions/registry";
import { flag, id, whole, words } from "../catalog/core";
import { parseDay } from "../support";
import { CalendarDashboard } from "./dashboard.service";
import { CalendarEvents, SCOPES } from "./events.service";
import { TIMES_OF_DAY, TimePlanner } from "./planner.service";
import { CalendarReminders } from "./reminders.service";
import { CalendarReview } from "./review.service";
import { CHANNELS, EVENT_TYPES, PROVIDERS } from "./rules";
import { CalendarSync } from "./sync.service";
import { TimeTracking } from "./tracking.service";

const language = z.enum(["ar", "en"]).nullish();
const at = words(40);
const provider = z.enum(PROVIDERS).nullish();
const number = z.coerce.number().nullish();
const event = {
  title: words(500), description: words(8000), location: words(500), start_at: at, end_at: at, timezone: words(64), all_day: flag, visibility: z.enum(["default", "public", "private", "confidential"]).nullish(),
  event_type: z.enum(EVENT_TYPES).nullish(), attendees: z.array(z.email("One of the emails is not valid.").max(255)).max(50).nullish(), recurrence_rule: words(1000), recurrence_end: at, notify_attendees: flag,
};
const turn = { id: words(120), original_start: at, recurrence_scope: z.enum(SCOPES).nullish() };

/** Hours and tasks are for everybody; the calendar is the one of whoever runs the place. */
@Injectable()
export class TimeActions implements OnModuleInit {
  constructor(
    private readonly registry: ActionRegistry, private readonly tracking: TimeTracking, private readonly events: CalendarEvents, private readonly planner: TimePlanner, private readonly sync: CalendarSync,
    private readonly review: CalendarReview, private readonly dashboard: CalendarDashboard, private readonly reminders: CalendarReminders,
  ) {}

  onModuleInit(): void {
    const all = ["http", "agent", "flow", "api"] as const;
    const asked = ["http", "agent", "api"] as const;
    const team = { engine: "Time", module: "time", role: "USER", risk: "safe", via: all } as const;
    const calendar = { ...team, role: "ADMIN", via: asked } as const;
    // The worker does these on its own; an admin may ask for one now.
    const now = { ...calendar, via: ["http", "job"] } as const;
    const { tracking, events, planner, sync, review, dashboard, reminders } = this;
    this.registry.register([
      defineAction({ ...team, name: "get_stats", reads: true, input: z.object({ days: number }), run: (ctx, input) => tracking.stats(ctx, input.days) }),
      defineAction({
        ...team, name: "log_time", input: z.object({ minutes: number, hours: number, employee_id: id.nullish(), task_id: id.nullish(), category: words(40), entry_date: z.string().refine((v) => parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!).nullish(), note: words(500) }),
        run: (ctx, input) => tracking.log(ctx, input),
      }),
      defineAction({ ...team, name: "analyze_workload", role: "MANAGER", via: asked, reads: true, input: z.object({ days: number, language }), run: (ctx, input) => tracking.workload(ctx, input) }),
      defineAction({ ...team, name: "suggest_tasks", reads: true, input: z.object({ limit: number, with_rationale: flag, language }), run: (ctx, input) => tracking.suggest(ctx, input) }),
      defineAction({ ...team, name: "generate_daily_plan", via: asked, reads: true, input: z.object({ capacity_hours: number, language }), run: (ctx, input) => tracking.day(ctx, input) }),
      defineAction({ ...team, name: "breakdown_project", via: asked, reads: true, input: z.object({ project: words(20_000), description: words(20_000), budget_hours: number, language }), run: (ctx, input) => tracking.breakdown(ctx, input) }),
      defineAction({ ...team, name: "chat", via: asked, reads: true, input: z.object({ message: words(20_000), language }), run: (ctx, input) => tracking.chat(ctx, input) }),

      // Google sends the person back to us, so only somebody in a browser can say yes there.
      defineAction({ ...calendar, name: "connect_calendar", via: ["http", "api"], reads: true, input: z.object({ provider: words(20) }), run: (ctx, input) => sync.connect(ctx, input.provider) }),
      defineAction({ ...calendar, name: "list_events", reads: true, input: z.object({ start: at, end: at, timezone: words(64), provider, event_types: z.array(z.enum(EVENT_TYPES)).nullish(), status: z.enum(["confirmed", "tentative", "cancelled"]).nullish() }), run: (ctx, input) => events.list(ctx, input) }),
      defineAction({
        ...calendar, name: "create_event", risk: "risky", input: z.object({ ...event, provider, enforce_no_conflict: flag, reminders: z.array(z.object({ minutes_before: whole.min(1).max(10_080), channels: z.array(z.enum(CHANNELS)).nullish() })).max(5).nullish() }),
        run: (ctx: ActionContext, input) => events.create(ctx, input, ctx.via === "agent" ? "ai_proposal" : "owner"),
      }),
      defineAction({ ...calendar, name: "update_event", risk: "risky", input: z.object({ ...event, ...turn }), run: (ctx, input) => events.update(ctx, input) }),
      defineAction({ ...calendar, name: "delete_event", risk: "critical", input: z.object({ ...turn, notify_attendees: flag }), run: (ctx, input) => events.remove(ctx, input) }),
      defineAction({
        ...calendar, name: "suggest_free_slots", reads: true, input: z.object({ duration_minutes: whole, buffer_minutes: whole.min(0).max(120).nullish(), search_start: at, search_end: at, preferred_time_of_day: z.enum(TIMES_OF_DAY).nullish(), count: whole.nullish(), event_type: z.enum(EVENT_TYPES).nullish(), purpose: words(500), language }),
        run: (ctx, input) => planner.slots(ctx, input),
      }),
      defineAction({
        ...calendar, name: "suggest_time_blocks", input: z.object({ mode: z.enum(["propose", "approve"]).nullish(), week_start: at, target_ratios: z.record(z.string(), z.coerce.number().min(0).max(100)).nullish(), provider, proposal_id: id.nullish(), temp_ids: z.array(z.string().max(40)).max(100).nullish(), override_conflicts: flag, language }),
        run: (ctx, input): Promise<object> => (input.mode === "approve" ? planner.approveWeek(ctx, input) : planner.proposeWeek(ctx, input)),
      }),
      defineAction({ ...calendar, name: "get_dashboard", reads: true, input: z.object({ timezone: words(64) }), run: (ctx, input) => dashboard.build(ctx.organizationId, input.timezone) }),
      defineAction({ ...calendar, name: "apply_reschedule_proposal", risk: "risky", input: z.object({ proposal_id: id.nullish(), provider }), run: (ctx, input) => review.apply(ctx, input.proposal_id, input.provider) }),
      defineAction({ ...calendar, name: "reject_reschedule_proposal", input: z.object({ proposal_id: id.nullish(), reason: words(500) }), run: (ctx, input) => review.reject(ctx.organizationId, input.proposal_id, input.reason) }),

      defineAction({ ...now, name: "sync_calendars", reads: true, input: z.object({ connection_id: id.nullish(), initial: flag }), run: (ctx, input) => sync.syncAll(ctx, input.connection_id, input.initial ?? false) }),
      defineAction({ ...now, name: "auto_reschedule", input: z.object({ week_start: at, dry_run: flag }), run: (ctx, input): Promise<object> => review.reschedule(ctx, input) }),
      defineAction({ ...now, name: "generate_time_report", input: z.object({ week_start: at }), run: (ctx, input): Promise<object> => review.report(ctx, input) }),
      defineAction({ ...now, name: "send_smart_reminder", reads: true, input: z.object({ batch_size: whole.nullish() }), run: (ctx, input) => reminders.send(ctx.organizationId, input.batch_size) }),
    ]);
  }
}
