import { Injectable, Logger } from "@nestjs/common";
import { type catalog_additions, type catalog_fields, type catalog_product_additions, type inventory, Prisma, type product_variants, type products } from "@prisma/client";
import { Db } from "../../common/db";
import { cut, literal } from "../../common/http";
import { ActionRegistry } from "../actions/registry";
import { availableAxes } from "../catalog/matrix";
import { entityOf, fieldValues } from "../catalog/fields";
import { optionsOf } from "../catalog/present";
import { profileOf } from "../catalog/profile";
import { nameOf } from "../catalog/taxonomy";
import { listOf, said } from "../chat/outcome";
import { amountOf, isArabic } from "../chat/words";
import { settingsOf } from "../support";

/** Up to here the AI gets the whole catalog; above it only what the customer seems to mean. */
const SMALL = 30;
const MATCHES = 10;
const MAX_TERMS = 12;
/** A question about "it" is about something they named a little earlier. */
const HISTORY = 4;
/** A word on more than half of the products says nothing about which one is meant. */
const GENERIC_SHARE = 0.5;
const GENERIC_MIN = 20;
/** What is filed under Cakes is a cake; what goes well with cakes is not. */
const STRENGTH = { name: 1, taxonomy: 0.9, detail: 0.7, description: 0.5 };
const FOCUS_SMALL = 5;
const FOCUS_MATCHED = 3;
/** About a thousand tokens, and this goes along with every message. */
const MAX_BODY = 3500;
const MAX_VARIANTS = 12;
const MAX_ADDITIONS = 6;
const MANUAL = ["discontinued", "quarantine"];

const STOPWORDS = new Set((
  "the and for you your yours our ours how much many what which where when who why does did do is are was were have has had can could would should will price prices cost costs buy sell need want get about with this that these those there here please thanks thank hello still available any some one tell " +
  "هل كم سعر السعر بكم بكام تكلفة التكلفة عندكم عندك لديكم لديك اريد أريد ابغى ابي عايز ممكن شكرا شكراً مرحبا مرحباً السلام عليكم صباح مساء الخير فيه يوجد متوفر المتوفر هذا هذه ذلك التي الذي انا أنا انت أنت على الى إلى من في عن مع لو سمحت كيف ماذا"
).split(" "));

type Kind = "product" | "service";
enum Depth { Bare, Compact, Detailed }
interface Offer { pair: catalog_product_additions; addition: catalog_additions }
/** Everything one block needs, read once. */
interface Book { currency: string; arabic: boolean; shared: catalog_fields[]; axes: Map<string, catalog_fields>; values: Map<string, Record<string, unknown>>; variants: product_variants[]; stock: inventory[]; offers: Offer[] }

/** The words of a customer that can name something. The Arabic "the" is taken off, because the catalog writes the word without it. */
export function termsOf(text: string): string[] {
  const out = new Set<string>();
  for (const word of text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)) {
    // "15" and "S9" are names of models; other words this short are noise.
    if (word.length < 2 || (word.length < 3 && !/\d/.test(word)) || STOPWORDS.has(word)) continue;
    out.add(word.startsWith("ال") && word.length >= 5 ? word.slice(2) : word);
  }
  return [...out].slice(0, MAX_TERMS);
}
const isShort = (term: string): boolean => term.length < 3;

/**
 * What the business sells, for an AI that talks to its customers: read at this moment, because a price or a stock from
 * yesterday is a wrong answer. Cost, numbers in stock, suppliers and tags never go in, and a field of the workspace
 * only when it was marked as something the assistant may tell.
 */
@Injectable()
export class CatalogGrounding {
  private readonly logger = new Logger("catalog-grounding");

  constructor(private readonly db: Db, private readonly registry: ActionRegistry) {}

  /** Empty when there is nothing to say. Never throws: the customer gets an answer also without it. */
  async block(org: string, message: string, conversationId?: string | null): Promise<string> {
    try {
      return await this.build(org, message, conversationId);
    } catch (e) {
      this.logger.warn((e as Error).message);
      return "";
    }
  }

