import { Injectable, Logger } from "@nestjs/common";
import { Prisma, type warehouse_autopilot_settings } from "@prisma/client";
import { Db } from "../../common/db";
import { Cache } from "../../common/redis";
import { ActionRegistry } from "../actions/registry";
import { goodsKey } from "../catalog/stock";
import { rollups } from "../catalog/warehouses";
import { Events } from "../events";
import { nextNumber } from "../resources";
import { addDays, DAY, round2, todayAt } from "../support";
import { isoDate, type Item, itemsWhere, LOW, nameOfItem } from "./items";
import { linesOf, OPEN } from "./purchasing.service";

export const MODES = ["off", "semi_auto", "autopilot"] as const;
/** What the autopilot and the AI told the team; the daily limit counts these. */
export const TOLD = "warehouse_notified";

/** The part that needs no AI: how fast things sell, what expires, what to buy again, and which warehouse is too full. */
@Injectable()
export class WarehouseAutopilot {
  private readonly log = new Logger("autopilot");

  constructor(private readonly db: Db, private readonly events: Events, private readonly cache: Cache, private readonly registry: ActionRegistry) {}

  async settings(organization_id: string): Promise<warehouse_autopilot_settings> {
    const row = await this.db.warehouse_autopilot_settings.findUnique({ where: { organization_id } });
    if (row) return row;
    await this.db.warehouse_autopilot_settings.createMany({ data: [{ organization_id }], skipDuplicates: true });
    return this.db.warehouse_autopilot_settings.findUniqueOrThrow({ where: { organization_id } });
  }

  /** Tells the admins in the bell, and remembers it for the limits. */
  async tell(org: string, type: string, text: string, url = "/warehouse"): Promise<void> {
    await this.events.tellAdmins(org, type, text, url);
    await this.events.record(org, null, TOLD, "warehouse", null, text);
  }
  async toldSince(org: string, since: Date): Promise<number> {
    return this.db.activity_log.count({ where: { organization_id: org, entity: "warehouse", action: TOLD, created_at: { gte: since } } });
  }
  /** How many more messages today and this hour. */
  async room(s: warehouse_autopilot_settings): Promise<number> {
    const org = s.organization_id;
    const [day, hour] = await Promise.all([this.toldSince(org, new Date(Date.now() - DAY)), this.toldSince(org, new Date(Date.now() - 3_600_000))]);
    return Math.max(0, Math.min(s.max_notifications_per_day - day, s.max_actions_per_hour - hour));
  }

  /** Pieces that left in a day, over the last 30, and how many days the rest will last. */
  async velocity(org: string): Promise<{ updated: number }> {
    const updated = await this.db.$executeRaw`
      UPDATE inventory i SET velocity_score = s.speed, days_of_stock = CASE WHEN s.speed > 0 THEN ROUND((i.quantity / s.speed)::numeric, 1)::float8 END, last_movement_at = COALESCE(s.last, i.last_movement_at)
      FROM (
        SELECT x.id, ROUND(COALESCE(-SUM(m.quantity) FILTER (WHERE m.type = 'outbound' AND m.created_at >= ${addDays(new Date(), -30)}), 0) / 30.0, 3)::float8 AS speed, MAX(m.created_at) AS last
        FROM inventory x LEFT JOIN stock_moves m ON m.product_id = x.product_id AND m.variant_id = x.variant_id AND m.organization_id = x.organization_id WHERE x.organization_id = ${org} GROUP BY x.id
      ) s WHERE i.id = s.id`;
    return { updated };
  }

  /** What expired or soon will. Only the full autopilot sets expired goods aside by itself. */
  async expiry(s: warehouse_autopilot_settings, alertDays = s.expiry_alert_days) {
    const org = s.organization_id;
    const day = await todayAt(this.db, org);
    const rows = await itemsWhere(this.db, org, Prisma.sql`x.expiry_date <= ${isoDate(addDays(day, Math.max(0, alertDays)))}::date AND x.status <> 'discontinued'`, Prisma.sql`ORDER BY x.expiry_date, x.sku`);
    const expiring = rows.map((i) => {
      const days_left = Math.round((i.expiry_date!.getTime() - day.getTime()) / DAY);
      return { item_id: i.id, sku: i.sku, name: nameOfItem(i), quantity: i.quantity, expiry_date: isoDate(i.expiry_date), days_left, severity: days_left < 0 ? "expired" : days_left <= 2 ? "critical" : "warning", item_status: i.status };
    });
    let quarantined = 0;
    if (s.auto_move_expiring && s.mode === "autopilot") {
      const ids = expiring.filter((e) => e.severity === "expired" && e.item_status !== "quarantine").map((e) => e.item_id);
      quarantined = (await this.db.inventory.updateMany({ where: { id: { in: ids } }, data: { status: "quarantine" } })).count;
      for (const e of expiring) if (ids.includes(e.item_id)) e.item_status = "quarantine";
    }
    return { count: expiring.length, quarantined, expiring };
  }

