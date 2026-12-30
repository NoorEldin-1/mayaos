import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { aiError, type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { sha256 } from "../../common/crypto";
import { Db } from "../../common/db";
import { ApiError } from "../../common/http";
import { type ActionContext, refuse } from "../actions/registry";
import { WorkspacePrompts } from "../onboarding/prompts.service";
import { addDays, DAY, FACTS, isoDay, LANGUAGE, zonedDay } from "../support";
import { CalendarEvents, readTime } from "./events.service";
import { dayName, EVENT_TYPES, type EventType, later, LIMITS, localHour, midnight, minutesBetween, type Ratios, type TimeSettings, workingWindow } from "./rules";
import { TimeSettingsStore } from "./settings.service";

export interface Window { start_at: string; end_at: string; day_of_week: string }
export interface Cell { day_of_week: string; hour_start: number; hour_end: number; score: number }
export interface Heatmap { top: Cell[]; bottom: Cell[]; source: "time_reports" | "time_events" }
export interface Block { temp_id: string; title: string; event_type: string; start_at: string; end_at: string; reasoning: string; conflict_with_existing: boolean }
export const TIMES_OF_DAY = ["any", "morning", "afternoon", "evening"] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];

const said = z.string().catch("");
const RANKED = z.object({ ranked: z.array(z.unknown()).transform((all) => all.flatMap((r) => {
  const read = z.object({ index: z.coerce.number().int(), focus_score: z.coerce.number().catch(0.5), matches_pattern: z.boolean().catch(false), reasoning: said }).safeParse(r);
  return read.success ? [read.data] : [];
})) });
const REASONS = z.object({ reasonings: z.record(z.string(), said) });

const KINDS = ["deep_work", "admin", "meetings_buffer", "personal"] as const;
type Kind = (typeof KINDS)[number];
const TITLES: Record<Kind | "break", readonly [string, string]> = { deep_work: ["Deep work", "عمل بتركيز"], admin: ["Admin", "أعمال إدارية"], meetings_buffer: ["Meetings", "اجتماعات"], break: ["Break", "استراحة"], personal: ["Personal", "وقت شخصي"] };
const shareOf = (kind: string): string => `${kind === "meetings_buffer" ? "meetings" : kind}_pct`;
interface Miss { type: string; target_pct: number; proposed_pct: number; delta_pct: number }

