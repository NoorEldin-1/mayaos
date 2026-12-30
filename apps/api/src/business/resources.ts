import type { hr_employees, Prisma, support_tickets, work_tasks } from "@prisma/client";
import { z } from "zod";
import type { Role } from "../auth/context";
import { randomString } from "../common/crypto";
import { ApiError, found, invalid, literal } from "../common/http";
import { EMPLOYEE_ROLES, EMPLOYEE_STATUSES, REFERRAL_STATUSES, REFERRAL_TYPES, TASK_STATUSES } from "../shared/people";
import { bandFor, isDone, SUPPORT_CHANNELS, TICKET_STATUSES } from "../shared/support";
import { costOf } from "../shared/totals";
import { refuse } from "./actions/registry";
import { bookedEvent, claim } from "./appointments.service";
import { PIPELINE, STAGES, stageChange, tellDeal } from "./crm/deal-rules";
import { advice, factorsOf } from "./desk/rules";
import { labelOf } from "./catalog/present";
import { retire } from "./catalog/products";
import { productRow, warehouseRow } from "./catalog/rows";
import { goodsKey } from "./catalog/stock";
import { refuseInUse } from "./catalog/usage";
import { removeWarehouse } from "./catalog/warehouses";
import type { Events } from "./events";
import { assignment, refuseToLeave, takeLogin } from "./people/team";
import { Actor, addDays, hasRole, isoDay, MAX_MONEY, moment, parseDay, round2, settingsOf, today } from "./support";

/* Fields left out of a request stay as they are, so no field here has a default: the database has them. */
const text = (max = 255) => z.string().min(1).max(max);
const maybe = (max = 255) => z.string().max(max).nullish();
const amount = z.coerce.number().min(0).max(MAX_MONEY).transform(round2);
const day = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!);
const email = z.email("The email field must be a valid email address.").max(255).nullish();
const id = z.string().max(64);
const url = z.url("The link is not valid.").max(2048).startsWith("http", "The link is not valid.").nullish();
const star = z.coerce.number().int().min(1).max(5);
const lines = z.array(z.object({ description: text(500), quantity: z.coerce.number().positive().max(1e6), unit_price: amount })).min(1, "Add at least one line.").max(100);
/** A bill knows more than an offer: every line may have its own discount. */
const billLines = z.array(z.object({ description: text(500), quantity: z.coerce.number().positive().max(1e6), unit_price: amount, discount: amount.nullish() })).min(1, "Add at least one line.").max(100);
const orderLines = z.array(z.object({ product_id: id, variant_id: id.nullish(), quantity: z.coerce.number().int().positive().max(1e6), price: amount.nullish() })).min(1, "Add at least one product.").max(100);

type Tx = Prisma.TransactionClient;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Resource {
  /** Table name. */
  model: string;
  schema: z.ZodObject;
  /** Field that names a row in the activity log and in pickers. */
  label: string;
  /** Columns only an admin is shown. */
  private?: string[];
  search: string[];
  filters?: string[];
  /** Only these rows are listed, unless a filter asks for others. */
  scope?: Row;
  order?: object[];
  /** Named parts of a list, for example "closed=true". */
  parts?: Record<string, Row>;
  /** Other orders a list may be asked for, by name. */
  orders?: Record<string, object[]>;
  read?: Role;
  write?: Role;
  /** Field to table; "member" is a person of the workspace. */
  refs?: Record<string, string>;
  /** Rows of other tables that point here: deleted with it, or kept without the link. */
  links?: [table: string, field: string, onDelete: "delete" | "clear"][];
  /** Its rows are only marked as deleted, and are not seen any more. */
  soft?: boolean;
  /** Parts that only an action of the section may do. */
  closed?: ("create" | "update" | "delete")[];
  /** Changes or refuses a write; runs inside its transaction. */
  before?(tx: Tx, data: Row, old: Row | null, me: Actor): Promise<Row>;
  beforeDelete?(row: Row, db: Pick<Tx, "orders" | "finance_invoices" | "work_tasks" | "hr_employees" | "user_organizations">, me: Actor): void | Promise<void>;
  /** Takes the row away in its own way, instead of deleting it with its links. */
  retire?(tx: Tx, row: Row): Promise<void>;
  /** Runs after the write is saved. */
  after?(events: Events, row: Row, old: Row | null, me: Actor): Promise<void>;
}

/** Deletes the rows that belonged to a record, and leaves the others without the link. */
export async function unlink(tx: Tx, links: NonNullable<Resource["links"]>, organizationId: string, id: string): Promise<void> {
  const tables = tx as unknown as Record<string, { updateMany(a: object): Promise<unknown>; deleteMany(a: object): Promise<unknown> }>;
  for (const [table, field, how] of links) {
    const where = { organization_id: organizationId, [field]: id };
    if (how === "delete") await tables[table].deleteMany({ where });
    else await tables[table].updateMany({ where, data: { [field]: null } });
  }
}

/** Numbers without gaps or repeats, one series per workspace and table. */
export async function nextNumber(tx: Tx, model: "finance_invoices" | "finance_credit_notes" | "support_tickets" | "sales_quotes" | "purchase_orders" | "shipments", organizationId: string): Promise<number> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${model}:${organizationId}`}))`;
  const last = await (tx[model] as typeof tx.finance_invoices).aggregate({ where: { organization_id: organizationId }, _max: { number: true } });
  return (last._max.number ?? 0) + 1;
}

export function invoiceTotals(items: { quantity: number; unit_price: number }[], taxRate: number) {
  const { subtotal, tax, total } = costOf(items, { tax_rate: taxRate });
  return { subtotal, tax, total: affordable(total) };
}

export function affordable(total: number): number {
  if (total > MAX_MONEY) throw invalid({ items: "The total is too large." });
  return total;
}

/** Takes the customer's name from the contact when none was written. */
async function nameCustomer(tx: Tx, next: Row, old: Row | null, me: Actor): Promise<void> {
  if (next.customer_name) return;
  if (old && !next.contact_id) {
    delete next.customer_name;
    return;
  }
  const contact = next.contact_id && (await tx.crm_contacts.findFirst({ where: { id: next.contact_id, organization_id: me.org.id } }));
  if (!contact) throw invalid({ customer_name: "Choose a customer or write their name." });
  next.customer_name = contact.company || contact.name;
}

/** The tax of a place. One nobody wrote down has none. */
export async function regionRate(tx: Pick<Tx, "finance_tax_rates">, organization_id: string, region: string): Promise<number> {
  return Number((await tx.finance_tax_rates.findFirst({ where: { organization_id, region } }))?.rate ?? 0);
}

