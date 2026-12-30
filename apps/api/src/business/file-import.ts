import { randomUUID } from "crypto";
import { Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { Db } from "../common/db";
import { cut } from "../common/http";
import { type FileKind, ROWS_MAX } from "../shared/file-columns";
import { plain } from "../shared/sheet";
import { type ActionContext, refuse } from "./actions/registry";

/** What a file of products, of services and of leads have in common: one answer for one key, and the columns people confirmed. */

type Tx = Prisma.TransactionClient;
export type Cells = Record<string, string | number | boolean | null>;
export interface PlanRow {
  row: number;
  action: "create" | "update" | "skip" | "error";
  sku: string;
  name: string;
  /** Why not, as a code the screen has words for. */
  code?: string;
  message?: string;
  /** The cell that was refused, and the answers that would have worked. */
  value?: string;
  detail?: string;
  /** Which of the reasons behind one code it was: "too_deep", "too_many", "full", "name", "variation". */
  why?: string;
  /** It was deleted before, and stays so. */
  deleted?: boolean;
}
export interface Summary { created: number; updated: number; errors: number; plan: PlanRow[] }

export const FILE = {
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))).nullish(),
  dryRun: z.boolean().nullish(), mode: z.string().max(20).nullish(), idempotencyKey: z.string().max(100).nullish(), columns: z.unknown().optional(),
};

export class RowError extends Error {
  constructor(readonly code: string, message: string, readonly value?: string, readonly detail?: string, readonly why?: string) { super(message); }
}
/** A short list a person can read: nobody reads the 500 places of a warehouse. */
export function answers(values: Iterable<string>, most = 12): string {
  const all = [...values].filter(Boolean);
  return all.slice(0, most).join(", ") + (all.length > most ? `, … (+${all.length - most})` : "");
}
export const cell = (row: Cells, key: string): string => String(row[key] ?? "").trim();
export const part = <T>(rows: T[], size = 1000): T[][] => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));

export function checkedRows(rows: Cells[] | null | undefined): Cells[] {
  if (!rows?.length) throw refuse("import_no_valid_rows", "There is nothing in this file to import.");
  if (rows.length > ROWS_MAX) throw refuse("import_too_many_rows", `Up to ${ROWS_MAX} rows at a time.`, { max: ROWS_MAX });
  return rows;
}
export const summed = (plan: PlanRow[]): Summary => ({ created: plan.filter((p) => p.action === "create").length, updated: plan.filter((p) => p.action === "update").length, errors: plan.filter((p) => p.action === "error").length, plan });

const WEEK = 7 * 86_400_000;
const logger = new Logger("import");

/**
 * Reads the file in once. Somebody who presses twice, or whose connection broke, gets the first answer again.
 * One file at a time for a workspace, so that two cannot both make the same category.
 */
export async function imported<T extends Summary>(db: Db, ctx: ActionContext, entity: FileKind, input: { idempotencyKey?: string | null; columns?: unknown }, work: (tx: Tx) => Promise<T>): Promise<T> {
  const org = ctx.organizationId;
  const key = input.idempotencyKey || randomUUID();
  const columns = confirmed(input.columns);
  const [summary, again] = await db.$transaction(async (tx): Promise<[T, boolean]> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`import:${org}`}))`;
    const before = await tx.bulk_import_runs.findUnique({ where: { organization_id_entity_idempotency_key: { organization_id: org, entity, idempotency_key: key } } });
    if (before) {
      if (!before.result) throw refuse("import_already_done", "This file was already imported.");
      return [before.result as unknown as T, true];
    }
    const summary = await work(tx);
    await tx.bulk_import_runs.create({
      data: {
        organization_id: org, entity, idempotency_key: key, user_id: ctx.me?.user.id, inserted: summary.created, updated: summary.updated, failed: summary.errors, result: summary as unknown as Prisma.InputJsonObject,
        ...(columns.length ? { columns: columns as unknown as Prisma.InputJsonArray, guessed_right: columns.filter((c) => c.guessed === c.field).length } : {}),
      },
    });
    // The numbers stay; the rows are only for somebody who asks again soon.
    await tx.bulk_import_runs.updateMany({ where: { organization_id: org, created_at: { lt: new Date(Date.now() - WEEK) }, result: { not: Prisma.AnyNull } }, data: { result: Prisma.DbNull } });
    return [summary, false];
  }, { timeout: 180_000, maxWait: 15_000 });
  // The rows are in. Not remembering a column is no reason to say that they are not.
  if (!again && columns.length) await remember(db, org, entity, columns).catch((e: Error) => logger.error(`mapping ${org}: ${e.message}`));
  return summary;
}

interface Column { key: string; header: string; field: string; guessed: string; source: string }
function confirmed(columns: unknown): Column[] {
  const out = new Map<string, Column>();
  for (const c of Array.isArray(columns) ? (columns as unknown[]).slice(0, 300) : []) {
    if (!c || typeof c !== "object") continue;
    const text = (name: string, max: number) => { const v = (c as Record<string, unknown>)[name]; return typeof v === "string" ? cut(v.trim(), max) : ""; };
    const header = text("header", 190);
    const key = cut(plain(header || text("key", 190)), 190);
    // An empty field arrives as null, and means that somebody left the column out.
    const { field } = c as { field?: unknown };
    if (key && (typeof field === "string" || field === null)) out.set(key, { key, header: header || key, field: text("field", 64), guessed: text("guessed", 64), source: text("source", 16) });
  }
  return [...out.values()];
}

/** The last word wins, so a mistake is corrected by the next right answer. No field means "leave this column out". */
async function remember(db: Db, org: string, entity: FileKind, columns: Column[]): Promise<void> {
  const last_confirmed_at = new Date();
  await db.$transaction(columns.map(({ key, header, field }) => {
    const said = { header, field_key: field || null, last_confirmed_at };
    return db.catalog_import_mappings.upsert({ where: { organization_id_entity_header_key: { organization_id: org, entity, header_key: key } }, create: { organization_id: org, entity, header_key: key, ...said }, update: { ...said, confirmations: { increment: 1 } } });
  }));
}

export async function mappings(db: Db, org: string, entity: FileKind) {
  const rows = await db.catalog_import_mappings.findMany({ where: { organization_id: org, entity }, orderBy: { last_confirmed_at: "desc" }, take: 500 });
  return { items: rows.map((m) => ({ key: m.header_key, header: m.header, field: m.field_key, confirmations: m.confirmations, lastConfirmedAt: m.last_confirmed_at })) };
}
export async function forget(db: Db, org: string, entity: FileKind, key: string) {
  return { forgotten: (await db.catalog_import_mappings.deleteMany({ where: { organization_id: org, entity, header_key: key } })).count > 0 };
}
