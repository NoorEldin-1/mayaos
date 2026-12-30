import { Injectable } from "@nestjs/common";
import type { order_lines, orders } from "@prisma/client";
import { z } from "zod";
import { toDataURL } from "qrcode";
import { randomString } from "../../common/crypto";
import { Db } from "../../common/db";
import { type ActionContext, ActionRegistry, refuse } from "../actions/registry";
import { flag, id, type Tx, whole, words, wrong } from "../catalog/core";
import { adjust, goodsKey, goodsOf, type Taken, warnLow } from "../catalog/stock";
import { OrderDealService } from "../crm/order-deal.service";
import { Events } from "../events";
import { isoDay, moment, settingsOf, todayAt } from "../support";
import { canOverride, doer, OrdersService, release } from "./orders.service";
import { hold, linesOf, lockProducts, orderOf } from "./plan";
import { log } from "./present";
import { autoAdvances, CANCELLED, FULFILLED, JOB_OPEN, nextJob, nextOf, PARCELABLE, pathTo, projectJobs, RESERVING, scannable, type Stage, STAGE_OF, stageFor, STAGES, stampsFor, STATUSES, TERMINAL } from "./status";

const MAX_PARCELS = 200;
/** No 0, 1, I or O: a label is sometimes typed by hand. */
const TOKEN = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Jobs can run for weeks, not for years. */
const MAX_MINUTES = 60 * 24 * 30;
export const CLAIM = { id: id.nullish(), stage: words(40) };
export const ADVANCE = { id: id.nullish(), to: z.enum(STATUSES).nullish(), override: flag };
export const ASSIGN = { lineId: id.nullish(), assigneeId: id.nullish(), scheduledAt: moment.nullish(), durationMin: whole.nullish() };
export const JOB = { lineId: id.nullish(), to: words(40) };
export const PARCELS = { id: id.nullish(), count: whole.min(1).max(MAX_PARCELS) };
export const SCAN = { code: z.string().trim().min(1, "Scan a label.").max(200) };
export const GRANTS = { userId: id, stages: z.array(z.enum(STAGES)).max(STAGES.length) };
type Input<S extends z.ZodRawShape> = z.output<z.ZodObject<S>>;

const closed = (order: orders) => refuse("order_already_closed", `This order is already ${order.status}.`, { orderStatus: order.status });
const notNext = (from: string, to?: string) => refuse("transition_not_allowed", "That is not the next step for this order.", { from, ...(to ? { to } : {}) });

/**
 * The floor side of an order. What somebody was given decides which queues they see; who holds a stage decides who may
 * act, so that two people never walk to the same shelf.
 */
