import { Injectable } from "@nestjs/common";
import { Db } from "../common/db";
import { PublishQueue } from "../posts/publish.queue";
import { BillingService } from "./billing.service";
import { ReputationService } from "./reputation.service";
import { Actor, addDays, hasRole, today } from "./support";

export interface Attention {
  key: string;
  count: number;
  href: string;
  level: "high" | "medium";
}

@Injectable()
export class OperationsService {
  constructor(private readonly db: Db, private readonly queue: PublishQueue, private readonly reputation: ReputationService, private readonly billing: BillingService) {}

  /** Everything that waits for a person, from every section this person may see. */
  async overview(me: Actor) {
    const own = { organization_id: me.org.id };
    const now = new Date();
    const admin = hasRole(me.role, "ADMIN");
    const week = addDays(now, -7);
    const count = async (key: string, href: string, level: Attention["level"], work: Promise<number>, allowed = true): Promise<Attention> => ({ key, href, level, count: allowed ? await work : 0 });
    const none = Promise.resolve(0);
    const items = await Promise.all([
      count("posts_failed", "/calendar", "high", this.db.posts.count({ where: { ...own, state: "ERROR", updated_at: { gte: week } } })),
      count("channels_expired", "/integrations", "high", this.db.integrations.count({ where: { ...own, OR: [{ disabled: true }, { token_expiration: { lt: now }, refresh_token: null }] } })),
      count("automations_failed", "/smart-automations", "high", this.db.automation_runs.count({ where: { ...own, status: "failed", created_at: { gte: week } } })),
      count("tickets_late", "/support", "high", this.db.support_tickets.count({ where: { ...own, status: { in: ["open", "pending"] }, first_reply_at: null, due_at: { lt: now } } })),
      count("tasks_late", "/time", "medium", this.db.work_tasks.count({ where: { ...own, status: { not: "done" }, due_at: { lt: now }, ...(admin ? {} : { OR: [{ assignee_id: me.user.id }, { assignee_id: null }] }) } })),
      count("messages_unread", "/inbox", "medium", this.db.conversations.count({ where: { ...own, unread_count: { gt: 0 } } })),
      count("stock_low", "/products", "medium", this.lowStock(me.org.id)),
      count("invoices_late", "/finance", "high", admin ? this.db.finance_invoices.count({ where: { ...own, status: "sent", due_on: { lt: today() } } }) : none),
      count("budgets_over", "/finance#budgets", "medium", admin ? this.billing.budgets(me.org.id).then((b) => b.filter((x) => x.spent > x.amount).length) : none),
      count("purchases_late", "/products#purchases", "medium", admin ? this.db.purchase_orders.count({ where: { ...own, status: "ordered", expected_on: { lt: today() } } }) : none),
      count("follow_ups", "/sales#follow-up", "medium", this.db.crm_contacts.count({ where: { ...own, follow_up_on: { lte: today() } } })),
      count("contracts_ending", "/legal-advisor", "medium", admin ? this.db.legal_documents.count({ where: { ...own, status: "active", ends_on: { gte: today(), lte: addDays(now, 30) } } }) : none),
      count("obligations_due", "/legal-advisor#dates", "medium", admin ? this.db.legal_obligations.count({ where: { ...own, done: false, due_on: { lte: addDays(today(), 7) } } }) : none),
      count("papers_ending", "/hr#papers", "medium", admin ? this.db.hr_papers.count({ where: { ...own, expires_on: { lte: addDays(today(), 30) } } }) : none),
      count("appointments_soon", "/call-center#appointments", "medium", this.db.appointments.count({ where: { ...own, status: "booked", starts_at: { gte: now, lte: addDays(now, 1) } } })),
      count("sites_down", "/website#watch", "high", this.db.site_monitors.count({ where: { ...own, down_since: { not: null } } })),
      count("leaves_waiting", "/hr", "medium", admin ? this.db.hr_leaves.count({ where: { ...own, status: "pending" } }) : none),
      count("reputation_crisis", "/reputation-intelligence", "high", this.reputation.summary(me.org.id).then((s) => Number(s.crisis))),
    ]);
    const [automations, runs, queued] = await Promise.all([
      this.db.automations.count({ where: { ...own, active: true } }),
      this.db.automation_runs.groupBy({ by: ["status"], where: { ...own, created_at: { gte: week } }, _count: { _all: true } }),
      this.db.posts.count({ where: { ...own, state: "QUEUE" } }),
    ]);
    return { attention: items.filter((i) => i.count > 0).sort((a, b) => a.level.localeCompare(b.level)), automations_active: automations, runs_week: Object.fromEntries(runs.map((r) => [r.status, r._count._all])), posts_queued: queued };
  }

  /** What the team and the system did lately. Admin sections stay with admins. */
  async activity(me: Actor) {
    const hidden = hasRole(me.role, "ADMIN") ? [] : ["employees", "jobs", "candidates", "invoices", "expenses", "documents", "bank", "leaves", "recurring", "budgets", "suppliers", "purchases", "papers", "appraisals", "templates", "obligations"];
    const rows = await this.db.activity_log.findMany({ where: { organization_id: me.org.id, entity: { notIn: hidden } }, orderBy: { created_at: "desc" }, take: 40 });
    const users = await this.db.users.findMany({ where: { id: { in: rows.flatMap((r) => r.user_id ?? []) }, deleted_at: undefined }, select: { id: true, name: true } });
    return rows.map((r) => ({ id: r.id, action: r.action, entity: r.entity, label: r.label, created_at: r.created_at, user_name: users.find((u) => u.id === r.user_id)?.name ?? null }));
  }

  /** Whether the background service that publishes and runs automations is up. */
  async workerOnline(): Promise<boolean> {
    return (await this.queue.queue.getWorkersCount().catch(() => 0)) > 0;
  }

  private async lowStock(organizationId: string): Promise<number> {
    const products = await this.db.products.findMany({ where: { organization_id: organizationId, kind: "product", active: true, low_stock_at: { not: null } }, select: { id: true, low_stock_at: true } });
    if (!products.length) return 0;
    const levels = await this.db.stock_moves.groupBy({ by: ["product_id"], where: { organization_id: organizationId, product_id: { in: products.map((p) => p.id) } }, _sum: { quantity: true } });
    return products.filter((p) => (levels.find((l) => l.product_id === p.id)?._sum.quantity ?? 0) <= p.low_stock_at!).length;
  }
}
