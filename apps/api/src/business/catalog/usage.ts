import { Prisma } from "@prisma/client";
import { refuse } from "../actions/registry";

type Tx = Prisma.TransactionClient;
/** Orders somebody still has to work on. A closed order keeps its own copy of what was sold. */
const OPEN = ["draft", "confirmed"];

/** Which of these are on an open order, and the oldest such order of each. */
export async function onOpenOrders(tx: Tx, org: string, key: "product_id" | "variant_id" | "addition_id", ids: string[]): Promise<Map<string, { number: string; count: number }>> {
  if (!ids.length) return new Map();
  const rows = await tx.$queryRaw<{ id: string; number: number; count: number }[]>`
    SELECT line->>${key} AS id, MIN(o.number)::int AS number, COUNT(DISTINCT o.id)::int AS count
    FROM orders o CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END) line
    WHERE o.organization_id = ${org} AND o.status IN (${Prisma.join(OPEN)}) AND line->>${key} IN (${Prisma.join(ids)})
    GROUP BY 1`;
  return new Map(rows.map((r) => [r.id, { number: `#${r.number}`, count: r.count }]));
}

/** Somebody is about to fetch it, so it cannot go yet. */
export async function refuseInUse(tx: Tx, org: string, key: "product_id" | "variant_id" | "addition_id", id: string): Promise<void> {
  const used = (await onOpenOrders(tx, org, key, [id])).get(id);
  if (used) throw refuse(key === "addition_id" ? "addition_in_use" : "product_in_use", `This is on the open order ${used.number}. Finish or cancel the order first.`, { openCount: used.count, orderCount: used.count, orderNumber: used.number });
}