  private async build(org: string, message: string, conversationId?: string | null): Promise<string> {
    if (!(await this.registry.enabled(org, "products"))) return "";
    const { sellsProducts, sellsServices } = await profileOf(this.db, org);
    const live = { organization_id: org, active: true, deleted_at: null };
    const [goods, services] = await Promise.all([sellsProducts ? this.db.products.count({ where: { ...live, kind: { not: "service" } } }) : 0, sellsServices ? this.db.products.count({ where: { ...live, kind: "service" } }) : 0]);
    if (!goods && !services) return "";

    const earlier = conversationId ? await this.db.messages.findMany({ where: { conversation_id: conversationId, direction: "in", body: { not: null } }, orderBy: [{ created_at: "desc" }, { id: "desc" }], take: HISTORY, select: { body: true } }) : [];
    const text = [message, ...earlier.map((m) => m.body)].join(" ");
    const terms = termsOf(text);
    const read = async (rows: products[]) => this.read(org, rows, isArabic(text));

    if (goods + services <= SMALL) {
      const rows = await this.db.products.findMany({ where: { ...live, kind: { in: [...(goods ? ["physical", "digital"] : []), ...(services ? ["service"] : [])] } }, orderBy: { name: "asc" } });
      const all = inOrder(rows);
      const book = await read(all);
      return this.render(all, book, true, focus(terms, all, book), []);
    }
    const generic = new Set<string>();
    if (terms.length) {
      const first = goods ? await this.rank(org, "product", goods, terms, generic, MATCHES) : [];
      const second = services ? await this.rank(org, "service", services, terms, generic, Math.max(2, MATCHES - first.length)) : [];
      const ids = [...first, ...second];
      if (ids.length) {
        const rows = await this.db.products.findMany({ where: { ...live, id: { in: ids } } });
        const found = ids.flatMap((id) => rows.find((r) => r.id === id) ?? []);
        return this.render(found, await read(found), false, found.length <= FOCUS_MATCHED ? new Set(ids) : new Set(), [...generic]);
      }
    }
    return this.overview(org, goods, services, [...generic]);
  }

  /* ── Which ones are meant ───────────────────────────────────────────── */

