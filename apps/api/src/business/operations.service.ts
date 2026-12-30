import { Injectable, Logger } from "@nestjs/common";
import { Db } from "../common/db";
import { Licenses } from "../licensing/licenses.service";
import { found } from "../common/http";
import { OPEN_TASK } from "../shared/people";
import { PublishQueue } from "../posts/publish.queue";
import { localMinutes } from "./appointments.service";
import { BillingService } from "./billing.service";
import { Events } from "./events";
import { ADMIN_METRICS, MEASURES, METRICS, Metric } from "./measures";
import { ReputationService } from "./reputation.service";
import { OPEN_TICKETS } from "../shared/support";
import { Actor, addDays, hasRole, isoDay, todayAt, zonedDay } from "./support";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const table = (db: unknown, model: string) => (db as Record<string, any>)[model]; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Waiting {
  id: string;
  label: string;
  at: Date | null;
}
interface Item {
  key: string;
  section: string;
  href: string;
  level: "high" | "medium";
  admin?: boolean;
  count(): Promise<number>;
  rows(): Promise<Waiting[]>;
}
/** Where a section is, who sees it, and the tables that show it is in use. */
const SECTIONS: Record<string, { href: string; admin?: boolean; tables: string[] }> = {
  content: { href: "/calendar", tables: ["posts", "integrations"] },
  inbox: { href: "/inbox", tables: ["conversations"] },
  sales: { href: "/sales", tables: ["crm_contacts", "crm_deals"] },
  support: { href: "/support", tables: ["support_tickets"] },
  calls: { href: "/call-center", tables: ["calls", "appointments"] },
  products: { href: "/products", tables: ["products"] },
  time: { href: "/time", tables: ["work_tasks"] },
  website: { href: "/website", tables: ["site_pages", "site_monitors"] },
  reputation: { href: "/reputation-intelligence", tables: ["reputation_items"] },
  automations: { href: "/smart-automations", tables: ["automations"] },
  finance: { href: "/finance", admin: true, tables: ["finance_invoices", "finance_expenses"] },
  hr: { href: "/hr", admin: true, tables: ["hr_employees"] },
  legal: { href: "/legal-advisor", admin: true, tables: ["legal_documents"] },
};

@Injectable()
export class OperationsService {
  private readonly log = new Logger("operations");

  constructor(private readonly db: Db, private readonly queue: PublishQueue, private readonly reputation: ReputationService, private readonly billing: BillingService, private readonly events: Events, private readonly licenses: Licenses) {}

  /** Everything that waits for a person, from every section this person may see. */
  async overview(me: Actor) {
    const own = { organization_id: me.org.id };
    const items = await Promise.all((await this.items(me)).map(async (i) => ({ key: i.key, section: i.section, href: i.href, level: i.level, count: await i.count() })));
    const attention = items.filter((i) => i.count > 0).sort((a, b) => a.level.localeCompare(b.level));
    const [automations, runs, queued, health] = await Promise.all([
      this.db.automations.count({ where: { ...own, active: true } }),
      this.db.automation_runs.groupBy({ by: ["status"], where: { ...own, created_at: { gte: addDays(new Date(), -7) } }, _count: { _all: true } }),
      this.db.posts.count({ where: { ...own, state: "QUEUE" } }),
      this.health(me, attention),
    ]);
    return { attention, health, automations_active: automations, runs_week: Object.fromEntries(runs.map((r) => [r.status, r._count._all])), posts_queued: queued };
  }

  /** The first rows behind one line of the list. */
  async waiting(me: Actor, key: string): Promise<Waiting[]> {
    return found((await this.items(me)).find((i) => i.key === key)).rows();
  }

  /** From 100, less for each thing that waits. The list of what waits is the whole explanation. */
  private async health(me: Actor, attention: { key: string; section: string; count: number; level: string }[]) {
    const shown = Object.entries(SECTIONS).filter(([, s]) => !s.admin || hasRole(me.role, "ADMIN"));
    return Promise.all(
      shown.map(async ([section, { href, tables }]) => {
        const reasons = attention.filter((a) => a.section === section).map(({ key, count, level }) => ({ key, count, points: Math.min(level === "high" ? 16 + count * 4 : 6 + count * 2, 40) }));
        const used = reasons.length > 0 || (await Promise.all(tables.map((t) => table(this.db, t).findFirst({ where: { organization_id: me.org.id }, select: { id: true } })))).some(Boolean);
        return { section, href, score: used ? Math.max(0, 100 - reasons.reduce((s, r) => s + r.points, 0)) : null, reasons };
      }),
    );
  }

