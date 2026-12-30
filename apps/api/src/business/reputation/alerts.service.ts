import { Injectable } from "@nestjs/common";
import type { Prisma, reputation_alerts } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { refuse } from "../actions/registry";
import { Events } from "../events";
import { addDays } from "../support";

export const ALERTS = ["crisis", "negative_spike", "response_delay", "quality_drop", "escalation_surge", "positive_trend"] as const;
export const LEVELS = ["low", "medium", "high", "critical"] as const;
export const ALERT_STATUSES = ["active", "acknowledged", "resolved", "dismissed"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
interface Raised { type: string; severity: (typeof LEVELS)[number]; title: string; description?: string | null; data?: object }

/** What somebody has to look at. */
@Injectable()
export class ReputationAlerts {
  constructor(private readonly db: Db, private readonly events: Events) {}

  /** One thing is told once: not while the last alert about it is open, and not twice in a day. */
  async raise(org: string, alert: Raised): Promise<reputation_alerts | null> {
    const again = await this.db.reputation_alerts.findFirst({
      where: { organization_id: org, alert_type: alert.type, OR: [{ status: { in: ["active", "acknowledged"] } }, { created_at: { gte: addDays(new Date(), -1) } }] }, select: { id: true },
    });
    if (again) return null;
    return this.db.reputation_alerts.create({
      data: { organization_id: org, alert_type: alert.type, severity: alert.severity, title: cut(alert.title, 200), description: alert.description || null, source_data: alert.data as Prisma.InputJsonObject | undefined },
    });
  }

  tell(org: string, text: string): Promise<void> {
    return this.events.tellAdmins(org, "reputation_crisis", text, "/reputation-intelligence#health");
  }

  list(org: string, status: string): Promise<reputation_alerts[]> {
    return this.db.reputation_alerts.findMany({ where: { organization_id: org, ...(status === "all" ? {} : { status }) }, orderBy: { created_at: "desc" }, take: 100 });
  }

  async update(org: string, userId: string | null, id: string, status: string): Promise<reputation_alerts> {
    if (!(ALERT_STATUSES as readonly string[]).includes(status)) throw refuse("INVALID_STATUS", "Choose active, acknowledged, resolved or dismissed.");
    const row = await this.db.reputation_alerts.findFirst({ where: { id, organization_id: org } });
    if (!row) throw refuse("ALERT_NOT_FOUND", "This alert is not here.");
    const over = status === "resolved" || status === "dismissed";
    return this.db.reputation_alerts.update({ where: { id }, data: { status, resolved_at: over ? new Date() : null, resolved_by: over ? userId : null } });
  }
}