  /**
   * First by how many of their words something carries, then by how telling the words are. Every place a word is found
   * in counts by itself, so that a word in all descriptions still finds the one product that has it in its name.
   */
  private async rank(org: string, kind: Kind, active: number, terms: string[], generic: Set<string>, limit: number): Promise<string[]> {
    const most = Math.max(GENERIC_MIN, Math.ceil(active * GENERIC_SHARE));
    const like = (word: string) => `%${literal(word)}%`;
    const inKind = kind === "service" ? Prisma.sql`p.kind = 'service'` : Prisma.sql`p.kind <> 'service'`;
    // As a part of a longer word a short one is in every code and every price.
    const inName = (t: string) => (isShort(t) ? Prisma.sql`p.name ILIKE ${like(t)}` : Prisma.sql`(p.name ILIKE ${like(t)} OR COALESCE(p.sku, '') ILIKE ${like(t)})`);
    const inText = (t: string) => (isShort(t) ? Prisma.sql`FALSE` : Prisma.sql`COALESCE(p.description, '') ILIKE ${like(t)}`);
    const long = terms.filter((t) => !isShort(t));
    const [filed, tagged, detailed] = await Promise.all([this.filed(org, long), this.tagged(org, long), this.detailed(org, kind, long)]);
    const elsewhere = [...new Set([...tagged.values(), ...detailed.values()].flatMap((ids) => [...ids]))];
    const rows = await this.db.$queryRaw<{ id: string; name: string; category_id: string | null; hits: number[] }[]>`
      SELECT p.id, p.name, p.category_id, ARRAY[${Prisma.join(terms.map((t) => Prisma.sql`CASE WHEN ${inName(t)} THEN 2 WHEN ${inText(t)} THEN 1 ELSE 0 END`))}]::int[] AS hits FROM products p
      WHERE p.organization_id = ${org} AND p.active AND p.deleted_at IS NULL AND ${inKind}
        AND (${Prisma.join(terms.flatMap((t) => [inName(t), inText(t)]), " OR ")} OR p.category_id = ANY(${[...new Set([...filed.values()].flatMap((ids) => [...ids]))]}::text[]) OR p.id = ANY(${elsewhere}::text[]))`;

    const score = new Map<string, { words: number; weight: number; named: boolean }>();
    const add = (id: string, strength: number, frequency: number, named: boolean) => {
      const s = score.get(id) ?? { words: 0, weight: 0, named: false };
      score.set(id, { words: s.words + 1, weight: s.weight + strength / Math.max(1, frequency), named: s.named || named });
    };
    let run: string[] = [];
    const runs: string[][] = [];
    for (const [i, term] of terms.entries()) {
      const named = rows.filter((r) => r.hits[i] === 2);
      if (named.length > most) {
        generic.add(term);
        run.push(term);
        continue;
      }
      runs.push(run);
      run = [];
      const anywhere = rows.filter((r) => r.hits[i] > 0);
      const hits = new Map<string, number>();
      const mark = (ids: string[], strength: number) => {
        if (ids.length <= most) for (const id of ids) hits.set(id, Math.max(hits.get(id) ?? 0, strength));
      };
      const sources = [rows.filter((r) => r.category_id && filed.get(term)?.has(r.category_id)), rows.filter((r) => tagged.get(term)?.has(r.id)), rows.filter((r) => detailed.get(term)?.has(r.id))].map((list) => list.map((r) => r.id));
      if (anywhere.length <= most) mark(anywhere.filter((r) => r.hits[i] === 1).map((r) => r.id), STRENGTH.description);
      mark(named.map((r) => r.id), STRENGTH.name);
      mark(sources[0], STRENGTH.taxonomy);
      mark(sources[1], STRENGTH.taxonomy);
      mark(sources[2], STRENGTH.detail);
      const frequency = Math.max(anywhere.length, ...sources.map((ids) => ids.length));
      const names = new Set(named.map((r) => r.id));
      for (const [id, strength] of hits) add(id, strength, frequency, names.has(id));
    }
    // "Chocolate cake" where everything is chocolate or a cake: each word says nothing, the two together are a name.
    for (const words of [...runs, run].filter((r) => r.length > 1)) {
      const phrase = words.join(" ");
      const whole = rows.filter((r) => r.name.toLowerCase().includes(phrase));
      if (whole.length <= most) for (const r of whole) for (const word of words) add(r.id, STRENGTH.name, rows.filter((x) => x.hits[terms.indexOf(word)] > 0).length, true);
    }
    const order = new Map(rows.map((r) => [r.id, r.name]));
    return [...score].sort(([a, x], [b, y]) => y.words - x.words || y.weight - x.weight || Number(y.named) - Number(x.named) || order.get(a)!.localeCompare(order.get(b)!) || (a < b ? -1 : 1)).slice(0, limit).map(([id]) => id);
  }

  /** The categories a word names, with everything below them. */
  private async filed(org: string, terms: string[]): Promise<Map<string, Set<string>>> {
    const all = await this.db.catalog_categories.findMany({ where: { organization_id: org, deleted_at: null }, select: { id: true, parent_id: true, name: true } });
    return new Map(terms.map((term) => {
      const queue = all.filter((c) => Object.values(nameOf(c.name)).some((n) => n.toLowerCase().includes(term))).map((c) => c.id);
      const ids = new Set(queue);
      for (const id of queue) for (const child of all) if (child.parent_id === id && !ids.has(child.id)) { ids.add(child.id); queue.push(child.id); }
      return [term, ids];
    }));
  }

  private async tagged(org: string, terms: string[]): Promise<Map<string, Set<string>>> {
    if (!terms.length) return new Map();
    const tags = await this.db.catalog_tags.findMany({ where: { organization_id: org, deleted_at: null, OR: terms.map((t) => ({ name: { contains: literal(t), mode: "insensitive" as const } })) }, select: { id: true, name: true } });
    const uses = tags.length ? await this.db.catalog_taggables.findMany({ where: { tag_id: { in: tags.map((t) => t.id) } }, select: { tag_id: true, product_id: true } }) : [];
    return new Map(terms.map((term) => {
      const ids = new Set(tags.filter((t) => t.name.toLowerCase().includes(term)).map((t) => t.id));
      return [term, new Set(uses.filter((u) => ids.has(u.tag_id)).map((u) => u.product_id))];
    }));
  }

