import type { finance_invoices } from "@prisma/client";
import { DAY, round2 } from "../support";

type Money = { total: unknown; paid_amount: unknown };
export const leftOf = (i: Money): number => round2(Math.max(0, Number(i.total) - Number(i.paid_amount)));

export const STATES = ["draft", "send_failed", "sent", "overdue", "paid", "partially_refunded", "refunded", "cancelled"] as const;
export type State = (typeof STATES)[number];

/** The full word for where an invoice is. The column keeps four of them; what else happened is in its dates and its credit. */
export function stateOf(i: Pick<finance_invoices, "status" | "send_failed_at" | "overdue_at" | "credited" | "total">): State {
  if (i.status === "void") return "cancelled";
  if (i.status === "draft") return i.send_failed_at ? "send_failed" : "draft";
  if (i.status === "sent") return i.overdue_at ? "overdue" : "sent";
  const credited = Number(i.credited);
  return credited <= 0 ? "paid" : credited >= Number(i.total) - 0.01 ? "refunded" : "partially_refunded";
}

/** Whole days after the due day: none on the day itself. */
export const daysLate = (due: Date, today: Date): number => Math.max(0, Math.round((today.getTime() - due.getTime()) / DAY));