  /** One purchase for each supplier, with everything that ran low and is not already on its way. */
  async reorder(s: warehouse_autopilot_settings) {
    const org = s.organization_id;
    return this.db.$transaction(async (tx) => {
      // Taken first, so two runs cannot both see that nothing was ordered yet.
      const first = await nextNumber(tx, "purchase_orders", org);
      const low = await itemsWhere(tx, org, Prisma.sql`x.status IN (${Prisma.join(LOW)}) AND x.reorder_point > 0`, Prisma.sql`ORDER BY x.sku`);
      const open = new Set((await tx.purchase_orders.findMany({ where: { organization_id: org, status: { in: OPEN } }, select: { items: true } })).flatMap((p) => linesOf(p).map((l) => goodsKey(l.product_id, l.variant_id))));
      const groups = new Map<string | null, Item[]>();
      for (const i of low) if (!open.has(goodsKey(i.product_id, i.variant_id))) groups.set(i.supplier_id, [...(groups.get(i.supplier_id) ?? []), i]);
      const made: { id: string; urgency: string }[] = [];
      for (const [supplier_id, goods] of groups) {
        const lines = goods.map((i) => ({ product_id: i.product_id, variant_id: i.variant_id || null, sku: i.sku, name: nameOfItem(i), quantity: i.reorder_quantity > 0 ? i.reorder_quantity : Math.max(i.reorder_point * 2, 10), cost: i.unit_cost, received: 0 }));
        const urgency = goods.some((i) => i.quantity <= 0) ? "critical" : goods.some((i) => i.days_of_stock !== null && i.days_of_stock < 3) ? "high" : "medium";
        const row = await tx.purchase_orders.create({
          data: {
            organization_id: org, number: first + made.length, supplier_id, status: s.mode === "autopilot" ? "approved" : "ai_suggested", items: lines, total: round2(lines.reduce((sum, l) => sum + l.quantity * l.cost, 0)), urgency, created_by: "ai_autopilot",
            reasoning: `${lines.length} item(s) at or below the level to buy again.`,
          },
        });
        made.push({ id: row.id, urgency });
      }
      const count = [...groups.values()].reduce((n, g) => n + g.length, 0);
      return made.length ? { po_created: true, items: count, po_id: made[0].id, po_ids: made.map((m) => m.id), urgency: (["critical", "high", "medium"] as const).find((u) => made.some((m) => m.urgency === u)) } : { po_created: false, items: 0 };
    });
  }

  /** Says once a day that one warehouse is nearly full while another has room. */
  async redistribute(s: warehouse_autopilot_settings) {
    const org = s.organization_id;
    const [places, held] = await Promise.all([this.db.warehouses.findMany({ where: { organization_id: org, capacity: { gt: 0 } }, orderBy: { created_at: "asc" } }), rollups(this.db, org)]);
    const used = places.map((w) => ({ code: w.code ?? w.name, percent: ((held.get(w.id)?.totalQty ?? 0) / w.capacity) * 100 }));
    const overloaded = used.filter((w) => w.percent >= s.redistribute_threshold).map((w) => w.code);
    const underused = used.filter((w) => w.percent < 50 && w.percent < s.redistribute_threshold).map((w) => w.code);
    if (!overloaded.length || !underused.length) return { alert: false };
    if ((await this.room(s)) > 0 && (await this.cache.add(`redistribute:${org}`, 1, 86_400))) await this.tell(org, "warehouse_redistribution", `Move some stock: ${overloaded.join(", ")} is nearly full and ${underused.join(", ")} has room.`, "/warehouse#places");
    return { alert: true, overloaded, underused };
  }

  /** The whole round, by the clock or by hand. Nothing happens while it is off. */
  async run(org: string) {
    const s = await this.settings(org);
    if (s.mode === "off") return { skipped: true, reason: "autopilot off" };
    const done = await this.cache.withLock(`autopilot:${org}`, 600, async () => {
      const velocity = await this.velocity(org);
      const expiry = await this.expiry(s);
      const reorder = s.auto_reorder_enabled ? await this.reorder(s) : { po_created: false, items: 0 };
      const moved = s.auto_redistribute_enabled ? await this.redistribute(s) : { alert: false };
      const results = { velocity_updated: velocity.updated, expiry_flagged: expiry.count, quarantined: expiry.quarantined, reorder_po_created: reorder.po_created, reorder_items: reorder.items, redistribute_alert: moved.alert };
      await this.db.warehouse_autopilot_settings.update({ where: { organization_id: org }, data: { last_run_at: new Date(), last_run_results: results } });
      if (reorder.po_created) await this.events.tellAdmins(org, "warehouse_reorder", s.mode === "autopilot" ? `A purchase of ${reorder.items} item(s) is approved and waits to be ordered.` : `${reorder.items} item(s) ran low. A purchase waits for your approval.`, "/products#purchases");
      return { skipped: false, ...results };
    });
    return done ?? { skipped: true, reason: "already running" };
  }

  /** Every half hour, for the workspaces that switched it on. One that fails must not stop the others. */
  async tick(): Promise<void> {
    for (const { organization_id: org } of await this.db.warehouse_autopilot_settings.findMany({ where: { mode: { not: "off" } }, select: { organization_id: true } })) {
      try {
        if (await this.registry.enabled(org, "warehouse")) await this.run(org);
      } catch (e) {
        this.log.error(`${org}: ${(e as Error).message}`);
      }
    }
  }
}