  /** Only in the fields that may be told: a note for the team must not bring a product up either. A choice is also found by its label. */
  private async detailed(org: string, kind: Kind, terms: string[]): Promise<Map<string, Set<string>>> {
    const fields = (await this.sharedFields(org)).filter((f) => (f.entity_type === "service") === (kind === "service"));
    if (!fields.length || !terms.length) return new Map();
    const words = new Map(terms.map((term) => [term, [term, ...fields.flatMap((f) => choicesOf(f).filter((o) => [o.en, o.ar].some((l) => l.toLowerCase().includes(term))).map((o) => o.value.toLowerCase()))]]));
    const rows = await this.db.catalog_field_values.findMany({
      where: { organization_id: org, field_id: { in: fields.map((f) => f.id) }, is_null: false, OR: [...new Set([...words.values()].flat())].map((w) => ({ value_text: { contains: literal(w), mode: "insensitive" as const } })) }, select: { entity_id: true, value_text: true },
    });
    return new Map(terms.map((term) => [term, new Set(rows.filter((r) => words.get(term)!.some((w) => r.value_text?.toLowerCase().includes(w))).map((r) => r.entity_id))]));
  }

  private sharedFields = (org: string): Promise<catalog_fields[]> =>
    this.db.catalog_fields.findMany({ where: { organization_id: org, entity_type: { in: ["product_physical", "product_digital", "service"] }, tier: "custom", knowledge_indexed: true, deleted_at: null }, orderBy: [{ group_name: "asc" }, { sort_order: "asc" }, { id: "asc" }] });

  /* ── How they are told ──────────────────────────────────────────────── */

  private async read(org: string, rows: products[], arabic: boolean): Promise<Book> {
    const ids = rows.map((r) => r.id);
    const [{ currency }, shared, axes, values, variants, stock, pairs] = await Promise.all([
      settingsOf(this.db, org), this.sharedFields(org), availableAxes(this.db, org), fieldValues(this.db, org, ids),
      this.db.product_variants.findMany({ where: { product_id: { in: ids }, active: true, deleted_at: null }, orderBy: [{ position: "asc" }, { id: "asc" }] }), this.db.inventory.findMany({ where: { product_id: { in: ids } } }),
      this.db.catalog_product_additions.findMany({ where: { product_id: { in: ids } }, orderBy: [{ sort_order: "asc" }, { created_at: "asc" }] }),
    ]);
    const additions = new Map((await this.db.catalog_additions.findMany({ where: { id: { in: pairs.map((p) => p.addition_id) }, active: true, deleted_at: null } })).map((a) => [a.id, a]));
    return { currency, arabic, shared, axes, values, variants, stock, offers: pairs.flatMap((pair) => (additions.has(pair.addition_id) ? [{ pair, addition: additions.get(pair.addition_id)! }] : [])) };
  }

  /** Details give way before products do: names, prices and what is available come first. */
  private render(rows: products[], book: Book, complete: boolean, focused: Set<string>, generic: string[]): string {
    let lines: string[] = [];
    for (const [near, far] of [[Depth.Detailed, Depth.Compact], [Depth.Detailed, Depth.Bare], [Depth.Compact, Depth.Bare]]) {
      lines = rows.map((p) => line(p, book, focused.has(p.id) ? near : far));
      if (lines.join("\n").length <= MAX_BODY) break;
    }
    const shown: string[] = [];
    let room = MAX_BODY;
    for (const text of lines) {
      if (shown.length && text.length + 1 > room) continue;
      shown.push(text);
      room -= text.length + 1;
    }
    const left = lines.length - shown.length;
    // A list with something left out is not the whole catalog any more.
    return [header(complete && !left, book.currency, generic), ...shown, left ? `(+${left} more items not shown)` : ""].filter(Boolean).join("\n");
  }

