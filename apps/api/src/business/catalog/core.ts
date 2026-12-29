import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { type ActionContext, refuse } from "../actions/registry";
import { MAX_MONEY, round2 } from "../support";

export type Tx = Prisma.TransactionClient;
/** Who writes, and where. */
export interface By { org: string; id: string | null; name: string }
export const by = (ctx: ActionContext): By => ({ org: ctx.organizationId, id: ctx.me?.user.id ?? null, name: ctx.me?.user.name ?? "System" });

/** The most rows one list or one file may ask for. */
export const EXPORT_MAX = 5000;
export const LIMITS = { fields: 40, variants: 100, depth: 3, recordTags: 20, tags: 200 };

export const id = z.string().max(64);
export const whole = z.coerce.number().int();
export const flag = z.boolean().nullish();
export const money = z.coerce.number().min(0).max(MAX_MONEY).transform(round2);
export const words = (max: number) => z.string().max(max).nullish();
export const localised = z.object({ en: words(200), ar: words(200) }).nullish();
export const state = z.enum(["active", "inactive"]);
export const page = { page: whole.min(1).max(1e6).nullish(), perPage: whole.min(1).nullish(), sort: words(40), dir: z.enum(["asc", "desc"]).nullish(), q: words(200), custom: z.record(z.string(), z.unknown()).nullish() };
/** An unknown id filters to nothing; it never means "no filter". */
export const taxonomyFilter = { categoryId: id.nullish(), includeDescendants: flag, tags: z.array(id).max(50).nullish() };

export function paging(input: { page?: number | null; perPage?: number | null }, size = 20): { page: number; perPage: number; skip: number } {
  const at = { page: input.page ?? 1, perPage: Math.min(EXPORT_MAX, input.perPage ?? size) };
  return { ...at, skip: (at.page - 1) * at.perPage };
}

/** The fields may come beside the id or under "input", as the forms send them. */
export const wire = <S extends z.ZodRawShape>(shape: S) =>
  z.preprocess((v) => {
    const { input, ...rest } = (v ?? {}) as { input?: unknown };
    return input && typeof input === "object" && !Array.isArray(input) ? { ...input, ...rest } : v;
  }, z.object(shape));

export const missing = (message = "This record no longer exists."): Error => refuse("not_found", message);
export const wrong = (message: string, extra: Record<string, unknown> = {}): Error => refuse("validation_failed", message, extra);

/** Only what was sent is changed: a missing key means "leave it", null means "clear it". */
export function sent<T extends object>(data: T, columns: Partial<Record<keyof T, string>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(columns).filter(([k]) => k in data && (data as Record<string, unknown>)[k] !== undefined).map(([k, column]) => [column as string, (data as Record<string, unknown>)[k]]));
}
