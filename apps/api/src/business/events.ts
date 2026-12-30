import { AsyncLocalStorage } from "async_hooks";
import { Injectable, Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { cut } from "../common/http";
import { PublishQueue } from "../posts/publish.queue";
import { NotificationService } from "../workspace/notifications";
import { flowPayload } from "./automations/payload";

export const TRIGGERS = [
  "manual", "schedule", "message.received", "lead.created", "deal.won", "ticket.created", "order.confirmed", "order.paid", "stock.low", "invoice.sent", "invoice.overdue", "contract.ending", "review.negative",
  "appointment.booked", "deal.lost", "invoice.paid", "ticket.solved", "site.down", "customer.converted", "conversation.created", "task.created",
] as const;
export type Trigger = (typeof TRIGGERS)[number];
export type EventData = Record<string, string | number | null | undefined>;

export const FIELDS = ["name", "text", "title", "amount", "phone", "email", "channel", "ai_text"] as const;
export const OPS = ["contains", "not_contains", "equals", "more", "less", "filled", "empty"] as const;
export interface Condition {
  field: string;
  op: (typeof OPS)[number];
  value?: string | null;
}

/** The run under way, while a drawn automation works. What it does starts no other automation, or two of them could start each other for ever. */
export const flowScope = new AsyncLocalStorage<string>();
export type StartedBy = "manual" | "schedule" | "webhook" | "event" | "replay";

/** What happened in a workspace: the activity log, the automations it starts, and who is told. */
@Injectable()
export class Events {
  private readonly log = new Logger("events");

  constructor(private readonly db: Db, private readonly queue: PublishQueue, private readonly notifications: NotificationService) {}

  /** Starts the active automations that wait for this. Never throws: the work that caused it is already done. */
  async emit(organizationId: string, trigger: Trigger, data: EventData): Promise<void> {
    if (flowScope.getStore()) return;
    try {
      const rows = await this.db.automations.findMany({ where: { organization_id: organizationId, trigger, active: true } });
      const full = rows.some((r) => r.kind === "graph") ? await flowPayload(this.db, organizationId, trigger, data) : data;
      for (const row of rows) if (matches(row.config, data)) await this.start(row, row.kind === "graph" ? full : data);
      if (trigger === "message.received" && (await this.db.automation_rules.count({ where: { organization_id: organizationId, trigger_type: "message_received", enabled: true } }))) await this.queue.queue.add("automation-rule-message", { organizationId, data }, { attempts: 1 });
    } catch (e) {
      this.log.error(`${trigger}: ${(e as Error).message}`);
    }
  }

  async start(automation: { id: string; organization_id: string; kind?: string }, data: object, { by = "event", userId = null }: { by?: StartedBy; userId?: string | null } = {}) {
    const run = await this.db.automation_runs.create({ data: { organization_id: automation.organization_id, automation_id: automation.id, data: data as Prisma.InputJsonObject, started_by: by, user_id: userId } });
    // Steps send and publish things, so a run is never repeated on its own. A drawing may loop for long, so it waits with the slow work.
    await (automation.kind === "graph" ? this.queue.slow : this.queue.queue).add("automation-run", { id: run.id }, { attempts: 1 });
    return run;
  }

  taskAdded(task: { id: string; organization_id: string; title: string; status: string; due_at: Date | null }): Promise<void> {
    return this.emit(task.organization_id, "task.created", { id: task.id, task_id: task.id, title: task.title, task_title: task.title, status: task.status, due_date: task.due_at?.toISOString().slice(0, 10) ?? null });
  }

  async timezone(organizationId: string): Promise<string> {
    return (await this.db.business_settings.findUnique({ where: { organization_id: organizationId }, select: { timezone: true } }))?.timezone ?? "UTC";
  }

  async record(organizationId: string, userId: string | null, action: string, entity: string, entityId?: string | null, label?: string | null): Promise<void> {
    await this.db.activity_log.create({ data: { organization_id: organizationId, user_id: userId, action, entity, entity_id: entityId, label: label && cut(label, 200) } });
  }

  /** Work that nobody waits for: it is tried again when it fails. */
  async later(name: string, data: object): Promise<void> {
    await this.queue.queue.add(name, data, { attempts: 3, backoff: { type: "exponential", delay: 15_000 } });
  }

  async tell(organizationId: string, userId: string, type: string, text: string, url: string): Promise<void> {
    const member = await this.db.user_organizations.findFirst({ where: { organization_id: organizationId, user_id: userId, disabled: false, user: { deleted_at: null } }, include: { user: true } });
    if (member) await this.notifications.notify(member.user, organizationId, type, text, url);
  }

  tellAdmins(organizationId: string, type: string, text: string, url: string): Promise<void> {
    return this.tellRoles(["ADMIN", "SUPERADMIN"], organizationId, type, text, url);
  }

  /** Those who may decide about what the AI suggests. */
  tellManagers(organizationId: string, type: string, text: string, url: string): Promise<void> {
    return this.tellRoles(["MANAGER", "ADMIN", "SUPERADMIN"], organizationId, type, text, url);
  }

  private async tellRoles(roles: string[], organizationId: string, type: string, text: string, url: string): Promise<void> {
    const rows = await this.db.user_organizations.findMany({ where: { organization_id: organizationId, disabled: false, role: { in: roles }, user: { deleted_at: null } }, include: { user: true } });
    for (const { user } of rows) await this.notifications.notify(user, organizationId, type, text, url);
  }
}

const wordsOf = (value: unknown): string[] => String(value ?? "").split(/[,،]/).map((w) => w.trim().toLowerCase()).filter(Boolean);

/** Whether what happened passes one condition. A list of words needs one of them. */
export function holds({ field, op, value }: Condition, data: EventData): boolean {
  const have = String(data[field] ?? "").trim().toLowerCase();
  const want = String(value ?? "").trim().toLowerCase();
  const found = wordsOf(value).some((w) => have.includes(w));
  switch (op) {
    case "contains":
      return found;
    case "not_contains":
      return !found;
    case "equals":
      return have === want || (have !== "" && want !== "" && Number(have) === Number(want));
    case "more":
      return have !== "" && Number(have) > Number(want);
    case "less":
      return have !== "" && Number(have) < Number(want);
    case "filled":
      return have !== "";
    case "empty":
      return have === "";
  }
}

/** The words the message must have one of, and every condition. */
export function matches(config: unknown, data: EventData): boolean {
  const { contains, conditions } = (config ?? {}) as { contains?: string | null; conditions?: Condition[] | null };
  return (!wordsOf(contains).length || holds({ field: "text", op: "contains", value: contains }, data)) && (conditions ?? []).every((c) => holds(c, data));
}
