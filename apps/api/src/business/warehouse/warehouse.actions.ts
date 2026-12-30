import { Injectable, type OnModuleInit } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { ApiError } from "../../common/http";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { by, flag, id, type Tx, wrong } from "../catalog/core";
import { contains } from "../catalog/fields";
import { adjust, ensureStorage, goodsKey, goodsOf, locked, lockedLevels, relocate, warnLow } from "../catalog/stock";
import { skuTaken } from "../catalog/skus";
import { Events } from "../events";
import { parseDay } from "../support";
import { MODES, WarehouseAutopilot } from "./autopilot.service";
import { createItem, describe, isoDate, type Item, itemOf, items, itemsWhere, LOW, nameOfItem, needItem, noItem, placeFor, saveItem, STATUSES } from "./items";
import { PURCHASE_STATUSES, PurchasingService } from "./purchasing.service";
import { analytics, dashboard, structure } from "./reports";
import { SHIPMENT_STATUSES, ShipmentsService } from "./shipments.service";
import { ANALYSES, type Asker, OUTSIDE, WarehouseAi } from "./warehouse-ai.service";

/** Less than nothing is nothing, and a part of a piece is not counted. */
const count = z.coerce.number().max(1e6).transform((n) => Math.max(0, Math.trunc(n))).nullish();
const cost = z.coerce.number().max(1e9).transform((n) => Math.max(0, Math.round(n * 100) / 100)).nullish();
const signed = z.coerce.number().min(-1e6).max(1e6).transform(Math.trunc).nullish();
const between = (low: number, high: number) => z.coerce.number().transform((n) => Math.min(high, Math.max(low, n))).nullish();
const said = (max: number) => z.string().max(max).nullish();
const day = z.string().max(40).refine((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!).nullish();
/** A word outside the list means "not said", as it always did here. */
const oneOf = <T extends string>(all: readonly [T, ...T[]]) => z.enum(all).nullish().catch(null);
const page = (otherwise: number, most: number) => z.coerce.number().nullish().transform((n) => (n == null ? otherwise : Math.min(most, Math.max(1, Math.trunc(n)))));
const pages = { page: page(1, 1e6), per_page: page(25, 100) };
const language = oneOf(["ar", "en"]);

const ITEM = {
  sku: said(100), product_name: said(200), category: said(200), description: said(5000), quantity: count, unit_cost: cost, unit_price: cost, reorder_point: count, reorder_quantity: count, expiry_date: day, batch_number: said(100),
  warehouse_id: id.nullish(), bin_id: id.nullish(),
};
const ROW = z.object(ITEM);
const PLACE_STATUS = ["active", "inactive", "maintenance"] as const;
const ZONES = ["receiving", "storage", "picking", "packing", "shipping", "quarantine", "returns"] as const;
const BIN_STATUS = ["available", "full", "reserved", "blocked"] as const;

const shown = (i: Item) => ({
  item_id: i.id, product_id: i.product_id, variant_id: i.variant_id || null, sku: i.sku, name: nameOfItem(i), category: i.category, quantity: i.quantity, reserved_quantity: i.reserved_quantity, reorder_point: i.reorder_point, reorder_quantity: i.reorder_quantity, status: i.status,
  warehouse_id: i.warehouse_id, warehouse: i.warehouse, bin_id: i.bin_id, bin: i.bin, unit_cost: i.unit_cost, unit_price: i.unit_price, expiry_date: isoDate(i.expiry_date), batch_number: i.batch_number, velocity_score: i.velocity_score, days_of_stock: i.days_of_stock,
});
/** The registry writes the id and the name of what was touched in the activity log. */
const touched = (i: Item) => ({ id: i.id, item_id: i.id, sku: i.sku, name: nameOfItem(i), item_status: i.status });
const asker = (ctx: ActionContext, spoken?: string | null): Asker => ({ organizationId: ctx.organizationId, userId: ctx.me?.user.id ?? null, language: spoken });

@Injectable()
export class WarehouseActions implements OnModuleInit {
  constructor(
    private readonly registry: ActionRegistry, private readonly db: Db, private readonly events: Events, private readonly autopilot: WarehouseAutopilot, private readonly ai: WarehouseAi, private readonly shipments: ShipmentsService, private readonly purchasing: PurchasingService,
  ) {}

  private async inventory(org: string, input: { status?: string | null; warehouse_id?: string | null; low_stock?: boolean | null; search?: string | null; page: number; per_page: number }) {
    const where = [Prisma.sql`TRUE`];
    const q = input.search?.trim();
    if (input.status) where.push(Prisma.sql`x.status = ${input.status}`);
    if (input.warehouse_id) where.push(Prisma.sql`x.warehouse_id = ${input.warehouse_id}`);
    if (input.low_stock) where.push(Prisma.sql`x.status IN (${Prisma.join(LOW)})`);
    if (q) where.push(Prisma.sql`(${contains(Prisma.sql`x.sku`, q)} OR ${contains(Prisma.sql`x.product`, q)})`);
    const all = Prisma.join(where, " AND ");
    const [rows, counted] = await Promise.all([
      itemsWhere(this.db, org, all, Prisma.sql`ORDER BY x.created_at DESC, x.id LIMIT ${input.per_page} OFFSET ${(input.page - 1) * input.per_page}`),
      this.db.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM ${items(org)} x WHERE ${all}`,
    ]);
    return { items: rows.map(shown), total: counted[0].n, page: input.page, per_page: input.per_page };
  }

  /** Stock in or out by hand. Out is never more than what no order holds. */
  private async flow(ctx: ActionContext, input: { sku?: string | null; item_id?: string | null; amount?: number | null; quantity?: number | null; reason?: string | null }, out: boolean) {
    const org = ctx.organizationId;
    const { item, moved } = await this.db.$transaction(async (tx) => {
      const found = await itemOf(tx, org, input.sku?.trim() ? { sku: input.sku } : { item_id: input.item_id });
      if (!found) throw noItem();
      const amount = input.amount ?? input.quantity ?? 0;
      if (amount <= 0) throw refuse("VALIDATION", "Enter how many.", { field: "amount" });
      const goods = goodsOf(found.product_id, found.variant_id);
      const row = await locked(tx, goods);
      const part = out ? Math.min(amount, row.quantity - row.reserved_quantity) : amount;
      if (part <= 0) throw refuse("OUT_OF_STOCK", "There is nothing free to ship.");
      await adjust(tx, by(ctx), goods, out ? "stock_out" : "stock_in", part, input.reason?.trim() || (out ? "stock shipped" : "stock received"));
      return { item: await needItem(tx, org, { item_id: found.id }), moved: part };
    });
    if (out) await warnLow(this.db, this.events, org, [{ id: item.product_id, variant_id: item.variant_id, taken: moved }]);
    return { ...touched(item), quantity: item.quantity, moved };
  }

  private async upsert(ctx: ActionContext, input: z.output<typeof ROW>) {
    if (!input.sku?.trim()) throw refuse("MISSING_SKU", "A code is required.", { field: "sku" });
    const { item, created, before } = await this.db.$transaction((tx) => saveItem(tx, ctx, { ...input, sku: input.sku!.trim() }), { timeout: 20_000 });
    if (item.quantity < before) await warnLow(this.db, this.events, ctx.organizationId, [{ id: item.product_id, variant_id: item.variant_id, taken: before - item.quantity }]);
    return { ...touched(item), created };
  }

  /** One row that is wrong does not keep the others out. */
  private async importRows(ctx: ActionContext, rows: unknown[] | null | undefined) {
    if (!rows?.length) throw refuse("NO_ROWS", "There are no rows to import.");
    const out = { imported: 0, updated: 0, errors: [] as { row: number; reason: string }[] };
    for (const [row, value] of rows.entries()) {
      const read = ROW.safeParse(value);
      if (!read.success) {
        out.errors.push({ row, reason: read.error.issues[0]?.path.length ? `invalid ${read.error.issues[0].path.join(".")}` : "missing sku or product_name" });
        continue;
      }
      if (!read.data.sku?.trim() || !read.data.product_name?.trim()) {
        out.errors.push({ row, reason: "missing sku or product_name" });
        continue;
      }
      try {
        if ((await this.upsert(ctx, read.data)).created) out.imported++;
        else out.updated++;
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        out.errors.push({ row, reason: (e.getResponse() as { reason_code?: string }).reason_code ?? "error" });
      }
    }
    return out;
  }

  private async update(ctx: ActionContext, input: Omit<z.output<typeof ROW>, "quantity" | "sku" | "warehouse_id" | "bin_id"> & { item_id?: string | null; quantity?: number | null; quantity_delta?: number | null; reason?: string | null; quarantine?: boolean | null }) {
    const org = ctx.organizationId;
    const { item, taken } = await this.db.$transaction(async (tx) => {
      const old = await needItem(tx, org, { item_id: input.item_id });
      const goods = goodsOf(old.product_id, old.variant_id);
      const { quantity } = await locked(tx, goods);
      const next = input.quantity ?? quantity + (input.quantity_delta ?? 0);
      if (next < 0) throw refuse("NEGATIVE_STOCK", `Only ${quantity} in stock.`, { field: "quantity" });
      await describe(tx, ctx, old, input);
      if (next !== quantity) await adjust(tx, by(ctx), goods, "correction", next - quantity, input.reason?.trim() || "manual adjustment");
      // Set aside by hand, or put back: the database works out what "back" means from the number.
      if (input.quarantine != null && old.status !== "discontinued") await tx.inventory.update({ where: { id: old.id }, data: { status: input.quarantine ? "quarantine" : "in_stock" } });
      return { item: await needItem(tx, org, { item_id: old.id }), taken: quantity - next };
    });
    if (taken > 0) await warnLow(this.db, this.events, org, [{ id: item.product_id, variant_id: item.variant_id, taken }]);
    return { ...touched(item), quantity: item.quantity };
  }

  private async transfer(ctx: ActionContext, input: { item_id?: string | null; quantity?: number | null; destination_warehouse_id?: string | null; destination_bin_id?: string | null; reason?: string | null }) {
    const org = ctx.organizationId;
    return this.db.$transaction(async (tx) => {
      const item = await needItem(tx, org, { item_id: input.item_id });
      const goods = goodsOf(item.product_id, item.variant_id);
      await locked(tx, goods);
      const at = item.warehouse_id;
      const here = at ? (await lockedLevels(tx, org, [item.product_id], at)).get(goodsKey(item.product_id, item.variant_id)) ?? 0 : item.quantity;
      const quantity = input.quantity ?? 0;
      if (quantity <= 0 || quantity > here) throw refuse("INVALID_QUANTITY", `Only ${here} can be moved from here.`, { field: "quantity" });
      const to = await placeFor(tx, org, { warehouse_id: input.destination_warehouse_id, bin_id: input.destination_bin_id }, item);
      if (!to) throw refuse("MISSING_DESTINATION", "Choose where it goes.", { field: "destination_warehouse_id" });
      if (to.warehouse_id === at && to.bin_id === item.bin_id) throw wrong("It is already there.", { field: "destination_bin_id" });
      const note = input.reason?.trim() || "stock transfer";
      const who = by(ctx);
      let movement: { id: string };
      // A part that goes to another warehouse leaves the rest at home. Inside one warehouse a product lies in one bin.
      if (at && at !== to.warehouse_id && quantity < here) {
        const move = { organization_id: org, ...goods, reason: "transfer", type: "transfer", note, user_id: who.id, user_name: who.name };
        await tx.stock_moves.create({ data: { ...move, warehouse_id: at, bin_id: item.bin_id, quantity: -quantity, counterpart: true } });
        movement = await tx.stock_moves.create({ data: { ...move, ...to, from_warehouse_id: at, from_bin_id: item.bin_id, quantity } });
      } else movement = await relocate(tx, who, goods, to, note);
      return { ...touched(item), movement_id: movement.id };
    });
  }

  private async warehouse(org: string, input: { warehouse_id?: string | null; name?: string | null; code?: string | null; location?: string | null; address?: string | null; capacity?: number | null; status?: string | null }) {
    const old = input.warehouse_id ? await this.db.warehouses.findFirst({ where: { id: input.warehouse_id, organization_id: org } }) : null;
    if (input.warehouse_id && !old) throw refuse("WAREHOUSE_NOT_FOUND", "This warehouse no longer exists.");
    const name = input.name?.trim() || old?.name;
    const code = input.code?.trim().toUpperCase() || old?.code;
    if (!name || !code) throw refuse("MISSING_FIELDS", "A name and a code are required.", { field: name ? "code" : "name" });
    const place = input.location !== undefined ? input.location : input.address;
    const data = { name, code, ...(place === undefined ? {} : { location: place }), ...(input.capacity == null ? {} : { capacity: input.capacity }), ...(input.status ? { status: input.status } : {}) };
    const row = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`warehouse:${org}`}))`;
      if (await tx.warehouses.count({ where: { organization_id: org, code, ...(old ? { id: { not: old.id } } : {}) } })) throw refuse("DUPLICATE_CODE", "Another warehouse has this code.", { field: "code" });
      const saved = old ? await tx.warehouses.update({ where: { id: old.id }, data }) : await tx.warehouses.create({ data: { ...data, organization_id: org } });
      await ensureStorage(tx, saved);
      return saved;
    });
    return { id: row.id, name: row.name, warehouse_id: row.id, created: !old };
  }

  private async zone(org: string, input: { warehouse_id?: string | null; zone_id?: string | null; name?: string | null; type?: string | null; capacity?: number | null }) {
    const warehouse = input.warehouse_id ? await this.db.warehouses.findFirst({ where: { id: input.warehouse_id, organization_id: org } }) : null;
    if (!warehouse) throw refuse("WAREHOUSE_NOT_FOUND", "This warehouse no longer exists.");
    const old = input.zone_id ? await this.db.warehouse_zones.findFirst({ where: { id: input.zone_id, organization_id: org } }) : null;
    if (input.zone_id && !old) throw refuse("ZONE_NOT_FOUND", "This zone no longer exists.");
    const name = input.name?.trim() || old?.name;
    if (!name) throw refuse("MISSING_NAME", "A name is required.", { field: "name" });
    // Its bins would stay behind in the other warehouse.
    if (old && old.warehouse_id !== warehouse.id && (await this.db.warehouse_bins.count({ where: { zone_id: old.id } }))) throw wrong("This zone has bins, so it stays in its warehouse.");
    const data = { warehouse_id: warehouse.id, name, ...(input.type ? { type: input.type } : {}), ...(input.capacity == null ? {} : { capacity: input.capacity }) };
    const row = old ? await this.db.warehouse_zones.update({ where: { id: old.id }, data }) : await this.db.warehouse_zones.create({ data: { ...data, organization_id: org } });
    return { id: row.id, name: row.name, zone_id: row.id, created: !old };
  }

  private async bin(org: string, input: { zone_id?: string | null; bin_id?: string | null; code?: string | null; capacity?: number | null; status?: string | null }) {
    const zone = input.zone_id ? await this.db.warehouse_zones.findFirst({ where: { id: input.zone_id, organization_id: org } }) : null;
    if (!zone) throw refuse("ZONE_NOT_FOUND", "This zone no longer exists.");
    const save = async (tx: Tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`bins:${org}`}))`;
      if (input.bin_id) await tx.$queryRaw`SELECT id FROM warehouse_bins WHERE id = ${input.bin_id} FOR UPDATE`;
      const old = input.bin_id ? await tx.warehouse_bins.findFirst({ where: { id: input.bin_id, organization_id: org } }) : null;
      if (input.bin_id && !old) throw refuse("BIN_NOT_FOUND", "This bin no longer exists.");
      const code = input.code?.trim() || old?.code;
      if (!code) throw refuse("MISSING_CODE", "A code is required.", { field: "code" });
      if (await tx.warehouse_bins.count({ where: { organization_id: org, code, ...(old ? { id: { not: old.id } } : {}) } })) throw refuse("DUPLICATE_CODE", "Another bin has this code.", { field: "code" });
      const held = old ? await tx.inventory.count({ where: { bin_id: old.id } }) : 0;
      if (old && held && old.warehouse_id !== zone.warehouse_id) throw wrong("There are goods in this bin, so it stays in its warehouse.");
      const capacity = input.capacity ?? old?.capacity ?? 100;
      const status = input.status ?? old?.status ?? "available";
      // "Available" with no room left is full, and "full" with room again is available, unless somebody just said so.
      const real = status === "available" && capacity > 0 && held >= capacity ? "full" : status === "full" && !input.status && (capacity <= 0 || held < capacity) ? "available" : status;
      const data = { zone_id: zone.id, warehouse_id: zone.warehouse_id, code, capacity, status: real };
      return { row: old ? await tx.warehouse_bins.update({ where: { id: old.id }, data }) : await tx.warehouse_bins.create({ data: { ...data, organization_id: org } }), created: !old };
    };
    const { row, created } = await this.db.$transaction(save);
    return { id: row.id, name: row.code, bin_id: row.id, created };
  }

  private async settings(org: string) {
    return { settings: Object.fromEntries(Object.entries(await this.autopilot.settings(org)).filter(([k]) => !["organization_id", "created_at", "updated_at"].includes(k))) };
  }

  onModuleInit(): void {
    const base = { engine: "Warehouse", module: "warehouse", role: "USER" } as const;
    const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
    const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
    // It answers with words and changes nothing in the stock.
    const think = { ...base, risk: "safe", via: ["http", "agent", "flow", "api"], reads: true } as const;
    // Purchases cost money, and the autopilot may approve them.
    const admin = { ...write, role: "ADMIN" } as const;
    const nothing = z.object({});
    const { db } = this;

    this.registry.register([
      defineAction({ ...read, name: "get_dashboard", input: nothing, run: (ctx) => dashboard(db, ctx.organizationId) }),
      defineAction({ ...read, name: "get_analytics", input: z.object({ days: between(1, 90) }), run: (ctx, input) => analytics(db, ctx.organizationId, Math.trunc(input.days ?? 14)) }),
      defineAction({
        ...read, name: "warehouse_list", input: nothing,
        run: async ({ organizationId: org }) => {
          const all = await structure(db, org);
          return { warehouses: all.map(({ zones, ...w }) => ({ ...w, zones_count: zones.length, bins_count: zones.reduce((n, z) => n + z.bins.length, 0) })), count: all.length };
        },
      }),
      defineAction({ ...read, name: "warehouse_structure", input: nothing, run: async (ctx) => ({ structure: await structure(db, ctx.organizationId) }) }),
      defineAction({ ...read, name: "inventory_list", input: z.object({ ...pages, status: oneOf(STATUSES), warehouse_id: id.nullish(), low_stock: flag, search: said(200) }), run: (ctx, input) => this.inventory(ctx.organizationId, input) }),
      defineAction({ ...write, name: "warehouse_upsert", input: z.object({ warehouse_id: id.nullish(), name: said(200), code: said(50), location: said(500), address: said(500), capacity: count, status: oneOf(PLACE_STATUS) }), run: (ctx, input) => this.warehouse(ctx.organizationId, input) }),
      defineAction({ ...write, name: "zone_upsert", input: z.object({ warehouse_id: id.nullish(), zone_id: id.nullish(), name: said(200), type: oneOf(ZONES), capacity: count }), run: (ctx, input) => this.zone(ctx.organizationId, input) }),
      defineAction({ ...write, name: "bin_upsert", input: z.object({ zone_id: id.nullish(), bin_id: id.nullish(), code: said(100), capacity: count, status: oneOf(BIN_STATUS) }), run: (ctx, input) => this.bin(ctx.organizationId, input) }),
      defineAction({
        ...write, name: "create_item", input: ROW,
        run: async (ctx, input) => {
          const [sku, name] = [input.sku?.trim(), input.product_name?.trim()];
          if (!sku) throw refuse("VALIDATION", "A code is required.", { field: "sku" });
          if (!name) throw refuse("VALIDATION", "A name is required.", { field: "product_name" });
          return touched(await db.$transaction(async (tx) => {
            if (await skuTaken(tx, ctx.organizationId, sku)) throw refuse("DUPLICATE_SKU", "Another item has this code.", { field: "sku" });
            return createItem(tx, ctx, { ...input, sku, product_name: name }, true);
          }));
        },
      }),
      ...(["receive", "ship"] as const).map((name) => defineAction({ ...write, name, input: z.object({ sku: said(100), item_id: id.nullish(), amount: signed, quantity: signed, reason: said(200) }), run: (ctx, input) => this.flow(ctx, input, name === "ship") })),
      defineAction({ ...write, name: "inventory_upsert", input: ROW, run: (ctx, input) => this.upsert(ctx, input) }),
      defineAction({ ...write, name: "inventory_update", input: z.object({ ...ITEM, quantity: signed, quantity_delta: signed, item_id: id.nullish(), reason: said(200), quarantine: flag }), run: (ctx, input) => this.update(ctx, input) }),
      defineAction({ ...write, name: "bulk_import", input: z.object({ rows: z.array(z.unknown()).max(1000).nullish() }), run: (ctx, input) => this.importRows(ctx, input.rows) }),
      defineAction({ ...write, name: "stock_transfer", input: z.object({ item_id: id.nullish(), quantity: signed, destination_warehouse_id: id.nullish(), destination_bin_id: id.nullish(), reason: said(200) }), run: (ctx, input) => this.transfer(ctx, input) }),

      defineAction({ ...read, name: "shipment_list", input: z.object({ ...pages, status: oneOf(SHIPMENT_STATUSES), type: oneOf(["inbound", "outbound"]) }), run: (ctx, input) => this.shipments.list(ctx.organizationId, input) }),
      defineAction({
        ...write, name: "shipment_upsert",
        input: z.object({
          shipment_id: id.nullish(), type: oneOf(["inbound", "outbound"]), warehouse_id: id.nullish(), tracking_number: said(100), carrier: said(100), customer_id: id.nullish(), expected_date: day, shipping_cost: cost, notes: said(5000),
          items: z.array(z.object({ item_id: id.nullish(), sku: said(100), quantity: z.coerce.number().int().positive().max(1e6) })).max(200).nullish(),
        }),
        run: async (ctx, input) => {
          const r = await this.shipments.save(by(ctx), input);
          return { ...r, id: r.shipment_id, name: `#${r.number}` };
        },
      }),
      defineAction({ ...write, name: "shipment_status", input: z.object({ shipment_id: id.nullish(), new_status: said(30) }), run: async (ctx, input) => {
        const r = await this.shipments.move(by(ctx), input.shipment_id, input.new_status);
        return { ...r, id: r.shipment_id };
      } }),
      defineAction({ ...read, name: "purchase_orders_list", role: "ADMIN", input: z.object({ ...pages, status: oneOf(PURCHASE_STATUSES) }), run: (ctx, input) => this.purchasing.list(ctx.organizationId, input) }),
      defineAction({ ...admin, name: "purchase_order_action", input: z.object({ po_id: id.nullish(), action: said(30) }), run: async (ctx, input) => {
        const r = await this.purchasing.act(by(ctx), input.po_id, input.action);
        return { ...r, id: r.po_id };
      } }),

      defineAction({ ...read, name: "autopilot_settings_get", input: nothing, run: (ctx) => this.settings(ctx.organizationId) }),
      defineAction({
        ...admin, name: "autopilot_settings_update",
        input: z.object({
          mode: said(30), auto_reorder_enabled: flag, auto_create_purchase_order: flag, auto_redistribute_enabled: flag, auto_move_expiring: flag, smart_bin_assignment: flag, daily_briefing_enabled: flag,
          redistribute_threshold: between(0, 100), expiry_alert_days: between(0, 365), min_confidence_to_execute: between(0, 1), max_actions_per_hour: count, max_notifications_per_day: count,
          briefing_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write the time as 08:00.").nullish(), briefing_channels: z.array(z.string().max(20)).max(10).nullish(),
        }),
        run: async ({ organizationId: org }, input) => {
          if (input.mode != null && !(MODES as readonly string[]).includes(input.mode)) throw refuse("INVALID_MODE", "Choose one of the listed modes.", { field: "mode" });
          await this.autopilot.settings(org);
          const { redistribute_threshold: full, expiry_alert_days: early, briefing_channels: ways, ...rest } = input;
          const data = Object.fromEntries(Object.entries({
            ...rest, redistribute_threshold: full == null ? full : Math.trunc(full), expiry_alert_days: early == null ? early : Math.trunc(early), briefing_channels: ways?.filter((c) => OUTSIDE.includes(c)),
          }).filter(([, v]) => v != null));
          await db.warehouse_autopilot_settings.update({ where: { organization_id: org }, data });
          return { mode: (await this.autopilot.settings(org)).mode };
        },
      }),
      defineAction({ ...write, name: "calculate_velocity", input: nothing, run: (ctx) => this.autopilot.velocity(ctx.organizationId) }),
      defineAction({ ...write, name: "expiry_scan", input: z.object({ alert_days: between(0, 3650) }), run: async (ctx, input) => this.autopilot.expiry(await this.autopilot.settings(ctx.organizationId), input.alert_days == null ? undefined : Math.trunc(input.alert_days)) }),
      defineAction({ ...write, name: "notify_channels", input: z.object({ message: said(2000), title: said(255), channels: z.array(z.string().max(20)).max(10).nullish(), recipient: said(255) }), run: (ctx, input) => this.ai.notify(asker(ctx), { ...input, channels: input.channels ?? [] }) }),
      defineAction({ ...admin, name: "automation_engine", input: nothing, run: (ctx) => this.autopilot.run(ctx.organizationId) }),

      defineAction({ ...think, name: "ai_analysis", input: z.object({ analysis_type: oneOf(ANALYSES), language }), run: (ctx, input) => this.ai.analyse(asker(ctx, input.language), input.analysis_type ?? "demand_prediction") }),
      defineAction({ ...think, name: "ai_chat", input: z.object({ message: said(2000), language }), run: (ctx, input) => this.ai.chat(asker(ctx, input.language), input.message) }),
      defineAction({ ...write, name: "smart_bin_assign", input: z.object({ dry_run: flag }), run: (ctx, input) => this.ai.assignBins(asker(ctx), input.dry_run ?? false) }),
      defineAction({ ...write, name: "ai_auto_manage", input: z.object({ language }), run: (ctx, input) => this.ai.manage(asker(ctx, input.language)) }),
      defineAction({ ...write, name: "daily_briefing", input: z.object({ recipient: said(255), language }), reads: (input) => !input.recipient, run: (ctx, input) => this.ai.brief(asker(ctx, input.language), input.recipient) }),
    ]);
  }
}
