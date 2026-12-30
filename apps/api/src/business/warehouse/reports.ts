import { Prisma } from "@prisma/client";
import type { Db } from "../../common/db";
import { nameOf } from "../catalog/taxonomy";
import { rollups } from "../catalog/warehouses";
import { addDays, isoDay, round2, settingsOf, todayAt } from "../support";
import { isoDate, items, itemsWhere, LOW, nameOfItem } from "./items";
import { OPEN } from "./purchasing.service";

const MOVING = ["draft", "pending", "in_transit", "arrived", "processing"];

export async function dashboard(db: Db, org: string) {
  const own = { organization_id: org };
  const [[sum], warehouses, pending_shipments, open_purchase_orders, recent, settings] = await Promise.all([
    db.$queryRaw<{ skus: number; stock: number; value: number; low: number; none: number }[]>`SELECT COUNT(*)::int AS skus, COALESCE(SUM(x.quantity), 0)::int AS stock, COALESCE(SUM(x.quantity * x.unit_cost), 0)::float8 AS value, COUNT(*) FILTER (WHERE x.status = 'low_stock')::int AS low, COUNT(*) FILTER (WHERE x.status = 'out_of_stock')::int AS none FROM ${items(org)} x`,
    db.warehouses.count({ where: own }), db.shipments.count({ where: { ...own, status: { in: MOVING } } }), db.purchase_orders.count({ where: { ...own, status: { in: OPEN } } }),
    db.activity_log.findMany({ where: { ...own, entity: "warehouse" }, orderBy: { created_at: "desc" }, take: 10 }), settingsOf(db, org),
  ]);
  return {
    total_skus: sum.skus, total_stock: sum.stock, stock_value: round2(sum.value), currency: settings.currency, low_stock: sum.low, out_of_stock: sum.none, warehouses, pending_shipments, open_purchase_orders,
    recent_activity: recent.map((r) => ({ action: r.action, entity_type: r.entity, label: r.label, at: r.created_at })),
  };
}

/** What came in and went out on each day, also on the days when nothing did. */
export async function movements(db: Db, org: string, days: number) {
  const { timezone } = await settingsOf(db, org);
  const today = await todayAt(db, org);
  const from = addDays(today, 1 - days);
  const rows = await db.$queryRaw<{ d: string; inbound: number; outbound: number }[]>`
    SELECT to_char(m.created_at AT TIME ZONE 'UTC' AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS d, COALESCE(SUM(m.quantity) FILTER (WHERE m.type IN ('inbound', 'return')), 0)::int AS inbound, COALESCE(-SUM(m.quantity) FILTER (WHERE m.type = 'outbound'), 0)::int AS outbound
    FROM stock_moves m WHERE m.organization_id = ${org} AND NOT m.counterpart AND m.created_at >= ${addDays(from, -1)} GROUP BY 1`;
  return Array.from({ length: days }, (_, i) => {
    const date = isoDay(addDays(from, i));
    const row = rows.find((r) => r.d === date);
    return { date, inbound: row?.inbound ?? 0, outbound: row?.outbound ?? 0 };
  });
}

export async function analytics(db: Db, org: string, days: number) {
  const [movement_series, categories, states, movers] = await Promise.all([
    movements(db, org, days),
    db.$queryRaw<{ id: string | null; name: unknown; skus: number; units: number }[]>`SELECT c.id, c.name, COUNT(*)::int AS skus, SUM(x.quantity)::int AS units FROM ${items(org)} x LEFT JOIN catalog_categories c ON c.id = x.category_id AND c.deleted_at IS NULL GROUP BY c.id, c.name ORDER BY 4 DESC`,
    db.$queryRaw<{ status: string; n: number }[]>`SELECT x.status, COUNT(*)::int AS n FROM ${items(org)} x GROUP BY 1`,
    itemsWhere(db, org, Prisma.sql`x.velocity_score > 0`, Prisma.sql`ORDER BY x.velocity_score DESC, x.sku LIMIT 10`),
  ]);
  return {
    movement_series,
    by_category: categories.map((c) => ({ category_id: c.id, category: c.id ? nameOf(c.name).en || nameOf(c.name).ar : "Uncategorized", category_ar: c.id ? nameOf(c.name).ar || nameOf(c.name).en : "بلا تصنيف", skus: c.skus, units: c.units })),
    by_status: Object.fromEntries(states.map((s) => [s.status, s.n])),
    top_movers: movers.map((i) => ({ item_id: i.id, sku: i.sku, name: nameOfItem(i), velocity_score: round2(i.velocity_score), days_of_stock: i.days_of_stock })),
  };
}

export async function structure(db: Db, org: string) {
  const own = { where: { organization_id: org }, orderBy: [{ created_at: "asc" as const }, { id: "asc" as const }] };
  const [places, zones, bins, held] = await Promise.all([db.warehouses.findMany(own), db.warehouse_zones.findMany(own), db.warehouse_bins.findMany(own), rollups(db, org)]);
  return places.map((w) => ({
    warehouse_id: w.id, name: w.name, code: w.code, location: w.location, status: w.status, capacity: w.capacity, units: held.get(w.id)?.totalQty ?? 0, utilization: w.capacity > 0 ? Math.round(((held.get(w.id)?.totalQty ?? 0) / w.capacity) * 1000) / 10 : 0,
    zones: zones.filter((z) => z.warehouse_id === w.id).map((z) => ({
      zone_id: z.id, name: z.name, type: z.type, capacity: z.capacity, bins: bins.filter((b) => b.zone_id === z.id).map((b) => ({ bin_id: b.id, code: b.code, status: b.status, current_count: b.current_count, capacity: b.capacity })),
    })),
  }));
}

/** What the AI is shown: numbers and codes of this workspace, and never more than 50 of each. */
export async function snapshot(db: Db, org: string) {
  const day = await todayAt(db, org);
  const [board, low, expiring] = await Promise.all([
    dashboard(db, org), itemsWhere(db, org, Prisma.sql`x.status IN (${Prisma.join(LOW)})`, Prisma.sql`ORDER BY x.quantity, x.sku LIMIT 50`), itemsWhere(db, org, Prisma.sql`x.expiry_date <= ${isoDay(addDays(day, 30))}::date`, Prisma.sql`ORDER BY x.expiry_date LIMIT 50`),
  ]);
  return {
    dashboard: board, low_stock: low.map((i) => ({ sku: i.sku, product_name: nameOfItem(i), quantity: i.quantity, reorder_point: i.reorder_point, unit_cost: i.unit_cost })),
    expiring: expiring.map((i) => ({ sku: i.sku, product_name: nameOfItem(i), quantity: i.quantity, expiry_date: isoDate(i.expiry_date) })),
  };
}