@Injectable()
export class FulfilmentService {
  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly events: Events, private readonly orders: OrdersService, private readonly deals: OrderDealService) {}

  /** All of them until the workspace says who works where. */
  async stages(org: string, user: string | null, db: Tx = this.db): Promise<Stage[]> {
    if (!user) return [];
    const rows = await db.order_stage_grants.findMany({ where: { organization_id: org }, select: { user_id: true, stage: true } });
    return rows.length ? STAGES.filter((s) => rows.some((r) => r.user_id === user && r.stage === s)) : [...STAGES];
  }

  async queue(ctx: ActionContext) {
    const org = ctx.organizationId;
    const me = ctx.me?.user.id ?? null;
    const stages = await this.stages(org, me);
    const orders = await this.db.orders.findMany({ where: { organization_id: org, kind: { not: "service" }, status: { in: [...RESERVING, "shipped"] } }, orderBy: [{ placed_at: "asc" }, { id: "asc" }], take: 1000 });
    const ids = { in: orders.map((o) => o.id) };
    const [lines, holders, parcels, jobs, kpis] = await Promise.all([
      this.db.order_lines.findMany({ where: { order_id: ids, line_kind: "physical" }, select: { order_id: true, qty: true } }), this.db.order_assignments.findMany({ where: { order_id: ids, live: 1 } }),
      this.db.order_parcels.findMany({ where: { order_id: ids, live: 1 }, select: { order_id: true, packed_at: true, shipped_at: true } }), this.jobs(org), this.kpis(org),
    ]);
    const queues = stages.filter((s) => s !== "service").map((stage) => {
      const rows = orders.filter((o) => STAGE_OF[o.status] === stage).map((o) => {
        const holder = holders.find((h) => h.order_id === o.id && h.stage === stage);
        const boxes = parcels.filter((p) => p.order_id === o.id);
        const stamped = stage === "packing" ? boxes.filter((p) => p.packed_at) : stage === "shipping" ? boxes.filter((p) => p.shipped_at) : null;
        return {
          orderId: o.id, orderNumber: o.order_number, customerName: o.customer_name, status: o.status, itemCount: lines.filter((l) => l.order_id === o.id).reduce((s, l) => s + l.qty, 0), parcelCount: o.parcel_count,
          holderId: holder?.user_id ?? null, holderName: holder?.user_name ?? null, claimedAt: holder?.claimed_at ?? null, scanned: stamped && boxes.length ? { done: stamped.length, total: boxes.length } : null,
        };
      });
      const free = (r: { claimedAt: Date | null }) => !r.claimedAt;
      return { stage, toClaim: rows.filter(free), mine: rows.filter((r) => !free(r) && (canOverride(ctx) || r.holderId === me)) };
    });
    return { queues, stages, serviceQueue: stages.includes("service") ? jobs : [], kpis: { ...kpis, openJobs: jobs.length } };
  }

  /** What has no time yet first, then by its time. */
  private async jobs(org: string) {
    const lines = await this.db.order_lines.findMany({ where: { organization_id: org, line_kind: "service", job_status: { in: JOB_OPEN } }, orderBy: [{ scheduled_at: { sort: "asc", nulls: "first" } }, { created_at: "asc" }, { id: "asc" }], take: 1000 });
    const [orders, people] = await Promise.all([
      this.db.orders.findMany({ where: { id: { in: lines.map((l) => l.order_id) }, status: { not: CANCELLED } }, select: { id: true, order_number: true, customer_name: true } }),
      this.db.users.findMany({ where: { id: { in: lines.flatMap((l) => l.assigned_to ?? []) } }, select: { id: true, name: true } }),
    ]);
    return lines.flatMap((l) => {
      const order = orders.find((o) => o.id === l.order_id);
      return order ? [{ lineId: l.id, orderId: order.id, orderNumber: order.order_number, customerName: order.customer_name, name: l.name, jobStatus: l.job_status, assigneeId: l.assigned_to, assigneeName: people.find((p) => p.id === l.assigned_to)?.name ?? null, scheduledAt: l.scheduled_at, durationMin: l.duration_min }] : [];
    });
  }

  private async kpis(org: string) {
    const [groups, { timezone }, today] = await Promise.all([this.db.orders.groupBy({ by: ["status"], where: { organization_id: org, kind: { not: "service" } }, _count: true }), settingsOf(this.db, org), todayAt(this.db, org)]);
    const [{ n }] = await this.db.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM orders WHERE organization_id = ${org} AND (delivered_at AT TIME ZONE 'UTC' AT TIME ZONE ${timezone})::date = ${isoDay(today)}::date`;
    const count = (...statuses: string[]) => groups.filter((g) => statuses.includes(g.status)).reduce((s, g) => s + g._count, 0);
    return { awaitingPick: count("new"), inProgress: count("picking", "packing"), readyToShip: count("packed"), onTheRoad: count("shipped"), deliveredToday: n };
  }

  async claim(ctx: ActionContext, input: Input<typeof CLAIM>) {
    const org = ctx.organizationId;
    const who = doer(ctx);
    await this.db.$transaction(async (tx) => {
      const order = await orderOf(tx, org, input.id);
      const stage = STAGES.find((s) => s === input.stage);
      if (!stage) throw wrong("Unknown fulfilment stage.", { field: "stage" });
      if (!(await this.stages(org, who.id, tx)).includes(stage)) throw notGiven(stage);
      if (TERMINAL.includes(order.status)) throw closed(order);
      const held = await this.holder(tx, order.id, stage);
      if (held) throw refuse("stage_claimed_by_other", `${held.user_name} is holding this stage.`, { stage, holderName: held.user_name });
      await tx.order_assignments.create({ data: { organization_id: org, order_id: order.id, stage, user_id: who.id, user_name: who.name } });
      if (stage === "picking" && order.status === "new") {
        await tx.orders.update({ where: { id: order.id }, data: { status: "picking" } });
        await log(tx, who, order.id, { entry_type: "status", from_status: "new", to_status: "picking", via: "claim" });
      }
      await log(tx, who, order.id, { entry_type: "claim", via: "claim", note: stage });
    });
    return this.orders.show(org, input.id!);
  }

  async release(ctx: ActionContext, input: Input<typeof CLAIM>) {
    const org = ctx.organizationId;
    const who = doer(ctx);
    await this.db.$transaction(async (tx) => {
      const order = await orderOf(tx, org, input.id);
      const held = await this.holder(tx, order.id, input.stage ?? "");
      if (!held) throw refuse("stage_not_claimed", "Nobody holds this stage.", { stage: input.stage });
      if (held.user_id !== who.id && !canOverride(ctx)) throw refuse("stage_claimed_by_other", `${held.user_name} is holding this stage.`, { stage: held.stage, holderName: held.user_name });
      await tx.order_assignments.update({ where: { id: held.id }, data: { live: null, released_at: new Date() } });
      await log(tx, who, order.id, { entry_type: "release", via: canOverride(ctx) ? "override" : "manual", note: held.stage });
    });
    return this.orders.show(org, input.id!);
  }

  async advance(ctx: ActionContext, input: Input<typeof ADVANCE>) {
    const org = ctx.organizationId;
    const override = Boolean(input.override) && canOverride(ctx);
    const moved = await this.db.$transaction(async (tx) => {
      const order = await orderOf(tx, org, input.id);
      this.movable(order);
      const to = input.to ?? nextOf(order);
      if (!to) throw notNext(order.status);
      // A jump does what every step on the way does, or the pieces would stay held for ever.
      const path = override ? pathTo(order, to) : nextOf(order) === to ? [to] : [];
      if (!path.length) throw notNext(order.status, to);
      if (!override) await this.mine(tx, order, to, ctx);
      return this.walk(tx, ctx, order, path, override ? "override" : "manual");
    }, { timeout: 20_000 });
    return { ...(await this.after(ctx, moved)), from: moved.from, to: moved.to };
  }

  /** Boxes and their labels. Asking again ends the labels before, and a box that was already packed stays packed. */
  async setParcels(ctx: ActionContext, input: Input<typeof PARCELS>) {
    const org = ctx.organizationId;
    const who = doer(ctx);
    await this.db.$transaction(async (tx) => {
      const order = await orderOf(tx, org, input.id);
      this.movable(order);
      if (!PARCELABLE.includes(order.status) && !(order.status === "packed" && canOverride(ctx))) throw refuse("order_locked", `Labels cannot change once an order is ${order.status}.`, { orderStatus: order.status });
      if (!canOverride(ctx)) await this.held(tx, order.id, STAGE_OF[order.status], ctx);
      const old = await tx.order_parcels.findMany({ where: { order_id: order.id, live: 1 } });
      await tx.order_parcels.updateMany({ where: { order_id: order.id, live: 1 }, data: { live: null, voided_at: new Date() } });
      await tx.order_parcels.createMany({
        data: Array.from({ length: input.count }, (_, n) => {
          const was = old.find((p) => p.parcel_no === n + 1);
          return { organization_id: org, order_id: order.id, parcel_no: n + 1, token: randomString(12, TOKEN), packed_at: was?.packed_at ?? (order.status === "packed" ? new Date() : null), packed_by: was?.packed_by, shipped_at: was?.shipped_at, shipped_by: was?.shipped_by };
        }),
      });
      await tx.orders.update({ where: { id: order.id }, data: { parcel_count: input.count } });
      await log(tx, who, order.id, { entry_type: "parcel", via: old.length ? "manual" : "system", note: `${old.length ? "Labels printed again" : "Labels made"}: ${input.count}` });
    });
    return this.orders.show(org, input.id!);
  }

  /** What is printed on each box. The square holds the code alone: whoever finds a box learns nothing about the customer from it. */
  async labels(org: string, key: string) {
    const order = await orderOf(this.db, org, key, false);
    const [parcels, warehouse] = await Promise.all([
      this.db.order_parcels.findMany({ where: { order_id: order.id, live: 1 }, orderBy: { parcel_no: "asc" } }),
      order.warehouse_id ? this.db.warehouses.findFirst({ where: { id: order.warehouse_id, organization_id: org }, select: { code: true, name: true } }) : null,
    ]);
    return {
      orderNumber: order.order_number, customerName: order.customer_name, customerPhone: order.customer_phone, customerAddress: order.customer_address, notes: order.notes, warehouse, count: parcels.length,
      labels: await Promise.all(parcels.map(async (p) => ({ parcelNo: p.parcel_no, token: p.token, qr: await toDataURL(p.token, { margin: 1, width: 240 }) }))),
    };
  }

  /** One scan does one thing: it says which box is done, and the last box moves the order on. */
  async scan(ctx: ActionContext, input: Input<typeof SCAN>) {
    const org = ctx.organizationId;
    const code = input.code.toUpperCase();
    const label = await this.db.order_parcels.findFirst({ where: { organization_id: org, token: code } });
    const found = label?.order_id ?? (await this.db.orders.findFirst({ where: { organization_id: org, order_number: code }, select: { id: true } }))?.id;
    if (!found) throw refuse("label_unknown", "This label does not belong to any order here.");
    const result = await this.db.$transaction(async (tx) => {
      const order = await orderOf(tx, org, found);
      this.movable(order);
      const parcel = label && (await tx.order_parcels.findUniqueOrThrow({ where: { id: label.id } }));
      if (parcel && !parcel.live) throw refuse("label_replaced", `This label was printed again. Use the new one of parcel ${parcel.parcel_no}.`, { orderNumber: order.order_number, parcelNo: parcel.parcel_no });
      const to = nextOf(order);
      if (!to || !scannable(order.status, to)) throw refuse("scan_not_ready", "Claim this order from the picking queue first.", { from: order.status, orderNumber: order.order_number });
      await this.mine(tx, order, to, ctx);
      const who = doer(ctx);
      const boxes = await tx.order_parcels.findMany({ where: { order_id: order.id, live: 1 } });
      const stamp = to === "packed" ? "packed_at" : "shipped_at";
      const done = () => boxes.filter((b) => b[stamp]).length;
      if (!autoAdvances(order.status, to)) return { moved: await this.walk(tx, ctx, order, [to], "scan"), parcel, order, done: 0, total: boxes.length, repeated: false };
      // An order without labels has nothing to count, and "all of none" is not all.
      if (!boxes.length) throw refuse("parcels_required", "This order has no labels yet. Make them, or finish the stage with its button.", { orderNumber: order.order_number });
      if (!parcel) throw refuse("parcel_label_needed", "Scan the label of each parcel, not the number of the order.", { left: boxes.length - done(), orderNumber: order.order_number });
      if (parcel[stamp]) return { moved: null, parcel, order, done: done(), total: boxes.length, repeated: true };
      await tx.order_parcels.update({ where: { id: parcel.id }, data: to === "packed" ? { packed_at: new Date(), packed_by: who.id } : { shipped_at: new Date(), shipped_by: who.id } });
      const count = done() + 1;
      await log(tx, who, order.id, { entry_type: "scan", via: "scan", note: `Parcel ${parcel.parcel_no}: ${count} of ${boxes.length}` });
      return { moved: count >= boxes.length ? await this.walk(tx, ctx, order, [to], "auto") : null, parcel, order, done: count, total: boxes.length, repeated: false };
    }, { timeout: 20_000 });
    const shown = result.moved ? await this.after(ctx, result.moved) : await this.orders.show(org, found);
    return { ...shown, scanned: { parcelNo: result.parcel?.parcel_no ?? null, done: result.done, total: result.total, repeated: result.repeated }, advanced: Boolean(result.moved), from: result.order.status, to: result.moved?.to ?? result.order.status };
  }

  async assign(ctx: ActionContext, input: Input<typeof ASSIGN>) {
    const org = ctx.organizationId;
    const { id: orderId, finished } = await this.db.$transaction(async (tx) => {
      const { line, order } = await this.job(tx, ctx, input.lineId);
      const data: Partial<order_lines> = {};
      if (input.assigneeId) {
        const member = await tx.user_organizations.count({ where: { organization_id: org, user_id: input.assigneeId, disabled: false, user: { deleted_at: null } } });
        if (!member) throw wrong("That person is not a member of this workspace.", { field: "assigneeId" });
      }
      if (input.assigneeId !== undefined) data.assigned_to = input.assigneeId;
      if (input.scheduledAt !== undefined) data.scheduled_at = input.scheduledAt;
      if (typeof input.durationMin === "number" && (input.durationMin < 1 || input.durationMin > MAX_MINUTES)) throw wrong("Give a length in minutes.", { field: "durationMin" });
      if (input.durationMin !== undefined) data.duration_min = input.durationMin;
      if (!Object.keys(data).length) return { id: order.id, finished: false };
      // Having a time is what "scheduled" means, so the two always go together.
      if (data.scheduled_at && line.job_status === "requested") data.job_status = "scheduled";
      if (data.scheduled_at === null && line.job_status === "scheduled") data.job_status = "requested";
      await tx.order_lines.update({ where: { id: line.id }, data });
      await log(tx, doer(ctx), order.id, { entry_type: "job", via: "manual", note: `${line.name}: ${data.job_status ? `${line.job_status} → ${data.job_status}` : "reassigned"}` });
      return { id: order.id, finished: await this.project(tx, ctx, order) };
    });
    return this.jobDone(ctx, orderId, finished);
  }

  async advanceJob(ctx: ActionContext, input: Input<typeof JOB>) {
    const { id: orderId, finished } = await this.db.$transaction(async (tx) => {
      const { line, order } = await this.job(tx, ctx, input.lineId);
      const next = nextJob(line.job_status);
      const to = input.to ?? next;
      if (!to || to !== next) throw notNext(line.job_status!, to ?? undefined);
      if (to === "scheduled" && !line.scheduled_at) throw wrong("Give this job a date and time first.", { field: "scheduledAt" });
      await tx.order_lines.update({ where: { id: line.id }, data: { job_status: to, ...(to === "in_progress" ? { started_at: new Date() } : to === "completed" ? { completed_at: new Date() } : {}) } });
      await log(tx, doer(ctx), order.id, { entry_type: "job", via: "manual", note: `${line.name}: ${line.job_status} → ${to}` });
      return { id: order.id, finished: await this.project(tx, ctx, order) };
    });
    return this.jobDone(ctx, orderId, finished);
  }

  /** Everybody here and the stages they work in. With nothing chosen for anybody, all work in all. */
  async grants(org: string) {
    const [rows, members] = await Promise.all([
      this.db.order_stage_grants.findMany({ where: { organization_id: org } }),
      this.db.user_organizations.findMany({ where: { organization_id: org, disabled: false, user: { deleted_at: null } }, include: { user: { select: { id: true, name: true } } }, orderBy: { user: { name: "asc" } } }),
    ]);
    return { open: !rows.length, members: members.map((m) => ({ id: m.user.id, name: m.user.name, role: m.role, stages: STAGES.filter((s) => rows.some((r) => r.user_id === m.user.id && r.stage === s)) })) };
  }

  async setGrants(ctx: ActionContext, input: Input<typeof GRANTS>) {
    const org = ctx.organizationId;
    if (!(await this.db.user_organizations.count({ where: { organization_id: org, user_id: input.userId, disabled: false } }))) throw wrong("That person is not a member of this workspace.", { field: "userId" });
    const own = { organization_id: org, user_id: input.userId };
    await this.db.$transaction([this.db.order_stage_grants.deleteMany({ where: own }), this.db.order_stage_grants.createMany({ data: [...new Set(input.stages)].map((stage) => ({ ...own, stage, granted_by: ctx.me?.user.id })) })]);
    return this.grants(org);
  }

  private holder = (tx: Tx, order: string, stage: string) => tx.order_assignments.findFirst({ where: { order_id: order, stage, live: 1 } });

  private movable(order: orders): void {
    if (order.status === CANCELLED) throw refuse("order_cancelled", "This order was cancelled, so it can no longer be changed.");
    if (TERMINAL.includes(order.status)) throw closed(order);
    if (order.kind === "service") throw refuse("service_order_projected", "A service order moves as its jobs do. Work the jobs and the order follows.", { orderStatus: order.status });
  }

  private async mine(tx: Tx, order: orders, to: string, ctx: ActionContext): Promise<void> {
    const stage = stageFor(order.status, to);
    if (stage) await this.held(tx, order.id, stage, ctx);
  }

  private async held(tx: Tx, order: string, stage: Stage, ctx: ActionContext): Promise<void> {
    const held = await this.holder(tx, order, stage);
    if (!held) throw refuse("stage_not_claimed", "Claim this stage first: holding it is what stops two people working the same order.", { stage });
    if (held.user_id !== (ctx.me?.user.id ?? null)) throw refuse("stage_claimed_by_other", `${held.user_name} is holding this stage.`, { stage, holderName: held.user_name });
  }

  /** Takes the steps one after the other. One that fails takes all of them back. */
  private async walk(tx: Tx, ctx: ActionContext, order: orders, path: string[], via: string) {
    const who = doer(ctx);
    let taken: Taken[] = [];
    let from = order.status;
    if (path.includes("delivered") && order.kind === "mixed") {
      const openCount = await tx.order_lines.count({ where: { order_id: order.id, line_kind: "service", job_status: { in: JOB_OPEN } } });
      if (openCount) throw refuse("service_lines_open", `${openCount} service jobs on this order are still open. They have to finish before it counts as delivered.`, { openCount });
    }
    for (const step of path) {
      if (step === "shipped") taken = await this.ship(tx, ctx, order);
      await tx.orders.update({ where: { id: order.id }, data: { status: step, ...stampsFor(step) } });
      await log(tx, who, order.id, { entry_type: "status", from_status: from, to_status: step, via });
      from = step;
    }
    if (TERMINAL.includes(from)) await release(tx, order.id);
    return { id: order.id, from: order.status, to: from, taken };
  }

  /** The pieces leave: what was held becomes one real move each. If one of them is not there, none of them leaves. */
  private async ship(tx: Tx, ctx: ActionContext, order: orders): Promise<Taken[]> {
    const lines = (await linesOf(tx, order.id)).filter((l) => l.line_kind === "physical" && l.product_id && l.qty_reserved > 0);
    await lockProducts(tx, lines.map((l) => l.product_id));
    const stock = await tx.inventory.findMany({ where: { product_id: { in: lines.map((l) => l.product_id!) } } });
    const taken = new Map<string, Taken>();
    for (const l of lines) {
      const key = goodsKey(l.product_id!, l.variant_id);
      const all = (taken.get(key)?.taken ?? 0) + l.qty_reserved;
      const balance = stock.find((s) => s.product_id === l.product_id && s.variant_id === (l.variant_id ?? ""))?.quantity ?? 0;
      if (balance < all) throw refuse("stock_went_negative", `Shipping ${l.name} would take it below zero: ${balance} on hand, ${all} needed. Check the count before shipping.`, { sku: l.sku, name: l.name, balance, needed: all });
      taken.set(key, { id: l.product_id!, variant_id: l.variant_id, taken: all });
    }
    const about = { order_id: order.id, reference_type: "sales_order", reference_id: order.id };
    for (const l of lines) {
      await hold(tx, l.product_id!, l.variant_id, -l.qty_reserved);
      await adjust(tx, doer(ctx), goodsOf(l.product_id!, l.variant_id ?? ""), "stock_out", l.qty_reserved, `Order ${order.order_number}`, about, order.warehouse_id);
      await tx.order_lines.update({ where: { id: l.id }, data: { qty_reserved: 0, qty_shipped: l.qty_shipped + l.qty_reserved } });
    }
    return [...taken.values()];
  }

  /** Runs once the steps are saved. */
  private async after(ctx: ActionContext, moved: { id: string; to: string; taken: Taken[] }) {
    const org = ctx.organizationId;
    if (FULFILLED.includes(moved.to)) await this.orders.autoInvoice(ctx, moved.id, "when_fulfilled");
    await this.deals.project(org, moved.id);
    await warnLow(this.db, this.events, org, moved.taken);
    return this.orders.show(org, moved.id);
  }

  private async jobDone(ctx: ActionContext, order: string, finished: boolean) {
    if (finished) await this.orders.autoInvoice(ctx, order, "when_fulfilled");
    await this.deals.project(ctx.organizationId, order);
    return this.orders.show(ctx.organizationId, order);
  }

  private async job(tx: Tx, ctx: ActionContext, key: string | null | undefined): Promise<{ line: order_lines; order: orders }> {
    if (!(await this.stages(ctx.organizationId, ctx.me?.user.id ?? null)).includes("service")) throw notGiven("service");
    const seen = key ? await tx.order_lines.findFirst({ where: { id: key, organization_id: ctx.organizationId } }) : null;
    if (!seen) throw refuse("not_found", "This job no longer exists.");
    if (seen.line_kind !== "service") throw wrong("That line is not service work.", { field: "lineId" });
    const order = await orderOf(tx, ctx.organizationId, seen.order_id);
    // Read again: somebody may have changed it while we waited for the order.
    const line = await tx.order_lines.findFirst({ where: { id: seen.id } });
    if (!line) throw refuse("not_found", "This job no longer exists.");
    if (order.status === CANCELLED) throw refuse("order_cancelled", "This order was cancelled, so it can no longer be changed.");
    if (!JOB_OPEN.includes(line.job_status ?? "")) throw refuse("job_already_closed", `This job is already ${line.job_status}.`, { jobStatus: line.job_status });
    return { line, order };
  }

  /** An order that is only work says what its jobs say. Tells whether it just finished. */
  private async project(tx: Tx, ctx: ActionContext, order: orders): Promise<boolean> {
    if (order.kind !== "service") return false;
    const status = projectJobs((await linesOf(tx, order.id)).filter((l) => l.line_kind === "service").map((l) => l.job_status));
    if (status === CANCELLED || status === order.status) return false;
    await tx.orders.update({ where: { id: order.id }, data: { status, ...stampsFor(status) } });
    await log(tx, doer(ctx), order.id, { entry_type: "status", from_status: order.status, to_status: status, via: "system" });
    if (!TERMINAL.includes(status)) return false;
    await release(tx, order.id);
    return true;
  }
}

const notGiven = (stage: string) => refuse("stage_role_required", "You have not been given this stage. An admin can assign it.", { stage });
