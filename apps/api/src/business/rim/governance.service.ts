import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { refuse } from "../actions/registry";
import { Events } from "../events";
import { newCorrelation } from "../hub/governance";
import { today } from "../support";
import { type Learner, RIM, type Skill, SKILLS } from "./config";
import { RimLearning } from "./learning.service";

export const RIM_SOURCE = "ai-reputation";
export const RIM_ACTION = "rim_action";
type Full = "too_many_waiting" | "same_type_today" | "too_many_this_hour" | "too_many_today";
const FULL: Record<Full, string> = {
  too_many_waiting: "Too many suggestions wait for a decision already. Decide about those first.", same_type_today: "Enough suggestions of this kind were made today. Try again tomorrow.",
  too_many_this_hour: "Too many suggestions were made within an hour. Try again later.", too_many_today: "Too many suggestions were made today. Try again tomorrow.",
};
const HOW_BAD = { immediate: 0.95, high: 0.8, normal: 0.6 } as const;

/** Nothing here reaches a customer or the public before a person said yes to it in the operations hub. */
@Injectable()
export class RimGovernance {
  constructor(private readonly db: Db, private readonly events: Events, private readonly cache: Cache, private readonly learning: RimLearning) {}

  /** Null when one more may be asked. Looked at before the AI is, so that nothing is paid for that cannot be shown. */
  async full(org: string, skill: Skill): Promise<Full | null> {
    const count = (where: Prisma.operations_intakeWhereInput) => this.db.operations_intake.count({ where: { organization_id: org, tag_source: RIM_SOURCE, ...where } });
    const [waiting, same, hour, day] = await Promise.all([
      count({ intake_status: "pending_approval" }), count({ tag: skill, created_at: { gte: today() } }), count({ created_at: { gte: new Date(Date.now() - 3_600_000) } }), count({ created_at: { gte: today() } }),
    ]);
    const most = RIM.governance;
    return waiting >= most.waiting ? "too_many_waiting" : same >= most.sameTypeDay ? "same_type_today" : hour >= most.hour ? "too_many_this_hour" : day >= most.day ? "too_many_today" : null;
  }

  async room(org: string, skill: Skill): Promise<void> {
    const full = await this.full(org, skill);
    if (full) throw refuse("APPROVALS_FULL", FULL[full], { reason: full });
  }

  /** One round at a time for a workspace: the limits are counted, and two at once would both find room. */
  async alone<T>(org: string, skill: Learner, work: () => Promise<T>): Promise<T> {
    const done = await this.cache.withLock(`rim:${org}:${skill}`, 300, async () => ({ value: await work() }));
    if (!done) throw refuse("BUSY", "This is being worked out right now. Try again in a moment.");
    return done.value;
  }

  /** The id of the request, or null when there is no room. */
  async ask(org: string, skill: Skill, recordId: string, about: { title: string; content: string; urgency?: keyof typeof HOW_BAD }): Promise<string | null> {
    if (await this.full(org, skill)) return null;
    const title = cut(about.title, 200);
    const { id } = await this.db.operations_intake.create({
      data: {
        organization_id: org, intake_status: "pending_approval", channel: "reputation", pending_reason: "criticality", criticality_score: HOW_BAD[about.urgency ?? "high"], confidence_score: 0.9, source_type: "per_message", tag: skill, tag_source: RIM_SOURCE,
        correlation_id: newCorrelation(), subject: title, link: "/reputation-intelligence#guard",
        ai_suggested_actions: [{ type: RIM_ACTION, parameters: { source_skill: skill, source_record_id: recordId, content: cut(about.content, 4000) } }],
      },
    });
    await this.events.tellManagers(org, "ops_approval_needed", `Approval needed: ${title}`, "/operations-hub#approvals");
    return id;
  }

  /** What was turned down, or waited too long, in the hub is said so here as well. */
  async settle(org: string): Promise<void> {
    for (const skill of SKILLS) {
      const table = tableOf(this.db, skill);
      const waiting = await table.findMany({ where: { organization_id: org, status: "pending_approval", intake_id: { not: null } }, select: { id: true, intake_id: true } });
      if (!waiting.length) continue;
      const over = await this.db.operations_intake.findMany({ where: { id: { in: waiting.map((w) => w.intake_id!) }, intake_status: { in: ["cancelled", "expired"] }, deleted_at: undefined }, select: { id: true, intake_status: true } });
      for (const intake of over) {
        const row = waiting.find((w) => w.intake_id === intake.id)!;
        const rejected = intake.intake_status === "cancelled";
        const { count } = await table.updateMany({ where: { id: row.id, status: "pending_approval" }, data: { status: rejected ? "rejected" : "expired" } });
        if (count && rejected) await this.learning.record(org, skill, row.id, "tenant_rejected");
      }
    }
  }
}

/** What the four tables have in common. */
interface Records {
  findMany(args: { where: object; select?: object; take?: number }): Promise<{ id: string; intake_id: string | null; executed_at?: Date | null }[]>;
  findFirst(args: { where: object; select?: object }): Promise<{ id: string } | null>;
  updateMany(args: { where: object; data: object }): Promise<{ count: number }>;
}
export const tableOf = (db: Db, skill: Skill): Records =>
  ({ trigger_recovery: db.rim_recovery_candidates, hunt_competitor_vulnerability: db.rim_competitor_events, monitor_pricing: db.rim_competitor_prices, predict_strike: db.rim_strike_predictions })[skill] as unknown as Records;