  private async items(me: Actor): Promise<Item[]> {
    const own = { organization_id: me.org.id };
    const now = new Date();
    const day = await todayAt(this.db, me.org.id);
    const admin = hasRole(me.role, "ADMIN");
    const week = addDays(now, -7);
    const of = (key: string, section: string, href: string, level: Item["level"], model: string, where: Row, label: (r: Row) => string, at: string): Item => ({
      key, section, href, level, admin: SECTIONS[section].admin,
      count: () => table(this.db, model).count({ where: { ...own, ...where } }),
      rows: async () => ((await table(this.db, model).findMany({ where: { ...own, ...where }, orderBy: { [at]: "asc" }, take: 20 })) as Row[]).map((r) => ({ id: r.id, label: label(r).slice(0, 200), at: r[at] })),
    });
    const listed = (key: string, section: string, href: string, level: Item["level"], rows: () => Promise<Waiting[]>, onlyAdmin = false): Item => ({ key, section, href, level, admin: onlyAdmin, count: async () => (await rows()).length, rows: async () => (await rows()).slice(0, 20) });
    const items = [
      of("posts_failed", "content", "/calendar", "high", "posts", { state: "ERROR", updated_at: { gte: week } }, (r) => r.content || r.error || "-", "updated_at"),
      of("channels_expired", "content", "/integrations", "high", "integrations", { OR: [{ disabled: true }, { token_expiration: { lt: now }, refresh_token: null }] }, (r) => `${r.name} · ${r.identifier}`, "token_expiration"),
      of("automations_failed", "automations", "/smart-automations#runs", "high", "automation_runs", { status: "failed", created_at: { gte: week } }, (r) => r.error ?? "-", "created_at"),
      of("tickets_late", "support", "/support", "high", "support_tickets", { status: { in: OPEN_TICKETS }, first_reply_at: null, due_at: { lt: now } }, (r) => `#${r.number} ${r.subject}`, "due_at"),
      of("tasks_late", "time", "/time#tasks", "medium", "work_tasks", { status: { in: OPEN_TASK }, due_at: { lt: now }, ...(admin ? {} : { OR: [{ assignee_id: me.user.id }, { assignee_id: null }] }) }, (r) => r.title, "due_at"),
      of("messages_unread", "inbox", "/inbox", "medium", "conversations", { unread_count: { gt: 0 } }, (r) => [r.contact_name, r.last_message_preview].filter(Boolean).join(": ") || r.channel, "last_message_at"),
      listed("stock_low", "products", "/products", "medium", () => this.lowStock(me.org.id)),
      of("invoices_late", "finance", "/finance#invoices", "high", "finance_invoices", { status: "sent", due_on: { lt: day } }, (r) => `#${r.number} ${r.customer_name}`, "due_on"),
      listed("budgets_over", "finance", "/finance#budgets", "medium", async () => (await this.billing.budgets(me.org.id)).filter((b) => b.spent > b.amount).map((b) => ({ id: b.id, label: `${b.category}: ${b.spent} / ${b.amount}`, at: null })), true),
      { ...of("purchases_late", "products", "/products#purchases", "medium", "purchase_orders", { status: "ordered", expected_on: { lt: day } }, (r) => `#${r.number}`, "expected_on"), admin: true },
      of("follow_ups", "sales", "/sales#follow-up", "medium", "crm_contacts", { follow_up_on: { lte: day } }, (r) => r.name, "follow_up_on"),
      of("contracts_ending", "legal", "/legal-advisor", "medium", "legal_documents", { status: "active", ends_on: { gte: day, lte: addDays(day, 30) } }, (r) => r.title, "ends_on"),
      of("obligations_due", "legal", "/legal-advisor#dates", "medium", "legal_obligations", { done: false, due_on: { lte: addDays(day, 7) } }, (r) => r.title, "due_on"),
      of("papers_ending", "hr", "/hr#papers", "medium", "hr_papers", { expires_on: { lte: addDays(day, 30) } }, (r) => r.title, "expires_on"),
      of("appointments_soon", "calls", "/call-center#appointments", "medium", "appointments", { status: "booked", starts_at: { gte: now, lte: addDays(now, 1) } }, (r) => r.name, "starts_at"),
      of("sites_down", "website", "/website#watch", "high", "site_monitors", { down_since: { not: null } }, (r) => r.url, "down_since"),
      of("leaves_waiting", "hr", "/hr#leaves", "medium", "hr_leaves", { status: "pending" }, (r) => r.reason || r.kind, "from_date"),
      {
        ...of("reputation_crisis", "reputation", "/reputation-intelligence", "high", "reputation_items", { sentiment: "negative", posted_at: { gte: week } }, (r) => r.content, "posted_at"),
        count: () => this.reputation.summary(me.org.id).then((s) => Number(s.crisis)),
      },
    ];
    return items.filter((i) => !i.admin || admin);
  }

  /** The last seven days beside the seven before them. */
  async week(me: Actor, end = new Date()) {
    const [start, before] = [addDays(end, -7), addDays(end, -14)];
    // Days are kept as midnight, so a week of them starts at a midnight too.
    const day = (d: Date) => new Date(`${isoDay(d)}T00:00:00.000Z`);
    return Promise.all(
      this.metrics(me).map(async (metric) => {
        const cut = metric === "income" ? (d: Date) => addDays(day(d), 1) : (d: Date) => d;
        const [now, last] = await Promise.all([MEASURES[metric](this.db, me.org.id, cut(start), cut(end)), MEASURES[metric](this.db, me.org.id, cut(before), cut(start))]);
        return { metric, now, before: last };
      }),
    );
  }

