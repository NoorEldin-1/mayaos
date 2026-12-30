import { Injectable, Logger } from "@nestjs/common";
import type { orders, Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { cut, known, literal } from "../../common/http";
import { type ActionContext, ActionRegistry, refuse } from "../actions/registry";
import { BillingService } from "../billing.service";
import { by, id, missing, money, page, paging, type Tx, words, wrong } from "../catalog/core";
import { invoicingOf } from "../catalog/invoicing";
import { LifecycleService } from "../crm/lifecycle.service";
import { OrderDealService } from "../crm/order-deal.service";
import { PartyService } from "../crm/party.service";
import { Events } from "../events";
import { InvoiceDelivery } from "../finance/delivery.service";
import { hasRole, isoDay, round2, settingsOf, todayAt } from "../support";
import { invoiceOrder, liveInvoice, lockWithInvoice, voidWithOrder, wayOf } from "./bridge";
import { claim, LINES, linesOf, lockProducts, orderOf, type PlannedLine, planLines, priced, totalsOf, writeLines } from "./plan";
import { type Doer, log, presentOrder, summary } from "./present";
import { CANCELLED, FULFILLED, JOB_OPEN, KINDS, kindOf, LOCKED, METHODS, OPEN, PAYMENTS, projectJobs, SERVICE, stampsFor, STATUSES, TERMINAL } from "./status";

const PERSON = z.object({ name: words(1000), email: words(1000), phone: words(1000), address: words(5000) });
const rate = z.coerce.number().min(0).max(100).transform((n) => Math.round(n * 1000) / 1000).nullish();
const HEAD = { customerId: id.nullish(), customer: PERSON.nullish(), taxRate: rate, warehouseId: id.nullish(), paymentMethod: z.enum(METHODS).nullish(), notes: words(5000) };
export const CREATE = { ...HEAD, lines: LINES, source: z.enum(["manual", "chat"]).nullish() };
export const UPDATE = { ...HEAD, id: id.nullish() };
export const SET_LINES = { id: id.nullish(), lines: LINES };
export const PAYMENT = { id: id.nullish(), paymentStatus: z.enum(PAYMENTS, "Unknown payment status."), amount: money.nullish(), method: z.enum(METHODS).nullish() };
export const LIST = { ...page, scope: z.enum(["all", "physical", "service", "closed"]).nullish(), status: z.enum(STATUSES).nullish(), kind: z.enum(KINDS).nullish(), paymentStatus: z.enum(PAYMENTS).nullish(), customerId: id.nullish() };
type Input<S extends z.ZodRawShape> = z.output<z.ZodObject<S>>;

const SORTS: Record<string, string> = { placedAt: "placed_at", orderNumber: "order_number", customer: "customer_name", total: "total", status: "status" };
const SCOPES: Record<string, Prisma.ordersWhereInput> = { physical: { kind: { not: "service" }, status: { in: OPEN } }, service: { kind: { in: ["service", "mixed"] }, status: { in: OPEN } }, closed: { status: { in: TERMINAL } } };

export const doer = (ctx: ActionContext): Doer => ({ ...by(ctx), role: ctx.me?.role ?? null });
/** May act out of turn: a shift manager unsticks what somebody left half done. */
export const canOverride = (ctx: ActionContext): boolean => Boolean(ctx.me && hasRole(ctx.me.role, "MANAGER"));
const text = (value: string | null | undefined, max: number): string | null => cut(value?.trim() ?? "", max) || null;

/** The orders of customers: what was sold, to whom, for how much, and what was paid. */
@Injectable()
export class OrdersService {
  private readonly log = new Logger("orders");

  constructor(
    private readonly db: Db, private readonly registry: ActionRegistry, private readonly events: Events, private readonly parties: PartyService,
    private readonly billing: BillingService, private readonly deals: OrderDealService, private readonly lifecycle: LifecycleService, private readonly delivery: InvoiceDelivery,
  ) {}

  show = async (org: string, order: string) => ({ order: await presentOrder(this.db, this.registry, org, order) });

  async get(org: string, order: string) {
    await orderOf(this.db, org, order, false);
    return this.show(org, order);
  }

  async list(org: string, input: Input<typeof LIST>) {
    const where: Prisma.ordersWhereInput = { organization_id: org, AND: [SCOPES[input.scope ?? "all"] ?? {}] };
    if (input.status) where.status = input.status;
    if (input.kind) where.kind = input.kind;
    if (input.paymentStatus) where.payment_status = input.paymentStatus;
    if (input.customerId) where.contact_id = input.customerId;
    const q = input.q?.trim();
    if (q) where.OR = ["order_number", "customer_name"].map((f) => ({ [f]: { contains: literal(q), mode: "insensitive" } }));
    const at = paging(input);
    const [rows, total, kpis] = await Promise.all([
      this.db.orders.findMany({ where, orderBy: [{ [known(SORTS, input.sort, "placed_at")]: input.dir ?? "desc" }, { id: "desc" }], skip: at.skip, take: at.perPage }), this.db.orders.count({ where }), this.kpis(org),
    ]);
    const lines = await this.db.order_lines.findMany({ where: { order_id: { in: rows.map((r) => r.id) } }, orderBy: [{ sort_order: "asc" }, { id: "asc" }] });
    return { items: rows.map((r) => summary(r, lines.filter((l) => l.order_id === r.id))), total, page: at.page, perPage: at.perPage, kpis };
  }

  private async kpis(org: string) {
    const own = { organization_id: org };
    const [groups, owed, { currency }] = await Promise.all([
      this.db.orders.groupBy({ by: ["status"], where: own, _count: true }),
      this.db.orders.aggregate({ where: { ...own, status: { in: OPEN }, payment_status: { in: ["unpaid", "link_sent", "partial"] } }, _sum: { total: true, amount_paid: true } }), settingsOf(this.db, org),
    ]);
    const count = (...statuses: string[]) => groups.filter((g) => statuses.includes(g.status)).reduce((s, g) => s + g._count, 0);
    const left = round2(Number(owed._sum.total ?? 0) - Number(owed._sum.amount_paid ?? 0));
    return { activeCount: count(...OPEN), pickingCount: count("picking"), packingCount: count("packing"), shippedCount: count("shipped"), closedCount: count(...TERMINAL), unpaidTotal: left > 0 ? left : null, currency };
  }

  async create(ctx: ActionContext, input: Input<typeof CREATE>) {
    const made = await this.db.$transaction((tx) => this.place(tx, ctx, input), { timeout: 20_000 });
    await this.placed(made);
    return this.show(ctx.organizationId, made.id);
  }

  /** The order itself, for whoever has more to write in the same step. `placed` follows once that step is saved. */
  async place(tx: Tx, ctx: ActionContext, input: Input<typeof CREATE>): Promise<orders> {
    const org = ctx.organizationId;
    const person = await this.person(tx, org, input);
    const { currency, tax_rate } = await settingsOf(tx as unknown as Db, org);
    // Nothing said about tax means the tax of the workspace; none at all has to be said.
    const taxRate = input.taxRate === undefined ? Number(tax_rate) : input.taxRate ?? 0;
    const plan = await planLines(tx, org, input.lines, taxRate);
    const warehouse_id = await this.warehouse(tx, org, input.warehouseId);
    const kind = kindOf(plan.map((l) => l.line_kind));
    const order = await tx.orders.create({
      data: {
        organization_id: org, ...person, ...totalsOf(plan), kind, status: kind === "service" ? "requested" : "new", currency, tax_rate: taxRate, warehouse_id, notes: input.notes, payment_method: input.paymentMethod,
        // Last, so that an order that is refused uses up no number.
        source: input.source ?? "manual", created_by: ctx.me?.user.id, order_number: await this.number(tx, org),
      },
    });
    await writeLines(tx, org, order.id, plan);
    await log(tx, doer(ctx), order.id, { entry_type: "status", to_status: order.status, via: "system", note: "Order placed" });
    return order;
  }

  async placed(order: orders): Promise<void> {
    await this.deals.project(order.organization_id, order.id);
    await this.tell("order.confirmed", order);
  }

  async update(ctx: ActionContext, input: Input<typeof UPDATE>) {
    const org = ctx.organizationId;
    await this.db.$transaction(async (tx) => {
      await lockWithInvoice(tx, org, input.id);
      const order = await orderOf(tx, org, input.id);
      if (order.status === CANCELLED) throw cancelled();
      const data: Prisma.ordersUncheckedUpdateInput = {};
      if (input.notes !== undefined) data.notes = input.notes;
      if (input.paymentMethod !== undefined) data.payment_method = input.paymentMethod;
      if (input.warehouseId !== undefined) data.warehouse_id = await this.warehouse(tx, org, input.warehouseId);
      if (input.customerId !== undefined) Object.assign(data, await this.person(tx, org, input));
      else if (input.customer) {
        // Only this order: a number corrected here is not an edit of the person.
        const { name, email, phone, address } = input.customer;
        if (name !== undefined) data.customer_name = text(name, 255) ?? "";
        if (email !== undefined) data.customer_email = text(email, 255);
        if (phone !== undefined) data.customer_phone = text(phone, 64);
        if (address !== undefined) data.customer_address = text(address, 500);
        if (data.customer_name === "") throw refuse("customer_required", "An order needs a customer name.");
      }
      if (input.taxRate !== undefined && Math.abs((input.taxRate ?? 0) - Number(order.tax_rate ?? 0)) > 0.0005) {
        await this.unbilled(tx, order);
        const lines = await linesOf(tx, order.id);
        const next = lines.map((l) => priced({ id: l.id, qty: l.qty, unit_price: Number(l.unit_price), discount: Number(l.discount) }, input.taxRate ?? 0));
        for (const { id: line, tax_rate, net, tax, gross } of next) await tx.order_lines.update({ where: { id: line }, data: { tax_rate, net, tax, gross } });
        Object.assign(data, totalsOf(next));
      }
      if (input.taxRate !== undefined) data.tax_rate = input.taxRate;
      await tx.orders.update({ where: { id: order.id }, data });
    });
    await this.deals.project(org, input.id!);
    return this.show(org, input.id!);
  }

  async setLines(ctx: ActionContext, input: Input<typeof SET_LINES>) {
    const org = ctx.organizationId;
    await this.db.$transaction(async (tx) => {
      await lockWithInvoice(tx, org, input.id);
      const order = await orderOf(tx, org, input.id);
      if (order.status === CANCELLED) throw cancelled();
      // A manager may open a packed box. What has left cannot be held on a shelf any more.
      if (LOCKED.includes(order.status) && !(order.status === "packed" && canOverride(ctx))) throw refuse("order_locked", `Items cannot change once an order is ${order.status}.`, { orderStatus: order.status });
      await this.unbilled(tx, order);
      const old = await linesOf(tx, order.id);
      const plan = await planLines(tx, org, input.lines, Number(order.tax_rate ?? 0), old);
      await claim(tx, old, -1);
      await tx.order_lines.deleteMany({ where: { order_id: order.id } });
      await writeLines(tx, org, order.id, plan);
      const kind = kindOf(plan.map((l) => l.line_kind));
      const totals = totalsOf(plan);
      const status = settled(order, kind, plan);
      await tx.orders.update({ where: { id: order.id }, data: { ...totals, kind, status, ...(status === order.status ? {} : stampsFor(status)), ...(order.payment_status === "paid" && Number(order.amount_paid) < totals.total - 0.005 ? { payment_status: "partial" } : {}) } });
      const who = doer(ctx);
      if (status !== order.status) await log(tx, who, order.id, { entry_type: "status", from_status: order.status, to_status: status, via: "system" });
      // Whoever held a stage of the goods has nothing left to fetch.
      if (kind === "service" && order.kind !== "service") await release(tx, order.id);
      await log(tx, who, order.id, { entry_type: "note", via: "manual", note: "Items changed" });
    }, { timeout: 20_000 });
    await this.deals.project(org, input.id!);
    return this.show(org, input.id!);
  }

  async cancel(ctx: ActionContext, input: { id?: string | null; reason?: string | null }) {
    const org = ctx.organizationId;
    await this.db.$transaction(async (tx) => {
      await lockWithInvoice(tx, org, input.id);
      const order = await orderOf(tx, org, input.id);
      if (order.status === CANCELLED) throw cancelled();
      if (FULFILLED.includes(order.status)) throw refuse("order_already_closed", `This order is already ${order.status}.`, { orderStatus: order.status });
      if (order.status === "shipped" && !canOverride(ctx)) throw refuse("cancel_after_ship", "These goods have already left. Bringing them back is a return, which has to be received as real stock.");
      const lines = await linesOf(tx, order.id);
      await lockProducts(tx, lines.map((l) => l.product_id));
      await claim(tx, lines, -1);
      await tx.order_lines.updateMany({ where: { order_id: order.id }, data: { qty_reserved: 0 } });
      await tx.order_lines.updateMany({ where: { order_id: order.id, line_kind: "service", job_status: { in: JOB_OPEN } }, data: { job_status: CANCELLED } });
      const reason = text(input.reason, 191);
      const done = await tx.orders.update({ where: { id: order.id }, data: { status: CANCELLED, cancelled_at: new Date(), cancel_reason: reason } });
      await release(tx, order.id);
      const who = doer(ctx);
      await log(tx, who, order.id, { entry_type: "status", from_status: order.status, to_status: CANCELLED, via: order.status === "shipped" ? "override" : "manual", note: reason });
      await voidWithOrder(tx, done, canOverride(ctx), who);
    });
    await this.deals.project(org, input.id!);
    return this.show(org, input.id!);
  }

  async setPayment(ctx: ActionContext, input: Input<typeof PAYMENT>) {
    const org = ctx.organizationId;
    const { before, invoice, moved } = await this.db.$transaction(async (tx) => {
      await lockWithInvoice(tx, org, input.id);
      const order = await orderOf(tx, org, input.id);
      if (order.status === CANCELLED) throw cancelled();
      const total = Number(order.total);
      const status = input.paymentStatus;
      if (status === "partial" && !input.amount) throw wrong("A part payment needs an amount.", { field: "amount" });
      if (status === "partial" && input.amount! > total) throw wrong("A part payment cannot exceed the order total.", { field: "amount", max: total });
      const amount = status === "paid" ? total : status === "partial" ? input.amount! : 0;
      const delta = round2(amount - Number(order.amount_paid));
      const method = input.method ?? order.payment_method;
      const bill = await liveInvoice(tx, order);
      if (bill && delta < 0) throw refuse("refund_on_invoice", `This order is billed on #${bill.number}, so money going back is recorded in Finance.`, about(bill));
      const paid_on = await todayAt(tx as unknown as Db, org);
      let after = null;
      if (bill && delta > 0) after = await this.billing.pay(tx, org, bill.id, { amount: delta, paid_on, method: wayOf(method), note: order.order_number, order_id: order.id }, { fromOrder: true });
      // Without a bill the money is still money: it is written with the order, and moves to the bill when there is one.
      else if (delta) await tx.finance_payments.create({ data: { organization_id: org, order_id: order.id, amount: delta, currency: order.currency, paid_on, method: wayOf(method), note: order.order_number } });
      await tx.orders.update({ where: { id: order.id }, data: { payment_status: status, amount_paid: amount, payment_method: method } });
      await log(tx, doer(ctx), order.id, { entry_type: "payment", via: "manual", note: `${order.payment_status} → ${status}` });
      return { before: order, invoice: after, moved: delta !== 0 };
    });
    if (invoice) await this.billing.told(invoice);
    const order = await this.db.orders.findUniqueOrThrow({ where: { id: before.id } });
    const paid = before.payment_status !== "paid" && order.payment_status === "paid";
    if (!invoice && (moved || paid)) await this.lifecycle.order(order);
    // With a bill, Finance has told everybody already.
    if (!invoice && paid) await this.tell("order.paid", order);
    if (paid) await this.autoInvoice(ctx, order.id, "when_paid");
    await this.deals.project(org, order.id);
    return this.show(org, order.id);
  }

  async createInvoice(ctx: ActionContext, input: { id?: string | null; send?: boolean | null }) {
    const org = ctx.organizationId;
    // Asked before the order is locked: inside, it would need a second connection while others wait for the first.
    const books = await this.registry.enabled(org, "finance");
    const invoice = await this.db.$transaction(async (tx) => {
      const order = await orderOf(tx, org, input.id);
      if (order.status === CANCELLED) throw cancelled();
      if (!books) throw refuse("finance_disabled", "Invoicing needs the Finance section, which is off for this workspace. An admin can turn it on.");
      if (!(await tx.order_lines.count({ where: { order_id: order.id } }))) throw refuse("order_empty", "An order needs at least one item.");
      const bill = await liveInvoice(tx, order);
      if (bill) throw refuse("invoice_exists", `This order is already billed on #${bill.number}.`, about(bill));
      const made = await invoiceOrder(tx, order);
      await log(tx, doer(ctx), order.id, { entry_type: "invoice", via: "manual", note: `Invoice #${made.number} created` });
      return made;
    });
    const sent = input.send ? await this.delivery.send(org, invoice.id, { byPerson: ctx.via === "http" }) : null;
    await this.billed(org, input.id!);
    const now = await this.db.finance_invoices.findUniqueOrThrow({ where: { id: invoice.id } });
    return { ...(await this.show(org, input.id!)), invoice: { id: now.id, invoiceNumber: `#${now.number}`, status: now.status, total: Number(now.total), currency: now.currency }, sent: sent && { issued: sent.issued, delivered: sent.delivered } };
  }

  /** The bill the workspace asked for. Never throws: a bill that fails must not undo a payment or a delivery. */
  async autoInvoice(ctx: ActionContext, orderId: string, when: "when_paid" | "when_fulfilled"): Promise<void> {
    const org = ctx.organizationId;
    try {
      const policy = await invoicingOf(this.db, org);
      if (policy.autoInvoice !== when || !(await this.registry.enabled(org, "finance"))) return;
      const invoice = await this.db.$transaction(async (tx) => {
        const order = await orderOf(tx, org, orderId);
        if (order.status === CANCELLED || (await liveInvoice(tx, order)) || !(await tx.order_lines.count({ where: { order_id: orderId } }))) return null;
        const made = await invoiceOrder(tx, order);
        await log(tx, doer(ctx), orderId, { entry_type: "invoice", via: "auto", note: `Invoice #${made.number} created automatically (${when === "when_paid" ? "order paid" : "order fulfilled"})` });
        return made;
      });
      if (invoice && policy.autoSend) await this.delivery.auto(org, invoice.id);
      if (invoice) await this.billed(org, orderId);
    } catch (e) {
      this.log.error(`invoice of order ${orderId}: ${(e as Error).message}`);
    }
  }

  /** Money that came with the order now counts for the invoice. The customer already became one when it came. */
  private async billed(org: string, orderId: string): Promise<void> {
    const order = await this.db.orders.findFirst({ where: { id: orderId, organization_id: org } });
    if (order?.contact_id && Number(order.amount_paid)) await this.lifecycle.recount(org, order.contact_id);
    await this.deals.project(org, orderId);
  }

  tell(trigger: "order.confirmed" | "order.paid", order: orders): Promise<void> {
    return this.events.emit(order.organization_id, trigger, { order_id: order.id, contact_id: order.contact_id, title: order.order_number, name: order.customer_name, amount: Number(order.total), email: order.customer_email, phone: order.customer_phone });
  }

  private async unbilled(tx: Tx, order: orders): Promise<void> {
    const bill = await liveInvoice(tx, order);
    if (bill) throw refuse("order_invoiced", `Items and tax are locked while #${bill.number} stands. Cancel that invoice in Finance to change them, then invoice the order again.`, about(bill));
  }

  private async warehouse(tx: Tx, org: string, key: string | null | undefined): Promise<string | null> {
    if (!key) return null;
    const row = await tx.warehouses.findFirst({ where: { id: key, organization_id: org }, select: { id: true } });
    if (!row) throw missing("This warehouse no longer exists.");
    return row.id;
  }

  /** Who the order is for, as they were when it was placed. Somebody new is added to the contacts, somebody known is found. */
  private async person(tx: Tx, org: string, input: { customerId?: string | null; customer?: z.output<typeof PERSON> | null }) {
    const said = input.customer ?? {};
    const typed = { customer_email: text(said.email, 255), customer_phone: text(said.phone, 64), customer_address: text(said.address, 500) };
    if (input.customerId) {
      const c = await tx.crm_contacts.findFirst({ where: { id: input.customerId, organization_id: org } });
      if (!c) throw missing("That customer no longer exists.");
      return { contact_id: c.id, customer_name: c.name, ...typed, customer_email: typed.customer_email ?? c.email, customer_phone: typed.customer_phone ?? c.phone };
    }
    const name = text(said.name, 255);
    if (!name) throw refuse("customer_required", "Pick a customer, or name a new one.");
    const party = await this.parties.resolveOrCreate(org, { name, email: typed.customer_email, phone: typed.customer_phone }, {}, tx);
    return { contact_id: party?.contact.id ?? null, customer_name: name, ...typed };
  }

  /** SO-2026-00042: one series for each year of the workspace, without a gap and without the same number twice. */
  private async number(tx: Tx, org: string): Promise<string> {
    const period = isoDay(await todayAt(tx as unknown as Db, org)).slice(0, 4);
    const [{ value }] = await tx.$queryRaw<{ value: number }[]>`
      INSERT INTO order_sequences (organization_id, period, next_value) VALUES (${org}, ${period}, 2)
      ON CONFLICT (organization_id, period) DO UPDATE SET next_value = order_sequences.next_value + 1 RETURNING next_value - 1 AS value`;
    return `SO-${period}-${String(value).padStart(5, "0")}`;
  }
}

const cancelled = () => refuse("order_cancelled", "This order was cancelled, so it can no longer be changed.");
const about = (bill: { id: string; number: number }) => ({ invoiceId: bill.id, invoiceNumber: `#${bill.number}` });

/** Where an order stands after its items changed. Goods that became work, or the other way round, start at the beginning. */
function settled(order: orders, kind: string, plan: PlannedLine[]): string {
  if (kind === "service") return projectJobs(plan.filter((l) => l.line_kind === "service").map((l) => l.job_status));
  return (SERVICE as readonly string[]).includes(order.status) ? "new" : order.status;
}

export async function release(tx: Tx, order: string): Promise<void> {
  await tx.order_assignments.updateMany({ where: { order_id: order, live: 1 }, data: { live: null, released_at: new Date() } });
}
