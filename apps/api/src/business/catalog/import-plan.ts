import { randomUUID } from "crypto";
import type { catalog_fields, Prisma } from "@prisma/client";
import { cut } from "../../common/http";
import { ALIASES, COLUMNS, VALUES } from "../../shared/file-columns";
import { type Choice, choiceOf, dayText, levelsOf, listOf, numberOf, oneOf, plain, type Separator, yesNo } from "../../shared/sheet";
import { answers, cell, type Cells, type PlanRow, RowError } from "../file-import";
import { MAX_MONEY, round2 } from "../support";
import { additionKey, parseAddition } from "./addition-text";
import { LIMITS, type Tx } from "./core";
import { entityOf } from "./fields";
import { availableAxes, liveOptions, signatureOf, stemOf } from "./matrix";
import { catOf, SERVICE_TYPES } from "./services";
import { Tree } from "./taxonomy";
import { store, type Stored, uniqueKey } from "./values";
import { compareBins } from "./warehouses";

/**
 * Decides what each row of a file does, without writing anything. The preview and the import both ask here, so what somebody
 * agreed to is what happens. Everything gets its id here already, so that writing is only writing.
 */

export interface Options { levels?: Separator; list?: Separator; /** May it make tags and add-ons that are missing. */ words: boolean; /** And categories and choices, which change what every filter says. */ shape: boolean }
export interface Place { warehouse: string; bin: string }
export interface Value extends Stored { field_id: string; entity_type: string; field_key: string }
interface Stock { place?: Place; balance: number; minStock?: number }
/** One product or service. A column that is not here stays as it is. */
export interface Item extends Stock { row: number; id: string; name: string; kind: string; creating: boolean; deleted: boolean; sku: string; columns: Record<string, unknown>; retyped: boolean; category?: string; tags?: string[]; offers: { id: string; price: number | null }[]; values: Value[]; axes: { fieldKey: string; values: string[] }[] }
/** One variation. Without a place of its own it lies beside its product. */
export interface Cell extends Stock { row: number; id: string; product: string; coords: Record<string, string>; signature: string; sku: string; position: number; exists: boolean; revives: string | null; columns: { price?: number; cost?: number; barcode?: string; active?: boolean }; values: Value[] }
export interface NewCategory { id: string; parent: string | null; name: string; depth: number; order: number }
export interface Plan {
  rows: PlanRow[];
  items: Item[];
  cells: Cell[];
  axes: Map<string, catalog_fields>;
  categories: NewCategory[];
  tags: { id: string; name: string; key: string }[];
  additions: { id: string; name: string; key: string; price: number }[];
  options: { field: catalog_fields; values: { value: string; label: string }[] }[];
  /** For the screen: the paths as they will read. */
  paths: string[];
}

const no = (code: string, message: string, value?: string, detail?: string, why?: string) => new RowError(code, message, value, detail, why);
const given = <T extends object>(values: T): T => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== null && v !== "")) as T;
const text = (row: Cells, key: string, max: number): string | undefined => cut(cell(row, key), max) || undefined;
const activeOf = (row: Cells): boolean | undefined => { const s = oneOf(cell(row, "status"), VALUES.status, ALIASES.status); return s === null ? undefined : s === "active"; };

function amount(row: Cells, key: string, code: string, label: string, required = false): number | undefined {
  const typed = cell(row, key);
  if (!typed && !required) return undefined;
  const n = numberOf(typed);
  if (n === null || n < 0 || n > MAX_MONEY) throw no(code, `${label} must be a number.`, typed);
  return round2(n);
}
/** A cell nobody can read changes nothing; one that is out of bounds goes to the nearest that fits. */
function roughly(row: Cells, key: string, min: number, max: number): number | undefined {
  const n = numberOf(cell(row, key));
  return n === null ? undefined : Math.min(max, Math.max(min, Math.trunc(n)));
}
function pieces(row: Cells): number {
  const typed = cell(row, "balance");
  const n = typed ? numberOf(typed) : 0;
  if (n === null || n < 0 || n > 1e6) throw no("quantity_invalid", "Quantity must be a number.", typed);
  return Math.trunc(n);
}
const rate = (row: Cells): number | undefined => { const n = numberOf(cell(row, "taxRate").replace(/[%٪]/g, "")); return n === null || n < 0 || n > 100 ? undefined : n; };

