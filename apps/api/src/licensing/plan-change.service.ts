import { Injectable } from "@nestjs/common";
import { type organizations } from "@prisma/client";
import { QuotaService } from "../ai/quota.service";
import { Db } from "../common/db";
import { SeatsService } from "../workspace/seats.service";
import { LICENSING, tierOf } from "./config";
import { Licenses, SECTION_KEYS } from "./licenses.service";
import { METER_KEYS } from "./meters.service";

/** What another plan would take away, told before it happens. */
@Injectable()
export class PlanChange {
  constructor(private readonly db: Db, private readonly licenses: Licenses, private readonly seats: SeatsService, private readonly quota: QuotaService) {}

  async preview(org: organizations, plan: string) {
    const [used, current, license, rows, included, now] = await Promise.all([
      this.seats.used(org.id), this.seats.limit(org.id), this.licenses.row(org.id), this.db.workspace_modules.findMany({ where: { organization_id: org.id, enabled: false }, select: { module: true } }), this.licenses.planSections(plan), this.licenses.planSections(tierOf(org)),
    ]);
    // Seats written for this workspace alone stay with it, whatever the plan.
    const next = org.seat_limit ?? (await this.seats.ofPlan(plan));
    const over_by = next === null ? 0 : Math.max(0, used - next);
    const off = new Set(rows.map((r) => r.module));
    const has = (list: string[] | null, s: string) => list === null || list.includes(s);
    const modules_locked = Array.isArray(license?.modules_override) ? [] : SECTION_KEYS.filter((s) => !off.has(s) && has(now, s) && !has(included, s));
    const [mine, theirs] = await Promise.all([tierOf(org), plan].map((key) => this.quota.planLimits({ id: org.id, subscription_tier: key })));
    const counts_tightened = Object.fromEntries(METER_KEYS.flatMap((m) => {
      const [a, b] = [mine.feature_counts?.[m] ?? null, theirs.feature_counts?.[m] ?? null];
      return b !== null && (a === null || b < a) ? [[m, { current: a, new: b }]] : [];
    }));
    return { plan, blocked: LICENSING.enforced() && over_by > 0, seats: { used, current, new: next, over_by }, modules_locked, counts_tightened, overflow_days: LICENSING.overflowDays() };
  }
}
