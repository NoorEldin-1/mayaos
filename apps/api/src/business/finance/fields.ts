import { z } from "zod";
import { MAX_MONEY, parseDay } from "../support";

/** Too little is refused by the work itself, which can say why. */
export const amount = z.coerce.number("Write the amount.").min(-MAX_MONEY).max(MAX_MONEY).nullish();
export const words = (max: number) => z.string().max(max).nullish();
export const day = z.string().max(40).refine((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!).nullish();
export const INSTALLMENTS = {
  count: z.coerce.number().int().min(2, "A plan has at least two parts.").max(12, "A plan has twelve parts at most.").nullish(), frequency: z.enum(["weekly", "monthly", "quarterly"]).nullish(), first_due_date: day,
  installments: z.array(z.object({ amount, due_date: day })).max(12, "A plan has twelve parts at most.").nullish(),
};
