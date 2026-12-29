import type { crm_deals, Prisma } from "@prisma/client";
import type { Events } from "../events";

/** The usual chance of winning at each stage. Closing a deal makes it certain, one way or the other. */
export const CHANCE = { new: 0.15, qualified: 0.4, proposal: 0.6, negotiation: 0.7, won: 1, lost: 0 } as const;
export type Stage = keyof typeof CHANCE;
export const STAGES = Object.keys(CHANCE) as [Stage, ...Stage[]];
/**
 * The deals somebody works on. The deal of an order is a sale and not an opportunity: it is almost never lost,
 * and counted here it would push the forecast up and the win rate towards 100%.
 */
export const PIPELINE = { origin: "manual" } as const;
export const isClosed = (stage: string): boolean => stage === "won" || stage === "lost";

type Num = Prisma.Decimal | number | null;
/** What the AI said about this deal, or the usual chance of its stage. */
export const chanceOf = (d: { stage: string; probability?: Num }): number => (d.probability === null || d.probability === undefined ? (CHANCE[d.stage as Stage] ?? 0) : Number(d.probability));

/** Everything that changes with the stage, on every way a deal can move. */
export function stageChange(stage: string, old: { stage: string; origin: string; probability: Num; events: Prisma.JsonValue } | null, actor: string | null): Partial<Prisma.crm_dealsUncheckedCreateInput> {
  if (stage === old?.stage) return {};
  // A chance the AI gave stays while the deal is open; the usual one follows the stage.
  const usual = !old || isClosed(stage) || isClosed(old.stage) || Number(old.probability) === CHANCE[old.stage as Stage];
  return {
    stage, closed_at: isClosed(stage) ? new Date() : null,
    ...(usual && old?.origin !== "order" ? { probability: CHANCE[stage as Stage] } : {}),
    ...(!old ? { payment_status: stage === "won" ? "pending" : "open" } : {}),
    ...(old && isClosed(stage) ? { events: [...eventsOf(old), { at: new Date().toISOString(), actor, action: "close_deal", outcome: stage }] } : {}),
  };
}

export const eventsOf = (deal: { events: Prisma.JsonValue }): Prisma.InputJsonObject[] => (Array.isArray(deal.events) ? (deal.events as Prisma.InputJsonObject[]) : []);

/** Tells the automations. The deal of an order says nothing: the order already did. */
export async function tellDeal(events: Events, row: crm_deals, old: { stage: string } | null): Promise<void> {
  if (row.stage === old?.stage || !isClosed(row.stage) || row.origin === "order") return;
  const said = { deal_id: row.id, contact_id: row.contact_id, title: row.title, name: row.title, amount: Number(row.value) };
  if (row.stage === "won") await events.emit(row.organization_id, "deal.won", said);
  else await events.emit(row.organization_id, "deal.lost", { ...said, text: row.lost_reason });
}
