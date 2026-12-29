import { Injectable, Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { cut } from "../common/http";
import { PublishQueue } from "../posts/publish.queue";
import { NotificationService } from "../workspace/notifications";

export const TRIGGERS = [
  "manual", "schedule", "message.received", "lead.created", "deal.won", "ticket.created", "order.confirmed", "stock.low", "invoice.overdue", "contract.ending", "review.negative",
] as const;
export type Trigger = (typeof TRIGGERS)[number];
export type EventData = Record<string, string | number | null | undefined>;

/** What happened in a workspace: the activity log, the automations it starts, and who is told. */
@Injectable()
export class Events {
  private readonly log = new Logger("events");

  constructor(private readonly db: Db, private readonly queue: PublishQueue, private readonly notifications: NotificationService) {}

  /** Starts the active automations that wait for this. Never throws: the work that caused it is already done. */
  async emit(organizationId: string, trigger: Trigger, data: EventData): Promise<void> {
    try {
      const rows = await this.db.automations.findMany({ where: { organization_id: organizationId, trigger, active: true } });
      for (const row of rows) if (matches(row.config, data)) await this.start(row, data);
    } catch (e) {
      this.log.error(`${trigger}: ${(e as Error).message}`);
    }
  }

  async start(automation: { id: string; organization_id: string }, data: EventData) {
    const run = await this.db.automation_runs.create({ data: { organization_id: automation.organization_id, automation_id: automation.id, data: data as Prisma.InputJsonObject } });
    // Steps send and publish things, so a run is never repeated on its own.
    await this.queue.queue.add("automation-run", { id: run.id }, { attempts: 1 });
    return run;
  }

  async record(organizationId: string, userId: string | null, action: string, entity: string, entityId?: string | null, label?: string | null): Promise<void> {
    await this.db.activity_log.create({ data: { organization_id: organizationId, user_id: userId, action, entity, entity_id: entityId, label: label && cut(label, 200) } });
  }

  async tell(organizationId: string, userId: string, type: string, text: string, url: string): Promise<void> {
    const member = await this.db.user_organizations.findFirst({ where: { organization_id: organizationId, user_id: userId, disabled: false, user: { deleted_at: null } }, include: { user: true } });
    if (member) await this.notifications.notify(member.user, organizationId, type, text, url);
  }

  async tellAdmins(organizationId: string, type: string, text: string, url: string): Promise<void> {
    const rows = await this.db.user_organizations.findMany({ where: { organization_id: organizationId, disabled: false, role: { in: ["ADMIN", "SUPERADMIN"] }, user: { deleted_at: null } }, include: { user: true } });
    for (const { user } of rows) await this.notifications.notify(user, organizationId, type, text, url);
  }
}

/** `contains` is a comma-separated list: one of the words is enough. */
function matches(config: unknown, data: EventData): boolean {
  const words = String((config as { contains?: string } | null)?.contains ?? "").split(/[,،]/).map((w) => w.trim().toLowerCase()).filter(Boolean);
  const text = String(data.text ?? "").toLowerCase();
  return !words.length || words.some((w) => text.includes(w));
}