  private async overview(org: string, goods: number, services: number, generic: string[]): Promise<string> {
    const [{ currency }, tops] = await Promise.all([settingsOf(this.db, org), this.db.catalog_categories.findMany({ where: { organization_id: org, parent_id: null, deleted_at: null }, orderBy: { sort_order: "asc" }, take: 12 })]);
    const names = tops.map((c) => [...new Set(Object.values(nameOf(c.name)).filter(Boolean))].join(" / ")).filter(Boolean).join(", ");
    const counts = [goods ? `${goods} products` : "", services ? `${services} services` : ""].filter(Boolean).join(" and ");
    const ask = generic.length
      ? `The customer's words (${generic.slice(0, 5).join(", ")}) match MANY items here, so no single one could be picked — ask which product or service they mean`
      : "The item the customer asked about was not found by name — ask which product or service they mean, or offer the categories";
    return `PRODUCT & SERVICE CATALOG — the business sells ${counts}${names ? `, in these categories: ${names}` : ""}. Prices are in ${currency}. ${ask}, and NEVER invent a product, price, option or availability.`;
  }
}

const inOrder = (rows: products[]): products[] => [...rows.filter((r) => r.kind !== "service"), ...rows.filter((r) => r.kind === "service")];
const choicesOf = (f: catalog_fields): { value: string; en: string; ar: string }[] => listOf(f.options).map((o) => ({ value: String(o.value ?? ""), ...nameOf(o.label) })).filter((o) => o.value);
const label = (name: { en: string; ar: string }, arabic: boolean): string => ((arabic ? name.ar || name.en : name.en || name.ar) ?? "").trim();
const choice = (f: catalog_fields | undefined, value: string, arabic: boolean): string => { const o = f && choicesOf(f).find((x) => x.value === value); return (o && label(o, arabic)) || value; };
const titleOf = (f: catalog_fields | undefined, key: string, arabic: boolean): string => (f && label(nameOf(f.label), arabic)) || key.replace(/_/g, " ");
const clean = (text: string | null, max: number): string => { const t = (text ?? "").replace(/\s+/g, " ").trim(); return t.length > max ? `${cut(t, max - 1)}…` : t; };
const sharedOf = (p: products, book: Book) => book.shared.filter((f) => f.entity_type === entityOf(p.kind)).map((f) => ({ f, value: book.values.get(p.id)?.[f.field_key] })).filter(({ value }) => value !== null && value !== undefined && value !== "" && !(Array.isArray(value) && !value.length));

/** The products that carry the most of their words, when that is few enough to be a question about them. */
function focus(terms: string[], rows: products[], book: Book): Set<string> {
  const scores = rows.map((p) => {
    const text = [p.name, p.sku, p.description, ...sharedOf(p, book).map(({ value }) => String(value))].join(" ").toLowerCase();
    return terms.filter((t) => text.includes(t)).length;
  });
  const best = Math.max(...scores);
  const top = rows.filter((_, i) => scores[i] === best).map((p) => p.id);
  return new Set(best > 0 && top.length <= FOCUS_SMALL ? top : []);
}

function header(complete: boolean, currency: string, generic: string[]): string {
  const rules =
    "The known details of each item (options, add-ons, sizes and so on) are listed with it. When the customer asks about a detail or a change that is NOT shown, say you will check — never deny it and never invent it. " +
    '"Add-ons —" under an item can be added to THAT item only, at the price shown there. ' +
    `Prices are in ${currency}. NEVER invent a product, price, option or availability, and never mention internal costs, stock counts, suppliers or warehouses.`;
  if (complete) return `PRODUCT & SERVICE CATALOG — the COMPLETE live catalog of the business. Answer questions about products, prices and availability ONLY from this list: what is not listed is not offered, so say that and suggest the closest one. ${rules}`;
  const note = generic.length ? ` NOTE: the customer's word(s) (${generic.slice(0, 5).join(", ")}) name MANY items and were left out of the search — if they mean one of those, ask which.` : "";
  return `PRODUCT & SERVICE CATALOG — the items MATCHING the customer's question, NOT the full catalog. For an item that is not shown say you will check — do NOT claim it does not exist. ${rules}${note}`;
}