/** Free time and planned weeks. The time is counted; the AI puts it in order and says why, and without it the count is still good. */
@Injectable()
export class TimePlanner {
  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly settings: TimeSettingsStore, private readonly calendar: CalendarEvents) {}

  /** Free windows inside the working hours, with a pause on both sides. */
  async free(organizationId: string, minutes: number, buffer: number, from: Date, to: Date, part: TimeOfDay = "any", max: number = LIMITS.candidates): Promise<Window[]> {
    const s = await this.settings.get(organizationId);
    const busy = (await this.calendar.window(organizationId, from, to)).filter((e) => e.status === "confirmed" && e.busy).map((e) => [later(new Date(e.start_at), -buffer), later(new Date(e.end_at), buffer)] as const);
    const need = minutes + 2 * buffer;
    const found: Window[] = [];
    for (let day = zonedDay(from, s.timezone); day <= zonedDay(to, s.timezone) && found.length < max; day = addDays(day, 1)) {
      const work = workingWindow(day, s);
      if (!work) continue;
      let at = work[0] > from ? work[0] : quarter(from);
      while (later(at, need) <= work[1] && found.length < max) {
        const end = later(at, need);
        const start = later(at, buffer);
        const hour = localHour(start, s.timezone);
        const fits = part === "any" || (part === "morning" ? hour < 12 : part === "afternoon" ? hour >= 12 && hour < 17 : hour >= 17);
        if (fits && !busy.some(([a, b]) => at < b && end > a)) {
          found.push({ start_at: start.toISOString(), end_at: later(start, minutes).toISOString(), day_of_week: dayName(day) });
          at = end;
        } else at = later(at, 15);
      }
    }
    return found.filter((w) => new Date(w.end_at) <= to);
  }

  /** The hours the owner does their best work in, over the last eight weeks. Until there are two reports it is read from the calendar. */
  async heatmap(organizationId: string): Promise<Heatmap> {
    const s = await this.settings.get(organizationId);
    const since = new Date(Date.now() - LIMITS.historyWeeks * 7 * DAY);
    const reports = await this.db.time_reports.findMany({ where: { organization_id: organizationId, week_start: { gte: since } }, orderBy: { week_start: "desc" }, take: LIMITS.historyWeeks, select: { patterns: true } });
    let cells = new Map<string, number>();
    for (const { patterns } of reports) {
      for (const w of ((patterns as { peak_productive_windows?: Partial<Cell>[] } | null)?.peak_productive_windows ?? [])) if (w.day_of_week && Number.isInteger(w.hour_start)) add(cells, `${w.day_of_week}|${w.hour_start}`);
    }
    const enough = reports.length >= 2 && cells.size > 0;
    if (!enough) cells = await this.deepHours(organizationId, s, since);
    const ranked = [...cells].sort((a, b) => b[1] - a[1]).map(cellOf);
    return { top: ranked.slice(0, 3), bottom: ranked.slice(-3), source: enough ? "time_reports" : "time_events" };
  }

  async peaks(organizationId: string): Promise<Omit<Cell, "score">[]> {
    const cells = await this.deepHours(organizationId, await this.settings.get(organizationId), new Date(Date.now() - LIMITS.historyWeeks * 7 * DAY));
    return [...cells].sort((a, b) => b[1] - a[1]).slice(0, 3).map(cellOf).map(({ day_of_week, hour_start, hour_end }) => ({ day_of_week, hour_start, hour_end }));
  }

  private async deepHours(organizationId: string, s: TimeSettings, since: Date): Promise<Map<string, number>> {
    const cells = new Map<string, number>();
    for (const e of await this.calendar.window(organizationId, since, new Date(), { event_types: ["deep_work"] })) if (!e.all_day) add(cells, `${dayName(zonedDay(new Date(e.start_at), s.timezone))}|${localHour(new Date(e.start_at), s.timezone)}`);
    return cells;
  }

  async slots(ctx: ActionContext, input: { duration_minutes: number; buffer_minutes?: number | null; search_start?: string | null; search_end?: string | null; preferred_time_of_day?: TimeOfDay | null; count?: number | null; event_type?: EventType | null; purpose?: string | null; language?: string | null }) {
    const org = ctx.organizationId;
    await this.connected(org);
    const duration = input.duration_minutes;
    if (duration < LIMITS.slotMin || duration > LIMITS.slotMax) throw refuse("INVALID_DURATION", `Choose from ${LIMITS.slotMin} minutes to ${LIMITS.slotMax / 60} hours.`);
    const s = await this.settings.get(org);
    const buffer = input.buffer_minutes ?? s.buffer_minutes_default;
    const asked = readTime(input.search_start, s.timezone);
    const from = asked && asked > new Date() ? asked : new Date();
    const to = readTime(input.search_end, s.timezone) ?? addDays(from, LIMITS.searchDays);
    if (to.getTime() - from.getTime() > LIMITS.searchMaxDays * DAY + 60 * 60_000) throw refuse("SEARCH_WINDOW_TOO_LARGE", `Look at most ${LIMITS.searchMaxDays} days ahead.`);
    const count = Math.max(1, Math.min(5, input.count ?? 3));
    const event_type = input.event_type ?? "deep_work";
    const purpose = input.purpose?.trim() ?? "";
    const about = { status: "ok", purpose, event_type, duration_minutes: duration };
    const windows = await this.free(org, duration, buffer, from, to, input.preferred_time_of_day ?? "any");
    if (!windows.length) return { ...about, slots: [], hint: { reason: "no_windows" }, ai_failure: false, ai_error: null };

    const heat = await this.heatmap(org);
    const facts = { purpose, event_type, timezone: s.timezone, candidates: windows.map((w, index) => ({ index, ...w, local_hour: localHour(new Date(w.start_at), s.timezone) })), peak_windows: heat.top, focus_windows: s.focus_windows };
    const { answer, ...failure } = await this.ask(ctx, s, "suggest_free_slots", `Rank the free slots for this work. Prefer the hours the owner does their best work in. Return ONLY JSON: {"ranked":[{"index":0,"focus_score":0.0,"matches_pattern":true,"reasoning":"..."}]} - best first, at most ${count} items.`, facts, RANKED, 0.2, 1500, input.language);
    const used = new Set<number>();
    const ranked = answer?.ranked.filter((r) => windows[r.index] && !used.has(r.index) && used.add(r.index)).slice(0, count) ?? windows.slice(0, count).map((_, index) => ({ index, focus_score: 0.5 - index * 0.05, matches_pattern: false, reasoning: "" }));
    return {
      ...about, generated_at: new Date().toISOString(), ...failure,
      slots: ranked.map((r, i) => ({ rank: i + 1, ...windows[r.index], timezone: s.timezone, reasoning: r.reasoning, focus_score: Math.round(Math.max(0, Math.min(1, r.focus_score)) * 100) / 100, matches_pattern: r.matches_pattern, buffer_before_minutes: buffer, buffer_after_minutes: buffer })),
    };
  }

  async proposeWeek(ctx: ActionContext, input: { week_start?: string | null; target_ratios?: Ratios | null; provider?: string | null; language?: string | null }) {
    const org = ctx.organizationId;
    const card = await this.connected(org, input.provider);
    const s = await this.settings.get(org);
    const at = readTime(input.week_start, s.timezone);
    const monday = at && zonedDay(at, s.timezone);
    if (!monday || monday.getUTCDay() !== 1) throw refuse("WEEK_START_NOT_MONDAY", "Choose a week that starts on a Monday.");
    const [from, to] = [midnight(monday, s.timezone), midnight(addDays(monday, 7), s.timezone)];
    const targets: Ratios = Object.keys(input.target_ratios ?? {}).length ? input.target_ratios! : s.target_ratios;
    const windows = to <= new Date() ? [] : await this.free(org, s.min_deep_work_block_min, s.buffer_minutes_default, from > new Date() ? from : new Date(), to, "any", 60);
    if (!windows.length) return { status: "ok", blocks: [], hint: "week_fully_booked", ai_failure: false, ai_error: null };

    const busy = (await this.calendar.window(org, from, to)).filter((e) => e.busy).map((e) => [new Date(e.start_at), new Date(e.end_at)] as const);
    let blocks = this.plan(windows, s, targets, busy);
    let misses = missesOf(ratiosOf(blocks), targets);
    if (misses.length) {
      // Once more, leaning towards what came up short, and kept only when it is closer.
      const again = this.plan(windows, s, targets, busy, Object.fromEntries(misses.map((m) => [m.type === "meetings" ? "meetings_buffer" : m.type, -m.delta_pct])));
      const left = missesOf(ratiosOf(again), targets);
      if (left.length < misses.length) [blocks, misses] = [again, left];
    }
    const { answer, ...failure } = await this.ask(ctx, s, "suggest_time_blocks", 'For each planned block write one sentence that says why it is there, from good planning and the target shares. Return ONLY JSON: {"reasonings":{"<temp_id>":"..."}}.', { targets, blocks: blocks.map((b) => ({ temp_id: b.temp_id, type: b.event_type, start_at: b.start_at })) }, REASONS, 0.3, 3000, input.language);
    blocks = blocks.map((b) => ({ ...b, reasoning: b.reasoning || (answer?.reasonings[b.temp_id] ?? "") }));

    const proposed_ratios = ratiosOf(blocks);
    // Planning the same week again replaces the plan nobody answered.
    await this.db.time_block_proposals.updateMany({ where: { organization_id: org, week_start: monday, status: "pending_approval" }, data: { status: "expired" } });
    const row = await this.db.time_block_proposals.create({
      data: { organization_id: org, provider: card.provider, week_start: monday, week_end: addDays(monday, 7), target_ratios: targets, proposed_ratios, blocks: blocks as unknown as Prisma.InputJsonArray, expires_at: new Date(Date.now() + LIMITS.blocksHours * 60 * 60_000) },
    });
    return {
      status: "ok", proposal_id: row.id, week_start: from.toISOString(), week_end: to.toISOString(), timezone: s.timezone, target_ratios: targets, proposed_ratios, ratio_misses: misses, blocks, proposal_status: row.status, generated_at: new Date().toISOString(), ...failure,
    };
  }

  /** Puts the chosen blocks in the calendar. One the provider refuses does not stop the others. */
  async approveWeek(ctx: ActionContext, input: { proposal_id?: string | null; temp_ids?: string[] | null; override_conflicts?: boolean | null }) {
    const org = ctx.organizationId;
    const row = input.proposal_id ? await this.db.time_block_proposals.findFirst({ where: { id: input.proposal_id, organization_id: org } }) : null;
    if (!row) throw refuse("PROPOSAL_NOT_FOUND", "This plan was not found.");
    const own = { id: row.id, status: "pending_approval" };
    // Taken first, so that two presses do not fill the week twice.
    if (row.expires_at <= new Date() || !(await this.db.time_block_proposals.updateMany({ where: own, data: { status: "approved" } })).count) throw refuse("EXPIRED_PROPOSAL", "This plan is not waiting any more. Plan the week again.");
    const applied: string[] = [];
    const failed: { temp_id: string; reason: string }[] = [];
    try {
      for (const block of row.blocks as unknown as Block[]) {
        if (input.temp_ids && !input.temp_ids.includes(block.temp_id)) continue;
        if (block.conflict_with_existing && !input.override_conflicts) {
          failed.push({ temp_id: block.temp_id, reason: "conflict_requires_override" });
          continue;
        }
        const event_type = EVENT_TYPES.find((t) => t === block.event_type) ?? (block.event_type === "meetings_buffer" ? "meeting" : "other");
        try {
          applied.push((await this.calendar.create(ctx, { provider: row.provider, title: block.title, start_at: block.start_at, end_at: block.end_at, event_type }, "ai_proposal")).id);
        } catch (e) {
          failed.push({ temp_id: block.temp_id, reason: codeOf(e) ?? "apply_failed" });
        }
      }
    } finally {
      await this.db.time_block_proposals.update({ where: { id: row.id }, data: { applied_block_ids: applied, ...(applied.length ? {} : { status: "pending_approval" }) } });
    }
    return { status: "ok", proposal_id: row.id, applied, failed };
  }

  async plannedWeek(organization_id: string, id: string) {
    return this.db.time_block_proposals.findFirst({ where: { id, organization_id } });
  }
  async dismissWeek(organization_id: string, id: string): Promise<boolean> {
    return (await this.db.time_block_proposals.updateMany({ where: { id, organization_id, status: "pending_approval" }, data: { status: "rejected" } })).count > 0;
  }

  /** Gives each window to the kind that is furthest below its share so far. After focused work comes a break. */
  private plan(windows: Window[], s: TimeSettings, targets: Ratios, busy: (readonly [Date, Date])[], bias: Partial<Record<string, number>> = {}): Block[] {
    const wanted = KINDS.flatMap((kind) => {
      const share = targets[shareOf(kind)] ?? targets[shareOf(kind).replace("_pct", "")];
      return typeof share === "number" ? [{ kind, share: share + (bias[kind] ?? 0) }] : [];
    });
    const given: Record<string, number> = {};
    let total = 0;
    const word = s.language === "ar" ? 1 : 0;
    const make = (kind: Kind | "break", start: Date, end: Date, reasoning = ""): Block => ({
      temp_id: `tb_${sha256(`${start.toISOString()}${kind}`).slice(0, 8)}`, title: TITLES[kind][word], event_type: kind, start_at: start.toISOString(), end_at: end.toISOString(), reasoning, conflict_with_existing: busy.some(([a, b]) => start < b && end > a),
    });
    return windows.flatMap((w, i) => {
      const short = (k: { kind: Kind; share: number }): number => k.share - (total ? (100 * (given[k.kind] ?? 0)) / total : 0);
      const kind = wanted.length ? wanted.reduce((best, k) => (short(k) > short(best) ? k : best)).kind : KINDS[i % KINDS.length];
      const start = new Date(w.start_at);
      const end = new Date(Math.min(new Date(w.end_at).getTime(), kind === "deep_work" ? later(start, s.max_deep_work_block_min).getTime() : Infinity));
      const minutes = minutesBetween(start, end);
      given[kind] = (given[kind] ?? 0) + minutes;
      total += minutes;
      const block = make(kind, start, end);
      return kind === "deep_work" ? [block, make("break", end, later(end, s.preferred_break_length_min), word ? "راحة بعد العمل بتركيز." : "A pause after focused work.")] : [block];
    });
  }

  private async connected(organizationId: string, provider?: string | null) {
    const card = await this.settings.connection(organizationId, provider);
    if (!card) throw refuse("NO_CALENDARS_CONNECTED", "Connect a calendar first.");
    return card;
  }

  async ask<T>(ctx: Pick<ActionContext, "organizationId" | "me">, s: TimeSettings, skill: string, task: string, facts: unknown, schema: z.ZodType<T>, temperature: number, maxTokens: number, language?: string | null) {
    const { meta, system } = await this.asking(ctx, s, skill, task, language);
    const answer = await this.ai.json(meta, system, typeof facts === "string" ? facts : JSON.stringify(facts), schema, { temperature, maxTokens });
    return { answer, ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }
  async write(ctx: Pick<ActionContext, "organizationId" | "me">, s: TimeSettings, skill: string, task: string, facts: string, language?: string | null) {
    const { meta, system } = await this.asking(ctx, s, skill, task, language);
    const answer = (await this.ai.text(meta, system, facts, { temperature: 0.4, maxTokens: 800 }))?.trim() || null;
    return { answer, ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }
  private async asking({ organizationId, me }: Pick<ActionContext, "organizationId" | "me">, s: TimeSettings, skill: string, task: string, language?: string | null) {
    const meta: AiCallMeta = { organizationId, userId: me?.user.id ?? null, fn: "ai-time", module: "time", skill };
    const words = LANGUAGE[language ?? s.language ?? ""];
    return { meta, system: [await this.prompts.systemFor("operations", organizationId), task, FACTS, `Today is ${isoDay(zonedDay(new Date(), s.timezone))} in ${s.timezone}.`, words && `Write in ${words}.`].filter(Boolean).join("\n\n") };
  }
}

/** Why an action was refused, when it was refused and did not just break. */
export const codeOf = (e: unknown): string | null => (e instanceof ApiError ? ((e.getResponse() as { reason_code?: string }).reason_code ?? null) : null);
/** The next quarter of an hour: nobody plans something for 10:07. */
const quarter = (at: Date): Date => new Date(Math.ceil(at.getTime() / (15 * 60_000)) * 15 * 60_000);
const add = (cells: Map<string, number>, key: string): void => void cells.set(key, (cells.get(key) ?? 0) + 1);
const cellOf = ([key, score]: [string, number]): Cell => {
  const [day_of_week, hour] = key.split("|");
  return { day_of_week, hour_start: Number(hour), hour_end: Number(hour) + 1, score };
};

export function ratiosOf(blocks: Pick<Block, "event_type" | "start_at" | "end_at">[]): Ratios {
  const total = blocks.reduce((s, b) => s + minutesBetween(b.start_at, b.end_at), 0);
  return Object.fromEntries(["deep_work", "admin", "meetings", "break", "personal"].map((kind) => {
    const own = blocks.filter((b) => shareOf(b.event_type) === `${kind}_pct`).reduce((s, b) => s + minutesBetween(b.start_at, b.end_at), 0);
    return [`${kind}_pct`, total ? Math.round((100 * own) / total) : 0];
  }));
}
/** What is further from its share than we let pass. */
export function missesOf(proposed: Ratios, targets: Ratios): Miss[] {
  return Object.entries(targets).flatMap(([name, target]) => {
    if (typeof target !== "number") return [];
    const key = name.endsWith("_pct") ? name : `${name}_pct`;
    const delta = (proposed[key] ?? 0) - Math.trunc(target);
    return Math.abs(delta) > LIMITS.tolerance ? [{ type: key.replace("_pct", ""), target_pct: Math.trunc(target), proposed_pct: proposed[key] ?? 0, delta_pct: delta }] : [];
  });
}
