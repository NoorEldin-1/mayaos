import { Injectable, Logger } from "@nestjs/common";
import type { rim_config } from "@prisma/client";
import { Db } from "../../common/db";
import { ApiError } from "../../common/http";
import { type ActionContext, ActionRegistry } from "../actions/registry";
import { addDays, DAY } from "../support";
import { RIM } from "./config";
import { RimCompetitors } from "./competitors.service";
import { RimExecutor } from "./executor.service";
import { RimGovernance } from "./governance.service";
import { RimSettings } from "./settings.service";
import { RimShield } from "./shield.service";
import { RimSword } from "./sword.service";

const PER_ROUND = 10;

/** The work of every hour, for the workspaces that switched it on. It asks and never acts: what goes out still waits for a person. */
@Injectable()
export class RimRounds {
  private readonly log = new Logger("rim");

  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly settings: RimSettings, private readonly governance: RimGovernance, private readonly shield: RimShield, private readonly sword: RimSword, private readonly competitors: RimCompetitors, private readonly executor: RimExecutor) {}

  async hourly(): Promise<void> {
    for (const config of await this.db.rim_config.findMany()) {
      const org = config.organization_id;
      const workspace = await this.db.organizations.findFirst({ where: { id: org, suspended_at: null }, select: { id: true } });
      if (!workspace || !(await this.registry.enabled(org, "reputation"))) continue;
      // Free, and true of what was approved earlier even after the background was switched off.
      await this.attempt(org, "settle", () => this.governance.settle(org));
      if (due(config.last_sweep_at, 24)) await this.attempt(org, "outcomes", async () => {
        await this.executor.outcomes(org);
        await this.db.rim_config.update({ where: { organization_id: org }, data: { last_sweep_at: new Date() } });
      });
      if (config.enabled) await this.look(org, config);
    }
  }

  private async look(org: string, config: rim_config): Promise<void> {
    const ctx: ActionContext = { organizationId: org, me: null, via: "job" };
    const features = await this.settings.features(org);
    if (features.shield) await this.attempt(org, "recovery", () => this.complaints(ctx));
    if (features.shield && due(config.last_drift_at, features.drift_hours)) await this.attempt(org, "drift", () => this.stamped(org, "last_drift_at", () => this.shield.drift(ctx)));
    if (features.sword_vulnerability) await this.attempt(org, "hunt", () => this.sword.hunt(ctx));
    if (features.sword_feature_gap && due(config.last_gap_at, 168)) await this.attempt(org, "gaps", () => this.stamped(org, "last_gap_at", () => this.sword.gaps(ctx)));
    if (features.auto_competitors !== 0 && due(config.last_discovery_at, RIM.discovery.days * 24)) await this.attempt(org, "discovery", () => this.stamped(org, "last_discovery_at", () => this.competitors.discover(ctx)));
  }

  /** Written down first: one that fails waits for its next turn, and does not cost money every hour. */
  private async stamped(org: string, field: "last_drift_at" | "last_gap_at" | "last_discovery_at", work: () => Promise<unknown>): Promise<unknown> {
    await this.db.rim_config.update({ where: { organization_id: org }, data: { [field]: new Date() } });
    return work();
  }

  /** The unhappy tickets of the last day. Each one is read once. */
  private async complaints(ctx: ActionContext): Promise<void> {
    const org = ctx.organizationId;
    const tickets = await this.db.support_tickets.findMany({ where: { organization_id: org, sentiment: { in: ["negative", "angry"] }, status: { in: ["open", "in_progress", "escalated"] }, created_at: { gte: addDays(new Date(), -1) } }, orderBy: { created_at: "desc" }, take: 50, select: { id: true } });
    const seen = new Set((await this.db.support_action_log.findMany({ where: { organization_id: org, action: "recovery_read", ticket_id: { in: tickets.map((t) => t.id) } }, select: { ticket_id: true } })).map((r) => r.ticket_id));
    for (const { id } of tickets.filter((t) => !seen.has(t.id)).slice(0, PER_ROUND)) {
      const result = await this.shield.recover(ctx, { ticket_id: id });
      // When the AI was away the ticket is read in the next round.
      if (!result.ai_failure) await this.db.support_action_log.create({ data: { organization_id: org, ticket_id: id, action: "recovery_read", details: { result: result.action, ...("reason" in result ? { reason: result.reason } : {}) } } });
    }
  }

  /** What one workspace may not do, or what breaks for it, is no matter of the others. */
  private async attempt(org: string, what: string, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (e) {
      if (!(e instanceof ApiError)) this.log.error(`${what} ${org}: ${(e as Error).message}`);
    }
  }
}

const due = (last: Date | null, hours: number): boolean => !last || last.getTime() <= Date.now() - hours * (DAY / 24) + 5 * 60_000;