function line(p: products, book: Book, depth: Depth): string {
  const { currency, arabic } = book;
  const deep = depth === Depth.Detailed;
  const variants = p.has_variants ? book.variants.filter((v) => v.product_id === p.id) : [];
  const priceOf = (v: product_variants) => Number(v.price ?? p.price);
  const prices = variants.length ? variants.map(priceOf) : [Number(p.price)];
  const [min, max] = [Math.min(...prices), Math.max(...prices)];
  const price = `${min === max ? amountOf(min) : `${amountOf(min)}–${amountOf(max)}`} ${currency}`;
  const parts = p.kind === "service"
    ? [`• ${clean(p.name, 120)} (service)`, price, p.duration_min ? `${p.duration_min} min` : "", p.service_cat === "offline" ? "in person" : p.service_cat ? "online" : ""]
    : [`• ${clean(p.name, 120)}`, price, available(p, variants, book)];
  if (depth === Depth.Bare) return parts.filter(Boolean).join(" — ");

  const axes = p.kind === "service" ? [] : listOf(p.variant_axes).map((a) => ({ key: said(a.fieldKey), values: (Array.isArray(a.values) ? a.values : []).map(String).filter(Boolean) })).filter((a) => a.key && a.values.length);
  const offers = book.offers.filter((o) => o.pair.product_id === p.id).slice(0, MAX_ADDITIONS);
  parts.push(
    clean(p.description, deep ? 400 : 120), sharedOf(p, book).map(({ f, value }) => `${titleOf(f, f.field_key, arabic)}: ${told(f, value, book, deep ? 240 : 80)}`).join(" · "),
    axes.length ? `Options — ${axes.map((a) => `${titleOf(book.axes.get(a.key), a.key, arabic)}: ${a.values.map((v) => choice(book.axes.get(a.key), v, arabic)).join(" / ")}`).join("; ")}` : "",
    offers.length ? `Add-ons — ${offers.map((o) => offer(o, book)).join(" · ")}` : "",
  );
  const text = parts.filter(Boolean).join(" — ");
  if (!deep || !variants.length) return text;
  const each = variants.slice(0, MAX_VARIANTS).map((v) => {
    const name = Object.entries(optionsOf(v.axis_signature)).map(([k, value]) => choice(book.axes.get(k), value, arabic)).join(" / ") || v.sku;
    const row = book.stock.find((s) => s.variant_id === v.id);
    return `   - ${name} — ${amountOf(priceOf(v))} ${currency}${row && stateOf(row) === "out_of_stock" ? " — out of stock" : ""}`;
  });
  return [text, ...each, variants.length > MAX_VARIANTS ? `   - (+${variants.length - MAX_VARIANTS} more options)` : ""].filter(Boolean).join("\n");
}

/** The plus sign and the word FREE tell the AI that this can be bought, and is not only a property. */
function offer({ pair, addition: a }: Offer, { currency, arabic }: Book): string {
  const price = Number(pair.price ?? a.default_price);
  const ask = a.capture_label ? label(nameOf(a.capture_label), arabic) : "";
  const text = a.capture === "text" ? ` (${a.capture_optional ? "optional text" : "needs text"}${ask ? ` — ask: «${cut(ask, 120)}»` : ""})` : "";
  return `${a.name} ${price ? `+${amountOf(price)} ${currency}` : "FREE"}${text}`;
}

function told(f: catalog_fields, value: unknown, { currency, arabic }: Book, max: number): string {
  if (f.type === "boolean") return value ? "yes" : "no";
  if (f.type === "currency") return `${amountOf(Number(value))} ${currency}`;
  if (f.type === "select" || f.type === "multi_select") return (Array.isArray(value) ? value : [value]).map((v) => choice(f, String(v), arabic)).join(" / ");
  return clean(String(value), max);
}

/** Pieces promised to somebody else are not for sale, whatever the shelf shows. What a person decided about it stands. */
const stateOf = (s: inventory): string => (MANUAL.includes(s.status) ? s.status : s.quantity - s.reserved_quantity > 0 ? "in_stock" : "out_of_stock");

/** In a word, never as a number. */
function available(p: products, variants: product_variants[], book: Book): string {
  if (p.kind === "digital") return "available";
  const keys = variants.length ? variants.map((v) => v.id) : [""];
  const states = book.stock.filter((s) => s.product_id === p.id && keys.includes(s.variant_id)).map(stateOf);
  if (!states.length) return "";
  if (states.includes("in_stock")) return "available";
  if (states.every((s) => s === "discontinued")) return "no longer available";
  return states.includes("out_of_stock") ? "out of stock" : "unavailable";
}
