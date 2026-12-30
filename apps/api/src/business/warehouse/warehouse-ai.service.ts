import { Injectable, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { aiError, type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ChannelSender } from "../../messaging/sender.service";
import { ActionRegistry, refuse } from "../actions/registry";
import { localMinutes } from "../appointments.service";
import { spaceIn } from "../catalog/stock";
import { Events } from "../events";
import { WorkspacePrompts } from "../onboarding/prompts.service";
import { FACTS, isoDay, LANGUAGE, round2, settingsOf, todayAt } from "../support";
import { WarehouseAutopilot } from "./autopilot.service";
import { isoDate, itemsWhere } from "./items";
import { snapshot } from "./reports";

/** An answer of the AI is read kindly: a field of the wrong kind is empty, and never breaks the rest. */
const said = z.string().catch("");
const list = z.array(z.coerce.string()).catch([]);
const between = (low: number, high: number) => z.coerce.number().catch(0).transform((n) => Math.min(high, Math.max(low, Number.isFinite(n) ? n : 0)));
const percent = between(0, 100).transform(Math.trunc);
const count = between(0, 1e9);
const rows = <S extends z.ZodRawShape>(shape: S) => z.array(z.unknown()).catch([]).transform((all) => all.flatMap((r) => { const read = z.object(shape).safeParse(r); return read.success ? [read.data] : []; }));
const always = { summary: said, recommendations: list };

export const ANALYSES = ["demand_prediction", "anomaly_detection", "space_optimization", "reorder_suggestions"] as const;
type Analysis = (typeof ANALYSES)[number];
const TASK: Record<Analysis, string> = {
  demand_prediction: 'You analyse the supply of a warehouse. Predict the demand of the next 30 days from this snapshot. Return ONLY JSON: {"summary":"...","predictions":[{"sku":"...","predicted_demand":0,"confidence":0.0}],"recommendations":["..."]}',
  anomaly_detection: 'You look for what is wrong in a warehouse: losses, empty shelves, odd moves. Return ONLY JSON: {"risk_score":0,"summary":"...","anomalies":[{"type":"...","description":"...","severity":"low|medium|high"}],"recommendations":["..."]}',
  space_optimization: 'You are an expert in the space of a warehouse. Return ONLY JSON: {"overall_efficiency":0,"summary":"...","suggestions":["..."],"recommendations":["..."]}',
  reorder_suggestions: 'You buy for a warehouse. Suggest what to buy again now. Return ONLY JSON: {"summary":"...","reorder_list":[{"sku":"...","quantity":0,"reason":"..."}],"total_estimated_cost":0,"recommendations":["..."]}',
};
const SHAPE = {
  demand_prediction: z.object({ ...always, predictions: rows({ sku: said, predicted_demand: count, confidence: between(0, 1) }) }),
  anomaly_detection: z.object({ ...always, risk_score: percent, anomalies: rows({ type: said, description: said, severity: said }) }),
  space_optimization: z.object({ ...always, overall_efficiency: percent, suggestions: list }),
  reorder_suggestions: z.object({ ...always, reorder_list: rows({ sku: said, quantity: count, reason: said }), total_estimated_cost: count.transform(round2) }),
};
const BRIEFED = "warehouse_briefing";
/** The AI may only speak up by itself. Buying, moving and prices stay with people. */
const BY_ITSELF = ["alert", "expiry_warning"];
export const OUTSIDE = ["whatsapp", "email", "sms"];

export interface Asker { organizationId: string; userId: string | null; language?: string | null }

@Injectable()
export class WarehouseAi {
  private readonly log = new Logger("warehouse-ai");

  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly autopilot: WarehouseAutopilot, private readonly sender: ChannelSender, private readonly events: Events, private readonly registry: ActionRegistry) {}

  private meta = (by: Asker, skill: string): AiCallMeta => ({ organizationId: by.organizationId, userId: by.userId, fn: "ai-warehouse", module: "warehouse", skill });
  private async system(by: Asker, task: string): Promise<string> {
    return [await this.prompts.systemFor("operations", by.organizationId), task, FACTS, by.language && `Write in ${LANGUAGE[by.language]}.`].filter(Boolean).join("\n\n");
  }
  private async json<T>(by: Asker, meta: AiCallMeta, task: string, data: object, schema: z.ZodType<T>): Promise<T | null> {
    return this.ai.json(meta, await this.system(by, task), JSON.stringify(data), schema, { temperature: 0.4, maxTokens: 3000 });
  }

  async analyse(by: Asker, type: Analysis) {
    const meta = this.meta(by, "ai_analysis");
    const answer = await this.json(by, meta, TASK[type], await snapshot(this.db, by.organizationId), SHAPE[type] as z.ZodType<{ summary: string; recommendations: string[] }>);
    if (!answer) return { analysis_type: type, ai_failure: true, ai_error: aiError(meta, true), summary: null };
    const { summary, recommendations, ...result } = answer;
    return { analysis_type: type, ai_failure: false, ai_error: null, summary, result, recommendations };
  }

  async chat(by: Asker, message: string | null | undefined) {
    if (!message?.trim()) throw refuse("MISSING_MESSAGE", "Write a question.", { field: "message" });
    const meta = this.meta(by, "ai_chat");
    const reply = await this.ai.text(meta, await this.system(by, "You answer questions about the warehouse of this business. Be short and practical, and use ONLY the warehouse data below."), `Question: ${message.trim()}\n\nWarehouse data:\n${JSON.stringify(await snapshot(this.db, by.organizationId))}`);
    return { reply, ai_failure: reply === null, ai_error: aiError(meta, reply === null) };
  }

  /** Finds a bin for what lies nowhere yet. What really lies in a bin decides whether it has room, whatever its counter says. */
  async assignBins(by: Asker, dryRun: boolean) {
    const org = by.organizationId;
    const loose = await itemsWhere(this.db, org, Prisma.sql`x.bin_id IS NULL AND x.quantity > 0`, Prisma.sql`ORDER BY x.velocity_score DESC, x.sku LIMIT 50`);
    if (!loose.length) return { assignments: [], applied: 0, ai_failure: false, note: "no unbinned items" };
    const room: { bin_code: string; id: string; warehouse_id: string; warehouse: string; capacity: number; current_count: number }[] = [];
    const places = await this.db.warehouses.findMany({ where: { organization_id: org, status: "active" }, select: { id: true, name: true } });
    for (const b of await this.db.warehouse_bins.findMany({ where: { organization_id: org, status: "available", warehouse_id: { in: places.map((w) => w.id) } }, orderBy: { code: "asc" }, take: 100 })) {
      const current_count = await this.db.inventory.count({ where: { bin_id: b.id } });
      if (b.capacity <= 0 || current_count < b.capacity) room.push({ bin_code: b.code, id: b.id, warehouse_id: b.warehouse_id, warehouse: places.find((w) => w.id === b.warehouse_id)!.name, capacity: b.capacity, current_count });
    }
    const meta = this.meta(by, "smart_bin_assign");
    const answer = await this.json(
      by, meta, 'You decide where goods lie in a warehouse. Give each item ONE bin of the warehouse it is in: what sells fast (high velocity_score) near shipping, the same category together, never more than the capacity (0 means no limit), and what expires soonest first. Return ONLY JSON: {"assignments":[{"sku":"...","bin_code":"..."}]}',
      { items: loose.map((i) => ({ sku: i.sku, category: i.category, warehouse: i.warehouse, velocity_score: i.velocity_score, expiry_date: isoDate(i.expiry_date) })), bins: room.map(({ bin_code, warehouse, capacity, current_count }) => ({ bin_code, warehouse, capacity, current_count })) },
      z.object({ assignments: rows({ sku: said, bin_code: said }) }),
    );
    if (!answer) return { assignments: [], applied: 0, ai_failure: true, ai_error: aiError(meta, true) };
    let applied = 0;
    if (!dryRun) {
      for (const a of answer.assignments) {
        const item = loose.find((i) => i.sku === a.sku);
        const bin = room.find((b) => b.bin_code === a.bin_code);
        if (!item || !bin || (item.warehouse_id && item.warehouse_id !== bin.warehouse_id)) continue;
        applied += await this.db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM warehouse_bins WHERE id = ${bin.id} FOR UPDATE`;
          const row = await tx.warehouse_bins.findUnique({ where: { id: bin.id } });
          if (!row || row.status !== "available" || (await spaceIn(tx, row)) < 1) return 0;
          return (await tx.inventory.updateMany({ where: { id: item.id, bin_id: null, warehouse_id: item.warehouse_id }, data: { bin_id: bin.id, warehouse_id: bin.warehouse_id } })).count;
        });
      }
    }
    return { assignments: answer.assignments, applied, ai_failure: false };
  }

  /** The AI says what needs doing now. It may only warn by itself, when it is sure enough and within the limits; everything else waits for a person. */
  async manage(by: Asker) {
    const org = by.organizationId;
    const settings = await this.autopilot.settings(org);
    const meta = this.meta(by, "ai_auto_manage");
    const answer = await this.json(
      by, meta, 'You manage this warehouse. Say what has to be done NOW, and only what is needed right now. Each action has a type (alert, expiry_warning, reorder, redistribute or price_adjust), a confidence from 0 to 1, a reason, and a sku when it is about one item. Return ONLY JSON: {"actions":[{"type":"...","confidence":0.0,"reason":"...","sku":"..."}],"health_score":0,"summary":"...","critical_issues":["..."],"recommendations":["..."]}',
      await snapshot(this.db, org), z.object({ actions: rows({ type: said, confidence: between(0, 1), reason: said, sku: said }), health_score: percent, summary: said, critical_issues: list }),
    );
    if (!answer) return { ai_failure: true, ai_error: aiError(meta, true), executed: [], recommendations: [] };
    let room = await this.autopilot.room(settings);
    const executed: object[] = [];
    const recommendations: object[] = [];
    for (const { type, confidence, reason, sku } of answer.actions) {
      const about = { type, confidence, reason, sku: sku || null };
      if (!BY_ITSELF.includes(type) || confidence < settings.min_confidence_to_execute || room <= 0) {
        recommendations.push({ ...about, executed: false });
        continue;
      }
      await this.autopilot.tell(org, `warehouse_${type}`, cut(`${type === "expiry_warning" ? "Expiry" : "Warehouse"}: ${reason || "Look at the warehouse."}`, 500));
      // Only a code that is really on a shelf, and only when people gave the autopilot the wheel.
      if (type === "expiry_warning" && settings.mode === "autopilot" && sku.trim()) {
        const [item] = await itemsWhere(this.db, org, Prisma.sql`LOWER(x.sku) = ${sku.trim().toLowerCase()} AND x.status NOT IN ('quarantine', 'discontinued')`);
        if (item) await this.db.inventory.update({ where: { id: item.id }, data: { status: "quarantine" } });
      }
      room--;
      executed.push(about);
    }
    await this.db.warehouse_autopilot_settings.update({ where: { organization_id: org }, data: { last_health_score: answer.health_score } });
    return { ai_failure: false, ai_error: null, health_score: answer.health_score, summary: answer.summary, executed, recommendations, critical_issues: answer.critical_issues };
  }

  private briefedSince = (org: string, since: Date) => this.db.activity_log.count({ where: { organization_id: org, action: BRIEFED, created_at: { gt: since } } });

  /** One in twelve hours. When the AI failed nothing is remembered, so it can be tried again. */
  async brief(by: Asker, recipient?: string | null) {
    const org = by.organizationId;
    if (await this.briefedSince(org, new Date(Date.now() - 12 * 3_600_000))) return { skipped: true, reason: "cooldown" };
    const meta = this.meta(by, "daily_briefing");
    const answer = await this.json(
      by, meta, 'You manage a warehouse and write what the team must know this morning. Return ONLY JSON: {"health_score":0,"summary":"...","highlights":["..."],"action_items":["..."],"risks":["..."]}',
      await snapshot(this.db, org), z.object({ health_score: percent, summary: said, highlights: list, action_items: list, risks: list }),
    );
    if (!answer) return { skipped: false, ai_failure: true, ai_error: aiError(meta, true) };
    const settings = await this.db.warehouse_autopilot_settings.update({ where: { organization_id: (await this.autopilot.settings(org)).organization_id }, data: { last_health_score: answer.health_score } });
    const summary = answer.summary || "The daily report of the warehouse is ready.";
    const dispatched = (await this.autopilot.room(settings)) > 0;
    if (dispatched) {
      await this.autopilot.tell(org, BRIEFED, cut(summary, 1000));
      if (recipient?.trim()) for (const channel of settings.briefing_channels as string[]) await this.sender.send(org, channel, recipient, { body: summary, ...(channel === "email" ? { subject: "Daily warehouse report" } : {}) }, { byPerson: Boolean(by.userId), key: `warehouse:briefing:${isoDay(await todayAt(this.db, org))}:${channel}` });
    }
    await this.events.record(org, by.userId, BRIEFED, "warehouse", null, summary);
    return { skipped: false, ai_failure: false, ai_error: null, health_score: answer.health_score, summary, highlights: answer.highlights, action_items: answer.action_items, risks: answer.risks, dispatched };
  }

  /** In the bell, and outside when somebody was named. */
  async notify(by: Asker, input: { message?: string | null; title?: string | null; channels: string[]; recipient?: string | null }) {
    const org = by.organizationId;
    const message = input.message?.trim();
    if (!message) throw refuse("MISSING_MESSAGE", "Write a message.", { field: "message" });
    await this.autopilot.tell(org, "warehouse_alert", cut(input.title?.trim() ? `${input.title.trim()}: ${message}` : message, 1000));
    const [sent, blocked]: [string[], string[]] = [[], []];
    const to = input.recipient?.trim();
    for (const channel of to ? [...new Set(input.channels)].filter((c) => OUTSIDE.includes(c)) : []) {
      const out = await this.sender.send(org, channel, to!, { body: message, ...(channel === "email" ? { subject: input.title?.trim() || "Warehouse" } : {}) }, { byPerson: Boolean(by.userId), key: `warehouse:notify:${message}:${channel}:${to}` });
      if (out.sent) sent.push(channel);
      else blocked.push(`${channel}:${out.reason}`);
    }
    return { in_app: true, sent, blocked };
  }

  /** In the morning of each workspace that switched the autopilot on. A failure is tried again at the next round, until noon has long passed. */
  async tick(now = new Date()): Promise<void> {
    for (const s of await this.db.warehouse_autopilot_settings.findMany({ where: { mode: { not: "off" }, daily_briefing_enabled: true } })) {
      const org = s.organization_id;
      try {
        const { timezone, language } = await settingsOf(this.db, org);
        const [hours, minutes] = s.briefing_time.split(":").map(Number);
        const late = localMinutes(now, timezone) - (hours * 60 + minutes);
        if (late < 0 || late >= 4 * 60 || !(await this.registry.enabled(org, "warehouse"))) continue;
        await this.brief({ organizationId: org, userId: null, language });
      } catch (e) {
        this.log.warn(`${org}: ${(e as Error).message}`);
      }
    }
  }
}