/** What a customer still owes beside this bill, against the most they may owe. No limit means nobody set one. */
export async function creditOf(tx: Pick<Tx, "crm_contacts" | "finance_invoices">, organization_id: string, contact_id: string, bill: number, currency: string) {
  const contact = await tx.crm_contacts.findFirst({ where: { id: contact_id, organization_id }, select: { credit_limit: true } });
  const { _sum } = await tx.finance_invoices.aggregate({ where: { organization_id, contact_id, status: "sent", currency }, _sum: { total: true, paid_amount: true } });
  const outstanding = round2(Number(_sum.total ?? 0) - Number(_sum.paid_amount ?? 0));
  const limit = Number(contact?.credit_limit ?? 0);
  return { allowed: limit <= 0 || round2(outstanding + bill) <= limit, outstanding, limit, over_by: limit <= 0 ? 0 : round2(Math.max(0, outstanding + bill - limit)) };
}

export async function withinCredit(tx: Pick<Tx, "crm_contacts" | "finance_invoices">, organization_id: string, contact_id: string, bill: number, currency: string) {
  const check = await creditOf(tx, organization_id, contact_id, bill, currency);
  if (!check.allowed) throw refuse("credit_limit_exceeded", `This customer would owe ${check.over_by} more than their credit limit.`, { credit_check: check });
  return check;
}

/** The bill of an order says what the order says. Its dates and its notes are its own. */
function backedChange(data: Row, old: Row): Row {
  const same = (a: Row[], b: Row[]) => a.length === b.length && a.every((x, i) => x.description === b[i].description && x.quantity === b[i].quantity && x.unit_price === b[i].unit_price);
  if ((data.items && !same(data.items, old.items)) || (data.tax_rate !== undefined && data.tax_rate !== Number(old.tax_rate))) throw refuse("order_backed_invoice", `This invoice belongs to the order ${old.reference_number}. Void it and change the order instead.`, { orderNumber: old.reference_number });
  if (["discount_type", "discount_value", "tax_inclusive", "currency", "region"].some((k) => data[k] !== undefined && String(data[k] ?? "") !== String(old[k] ?? "") && !(data[k] === null && !Number(old[k])))) throw refuse("order_backed_invoice", `This invoice belongs to the order ${old.reference_number}. Void it and change the order instead.`, { orderNumber: old.reference_number });
  const issued_on = data.issued_on ?? old.issued_on;
  const due_on = data.due_on ?? old.due_on;
  if (due_on < issued_on) throw invalid({ due_on: "The due date is before the invoice date." });
  return { issued_on, due_on, ...(data.notes === undefined ? {} : { notes: data.notes }), ...(data.payment_terms === undefined ? {} : { payment_terms: data.payment_terms }) };
}

/** The next date of something that repeats. The 31st becomes the last day of a shorter month, then the 31st again. */
export function following(date: Date, every: string, anchorDay: number): Date {
  if (every === "week") return addDays(date, 7);
  const months = every === "year" ? 12 : every === "quarter" ? 3 : 1;
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months + 1, 0));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(anchorDay, last.getUTCDate())));
}

/** Hours a customer waits for a first answer. */
export const SLA_HOURS: Record<string, number> = { urgent: 4, high: 8, normal: 24, low: 72 };
/** The workspace may set its own hours. */
export const slaFrom = (priority: string | undefined, own: unknown, start = new Date()): Date => {
  const hours = { ...SLA_HOURS, ...(own as Record<string, number> | null) };
  return new Date(start.getTime() + (hours[priority ?? "normal"] ?? 24) * 3_600_000);
};

/** The bell at once; an email and a WhatsApp message follow by the queue. Nobody is told about what they did themselves. */
export async function tellAssignee(events: Events, ticket: { id: string; organization_id: string; number: number; subject: string; assignee_id: string | null }, actorId: string | null): Promise<void> {
  if (!ticket.assignee_id || ticket.assignee_id === actorId) return;
  await events.tell(ticket.organization_id, ticket.assignee_id, "ticket_assigned", `Ticket #${ticket.number}: ${ticket.subject}`, `/support?ticket=${ticket.id}`);
  await events.later("ticket-assigned", { id: ticket.id });
}

/** Somebody chose another priority: the deadlines and the place in the queue follow. */
export async function reweighed(tx: Tx, priority: string, old: support_tickets): Promise<Row> {
  const org = old.organization_id;
  const policy = await tx.support_sla_policies.findUnique({ where: { organization_id_priority: { organization_id: org, priority } } });
  const within = (minutes: number) => new Date(old.created_at.getTime() + minutes * 60_000);
  const weight = (p: string) => factorsOf(null, p, 0).priority;
  const triage_score = Math.min(100, Math.max(0, (old.triage_score ?? 10 + weight(old.priority)) - weight(old.priority) + weight(priority)));
  const triage_band = bandFor(triage_score, priority);
  return {
    triage_score, triage_band, triage_recommendation: advice(triage_band, old.sentiment, priority),
    ...(old.first_reply_at ? {} : { due_at: policy ? within(policy.first_response_minutes) : slaFrom(priority, (await settingsOf(tx as never, org)).sla_hours, old.created_at) }),
    ...(policy ? { resolution_due_at: within(policy.resolution_minutes) } : {}),
  };
}

const REPEAT = ["day", "week", "month"] as const;
/** The next turn of a task, never in the past. */
function nextTurn(due: Date, every: string): Date {
  let next = due;
  let n = 0;
  do {
    n++;
    if (every === "month") {
      next = new Date(due);
      next.setUTCDate(1);
      next.setUTCMonth(due.getUTCMonth() + n);
      next.setUTCDate(Math.min(due.getUTCDate(), new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()));
    } else next = addDays(due, n * (every === "week" ? 7 : 1));
  } while (next <= new Date() && n < 5000);
  return next;
}
const checklist = z.array(z.object({ title: text(), done: z.boolean().default(false) })).max(50);

export const LOST_REASONS = ["price", "competitor", "timing", "no_answer", "no_need", "other"] as const;
const priority = z.enum(["low", "normal", "high", "urgent"]).optional();

/** Finishing a task that repeats opens its next turn, once. */
export async function openNextTurn(tx: Tx, t: work_tasks): Promise<void> {
  if (!t.repeat || t.repeated) return;
  const { count } = await tx.work_tasks.updateMany({ where: { id: t.id, repeated: false }, data: { repeated: true } });
  if (!count) return;
  const { organization_id, title, notes, assignee_id, employee_id, priority, project_id, repeat } = t;
  await tx.work_tasks.create({ data: { organization_id, title, notes, assignee_id, employee_id, priority, project_id, repeat, due_at: nextTurn(t.due_at ?? new Date(), repeat), checklist: (t.checklist as Row[]).map((c) => ({ title: c.title, done: false })) } });
}