export async function planFile(tx: Tx, org: string, entity: "product" | "service", rows: Cells[], options: Options): Promise<Plan> {
  const live = { organization_id: org, deleted_at: null };
  const goods = entity === "product";
  const [tree, tags, additions, allFields] = [
    await Tree.load(tx, org), await tx.catalog_tags.findMany({ where: live, select: { name_key: true, id: true } }), await tx.catalog_additions.findMany({ where: live, select: { id: true, name_key: true, link_type: true, link_id: true } }),
    await tx.catalog_fields.findMany({ where: { ...live, tier: "custom", read_only: false } }),
  ];
  const axes = goods ? await availableAxes(tx, org) : new Map<string, catalog_fields>();
  const builtIn = new Set<string>([...COLUMNS[entity], ...axes.keys()]);
  const fields = new Map<string, catalog_fields[]>();
  for (const f of allFields) if (!builtIn.has(f.field_key)) fields.set(f.entity_type, [...(fields.get(f.entity_type) ?? []), f]);

  /* ── What the file may make ── */
  const newCategories = new Map<string, NewCategory>();
  const under = new Map<string, string>();
  const newTags = new Map<string, { id: string; name: string; key: string }>();
  const newAdditions = new Map<string, { id: string; name: string; key: string; price: number }>();
  const newChoices = new Map<string, Map<string, { value: string; label: string }>>();
  const tagIds = new Map(tags.map((t) => [t.name_key, t.id]));
  const additionIds = new Map(additions.map((a) => [a.name_key, a]));

  const category = (row: Cells): string | undefined => {
    const path = cell(row, "categoryPath");
    if (!path) return undefined;
    // "TV/Audio" may simply be the name of one.
    const levels = !options.levels && tree.child(null, path) ? [path] : levelsOf(path, options.levels);
    let at: string | null = null;
    for (const [i, name] of levels.entries()) {
      const key: string = `${at ?? ""}|${name.toLowerCase()}`;
      const known: string | undefined = tree.child(at, name) ?? under.get(key);
      if (known) { at = known; continue; }
      if (!options.shape) throw no("category_unknown", `No category matches "${path}".`, path, answers(tree.children(at).map((c) => tree.path(c).at(-1)!)));
      // Known before anything is made, so a refused row leaves no half of a branch behind.
      if (levels.length > LIMITS.depth) throw no("category_unknown", `"${path}" is ${levels.length} levels deep. The most is ${LIMITS.depth}.`, path, String(LIMITS.depth), "too_deep");
      const made: NewCategory = { id: randomUUID(), parent: at, name: cut(name, 200), depth: i + 1, order: tree.children(at).length + [...newCategories.values()].filter((c) => c.parent === at).length };
      newCategories.set(made.id, made);
      under.set(key, made.id);
      at = made.id;
    }
    if (!at) throw no("category_unknown", `No category matches "${path}".`, path);
    return at;
  };

  const tagged = (row: Cells): string[] | undefined => {
    // The first spelling is the one that is kept.
    const names = new Map([...new Map(listOf(cell(row, "tags"), options.list).reverse().map((n) => [cut(n, 100).toLowerCase(), cut(n, 100)] as const))].reverse());
    if (!names.size) return undefined;
    if (names.size > LIMITS.recordTags) throw no("tag_unknown", `More than ${LIMITS.recordTags} tags on one row.`, String(names.size), String(LIMITS.recordTags), "too_many");
    return [...names].map(([key, name]) => {
      const known = tagIds.get(key) ?? newTags.get(key)?.id;
      if (known) return known;
      if (!options.words) throw no("tag_unknown", `No tag is called "${name}".`, name);
      if (tags.length + newTags.size >= LIMITS.tags) throw no("tag_unknown", `Up to ${LIMITS.tags} tags.`, name, String(LIMITS.tags), "too_many");
      newTags.set(key, { id: randomUUID(), name, key });
      return newTags.get(key)!.id;
    });
  };

  const offered = (row: Cells, host: string): Item["offers"] => {
    const out = new Map<string, number | null>();
    for (const words of listOf(cell(row, "additions"), options.list)) {
      const whole = additionKey(words);
      const read = additionIds.has(whole) || newAdditions.has(whole) ? null : parseAddition(words);
      const key = read ? additionKey(read.name) : whole;
      const known = additionIds.get(key);
      if (known?.link_id === host && known.link_type !== "variant") throw no("addition_unknown", "A product cannot be an add-on of itself.", words);
      let id = known?.id ?? newAdditions.get(key)?.id;
      if (!id) {
        if (!read || !options.words) throw no("addition_unknown", `No add-on is called "${words}".`, words);
        id = randomUUID();
        newAdditions.set(key, { id, name: cut(read.name, 200), key, price: read.price });
      }
      if (!out.has(id)) out.set(id, read ? read.price : null);
    }
    return [...out].map(([id, price]) => ({ id, price }));
  };

  /** The choice a cell means: as it is stored, by its name in either language, or one an earlier row asked for. */
  const choice = (f: catalog_fields, typed: string): string => {
    const all = (f.options ?? []) as unknown as Choice[];
    const mine = newChoices.get(f.field_key) ?? new Map<string, { value: string; label: string }>();
    const key = plain(typed);
    const known = choiceOf(typed, all) ?? mine.get(key)?.value;
    if (known) return known;
    if (!options.shape || !key) throw no("variant_option_unknown", `"${typed}" is not a choice of ${f.field_key}.`, typed, answers(liveOptions(f)));
    // One that was archived keeps its value, or old variations would come back under a new name.
    const made = { value: uniqueKey(typed, [...all.map((o) => String(o.value)), ...[...mine.values()].map((o) => o.value)]), label: cut(typed, 200) };
    newChoices.set(f.field_key, mine.set(key, made));
    return made.value;
  };

  const valuesOf = (row: Cells, type: string): Value[] =>
    (fields.get(type) ?? []).flatMap((f) => {
      const typed = cell(row, f.field_key);
      if (!typed) return [];
      const choices = (f.options ?? []) as unknown as Choice[];
      const read = ["number", "decimal", "currency"].includes(f.type) ? numberOf(typed) : f.type === "boolean" ? yesNo(typed) : f.type === "date" ? dayText(typed) : f.type === "select" ? choiceOf(typed, choices)
        : f.type === "multi_select" ? [...new Set(listOf(typed, options.list).flatMap((p) => choiceOf(p, choices) ?? []))] : cut(typed, 5000);
      const stored = store(f.type, read);
      // Nobody can read it, and that is not the same as "empty it".
      return stored.is_null ? [] : [{ field_id: f.id, entity_type: type, field_key: f.field_key, ...stored }];
    });

  /* ── What is there ── */
  const warehouses = goods ? await tx.warehouses.findMany({ where: { organization_id: org } }) : [];
  const bins = goods ? (await tx.warehouse_bins.findMany({ where: { organization_id: org } })).sort((a, b) => compareBins(a.code, b.code)) : [];
  const lying = new Map(goods ? (await tx.inventory.groupBy({ by: ["bin_id"], where: { organization_id: org, bin_id: { not: null } }, _count: true })).map((r) => [r.bin_id, r._count]) : []);
  const full = (b: (typeof bins)[number]): boolean => b.status === "full" || (b.capacity > 0 && (lying.get(b.id) ?? 0) >= b.capacity);
  const place = (row: Cells): Place | undefined => {
    const code = cell(row, "warehouseCode");
    if (!code) return undefined;
    const named = warehouses.filter((w) => w.name.trim().toLowerCase() === code.toLowerCase());
    const warehouse = warehouses.find((w) => w.code?.toLowerCase() === code.toLowerCase()) ?? (named.length === 1 ? named[0] : undefined);
    if (!warehouse) throw no("warehouse_unknown", `No warehouse has the code "${code}".`, code, answers(warehouses.filter((w) => w.status === "active").map((w) => w.code ?? w.name)));
    if (warehouse.status !== "active") throw no("warehouse_inactive", `Warehouse "${code}" is not in use.`, code);
    const here = bins.filter((b) => b.warehouse_id === warehouse.id);
    const open = here.filter((b) => b.status === "available" && !full(b));
    const typed = cell(row, "bin");
    if (typed) {
      const bin = here.find((b) => b.code.toLowerCase() === typed.toLowerCase());
      if (!bin) throw no("bin_unusable", `Warehouse "${code}" has no bin "${typed}".`, typed, answers(open.map((b) => b.code)));
      if (full(bin)) throw no("bin_unusable", `Bin "${typed}" is full.`, typed, answers(open.map((b) => b.code)), "full");
      return { warehouse: warehouse.id, bin: bin.id };
    }
    // The only place is the place. Between several, only a person can say which.
    if (!open.length) throw no("warehouse_full", `Every bin in warehouse "${code}" is full or blocked.`, code);
    if (open.length > 1) throw no("bin_required", `Warehouse "${code}" has ${open.length} bins. Say which one.`, code, answers(open.map((b) => b.code)));
    return { warehouse: warehouse.id, bin: open[0].id };
  };

  const plan: PlanRow[] = [];
  const items: Item[] = [];
  const attempt = (number: number, sku: string, name: string, work: () => PlanRow): void => {
    try {
      plan.push(work());
    } catch (e) {
      if (!(e instanceof RowError)) throw e;
      plan.push({ row: number, action: "error", sku, name, code: e.code, message: e.message, ...given({ value: e.value && cut(e.value, 200), detail: e.detail, why: e.why }) });
    }
  };
  const result = (cells: Cell[]): Plan => {
    // Only what a row that goes in asks for is made.
    const needed = new Set<string>();
    for (const { category: at } of items) for (let c = at ? newCategories.get(at) : undefined; c; c = c.parent ? newCategories.get(c.parent) : undefined) needed.add(c.id);
    const nameOf = (id: string): string => { const c = newCategories.get(id); return c ? [...(c.parent ? [nameOf(c.parent)] : []), c.name].join(" › ") : tree.path(id).join(" › "); };
    const used = new Set(items.flatMap((i) => [...(i.tags ?? []), ...i.offers.map((o) => o.id)]));
    const chosen = new Set([...items.flatMap((i) => i.axes.flatMap((a) => a.values.map((v) => `${a.fieldKey}=${v}`))), ...cells.flatMap((c) => c.signature.split("|"))]);
    return {
      rows: plan.sort((a, b) => a.row - b.row), items, cells, axes,
      categories: [...newCategories.values()].filter((c) => needed.has(c.id)), tags: [...newTags.values()].filter((t) => used.has(t.id)), additions: [...newAdditions.values()].filter((a) => used.has(a.id)),
      options: [...newChoices].flatMap(([key, made]) => { const values = [...made.values()].filter((o) => chosen.has(`${key}=${o.value}`)); return values.length ? [{ field: axes.get(key)!, values }] : []; }),
      paths: [...new Set(items.flatMap((i) => (i.category && newCategories.has(i.category) ? [nameOf(i.category)] : [])))],
    };
  };

  /* ── Services, by their name ── */
  if (!goods) {
    const known = new Map<string, Prisma.productsGetPayload<{ select: { id: true; name: true; service_type: true; deleted_at: true } }>>();
    // One that is on sale comes before one with the same name that was deleted.
    for (const s of await tx.products.findMany({ where: { organization_id: org, kind: "service" }, select: { id: true, name: true, service_type: true, deleted_at: true }, orderBy: { created_at: "desc" } })) {
      const key = s.name.trim().toLowerCase();
      if (!known.has(key) || (known.get(key)!.deleted_at && !s.deleted_at)) known.set(key, s);
    }
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      const name = cut(cell(row, "name"), 255);
      const key = name.toLowerCase();
      attempt(index + 1, "", name, () => {
        if (!name) throw no("name_required", "A name is required.");
        const old = known.get(key);
        const price = amount(row, "price", "price_invalid", "Price", true);
        const cost = amount(row, "cost", "cost_invalid", "Cost");
        const typed = cell(row, "type");
        const meant = oneOf(typed, SERVICE_TYPES, ALIASES.type);
        if (typed && !meant) throw no("service_type_invalid", "Type must be time, task, instore or onsite.", typed, answers(SERVICE_TYPES));
        if (seen.has(key)) throw no("sku_duplicate_in_file", "This name appears more than once in the file.", name, undefined, "name");
        const type = meant ?? old?.service_type ?? "task";
        const id = old?.id ?? randomUUID();
        const filed = { category: category(row), tags: tagged(row), offers: offered(row, id) };
        const onlyNew = (n: number | undefined, usual: number) => n ?? (old ? undefined : usual);
        seen.add(key);
        items.push({
          row: index + 1, id, name, kind: "service", creating: !old, deleted: Boolean(old?.deleted_at), sku: "", retyped: Boolean(old && old.service_type !== type), balance: 0, axes: [], values: valuesOf(row, "service"), ...filed,
          columns: given({
            name, description: text(row, "description", 5000), active: activeOf(row), price, cost, tax_rate: rate(row), image_url: text(row, "imageUrl", 2048), ...(meant || !old ? { service_type: type, service_cat: catOf(type) } : {}),
            ...(type === "time" ? { duration_min: onlyNew(roughly(row, "durationMin", 1, 1e5), 60), max_attendees: onlyNew(roughly(row, "maxAttendees", 1, 1e5), 1), platform: oneOf(cell(row, "platform"), VALUES.platform, ALIASES.platform) }
              : type === "task" ? { task_type: text(row, "taskType", 255) }
              : type === "instore" ? { service_location: text(row, "location", 255), available_time: text(row, "availableTime", 255) }
              : { client_location_required: yesNo(cell(row, "clientLocationRequired")) }),
          }),
        });
        return { row: index + 1, action: old ? "update" : "create", sku: "", name, ...(old?.deleted_at ? { deleted: true } : {}) };
      });
    });
    return result([]);
  }

  /* ── Products, by their code ── */
  const keyOf = (row: Cells, column: string): string => cut(cell(row, column), 100).toLowerCase();
  const codes = new Map((await tx.catalog_skus.findMany({ where: { organization_id: org }, select: { sku_key: true, owner_type: true, owner_id: true } })).map((s) => [s.sku_key, s]));
  const mentioned = [...new Set(rows.flatMap((r) => [keyOf(r, "sku"), keyOf(r, "variantOf")]))].flatMap((k) => (codes.get(k)?.owner_type === "product" ? [codes.get(k)!.owner_id] : []));
  const known = new Map((await tx.products.findMany({ where: { organization_id: org, id: { in: mentioned } }, select: { id: true, sku: true, name: true, kind: true, deleted_at: true } })).map((p) => [p.id, p]));
  const productAt = (key: string) => { const c = codes.get(key); return c?.owner_type === "product" ? known.get(c.owner_id) : undefined; };
  const variants = new Map<string, Map<string, { id: string; sku: string; deleted: boolean }>>();
  const positions = new Map<string, number>();
  for (const v of mentioned.length ? await tx.product_variants.findMany({ where: { product_id: { in: mentioned } }, select: { id: true, product_id: true, sku: true, axis_signature: true, position: true, deleted_at: true } }) : []) {
    if (!variants.has(v.product_id)) variants.set(v.product_id, new Map());
    variants.get(v.product_id)!.set(v.axis_signature, { id: v.id, sku: v.sku, deleted: Boolean(v.deleted_at) });
    positions.set(v.product_id, Math.max(positions.get(v.product_id) ?? 0, v.position));
  }
  const kindIn = (row: Cells) => oneOf(cell(row, "kind"), VALUES.kind, ALIASES.kind) ?? "physical";
  // A product may stand below its variations: people group a sheet as they like.
  const declared = new Map(rows.flatMap((r) => (keyOf(r, "sku") && !cell(r, "variantOf") ? [[keyOf(r, "sku"), kindIn(r)] as const] : [])));
  const seen = new Set<string>();
  const once = (sku: string): void => { if (sku && seen.has(sku.toLowerCase())) throw no("sku_duplicate_in_file", "This code appears more than once in the file.", sku); };
  const waiting: { cell: Cell; parent: string; typed: string; name: string }[] = [];

  rows.forEach((row, index) => {
    const number = index + 1;
    const sku = cut(cell(row, "sku"), 100);
    const key = sku.toLowerCase();
    const name = cut(cell(row, "name"), 255);
    const parent = cut(cell(row, "variantOf"), 100);
    attempt(number, sku, name, () => {
      if (parent) {
        const above = productAt(parent.toLowerCase());
        const kind = above?.kind ?? declared.get(parent.toLowerCase());
        if (!kind || above?.deleted_at) throw no("parent_unknown", `No product has the code "${parent}".`, parent);
        if (kind !== "physical") throw no("parent_not_variable", "A digital product cannot have variations.", parent);
        const columns = given({ price: amount(row, "price", "price_invalid", "Price"), cost: amount(row, "cost", "cost_invalid", "Cost"), barcode: text(row, "barcode", 100), active: activeOf(row) });
        const balance = pieces(row);
        once(sku);
        const coords: Record<string, string> = {};
        for (const [axis, f] of axes) {
          const typed = listOf(cell(row, axis), options.list);
          if (typed.length > 1) throw no("variant_needs_one_option", `A variation has one ${axis}, not a list.`, cell(row, axis));
          if (typed.length) coords[axis] = choice(f, typed[0]);
        }
        if (!Object.keys(coords).length) throw no("variant_axis_required", "A variation needs at least one choice.", undefined, answers(axes.keys()));
        const signature = signatureOf(coords);
        const old = above ? variants.get(above.id)?.get(signature) : undefined;
        const holder = codes.get(key);
        if (sku && holder && holder.owner_id !== old?.id) throw no("sku_taken", "Another product already has this code.", sku);
        const exists = Boolean(old && !old.deleted);
        const at = exists ? undefined : place(row);
        if (key) seen.add(key);
        const shown = name || `${parent} · ${Object.values(coords).join(" / ")}`;
        waiting.push({ parent: parent.toLowerCase(), typed: parent, name: shown, cell: { row: number, id: old?.id ?? randomUUID(), product: above?.id ?? "", coords, signature, sku, position: 0, exists, revives: old?.deleted ? old.id : null, columns, place: at, balance, minStock: roughly(row, "minStock", 0, 1e6), values: valuesOf(row, "product_variant") } });
        return { row: number, action: exists ? "update" : "create", sku, name: shown };
      }

      if (!name) throw no("name_required", "A name is required.");
      const price = amount(row, "price", "price_invalid", "Price", true);
      const cost = amount(row, "cost", "cost_invalid", "Cost");
      const balance = pieces(row);
      once(sku);
      if (codes.get(key)?.owner_type === "variant") throw no("sku_taken", "Another product already has this code.", sku);
      const old = productAt(key);
      const id = old?.id ?? randomUUID();
      const kind = old?.kind ?? kindIn(row);
      const filed = { category: category(row), tags: tagged(row), offers: offered(row, id) };
      const at = old || kind !== "physical" ? undefined : place(row);
      // On a product that differs by colour, the column of colours is a list of its variations and not its own colour.
      const chosen = kind !== "physical" ? [] : [...axes].flatMap(([fieldKey, f]) => { const values = [...new Set(listOf(cell(row, fieldKey), options.list).map((v) => choice(f, v)))]; return values.length ? [{ fieldKey, values }] : []; });
      const size = chosen.reduce((n, a) => n * a.values.length, 1);
      if (size > LIMITS.variants) throw no("variant_limit_exceeded", `This would make ${size} variations. The most is ${LIMITS.variants}.`, String(size), String(LIMITS.variants));
      const minStock = roughly(row, "minStock", 0, 1e6);
      const delivery = oneOf(cell(row, "delivery"), VALUES.delivery);
      if (key) seen.add(key);
      items.push({
        row: number, id, name, kind, creating: !old, deleted: Boolean(old?.deleted_at), sku, retyped: false, place: at, balance: old ? 0 : balance, minStock, axes: chosen, values: valuesOf(row, entityOf(kind)), ...filed,
        columns: given({
          name, description: text(row, "description", 5000), active: activeOf(row), price, cost, tax_rate: rate(row), image_url: text(row, "imageUrl", 2048),
          ...(kind === "physical" ? { barcode: text(row, "barcode", 100), uom: oneOf(cell(row, "uom"), VALUES.uom, ALIASES.uom) ?? text(row, "uom", 20), low_stock_at: minStock }
            : { dtype: oneOf(cell(row, "dtype"), VALUES.dtype, ALIASES.dtype), delivery, delivery_value: delivery === "sending_code" ? "AUTO-CODE" : text(row, "deliveryValue", 2048) }),
        }),
      });
      return { row: number, action: old ? "update" : "create", sku, name, ...(old?.deleted_at ? { deleted: true } : {}) };
    });
  });

  /* ── Codes and variations, now that it is known which products go in ── */
  const reserved = new Set([...codes.keys(), ...rows.map((r) => keyOf(r, "sku"))]);
  const free = (propose: (n: number) => string): string => { for (let n = 1; ; n++) { const sku = propose(n); if (!reserved.has(sku.toLowerCase())) { reserved.add(sku.toLowerCase()); return sku; } } };
  const tops = new Map<string, number>([["GEN", 0], ["DGT", 0]]);
  for (const k of codes.keys()) { const m = /^(gen|dgt)-(\d{1,15})$/.exec(k); if (m) tops.set(m[1].toUpperCase(), Math.max(tops.get(m[1].toUpperCase())!, Number(m[2]))); }
  for (const item of items) if (!item.sku) {
    const prefix = item.kind === "digital" ? "DGT" : "GEN";
    item.sku = free(() => { tops.set(prefix, tops.get(prefix)! + 1); return `${prefix}-${String(tops.get(prefix)).padStart(4, "0")}`; });
  }
  const bySku = new Map(items.map((i) => [i.sku.toLowerCase(), i]));
  const fail = (row: number, error: RowError): void => { const at = plan.findIndex((p) => p.row === row); plan[at] = { row, action: "error", sku: plan[at].sku, name: plan[at].name, code: error.code, message: error.message, ...given({ value: error.value, detail: error.detail, why: error.why }) }; };
  const filled = new Map<string, Set<string>>();
  const of = (product: string): Set<string> => { if (!filled.has(product)) filled.set(product, new Set([...(variants.get(product) ?? [])].filter(([, v]) => !v.deleted).map(([s]) => s))); return filled.get(product)!; };
  const next = (product: string): number => { positions.set(product, (positions.get(product) ?? 0) + 1); return positions.get(product)!; };
  const cells: Cell[] = [];
  const written = new Set<string>();
  for (const { cell: c, parent, typed } of waiting) {
    const above = bySku.get(parent);
    const product = c.product || above?.id;
    // The row of the product itself was refused.
    if (!product || above?.deleted) { fail(c.row, no("parent_unknown", `The product "${typed}" is not imported either.`, typed)); continue; }
    if (written.has(`${product}|${c.signature}`)) { fail(c.row, no("sku_duplicate_in_file", "This variation appears more than once in the file.", Object.values(c.coords).join(" / "), undefined, "variation")); continue; }
    const have = of(product);
    if (!c.exists && have.size >= LIMITS.variants) { fail(c.row, no("variant_limit_exceeded", `Up to ${LIMITS.variants} variations for one product.`, typed, String(LIMITS.variants))); continue; }
    have.add(c.signature);
    written.add(`${product}|${c.signature}`);
    const code = above?.sku ?? known.get(product)!.sku;
    cells.push({ ...c, product, position: c.exists ? 0 : next(product), sku: c.sku || (variants.get(product)?.get(c.signature)?.sku ?? free((n) => (n === 1 ? stemOf(code, c.coords) : `${stemOf(code, c.coords)}-${n}`))) });
  }
  // Last, and it only adds: a colour with a row of its own keeps what that row says.
  for (const item of [...items]) {
    if (!item.axes.length || item.deleted) continue;
    const have = of(item.id);
    const wanted = item.axes.reduce<Record<string, string>[]>((all, a) => all.flatMap((c) => a.values.map((v) => ({ ...c, [a.fieldKey]: v }))), [{}]).map((coords) => ({ coords, signature: signatureOf(coords) })).filter((c) => !have.has(c.signature));
    if (have.size + wanted.length > LIMITS.variants) {
      fail(item.row, no("variant_limit_exceeded", `This would make ${have.size + wanted.length} variations. The most is ${LIMITS.variants}.`, String(have.size + wanted.length), String(LIMITS.variants)));
      items.splice(items.indexOf(item), 1);
      // Variations of a product that is not made have nothing to belong to.
      if (item.creating) for (const c of cells.filter((x) => x.product === item.id)) { cells.splice(cells.indexOf(c), 1); fail(c.row, no("parent_unknown", `The product "${item.sku}" is not imported either.`, item.sku)); }
      continue;
    }
    for (const { coords, signature } of wanted) {
      const old = variants.get(item.id)?.get(signature);
      have.add(signature);
      cells.push({ row: item.row, id: old?.id ?? randomUUID(), product: item.id, coords, signature, sku: old?.sku ?? free((n) => (n === 1 ? stemOf(item.sku, coords) : `${stemOf(item.sku, coords)}-${n}`)), position: next(item.id), exists: false, revives: old?.id ?? null, columns: {}, balance: 0, values: [] });
    }
  }
  return result(cells);
}