  /** The goals of a month with what was really reached. */
  async goals(me: Actor, month: string) {
    const from = new Date(`${month}-01T00:00:00.000Z`);
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const rows = await this.db.business_goals.findMany({ where: { organization_id: me.org.id, month, metric: { in: this.metrics(me) } }, orderBy: { created_at: "asc" } });
    const passed = Math.min(1, Math.max(0, (Date.now() - from.getTime()) / (to.getTime() - from.getTime())));
    return { month, passed, goals: await Promise.all(rows.map(async (g) => ({ metric: g.metric, target: Number(g.target), actual: await MEASURES[g.metric as Metric](this.db, me.org.id, from, to) }))) };
  }

  private metrics(me: Actor): Metric[] {
    return METRICS.filter((m) => hasRole(me.role, "ADMIN") || !ADMIN_METRICS.includes(m));
  }

  /** Monday morning in the workspace's own time zone, once a week. A week in which nothing happened is not told. */
  async digest(now = new Date()): Promise<void> {
    for (const s of await this.db.business_settings.findMany({ where: { digest_enabled: true }, select: { organization_id: true, timezone: true, digest_week: true } })) {
      const day = zonedDay(now, s.timezone);
      if (day.getUTCDay() !== 1 || localMinutes(now, s.timezone) < 8 * 60 || s.digest_week === isoDay(day)) continue;
      try {
        if (!(await this.licenses.working(s.organization_id))) continue;
        const { count } = await this.db.business_settings.updateMany({ where: { organization_id: s.organization_id, OR: [{ digest_week: null }, { digest_week: { not: isoDay(day) } }] }, data: { digest_week: isoDay(day) } });
        if (!count) continue;
        const me = { org: { id: s.organization_id }, user: { id: "" }, role: "ADMIN" } as unknown as Actor;
        const said = (await this.week(me, now)).filter((m) => m.now > 0).map((m) => `${TOLD[m.metric]}: ${m.now}`);
        if (!said.length) continue;
        const waiting = (await Promise.all((await this.items(me)).map((i) => i.count()))).filter(Boolean).length;
        await this.events.tellAdmins(s.organization_id, "weekly_digest", `Last week. ${said.join(", ")}.${waiting ? ` ${waiting} kinds of work are waiting.` : ""}`, "/operations-hub#week");
      } catch (e) {
        this.log.error(`digest ${s.organization_id}: ${(e as Error).message}`);
      }
    }
  }

  /** What the team and the system did lately. Admin sections stay with admins. */
  async activity(me: Actor) {
    const hidden = hasRole(me.role, "ADMIN") ? [] : ["employees", "jobs", "candidates", "invoices", "expenses", "documents", "bank", "leaves", "recurring", "budgets", "suppliers", "purchases", "papers", "appraisals", "templates", "obligations", "finance", "collections", "hr", "legal"];
    const rows = await this.db.activity_log.findMany({ where: { organization_id: me.org.id, entity: { notIn: hidden } }, orderBy: { created_at: "desc" }, take: 40 });
    const users = await this.db.users.findMany({ where: { id: { in: rows.flatMap((r) => r.user_id ?? []) }, deleted_at: undefined }, select: { id: true, name: true } });
    return rows.map((r) => ({ id: r.id, action: r.action, entity: r.entity, label: r.label, created_at: r.created_at, user_name: users.find((u) => u.id === r.user_id)?.name ?? null }));
  }

  /** Whether the background service that publishes and runs automations is up. */
  async workerOnline(): Promise<boolean> {
    return (await this.queue.queue.getWorkersCount().catch(() => 0)) > 0;
  }

  private async lowStock(organizationId: string): Promise<Waiting[]> {
    const products = await this.db.products.findMany({ where: { organization_id: organizationId, kind: "physical", active: true, deleted_at: null, low_stock_at: { not: null } }, select: { id: true, name: true, low_stock_at: true } });
    if (!products.length) return [];
    const levels = await this.db.stock_moves.groupBy({ by: ["product_id"], where: { organization_id: organizationId, product_id: { in: products.map((p) => p.id) } }, _sum: { quantity: true } });
    return products.map((p) => ({ ...p, left: levels.find((l) => l.product_id === p.id)?._sum.quantity ?? 0 })).filter((p) => p.left <= p.low_stock_at!).map((p) => ({ id: p.id, label: `${p.name}: ${p.left}`, at: null }));
  }
}

const TOLD: Record<Metric, string> = {
  income: "income", won_value: "value of won deals", deals_won: "deals won", new_contacts: "new contacts", orders: "orders", appointments: "appointments", calls: "calls", tickets_solved: "tickets solved", tasks_done: "tasks done", posts: "posts published",
};