async function taskChange(data: Row, old: Row | null): Promise<Row> {
  return {
    ...data,
    ...(data.status && data.status !== old?.status ? { completed_at: data.status === "done" ? new Date() : null } : {}),
    // A new deadline deserves a new reminder.
    ...(data.due_at !== undefined ? { reminded_at: null } : {}),
  };
}

export const RESOURCES: Record<string, Resource> = {
  contacts: {
    model: "crm_contacts", label: "name", search: ["name", "company", "email", "phone"], filters: ["status", "source", "campaign_id", "lifecycle", "lead_status"], refs: { campaign_id: "marketing_campaigns" },
    private: ["total_spend", "credit_limit", "credit_balance", "avg_days_to_pay", "collections_risk_score"],
    schema: z.object({ name: text(), company: maybe(), email, phone: maybe(50), status: z.enum(["lead", "customer", "inactive"]).optional(), source: z.string().max(50).optional(), notes: maybe(5000), follow_up_on: day.nullish(), campaign_id: id.nullish(), preferred_channel: maybe(50), timezone: maybe(64) }),
    links: [
      ["crm_deals", "contact_id", "clear"], ["crm_activities", "contact_id", "delete"], ["orders", "contact_id", "clear"], ["shipments", "contact_id", "clear"], ["finance_invoices", "contact_id", "clear"], ["finance_credit_notes", "contact_id", "clear"], ["collection_cases", "contact_id", "clear"], ["support_tickets", "contact_id", "clear"], ["calls", "contact_id", "clear"],
      ["sales_quotes", "contact_id", "clear"], ["finance_recurring", "contact_id", "clear"], ["time_projects", "contact_id", "clear"], ["appointments", "contact_id", "clear"], ["email_sends", "contact_id", "clear"],
      ["crm_deals", "source_lead_id", "clear"], ["crm_outreach", "contact_id", "delete"], ["crm_lead_scores", "contact_id", "delete"], ["sales_proposals", "contact_id", "clear"], ["sales_sends", "contact_id", "clear"],
    ],
    before: async (_tx, data, old, me) => {
      // Being a customer is earned by paying. Saying it by hand says something about money, so it is for admins.
      if (data.status && data.status !== "inactive" && (data.status === "customer") !== (old?.lifecycle === "customer") && !hasRole(me.role, "ADMIN")) throw invalid({ status: "Only an admin can change this by hand. A contact becomes a customer with the first payment." });
      return data;
    },
    beforeDelete: async (row, db) => {
      const where = { organization_id: row.organization_id, contact_id: row.id };
      if ((await db.orders.count({ where })) + (await db.finance_invoices.count({ where }))) throw new ApiError(422, "This contact has orders or invoices. Merge them into another contact instead.");
    },
    after: async (events, row, old, me) => {
      if (!old) await events.emit(me.org.id, "lead.created", { contact_id: row.id, conversation_id: row.conversation_id, name: row.name, text: row.notes, email: row.email, phone: row.phone });
    },
  },
  deals: {
    model: "crm_deals", label: "title", search: ["title", "notes"], filters: ["stage", "owner_id", "contact_id", "origin"], scope: PIPELINE, parts: { closed: { closed_at: { not: null } } }, refs: { contact_id: "crm_contacts", owner_id: "member" },
    schema: z.object({
      title: text(), contact_id: id.nullish(), value: amount.optional(), stage: z.enum(STAGES).optional(), needs: maybe(5000), budget: amount.nullish(),
      expected_close: day.nullish(), owner_id: id.nullish(), notes: maybe(5000), lost_reason: z.enum(LOST_REASONS).nullish(),
    }),
    links: [["crm_activities", "deal_id", "delete"], ["sales_quotes", "deal_id", "clear"], ["crm_deal_scores", "deal_id", "delete"], ["sales_proposals", "deal_id", "clear"], ["finance_invoices", "deal_id", "clear"]],
    before: async (_tx, data, old, me) => ({
      ...data,
      ...stageChange(data.stage ?? old?.stage ?? "new", old as never, me.user.id),
      // Only a lost deal has a reason for it.
      ...((data.stage ?? old?.stage) === "lost" ? {} : { lost_reason: null }),
    }),
    // It is the sales side of a live order, and this list knows nothing about warehouses.
    beforeDelete: async (row, db) => {
      if (row.origin !== "order") return;
      const order = await db.orders.findFirst({ where: { deal_id: row.id, organization_id: row.organization_id } });
      if (order) throw refuse("DEAL_IN_USE", "This deal belongs to an order. Cancel the order instead.", { order_number: order.order_number });
    },
    after: (events, row, old) => tellDeal(events, row as never, old as never),
  },
  activities: {
    model: "crm_activities", label: "content", search: ["content"], filters: ["contact_id", "deal_id"], refs: { contact_id: "crm_contacts", deal_id: "crm_deals" },
    schema: z.object({ contact_id: id.nullish(), deal_id: id.nullish(), kind: z.enum(["note", "call", "meeting", "email"]).optional(), content: text(5000) }),
    before: async (_tx, data, old, me) => (old ? data : { ...data, user_id: me.user.id }),
  },
  tasks: {
    model: "work_tasks", label: "title", search: ["title", "notes"], filters: ["status", "assignee_id", "employee_id", "priority"], order: [{ due_at: { sort: "asc", nulls: "last" } }, { created_at: "desc" }], refs: { assignee_id: "member", employee_id: "hr_employees", project_id: "time_projects" },
    schema: z.object({
      title: text(), notes: maybe(5000), due_at: moment.nullish(), assignee_id: id.nullish(), employee_id: id.nullish(), status: z.enum(TASK_STATUSES).optional(), priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
      project_id: id.nullish(), checklist: checklist.optional(), repeat: z.enum(REPEAT).nullish(),
    }),
    links: [["work_comments", "task_id", "delete"]],
    before: async (tx, data, old, me) => {
      const next = await taskChange(data, old);
      if (data.employee_id !== undefined) Object.assign(next, await assignment(tx, me.org.id, { employee_id: data.employee_id }));
      // A form that was only opened and saved sends "nobody" for somebody without a login.
      else if (data.assignee_id !== undefined && (data.assignee_id ?? null) !== (old?.assignee_id ?? null)) Object.assign(next, await assignment(tx, me.org.id, { assignee_id: data.assignee_id }));
      if (old && data.status === "done" && old.status !== "done") await openNextTurn(tx, { ...old, ...next } as work_tasks);
      return next;
    },
    after: async (events, row, old, me) => {
      if (row.assignee_id && row.assignee_id !== old?.assignee_id && row.assignee_id !== me.user.id) await events.tell(me.org.id, row.assignee_id, "task_assigned", `New task: ${row.title}`, "/time#tasks");
      if (!old) await events.taskAdded(row as work_tasks);
    },
  },
  comments: {
    model: "work_comments", label: "body", search: ["body"], filters: ["task_id"], order: [{ created_at: "asc" }], refs: { task_id: "work_tasks" }, closed: ["update", "delete"],
    schema: z.object({ task_id: id, body: text(3000) }),
    before: async (_tx, data, _old, me) => ({ ...data, user_id: me.user.id }),
  },
  projects: {
    model: "time_projects", label: "name", search: ["name", "notes"], filters: ["status"], write: "ADMIN", order: [{ status: "asc" }, { name: "asc" }], refs: { contact_id: "crm_contacts" },
    schema: z.object({ name: text(), contact_id: id.nullish(), budget_hours: z.coerce.number().positive().max(1e6).transform(round2).nullish(), rate: amount.nullish(), status: z.enum(["active", "done"]).optional(), notes: maybe(5000) }),
    links: [["time_entries", "project_id", "clear"], ["work_tasks", "project_id", "clear"]],
    before: async (tx, data, old, me) => {
      if (!data.name) return data;
      const own = { organization_id: me.org.id };
      if (await tx.time_projects.count({ where: { ...own, id: { not: old?.id ?? "" }, name: { equals: literal(data.name), mode: "insensitive" } } })) throw invalid({ name: "There is already a project with this name." });
      // The hours carry the name too, for those written before the project existed.
      if (old && old.name !== data.name) await tx.time_entries.updateMany({ where: { ...own, project_id: old.id }, data: { project: data.name } });
      return data;
    },
  },
  shifts: {
    model: "time_shifts", label: "note", search: ["note"], filters: ["employee_id"], write: "ADMIN", order: [{ starts_at: "asc" }], refs: { employee_id: "hr_employees" },
    schema: z.object({ employee_id: id, starts_at: moment, ends_at: moment, note: maybe(500) }),
    before: async (tx, data, old, me) => {
      const { employee_id, starts_at, ends_at } = { ...old, ...data } as Row;
      if (ends_at <= starts_at) throw invalid({ ends_at: "The shift must end after it starts." });
      if (ends_at - starts_at > 86_400_000) throw invalid({ ends_at: "A shift cannot be longer than 24 hours." });
      await tx.$queryRaw`SELECT id FROM hr_employees WHERE id = ${employee_id} FOR UPDATE`;
      const where = { organization_id: me.org.id, employee_id };
      if (await tx.time_shifts.count({ where: { ...where, id: { not: old?.id ?? "" }, starts_at: { lt: ends_at }, ends_at: { gt: starts_at } } })) throw invalid({ starts_at: "This person already has a shift at that time." });
      const off = await tx.hr_leaves.count({ where: { ...where, status: "approved", kind: { not: "remote" }, from_date: { lte: ends_at }, to_date: { gte: new Date(`${isoDay(starts_at)}T00:00:00.000Z`) } } });
      if (off) throw invalid({ starts_at: "This person is on approved leave at that time." });
      return data;
    },
  },
  employees: {
    model: "hr_employees", label: "name", search: ["name", "email", "job_title", "department"], filters: ["status", "department", "employee_role"], read: "MANAGER", write: "MANAGER", private: ["salary"], order: [{ name: "asc" }], refs: { user_id: "member" },
    schema: z.object({
      name: text(), email, phone: maybe(50), job_title: maybe(), department: maybe(), start_date: day.nullish(), salary: amount.nullish(),
      status: z.enum(EMPLOYEE_STATUSES).optional(), employee_role: z.enum(EMPLOYEE_ROLES).optional(), external_id: maybe(100), user_id: id.nullish(), leave_days: z.coerce.number().int().min(0).max(365).optional(), onboarding: checklist.optional(),
    }),
    links: [["hr_attendance", "employee_id", "delete"], ["hr_payslips", "employee_id", "delete"], ["hr_papers", "employee_id", "delete"], ["hr_appraisals", "employee_id", "delete"], ["hr_leaves", "employee_id", "delete"], ["time_shifts", "employee_id", "delete"], ["hr_candidates", "employee_id", "clear"], ["work_tasks", "employee_id", "clear"], ["products", "employee_id", "clear"], ["warehouses", "manager_id", "clear"]],
    before: async (tx, data, old, me) => {
      // Pay, logins and days off are not for whoever only runs a team.
      if (!hasRole(me.role, "ADMIN") && ["salary", "user_id", "leave_days"].some((f) => data[f] !== undefined)) throw new ApiError(403, "Insufficient permissions.");
      if (data.external_id && (await tx.hr_employees.count({ where: { organization_id: me.org.id, external_id: data.external_id, id: { not: old?.id ?? "" } } }))) throw invalid({ external_id: "This number already belongs to another employee." });
      if (data.user_id && (await tx.hr_employees.count({ where: { organization_id: me.org.id, user_id: data.user_id, id: { not: old?.id ?? "" } } }))) throw invalid({ user_id: "This account already belongs to another employee." });
      // New people start with the workspace's own list of first steps.
      if (!old && !data.onboarding) return { ...data, onboarding: (((await settingsOf(tx as never, me.org.id)).onboarding as string[] | null) ?? []).map((title) => ({ title, done: false })) };
      return data;
    },
    beforeDelete: async (row, db, me) => {
      if (!hasRole(me.role, "ADMIN")) throw new ApiError(403, "Insufficient permissions.");
      await refuseToLeave(db, row as hr_employees, me);
    },
    // The login goes with the file, and what they did stays.
    retire: async (tx, row) => {
      await takeLogin(tx, row as hr_employees);
      await unlink(tx, RESOURCES.employees.links ?? [], row.organization_id, row.id);
      await tx.hr_employees.delete({ where: { id: row.id } });
    },
  },
  referrals: {
    model: "company_referrals", label: "company", search: ["company", "contact", "referred_by"], filters: ["type", "status"],
    schema: z.object({ company: text(190), contact: maybe(190), type: z.enum(REFERRAL_TYPES).optional(), status: z.enum(REFERRAL_STATUSES).optional(), referred_by: maybe(190), reward: z.coerce.number().int().min(0).max(1e9).optional(), note: maybe(2000) }),
  },
  jobs: {
    model: "hr_jobs", label: "title", search: ["title", "department"], filters: ["status"], read: "ADMIN", write: "ADMIN",
    schema: z.object({ title: text(), department: maybe(), description: maybe(10_000), status: z.enum(["open", "closed"]).optional(), published: z.boolean().optional() }),
    before: async (_tx, data, old) => ({ ...data, ...(data.published && !old?.slug ? { slug: randomString(12, "abcdefghijkmnpqrstuvwxyz23456789") } : {}) }),
    links: [["hr_candidates", "job_id", "delete"]],
  },
  candidates: {
    model: "hr_candidates", label: "name", search: ["name", "email"], filters: ["job_id", "stage"], read: "ADMIN", write: "ADMIN", refs: { job_id: "hr_jobs" },
    schema: z.object({ job_id: id, name: text(), email, phone: maybe(50), link: url, resume: maybe(20_000), stage: z.enum(["applied", "screening", "interview", "offer", "hired", "rejected"]).optional() }),
  },
  papers: {
    model: "hr_papers", label: "title", search: ["title", "number"], filters: ["employee_id"], read: "ADMIN", write: "ADMIN", order: [{ expires_on: { sort: "asc", nulls: "last" } }], refs: { employee_id: "hr_employees" },
    schema: z.object({ employee_id: id, title: text(), number: maybe(100), url, expires_on: day.nullish() }),
    before: async (_tx, data) => ({ ...data, ...(data.expires_on !== undefined ? { reminded_at: null } : {}) }),
  },
  appraisals: {
    model: "hr_appraisals", label: "period", search: ["period"], filters: ["employee_id"], read: "ADMIN", write: "ADMIN", refs: { employee_id: "hr_employees" },
    schema: z.object({ employee_id: id, period: text(100), scores: z.object({ quality: star, speed: star, teamwork: star, initiative: star }).partial().optional(), good: maybe(3000), improve: maybe(3000), goals: maybe(3000), shared: z.boolean().optional() }),
    before: async (_tx, data, old, me) => (old ? data : { ...data, user_id: me.user.id }),
  },
  products: {
    model: "products", label: "name", search: ["name", "sku", "description"], filters: ["kind", "active"], write: "ADMIN", order: [{ name: "asc" }],
    schema: z.object({ name: text(), sku: maybe(100), kind: z.enum(["physical", "digital", "service", "product"]).transform((k) => (k === "product" ? "physical" : k)).optional(), price: amount.optional(), cost: amount.nullish(), low_stock_at: z.coerce.number().int().min(0).max(1e6).nullish(), description: maybe(5000), active: z.boolean().optional(), supplier_id: id.nullish() }),
    refs: { supplier_id: "suppliers" }, soft: true, before: productRow,
    retire: async (tx, row) => {
      await refuseInUse(tx, row.organization_id, "product_id", row.id);
      await retire(tx, [row.id]);
    },
  },
  warehouses: {
    model: "warehouses", label: "name", search: ["name"], write: "ADMIN", order: [{ created_at: "asc" }],
    schema: z.object({ name: text(), location: maybe(), code: maybe(50) }), before: warehouseRow,
    retire: (tx, row) => removeWarehouse(tx, row.organization_id, row.id),
  },
  suppliers: {
    model: "suppliers", label: "name", search: ["name", "contact_person", "email", "phone"], read: "ADMIN", write: "ADMIN", order: [{ name: "asc" }],
    schema: z.object({ name: text(), contact_person: maybe(), email, phone: maybe(50), notes: maybe(5000) }),
    links: [["products", "supplier_id", "clear"], ["purchase_orders", "supplier_id", "clear"]],
  },
  purchases: {
    model: "purchase_orders", label: "number", search: ["notes"], filters: ["status", "supplier_id"], read: "ADMIN", write: "ADMIN", refs: { supplier_id: "suppliers", warehouse_id: "warehouses" },
    schema: z.object({ supplier_id: id.nullish(), warehouse_id: id.nullish(), items: z.array(z.object({ product_id: id, variant_id: id.nullish(), quantity: z.coerce.number().int().positive().max(1e6), cost: amount.nullish() })).min(1, "Add at least one product.").max(100), expected_on: day.nullish(), notes: maybe(5000) }),
    before: async (tx, data, old, me) => {
      if (old && !["draft", "ai_suggested"].includes(old.status)) throw new ApiError(422, "Only a draft purchase can be changed.");
      const next = { ...data };
      if (data.items) {
        const products = await tx.products.findMany({ where: { organization_id: me.org.id, deleted_at: null, id: { in: data.items.map((i: Row) => i.product_id) } } });
        const variants = await tx.product_variants.findMany({ where: { organization_id: me.org.id, deleted_at: null, id: { in: data.items.flatMap((i: Row) => i.variant_id || []) } } });
        // One line for each product or variation, so what arrived can be counted against it.
        const merged = new Map<string, Row>();
        for (const i of data.items as Row[]) {
          const product = products.find((p) => p.id === i.product_id);
          if (!product) throw invalid({ items: "A selected product no longer exists." });
          if (product.kind !== "physical") throw invalid({ items: product.kind === "service" ? "Services have no stock." : "A digital product has no stock." });
          const variant = i.variant_id ? variants.find((v) => v.id === i.variant_id && v.product_id === product.id) : null;
          if (i.variant_id && !variant) throw invalid({ items: "A selected product no longer exists." });
          if (product.has_variants && !variant) throw invalid({ items: `Choose a variation of ${product.name}.` });
          const key = goodsKey(product.id, variant?.id);
          merged.set(key, {
            product_id: product.id, variant_id: variant?.id ?? null, sku: variant?.sku ?? product.sku, name: variant ? `${product.name} (${labelOf(variant.axis_signature)})` : product.name,
            quantity: (merged.get(key)?.quantity ?? 0) + i.quantity, cost: i.cost ?? Number(variant?.cost ?? product.cost ?? 0), received: 0,
          });
        }
        next.items = [...merged.values()];
        next.total = affordable(round2(next.items.reduce((sum: number, i: Row) => sum + round2(i.quantity * i.cost), 0)));
      }
      if (!old) next.number = await nextNumber(tx, "purchase_orders", me.org.id);
      return next;
    },
    beforeDelete: (row) => {
      if (row.status !== "draft") throw new ApiError(422, "Close this purchase instead: it was already ordered.");
    },
  },
  // Read here, written only through the actions of the orders: see orders/. The shape is what the assistant is told to send.
  orders: {
    model: "orders", label: "order_number", search: ["order_number", "customer_name", "notes"], filters: ["status", "contact_id", "payment_status"], refs: { contact_id: "crm_contacts", warehouse_id: "warehouses" }, closed: ["create", "update", "delete"],
    schema: z.object({ contact_id: id.nullish(), customer_name: maybe(), warehouse_id: id.nullish(), items: orderLines, notes: maybe(5000) }),
  },
  invoices: {
    model: "finance_invoices", label: "number", search: ["customer_name", "notes"], filters: ["status", "contact_id"], read: "ADMIN", write: "ADMIN", refs: { contact_id: "crm_contacts" },
    schema: z.object({
      contact_id: id.nullish(), customer_name: maybe(), items: billLines, tax_rate: z.coerce.number().min(0).max(100).nullish(), region: maybe(60), tax_inclusive: z.boolean().nullish(), discount_type: z.enum(["flat", "percent"]).nullish(), discount_value: amount.nullish(),
      currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code, for example USD.").nullish(), reference_number: maybe(100), payment_terms: maybe(100), issued_on: day.optional(), due_on: day.optional(), notes: maybe(5000), skip_credit_check: z.boolean().nullish(),
    }),
    before: async (tx, { skip_credit_check, ...data }, old, me) => {
      if (old && old.status !== "draft") throw new ApiError(422, "Only a draft invoice can be changed.");
      if (old?.order_id) return backedChange(data, old);
      const settings = await settingsOf(tx as never, me.org.id);
      const next = { ...data };
      await nameCustomer(tx, next, old, me);
      // A rate written by hand takes the place of the one of a region.
      next.region = data.region !== undefined ? data.region : data.tax_rate == null ? old?.region ?? null : null;
      next.tax_rate = next.region ? await regionRate(tx, me.org.id, next.region) : data.tax_rate ?? Number(old?.tax_rate ?? settings.tax_rate);
      next.tax_inclusive = data.tax_inclusive ?? old?.tax_inclusive ?? false;
      next.discount_type = data.discount_type === undefined ? old?.discount_type ?? null : data.discount_type;
      next.discount_value = data.discount_value === undefined ? (data.discount_type === null ? 0 : Number(old?.discount_value ?? 0)) : data.discount_value ?? 0;
      if (next.discount_type === "percent" && next.discount_value > 100) throw invalid({ discount_value: "A discount is 100 percent at most." });
      const { subtotal, discount, tax, total } = costOf(data.items ?? old!.items, next);
      Object.assign(next, { subtotal, discount, tax, total: affordable(total), currency: data.currency ?? old?.currency ?? settings.currency });
      const contact = next.contact_id === undefined ? old?.contact_id : next.contact_id;
      // What the system makes by itself, such as an offer the customer accepted, has no person behind it.
      if (me.user && !skip_credit_check && contact) await withinCredit(tx, me.org.id, contact, total, next.currency);
      const issued = data.issued_on ?? old?.issued_on ?? today();
      const due = data.due_on ?? old?.due_on ?? addDays(issued, 14);
      if (due < issued) throw invalid({ due_on: "The due date is before the invoice date." });
      return { ...next, issued_on: issued, due_on: due, ...(old ? {} : { number: await nextNumber(tx, "finance_invoices", me.org.id) }) };
    },
    // Deleting a sent invoice would leave a hole in the books.
    beforeDelete: (row) => {
      if (row.status !== "draft") throw new ApiError(422, "Void this invoice instead: it was already sent.");
      if (Number(row.paid_amount)) throw refuse("invoice_holds_money", "This invoice holds a payment. Take the payment back first.");
    },
    links: [["orders", "invoice_id", "clear"], ["sales_quotes", "invoice_id", "clear"], ["sales_proposals", "invoice_id", "clear"], ["time_entries", "invoice_id", "clear"]],
  },
  quotes: {
    model: "sales_quotes", label: "number", search: ["title", "customer_name", "notes"], filters: ["status", "contact_id", "deal_id"], refs: { contact_id: "crm_contacts", deal_id: "crm_deals" },
    schema: z.object({ title: text(), contact_id: id.nullish(), deal_id: id.nullish(), customer_name: maybe(), items: lines, tax_rate: z.coerce.number().min(0).max(100).optional(), valid_until: day.optional(), notes: maybe(5000) }),
    before: async (tx, data, old, me) => {
      if (old && old.status !== "draft") throw new ApiError(422, "Only a draft quote can be changed.");
      const settings = await settingsOf(tx as never, me.org.id);
      const next = { ...data };
      if (!old && !next.contact_id && next.deal_id) next.contact_id = (await tx.crm_deals.findFirst({ where: { id: next.deal_id, organization_id: me.org.id } }))?.contact_id;
      await nameCustomer(tx, next, old, me);
      next.tax_rate = data.tax_rate ?? Number(old?.tax_rate ?? settings.tax_rate);
      Object.assign(next, invoiceTotals(data.items ?? old!.items, next.tax_rate));
      return { ...next, valid_until: data.valid_until ?? old?.valid_until ?? addDays(today(), 14), ...(old ? {} : { currency: settings.currency, number: await nextNumber(tx, "sales_quotes", me.org.id) }) };
    },
    beforeDelete: (row) => {
      if (row.status === "accepted") throw new ApiError(422, "The customer accepted this quote, so it stays in the records.");
    },
    links: [["sales_proposals", "quote_id", "clear"]],
  },
  recurring: {
    model: "finance_recurring", label: "title", search: ["title", "customer_name", "vendor"], filters: ["kind", "active"], read: "ADMIN", write: "ADMIN", order: [{ active: "desc" }, { next_on: "asc" }], refs: { contact_id: "crm_contacts" },
    schema: z.object({
      kind: z.enum(["invoice", "expense"]).optional(), title: text(), contact_id: id.nullish(), customer_name: maybe(), items: billLines.nullish(), tax_rate: z.coerce.number().min(0).max(100).optional(), region: maybe(60), category: maybe(100), vendor: maybe(),
      amount: amount.optional(), every: z.enum(["week", "month", "quarter", "year"]).optional(), next_on: day, ends_on: day.nullish(), send: z.boolean().optional(), active: z.boolean().optional(),
    }),
    before: async (tx, data, old, me) => {
      const next: Row = { ...data };
      const all: Row = { kind: "invoice", ...old, ...data };
      if (all.kind === "invoice") {
        if (!all.items?.length) throw invalid({ items: "Add at least one line." });
        await nameCustomer(tx, next, old, me);
        next.region = data.region !== undefined ? data.region : data.tax_rate === undefined ? old?.region ?? null : null;
        next.tax_rate = next.region ? await regionRate(tx, me.org.id, next.region) : data.tax_rate ?? Number(old?.tax_rate ?? (await settingsOf(tx as never, me.org.id)).tax_rate);
        next.last_error = null;
        next.amount = invoiceTotals(all.items, next.tax_rate).total;
      } else {
        if (!all.category) throw invalid({ category: "Choose a category for this expense." });
        if (!Number(all.amount)) throw invalid({ amount: "Write the amount." });
      }
      if (data.next_on && data.next_on.getTime() !== old?.next_on.getTime()) {
        // The reader's day may still be yesterday here.
        if (data.next_on < addDays(today(), -1)) throw invalid({ next_on: "Choose today or a later day." });
        next.anchor_day = data.next_on.getUTCDate();
      } else if (data.active && !old?.active) {
        // What was paused is not billed for the time it slept.
        next.next_on = old!.next_on;
        while (next.next_on < today()) next.next_on = following(next.next_on, all.every, old!.anchor_day);
      }
      if (all.ends_on && all.ends_on < (next.next_on ?? all.next_on)) throw invalid({ ends_on: "The end date is before the next date." });
      return next;
    },
  },
  // The tax of each place the business sells to.
  tax_rates: {
    model: "finance_tax_rates", label: "region", search: ["region", "label"], read: "ADMIN", write: "ADMIN", order: [{ region: "asc" }],
    schema: z.object({ region: text(60), rate: z.coerce.number().min(0).max(100), label: maybe(100) }),
    before: async (tx, data, old, me) => {
      if (data.region && (await tx.finance_tax_rates.count({ where: { organization_id: me.org.id, id: { not: old?.id ?? "" }, region: { equals: literal(data.region), mode: "insensitive" } } }))) throw invalid({ region: "This place already has a rate." });
      return data;
    },
  },
  budgets: {
    model: "finance_budgets", label: "category", search: ["category"], read: "ADMIN", write: "ADMIN", order: [{ category: "asc" }],
    schema: z.object({ category: text(100), amount: amount.refine((n) => n > 0, "Write the amount.") }),
    before: async (tx, data, old, me) => {
      if (data.category && (await tx.finance_budgets.count({ where: { organization_id: me.org.id, id: { not: old?.id ?? "" }, category: { equals: literal(data.category), mode: "insensitive" } } }))) throw invalid({ category: "This category already has a budget." });
      return { ...data, ...(data.amount !== undefined ? { alerted_month: null } : {}) };
    },
  },
  expenses: {
    model: "finance_expenses", label: "category", search: ["category", "vendor", "notes"], filters: ["category"], read: "ADMIN", write: "ADMIN", order: [{ spent_on: "desc" }],
    schema: z.object({ spent_on: day, category: text(100), vendor: maybe(), amount, notes: maybe(2000), payment_method: maybe(40), recurring: z.boolean().optional(), attachment_url: url.nullish() }),
    links: [["bank_transactions", "expense_id", "clear"]],
  },
  documents: {
    model: "legal_documents", label: "title", search: ["title", "party"], filters: ["status", "kind"], read: "ADMIN", write: "ADMIN",
    schema: z.object({
      title: text(), kind: z.enum(["contract", "nda", "employment", "service", "lease", "policy", "other"]).optional(), party: maybe(), content: text(60_000),
      status: z.enum(["draft", "active", "ended"]).optional(), starts_on: day.nullish(), ends_on: day.nullish(), value: amount.nullish(),
    }),
    links: [["legal_versions", "document_id", "delete"], ["legal_obligations", "document_id", "delete"], ["legal_documents", "renews_id", "clear"]],
    beforeDelete: (row) => {
      if (row.signed_at) throw new ApiError(422, "This document is signed, so it stays as it is.");
    },
    before: async (tx, data, old, me) => {
      const rewritten = Boolean(old && ((data.content && data.content !== old.content) || (data.title && data.title !== old.title)));
      if (rewritten && old!.slug) throw new ApiError(422, old!.signed_at ? "This document is signed, so it stays as it is." : "This text was sent to be signed. Take it back before you change it.");
      if (old && data.content && data.content !== old.content) {
        await tx.$queryRaw`SELECT id FROM legal_documents WHERE id = ${old.id} FOR UPDATE`;
        const { _max } = await tx.legal_versions.aggregate({ where: { document_id: old.id }, _max: { number: true } });
        await tx.legal_versions.create({ data: { organization_id: me.org.id, document_id: old.id, number: (_max.number ?? 0) + 1, content: old.content, user_id: me.user.id } });
      }
      const { starts_on, ends_on } = { ...old, ...data } as Row;
      if (starts_on && ends_on && ends_on < starts_on) throw invalid({ ends_on: "The end date is before the start date." });
      return { ...data, ...(data.ends_on !== undefined ? { reminded_at: null } : {}), ...(old && data.content && data.content !== old.content ? { review: null } : {}) };
    },
  },
  templates: {
    model: "legal_templates", label: "title", search: ["title"], read: "ADMIN", write: "ADMIN", order: [{ title: "asc" }],
    schema: z.object({ title: text(), kind: z.enum(["contract", "nda", "employment", "service", "lease", "policy", "other"]).optional(), content: text(60_000) }),
  },
  obligations: {
    model: "legal_obligations", label: "title", search: ["title"], filters: ["document_id"], read: "ADMIN", write: "ADMIN", order: [{ due_on: "asc" }], refs: { document_id: "legal_documents" },
    schema: z.object({ document_id: id, title: text(), due_on: day, done: z.boolean().optional() }),
    before: async (_tx, data) => ({ ...data, ...(data.due_on ? { reminded_at: null } : {}) }),
  },
  macros: {
    model: "support_macros", label: "title", search: ["title", "body"], order: [{ title: "asc" }],
    schema: z.object({ title: text(), body: text(4000) }),
  },
  tickets: {
    model: "support_tickets", label: "subject", search: ["subject", "contact_name", "contact_email"], filters: ["status", "priority", "assignee_id"], refs: { assignee_id: "member" }, closed: ["create"],
    schema: z.object({ subject: text().optional(), status: z.enum(TICKET_STATUSES).optional(), category: text(100).nullish(), channel: z.enum([...SUPPORT_CHANNELS, "phone"]).optional(), priority, assignee_id: id.nullish(), tags: z.array(z.string().trim().min(1).max(40)).max(10).transform((t) => [...new Set(t)]).optional() }),
    links: [["support_messages", "ticket_id", "delete"], ["calls", "ticket_id", "clear"], ["support_action_log", "ticket_id", "clear"]],
    before: async (tx, data, old) => ({
      ...data,
      ...(data.status && data.status !== old?.status ? { solved_at: isDone(data.status) ? (old?.solved_at ?? new Date()) : null } : {}),
      ...(data.priority && old && data.priority !== old.priority ? await reweighed(tx, data.priority, old as support_tickets) : {}),
    }),
    after: async (events, row, old, me) => {
      if (row.assignee_id !== old?.assignee_id) await tellAssignee(events, row as support_tickets, me.user.id);
      if (old && row.solved_at && !old.solved_at) await events.emit(me.org.id, "ticket.solved", { ticket_id: row.id, conversation_id: row.conversation_id, contact_id: row.contact_id, name: row.contact_name, title: row.subject, email: row.contact_email });
    },
  },
  campaigns: {
    model: "marketing_campaigns", label: "name", search: ["name", "notes"], filters: ["status"],
    schema: z.object({
      name: text(), goal: z.enum(["awareness", "engagement", "traffic", "leads", "sales"]).optional(), status: z.enum(["planned", "active", "done"]).optional(),
      starts_on: day.nullish(), ends_on: day.nullish(), budget: amount.nullish(), target: amount.nullish(), landing_url: url, notes: maybe(5000),
    }),
    links: [["posts", "campaign_id", "clear"], ["ad_campaigns", "campaign_id", "clear"], ["email_campaigns", "campaign_id", "clear"], ["crm_contacts", "campaign_id", "clear"]],
    before: async (_tx, data, old) => {
      const { starts_on, ends_on } = { ...old, ...data } as Row;
      if (starts_on && ends_on && ends_on < starts_on) throw invalid({ ends_on: "The end date is before the start date." });
      return { ...data, ...(old ? {} : { code: randomString(8, "abcdefghijkmnpqrstuvwxyz23456789") }) };
    },
  },
  emails: {
    model: "email_campaigns", label: "name", search: ["name", "subject"], filters: ["status"], read: "ADMIN", write: "ADMIN", refs: { campaign_id: "marketing_campaigns" },
    schema: z.object({
      name: text(), subject: text(), preview: maybe(), body: text(20_000), language: z.enum(["ar", "en"]).optional(), campaign_id: id.nullish(),
      audience: z.object({ status: z.array(text(40)).max(20).nullish(), source: z.array(text(40)).max(40).nullish(), campaign_id: id.nullish(), segment: z.enum(["all", "active", "new", "vip"]).nullish(), customer_id: id.nullish(), to_email: z.email("The email address is not valid.").max(255).nullish(), to_name: z.string().max(200).nullish() }).optional(),
    }),
    links: [["email_sends", "email_id", "delete"]],
    before: async (_tx, data, old, me) => {
      // Its links are numbered by their place in the text.
      if (old && old.status !== "draft") throw new ApiError(422, "Only a draft email can be changed.");
      return old ? data : { ...data, user_id: me.user.id };
    },
    beforeDelete: (row) => {
      if (["scheduled", "sending"].includes(row.status)) throw new ApiError(422, "Stop this email first.");
    },
  },
  optouts: {
    model: "email_optouts", label: "email", search: ["email"], read: "ADMIN", write: "ADMIN", closed: ["update", "delete"],
    schema: z.object({ email: z.email("The email field must be a valid email address.").max(255).transform((v) => v.toLowerCase()), reason: maybe(500) }),
  },
  reports: {
    model: "marketing_reports", label: "title", search: ["title"], closed: ["create"],
    schema: z.object({ title: text(), summary: maybe(5000) }),
  },
  articles: {
    model: "support_articles", label: "title", search: ["title", "body"], filters: ["published"],
    schema: z.object({ title: text(), body: text(20_000), published: z.boolean().optional() }),
  },
  calls: { model: "calls", label: "caller_name", search: ["caller_name", "phone", "summary"], filters: ["outcome", "status"], closed: ["create", "update"], schema: z.object({}) },
  appointments: {
    model: "appointments", label: "name", search: ["name", "phone", "topic"], filters: ["status"], order: [{ starts_at: "desc" }], refs: { contact_id: "crm_contacts" },
    schema: z.object({ name: text(), phone: maybe(50), email, topic: maybe(1000), starts_at: moment, ends_at: moment, status: z.enum(["booked", "done", "missed", "cancelled"]).optional(), notes: maybe(3000), contact_id: id.nullish() }),
    before: async (tx, data, old, me) => {
      const all: Row = { status: "booked", ...old, ...data };
      if (all.ends_at <= all.starts_at || +all.ends_at - +all.starts_at > 86_400_000) throw invalid({ ends_at: "The end must be after the start, within a day." });
      if (all.status === "booked" && (!old || old.status !== "booked" || data.starts_at || data.ends_at)) await claim(tx, me.org.id, all.starts_at, all.ends_at, old?.id);
      return { ...data, ...(data.starts_at ? { reminded_at: null } : {}) };
    },
    after: async (events, row, old, me) => {
      if (!old && row.status === "booked") await events.emit(me.org.id, "appointment.booked", bookedEvent(row as never, await events.timezone(me.org.id)));
    },
  },
  competitors: {
    model: "competitors", label: "name", search: ["name"], order: [{ name: "asc" }],
    schema: z.object({ name: text(), website: url, rating: z.coerce.number().min(1).max(5).transform((n) => Math.round(n * 10) / 10).nullish(), reviews: z.coerce.number().int().min(0).max(1e7).nullish() }),
    before: async (_tx, data, old) => ({ ...data, ...(old && data.website !== undefined && data.website !== old.website ? { site_score: null, local_score: null, checked_at: null } : {}) }),
  },
  reviews: {
    model: "reputation_items", label: "content", search: ["content", "author"], filters: ["source", "sentiment", "replied"], order: [{ posted_at: "desc" }],
    schema: z.object({
      source: z.enum(["google", "facebook", "instagram", "tripadvisor", "trustpilot", "app_store", "other"]), author: maybe(), rating: z.coerce.number().int().min(1).max(5).nullish(),
      content: text(5000), posted_at: day, url, reply: maybe(5000), replied: z.boolean().optional(),
    }).partial({ source: true, posted_at: true }),
    before: async (_tx, data, old) => ({
      ...data,
      ...(old ? {} : { source: data.source ?? "other", posted_at: data.posted_at ?? today() }),
      ...(data.content && data.content !== old?.content ? { sentiment: null, topic: null } : {}),
    }),
  },
  pages: {
    model: "site_pages", label: "title", search: ["title"], filters: ["published"], write: "ADMIN", closed: ["create"], links: [["site_page_days", "page_id", "delete"]],
    schema: z.object({
      title: text(),
      content: z.object({
        tagline: maybe(500), cta: maybe(100), form: z.boolean(), language: z.enum(["ar", "en"]).optional(), description: maybe(300), color: z.enum(["ink", "blue", "green", "red", "amber", "violet"]).nullish(), products: z.boolean().nullish(),
        faq: z.array(z.object({ q: text(300), a: text(2000) })).max(20).nullish(),
        sections: z.array(z.object({ heading: text(), body: maybe(3000), items: z.array(z.string().max(500)).max(20).nullish() })).max(20),
      }),
      published: z.boolean().optional(),
    }),
  },
};

/** The same people as contacts, seen as possible buyers. They change through the actions of the section. */
RESOURCES.leads = {
  ...RESOURCES.contacts, scope: { lead_status: { not: null } }, filters: ["lead_status", "source", "classification"], closed: ["create", "update", "delete"],
  order: [{ score: { sort: "desc", nulls: "last" } }, { created_at: "desc" }], orders: { low: [{ score: { sort: "asc", nulls: "first" } }, { created_at: "desc" }] },
};
/** What the AI drafted, version after version. */
RESOURCES.proposals = {
  model: "sales_proposals", label: "title", search: ["title", "customer_name"], filters: ["contact_id", "deal_id", "status"], order: [{ version: "desc" }, { created_at: "desc" }], closed: ["create", "update", "delete"], schema: z.object({}),
};

export const resource = (name: string): Resource => found(Object.hasOwn(RESOURCES, name) ? RESOURCES[name] : null);
