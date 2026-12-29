import { type catalog_fields, Prisma } from "@prisma/client";
import { z } from "zod";
import type { Db } from "../../common/db";
import { ActionRegistry, defineAction, refuse } from "../actions/registry";
import { flag, id, LIMITS, localised, missing, type Tx, wire, words, wrong } from "./core";
import { ensureFields, rawValue, reproject } from "./fields";
import { liveOptions } from "./matrix";
import { presentField } from "./present";
import { nameOf } from "./taxonomy";
import { ENTITY_TYPES, partnersOf, SHOWN_TYPES } from "./template";
import { classify, convertible, CREATABLE, deriveKey } from "./values";

const FIELD = {
  key: words(60), label: localised, helpText: localised, required: flag, defaultValue: z.unknown().optional(), validation: z.record(z.string(), z.unknown()).nullish(),
  options: z.array(z.object({ value: z.coerce.string().max(200).nullish(), label: localised, archived: flag })).max(200).nullish(), group: words(60), visible: flag, showInTable: flag, isFilterable: flag, isSearchable: flag,
  showWhen: z.object({ key: z.string().max(60), equals: z.array(z.string().max(200)).max(50) }).nullish(), isVariantAxis: flag, aiEnrichable: flag, knowledgeIndexed: flag,
};
type FieldInput = Partial<z.output<z.ZodObject<typeof FIELD>>>;
const CHOICE = ["select", "multi_select"];
/** What belongs to the platform may be moved; the usual ones may also be renamed, hidden and required; only their own may be changed at all. */
const can = (tier: string) => ({ relabel: tier !== "system", change: tier === "custom" });
const json = (v: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull => (v === null || v === undefined ? Prisma.DbNull : (v as Prisma.InputJsonValue));
const text = (v: FieldInput["label"]) => ({ en: v?.en ?? "", ar: v?.ar ?? "" });
const locked = (tier: string) => refuse("field_locked", "This field belongs to the platform and cannot be changed this way.", { tier });

const optionsOf = (options: FieldInput["options"]) => (options ?? []).map((o) => ({ value: o.value ?? "", label: text(o.label), archived: Boolean(o.archived) }));
function checkOptions(type: string, options: FieldInput["options"]): void {
  if (CHOICE.includes(type) && !liveOptions({ options: optionsOf(options) as never }).some((v) => v.trim())) throw refuse("invalid_field_options", "A choice field needs at least one choice.", { reason: "empty" });
}

function columns(data: FieldInput): Prisma.catalog_fieldsUncheckedUpdateInput {
  const out: Prisma.catalog_fieldsUncheckedUpdateInput = {};
  if (data.label !== undefined) out.label = text(data.label);
  if (data.helpText !== undefined) out.help_text = json(data.helpText && (data.helpText.en || data.helpText.ar) ? text(data.helpText) : null);
  if (data.options !== undefined) out.options = json(data.options && optionsOf(data.options));
  if (data.defaultValue !== undefined) out.default_value = { v: data.defaultValue } as Prisma.InputJsonObject;
  if (data.validation !== undefined) out.validation = json(data.validation);
  if (data.showWhen !== undefined) out.show_when = json(data.showWhen);
  if (data.group) out.group_name = data.group;
  const flags = { required: "is_required", visible: "visible", showInTable: "show_in_table", isFilterable: "is_filterable", isSearchable: "is_searchable", isVariantAxis: "is_variant_axis", aiEnrichable: "ai_enrichable", knowledgeIndexed: "knowledge_indexed" } as const;
  for (const [key, column] of Object.entries(flags)) {
    const value = data[key as keyof typeof flags];
    if (value !== undefined && value !== null) out[column] = value;
  }
  return out;
}

/** What changing or removing a field costs, asked of the same rule that would change it. */
async function usage(tx: Tx, field: catalog_fields, target?: string | null) {
  const rows = await tx.catalog_field_values.findMany({ where: { field_id: field.id, is_null: false }, orderBy: { created_at: "asc" } });
  const bad = !target || target === field.type ? [] : rows.map((r) => rawValue(field.type, r)).filter((raw) => !convertible(raw, target)).map((raw) => (Array.isArray(raw) ? raw.join(", ") : String(raw)));
  return { populatedCount: rows.length, convertible: rows.length - bad.length, unconvertible: bad.length, samples: bad.slice(0, 5) };
}

export function registerFields(registry: ActionRegistry, db: Db): void {
  const base = { engine: "Catalog", module: "products" } as const;
  const read = { ...base, role: "USER", risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
  // Whoever moves boxes does not change what a product is made of.
  const admin = { ...base, role: "ADMIN", risk: "risky", via: ["http"] } as const;

  const one = async (org: string, field: string): Promise<catalog_fields> => {
    const row = await db.catalog_fields.findFirst({ where: { id: field, organization_id: org } });
    if (!row) throw missing("This field no longer exists.");
    return row;
  };
  const room = async (tx: Tx, org: string, entity_type: string): Promise<void> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fields:${org}:${entity_type}`}))`;
    if ((await tx.catalog_fields.count({ where: { organization_id: org, entity_type, tier: "custom", deleted_at: null } })) >= LIMITS.fields) throw refuse("field_limit_reached", `Up to ${LIMITS.fields} fields of your own.`, { max: LIMITS.fields, entityType: entity_type });
  };
  const usedAsAxis = (tx: Tx, field: string, except?: string[]) => tx.product_variant_axis_values.count({ where: { field_id: field, ...(except ? { option_value: { notIn: except } } : {}) } });
  const inUse = (populatedCount: number) => refuse("field_in_use", "Variations are built on this. Change them first.", { populatedCount });

  registry.register([
    defineAction({
      ...read, name: "fields.list", input: z.object({ entityType: z.enum(ENTITY_TYPES).nullish(), includeArchived: flag }),
      run: async ({ organizationId: org }, input) => {
        await ensureFields(db, org);
        const rows = await db.catalog_fields.findMany({ where: { organization_id: org, entity_type: input.entityType ?? { in: [...SHOWN_TYPES] }, ...(input.includeArchived ? {} : { deleted_at: null }) }, orderBy: [{ group_name: "asc" }, { sort_order: "asc" }, { created_at: "asc" }, { id: "asc" }] });
        return { items: rows.map(presentField) };
      },
    }),
    defineAction({
      ...admin, name: "fields.create", input: wire({ ...FIELD, entityType: z.enum(ENTITY_TYPES), type: z.enum(CREATABLE).nullish() }),
      run: async ({ organizationId: org }, input) => {
        await ensureFields(db, org);
        const type = input.type ?? "text";
        const label = text(input.label);
        // One language is enough: asking for both gives "Colour / Colour".
        if (!label.en && !label.ar) throw wrong("A label is required.", { field: "label" });
        const key = input.key || deriveKey(label.en || label.ar);
        if (!/^[\p{L}\p{N}][\p{L}\p{N}_]*$/u.test(key)) throw wrong("That key is not usable.", { field: "key" });
        checkOptions(type, input.options);
        const group_name = input.group || "custom";
        const row = await db.$transaction(async (tx) => {
          await room(tx, org, input.entityType);
          // A deleted field keeps its key, because its values are still filed under it.
          if (await tx.catalog_fields.count({ where: { organization_id: org, entity_type: input.entityType, field_key: key } })) throw refuse("field_key_duplicate", "Another field already has this key.", { key });
          return tx.catalog_fields.create({
            data: { ...(columns({ ...input, label }) as object), organization_id: org, entity_type: input.entityType, field_key: key, tier: "custom", type, group_name, sort_order: await tx.catalog_fields.count({ where: { organization_id: org, entity_type: input.entityType, group_name, deleted_at: null } }), is_variant_axis: type === "select" && Boolean(input.isVariantAxis) },
          });
        });
        return { field: presentField(row) };
      },
    }),
    defineAction({
      ...admin, name: "fields.update", input: wire({ ...FIELD, id, type: words(30) }),
      run: async ({ organizationId: org }, input) => {
        const field = await one(org, input.id);
        const may = can(field.tier);
        if (input.key && input.key !== field.field_key) throw refuse("field_key_immutable", "The key cannot change: every value is filed under it.");
        const type = input.type ?? field.type;
        if ((type !== field.type || input.options !== undefined || input.isVariantAxis !== undefined) && !may.change) throw locked(field.tier);
        if ([input.visible, input.label, input.required].some((v) => v !== undefined) && !may.relabel) throw locked(field.tier);
        if (type !== field.type) {
          if (!(CREATABLE as readonly string[]).includes(type)) throw wrong("That field type cannot be created.");
          const how = classify(field.type, type);
          const cost = await usage(db, field, how === "checked" ? type : null);
          const lost = how === "unsafe" ? cost.populatedCount : cost.unconvertible;
          if (how === "unsafe" || lost) throw refuse("field_type_change_unsafe", "Some values would be lost. Make a new field instead.", { unconvertible: lost, samples: cost.samples });
        }
        if (input.options !== undefined) {
          checkOptions(type, input.options);
          const orphans = field.is_variant_axis ? await usedAsAxis(db, field.id, liveOptions({ options: optionsOf(input.options) as never })) : 0;
          if (orphans) throw inUse(orphans);
        }
        if (input.isVariantAxis && type !== "select") throw wrong("Only a choice field can be a variation option.", { field: "isVariantAxis" });
        if (field.is_variant_axis && (input.isVariantAxis === false || type !== "select")) {
          const used = await usedAsAxis(db, field.id);
          if (used) throw inUse(used);
        }
        const row = await db.$transaction(async (tx) => {
          if (type !== field.type) await reproject(tx, field, type);
          const saved = await tx.catalog_fields.update({ where: { id: field.id }, data: { ...columns(input), type, ...(type !== "select" ? { is_variant_axis: false } : {}) } });
          const partners = partnersOf(field.entity_type, field.field_key);
          // A warehouse without its place, or a place without its warehouse, is a form nobody can send.
          if (input.visible !== undefined && partners.length) await tx.catalog_fields.updateMany({ where: { organization_id: org, entity_type: field.entity_type, field_key: { in: partners } }, data: { visible: saved.visible } });
          return saved;
        });
        return { field: presentField(row) };
      },
    }),
    defineAction({
      // Put away with its values, and they come back with it.
      ...admin, name: "fields.delete", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const field = await one(org, input.id);
        if (!can(field.tier).change) throw locked(field.tier);
        await db.catalog_fields.update({ where: { id: field.id }, data: { deleted_at: new Date() } });
        return { id: field.id, name: nameOf(field.label).en || nameOf(field.label).ar || field.field_key };
      },
    }),
    defineAction({
      ...admin, name: "fields.restore", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const field = await one(org, input.id);
        const row = await db.$transaction(async (tx) => {
          if (field.tier === "custom" && field.deleted_at) await room(tx, org, field.entity_type);
          return tx.catalog_fields.update({ where: { id: field.id }, data: { deleted_at: null } });
        });
        return { field: presentField(row) };
      },
    }),
    defineAction({
      ...admin, name: "fields.reorder", input: z.object({ entityType: z.enum(ENTITY_TYPES), group: z.string().max(60), ids: z.array(id).max(200) }),
      run: async ({ organizationId: org }, input) => {
        const where = { organization_id: org, entity_type: input.entityType, group_name: input.group };
        await db.$transaction(input.ids.map((field, sort_order) => db.catalog_fields.updateMany({ where: { ...where, id: field }, data: { sort_order } })));
        return { items: (await db.catalog_fields.findMany({ where: { ...where, deleted_at: null }, orderBy: [{ sort_order: "asc" }, { created_at: "asc" }, { id: "asc" }] })).map(presentField) };
      },
    }),
    defineAction({
      ...read, name: "fields.checkKey", input: z.object({ entityType: words(40), key: words(60), excludeId: id.nullish() }),
      run: async ({ organizationId: org }, input) => ({
        available: Boolean(input.key && input.entityType) && !(await db.catalog_fields.count({ where: { organization_id: org, entity_type: input.entityType!, field_key: input.key!, ...(input.excludeId ? { id: { not: input.excludeId } } : {}) } })),
      }),
    }),
    defineAction({ ...read, name: "fields.usage", input: z.object({ id, targetType: words(30) }), run: async (ctx, input) => {
      const field = await one(ctx.organizationId, input.id);
      return { ...(await usage(db, field, input.targetType)), conversion: input.targetType ? classify(field.type, input.targetType) : null };
    } }),
  ]);
}
