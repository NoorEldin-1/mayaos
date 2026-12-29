import { type catalog_field_values, type catalog_fields, Prisma } from "@prisma/client";
import { literal } from "../../common/http";
import type { Db } from "../../common/db";
import { settingsOf } from "../support";
import type { Tx } from "./core";
import { TEMPLATE, VERSION } from "./template";
import { read, store } from "./values";

/** Gives the workspace the fields everybody starts with; what it changed itself stays as it is. */
export async function ensureFields(db: Db, org: string): Promise<void> {
  const settings = await settingsOf(db, org);
  if ((settings.catalog as { field_schema_version?: number } | null)?.field_schema_version === VERSION) return;
  const rows: Prisma.catalog_fieldsCreateManyInput[] = [];
  for (const [entity_type, seeds] of Object.entries(TEMPLATE)) {
    const order: Record<string, number> = {};
    for (const s of seeds) {
      const is = (c: string) => Boolean(s.is?.includes(c));
      rows.push({
        organization_id: org, entity_type, field_key: s.key, tier: s.tier, type: s.type, group_name: s.group, sort_order: (order[s.group] = (order[s.group] ?? -1) + 1),
        is_required: is("r"), show_in_table: is("t"), is_filterable: is("f"), is_searchable: is("s"), read_only: is("o"), ai_enrichable: is("a"), knowledge_indexed: is("k"),
        option_source: s.source, ...(s.value === undefined ? {} : { default_value: { v: s.value } as Prisma.InputJsonObject }), ...(s.validation ? { validation: s.validation as Prisma.InputJsonObject } : {}),
        ...(s.options ? { options: s.options.map((value) => ({ value, label: { en: "", ar: "" }, archived: false })) } : {}), ...(s.when ? { show_when: { key: "type", equals: [s.when] } } : {}),
      });
    }
  }
  await db.catalog_fields.createMany({ data: rows, skipDuplicates: true });
  await patchCatalog(db, org, { field_schema_version: VERSION });
}

/** Changes one part of the catalog settings and leaves the others. */
export async function patchCatalog(db: Db | Tx, org: string, part: Record<string, unknown>): Promise<void> {
  await db.$executeRaw`UPDATE business_settings SET catalog = COALESCE(catalog, '{}'::jsonb) || ${JSON.stringify(part)}::jsonb, updated_at = CURRENT_TIMESTAMP WHERE organization_id = ${org}`;
}

export const entityOf = (kind: string): string => (kind === "service" ? "service" : `product_${kind}`);

/** The values of many records in one question: record, then key, then value. */
export async function fieldValues(tx: Tx, org: string, ids: string[]): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!ids.length) return out;
  const rows = await tx.catalog_field_values.findMany({ where: { organization_id: org, entity_id: { in: ids } } });
  if (!rows.length) return out;
  const types = new Map((await tx.catalog_fields.findMany({ where: { organization_id: org, tier: "custom" }, select: { id: true, type: true } })).map((f) => [f.id, f.type]));
  for (const row of rows) out.set(row.entity_id, { ...out.get(row.entity_id), [row.field_key]: read(types.get(row.field_id) ?? "text", row) });
  return out;
}

const json = (v: string[] | null) => (v === null ? Prisma.DbNull : v);

/** Adds to what is there: a hidden field is not in the form, and its value must outlive the save. */
export async function writeFields(tx: Tx, org: string, entity: string, id: string, incoming: Record<string, unknown> | null | undefined): Promise<void> {
  if (!incoming || !Object.keys(incoming).length) return;
  const fields = await tx.catalog_fields.findMany({ where: { organization_id: org, entity_type: entity, tier: "custom", read_only: false, field_key: { in: Object.keys(incoming) } } });
  for (const f of fields) {
    const { value_json, ...value } = store(f.type, incoming[f.field_key]);
    const data = { ...value, value_json: json(value_json) };
    await tx.catalog_field_values.upsert({ where: { field_id_entity_id: { field_id: f.id, entity_id: id } }, create: { organization_id: org, field_id: f.id, entity_type: entity, entity_id: id, field_key: f.field_key, ...data }, update: data });
  }
}

/** What a stored value looks like before it is turned into another type. */
export const rawValue = (type: string, row: catalog_field_values): unknown => (type === "multi_select" ? row.value_json ?? [] : row.value_text);

export async function reproject(tx: Tx, field: catalog_fields, target: string): Promise<void> {
  for (const row of await tx.catalog_field_values.findMany({ where: { field_id: field.id, is_null: false } })) {
    const { value_json, ...value } = store(target, rawValue(field.type, row));
    await tx.catalog_field_values.update({ where: { id: row.id }, data: { ...value, value_json: json(value_json) } });
  }
}

const like = (text: string): string => `%${literal(text)}%`;

/** The conditions of a list on the workspace's own fields. `record` is the id column of the listed table. */
export function customFilter(org: string, record: Prisma.Sql, entities: string[], custom: Record<string, unknown> | null | undefined): Prisma.Sql[] {
  return Object.entries(custom ?? {}).filter(([, want]) => want !== null && want !== undefined && want !== "").map(([key, want]) => Prisma.sql`EXISTS (SELECT 1 FROM catalog_field_values cv WHERE cv.organization_id = ${org} AND cv.entity_id = ${record} AND cv.entity_type IN (${Prisma.join(entities)}) AND cv.field_key = ${key} AND NOT cv.is_null AND (cv.value_text = ${String(want)} OR cv.value_text LIKE ${`%|${literal(String(want))}|%`}))`);
}

export const customSearch = (org: string, record: Prisma.Sql, entities: string[], q: string): Prisma.Sql =>
  Prisma.sql`EXISTS (SELECT 1 FROM catalog_field_values cv JOIN catalog_fields cf ON cf.id = cv.field_id AND cf.is_searchable AND cf.tier = 'custom' WHERE cv.organization_id = ${org} AND cv.entity_id = ${record} AND cv.entity_type IN (${Prisma.join(entities)}) AND NOT cv.is_null AND cv.value_text ILIKE ${like(q)})`;

export const contains = (column: Prisma.Sql, q: string): Prisma.Sql => Prisma.sql`${column} ILIKE ${like(q)}`;
