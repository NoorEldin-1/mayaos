import { Prisma } from "@prisma/client";
import { refuse } from "../actions/registry";
import { OPEN } from "../orders/status";

type Tx = Prisma.TransactionClient;
type Key = "product_id" | "variant_id" | "addition_id";
const COLUMN: Record<Key, Prisma.Sql> = { product_id: Prisma.sql`l.product_id`, variant_id: Prisma.sql`l.variant_id`, addition_id: Prisma.sql`l.addition_id` };

/** Which of these are on an order somebody still works on, and the oldest such order of each. A closed order keeps its own copy of what was sold. */
export async function onOpenOrders(tx: Tx, org: string, key: Key, ids: string[]): Promise<Map<string, { number: string; count: number; all: number }>> {
  if (!ids.length) return new Map();
  const open = Prisma.sql`o.status IN (${Prisma.join(OPEN)})`;
  const rows = await tx.$queryRaw<{ id: string; number: string; count: number; all: number }[]>`
    SELECT ${COLUMN[key]} AS id, (ARRAY_AGG(o.order_number ORDER BY o.placed_at, o.id) FILTER (WHERE ${open}))[1] AS number, (COUNT(DISTINCT o.id) FILTER (WHERE ${open}))::int AS count, COUNT(DISTINCT o.id)::int AS "all"
    FROM order_lines l JOIN orders o ON o.id = l.order_id
    WHERE l.organization_id = ${org} AND ${COLUMN[key]} IN (${Prisma.join(ids)})
    GROUP BY 1 HAVING COUNT(*) FILTER (WHERE ${open}) > 0`;
  return new Map(rows.map(({ id, ...r }) => [id, r]));
}

/** Somebody is about to fetch it, so it cannot go yet. */
export async function refuseInUse(tx: Tx, org: string, key: Key, id: string): Promise<void> {
  const used = (await onOpenOrders(tx, org, key, [id])).get(id);
  if (used) throw refuse(key === "addition_id" ? "addition_in_use" : "product_in_use", `This is on the open order ${used.number}. Finish or cancel the order first.`, { openCount: used.count, orderCount: used.all, orderNumber: used.number });
}
