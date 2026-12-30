import { Injectable } from "@nestjs/common";
import type { Prisma, rim_learning_metrics } from "@prisma/client";
import { Db } from "../../common/db";
import { Events } from "../events";
import { type Learner, type Outcome, RIM } from "./config";

const HERE = "/reputation-intelligence#guard";
const bounded = (n: number): number => Math.max(RIM.learning.least, Math.min(RIM.learning.most, n));

/** What came of a suggestion makes the next one of its kind more or less sure. No AI. */
@Injectable()
export class RimLearning {
  constructor(private readonly db: Db, private readonly events: Events) {}

  /** The same outcome of the same thing counts once. */
  async record(org: string, skill: Learner, recordId: string, outcome: Outcome, about: { metrics?: Record<string, unknown>; tags?: string[]; confidence?: number | null } = {}): Promise<rim_learning_metrics> {
    const said = { organization_id: org, skill_name: skill, source_record_id: recordId, actual_outcome: outcome };
    const before = await this.db.rim_learning_metrics.findFirst({ where: said });
    if (before) return before;
    const row = await this.db.rim_learning_metrics.create({ data: { ...said, prediction_confidence: about.confidence, outcome_metrics: about.metrics as Prisma.InputJsonObject | undefined, learning_tags: (about.tags ?? []).filter(Boolean) } });
    await this.update(row);
    return this.db.rim_learning_metrics.findUniqueOrThrow({ where: { id: row.id } });
  }

  /** Worked out once. */
  async update(row: rim_learning_metrics): Promise<{ confidence_delta: number; pattern_detected: boolean; pattern?: string | null }> {
    if (row.confidence_delta !== null) return { confidence_delta: row.confidence_delta, pattern_detected: false };
    const confidence_delta = bounded(deltaOf(row.skill_name, row.actual_outcome, (row.outcome_metrics ?? {}) as { roi?: unknown }));
    await this.db.rim_learning_metrics.update({ where: { id: row.id }, data: { confidence_delta } });
    const pattern = await this.pattern(row);
    return { confidence_delta, pattern_detected: pattern !== null, pattern };
  }

  /** Between -0.2 and 0.3. What is alike counts alone once there is enough of it. */
  async boost(org: string, skill: Learner, tags: string[] = []): Promise<number> {
    const rows = await this.recent(org, skill);
    if (!rows.length) return 0;
    const alike = tags.length ? rows.filter((r) => r.learning_tags.some((t) => tags.includes(t))) : rows;
    const use = alike.length >= RIM.learning.samples ? alike : rows;
    return bounded(use.reduce((s, r) => s + r.confidence_delta!, 0) / use.length);
  }

  private recent(org: string, skill: string) {
    const since = new Date();
    since.setUTCMonth(since.getUTCMonth() - RIM.learning.months);
    return this.db.rim_learning_metrics.findMany({ where: { organization_id: org, skill_name: skill, confidence_delta: { not: null }, created_at: { gte: since } }, select: { confidence_delta: true, learning_tags: true } });
  }

  /** At least five of one kind that all went the same way. */
  private async pattern(row: rim_learning_metrics): Promise<string | null> {
    const [tag] = row.learning_tags;
    if (!tag) return null;
    const deltas = (await this.recent(row.organization_id, row.skill_name)).filter((r) => r.learning_tags.includes(tag)).map((r) => r.confidence_delta!);
    if (deltas.length < RIM.learning.samples) return null;
    const mean = deltas.reduce((s, d) => s + d, 0) / deltas.length;
    // Nothing was learned from what nobody could judge.
    if (!mean || Math.sqrt(deltas.reduce((s, d) => s + (d - mean) ** 2, 0) / deltas.length) >= 0.05) return null;
    const text = `${row.skill_name} actions tagged '${tag}' consistently ${mean < 0 ? "underperform" : "succeed"} (${deltas.length} recent samples).`;
    // Said when it is found, not again for each one after it.
    if (deltas.length === RIM.learning.samples) await this.events.tellManagers(row.organization_id, "rim_insight", text, HERE);
    return text;
  }
}

export function deltaOf(skill: string, outcome: string, metrics: { roi?: unknown }): number {
  if (skill === "hunt_competitor_vulnerability") {
    const roi = Number(metrics.roi) || 0;
    return roi > 3 ? 0.2 : roi > 1 ? 0.05 : roi >= 0.5 ? -0.05 : outcome === "not_evaluated" ? 0 : -0.15;
  }
  const table: Record<string, Record<string, number>> = {
    trigger_recovery: { success: 0.08, paradox_confirmed: 0.15, failed: -0.1 },
    predict_strike: { success: 0.15, partial: 0.05, failed: -0.1 },
    analyze_feature_gap: { success: 0.1, tenant_rejected: -0.02 },
    detect_semantic_drift: { success: 0.1, failed: -0.05 },
    monitor_pricing: { success: 0.08, failed: -0.05, tenant_rejected: -0.03 },
    competitor_auto_discovery: { tenant_rejected: -0.05 },
  };
  return table[skill]?.[outcome] ?? 0;
}
