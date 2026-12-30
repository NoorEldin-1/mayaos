import type { catalog_fields, product_variants, products } from "@prisma/client";
import { cut, literal } from "../../common/http";
import { hostOf, offersOn } from "../catalog/additions";
import type { Tx } from "../catalog/core";
import { availableAxes } from "../catalog/matrix";
import { capOf, optionsOf } from "../catalog/present";
import { type Profile, profileOf } from "../catalog/profile";
import { type Name, nameOf } from "../catalog/taxonomy";
import { priced, totalsOf } from "../orders/plan";
import { listOf, said, valuesOf } from "./outcome";

export const MAX_LINES = 10;
/** A customer who names nine extras for one thing is talking, not ordering. */
export const MAX_EXTRAS = 8;
const MAX_QTY = 999;
const SEARCH = 8;
const SHOWN = 5;

export interface Candidate { name: string; price: number; sku: string | null }
/** An add-on of a line. The customer named it; what it costs there is known only to the catalog. */
export interface Extra {
  key: string; ask: string; name: string; qty: number;
  status: "ok" | "unavailable" | "ambiguous" | "needs_text" | "text_optional";
  additionId?: string; unitPrice?: number; scales?: boolean;
  text?: string | null; prompt?: Name | null; declined?: boolean;
  candidates?: Candidate[]; offered?: Candidate[];
}
/** One thing the customer wants, as far as it is clear which one. */
export interface Line {
  key: string; ask: string; name: string; qty: number;
  status: "ok" | "short" | "ambiguous" | "needs_options" | "unavailable";
  refType?: "product" | "variant" | "service"; refId?: string; productId?: string; kind?: "physical" | "digital" | "service"; unitPrice?: number;
  options?: Record<string, string>; missing?: string[]; candidates?: Candidate[]; available?: number; extras?: Extra[];
}
export interface Shortage { key: string; name: string; available: number; qty: number }
type Asked = Record<string, unknown>;

const fold = (text: string): string => text.trim().toLowerCase();
const amount = (value: unknown): number => { const n = Math.round(Number(value ?? 1)); return Number.isFinite(n) ? n : 1; };
export const resolved = (line: Line): boolean => line.status === "ok" || line.status === "short";
export const readyExtras = (line: Line): Extra[] => (line.extras ?? []).filter((e) => e.status === "ok");
export const unitsOf = (extra: Extra, qty: number): number => (extra.scales === false ? extra.qty : extra.qty * qty);
export const promptOf = (extra: Extra, arabic = false): string => (arabic ? extra.prompt?.ar || extra.prompt?.en : extra.prompt?.en || extra.prompt?.ar) ?? "";

/** What the customer pays, added up line by line the way the order will do it. */
export function bill(lines: Line[], rate: number): { tax: number; total: number } {
  const goods = lines.filter((l) => l.status === "ok").flatMap((l) => [{ qty: l.qty, unit_price: l.unitPrice ?? 0, discount: 0 }, ...readyExtras(l).map((e) => ({ qty: unitsOf(e, l.qty), unit_price: e.unitPrice ?? 0, discount: 0 }))]);
  const { tax, total } = totalsOf(goods.map((g) => priced(g, rate)));
  return { tax, total };
}

/** The catalog as a customer asks for it: by name, in their words. The model names things; which one it is and what it costs is decided here. */
export class Shelf {
  private constructor(private readonly tx: Tx, private readonly org: string, private readonly profile: Profile, private readonly axes: Map<string, catalog_fields>) {}

  static async open(tx: Tx, org: string): Promise<Shelf> {
    return new Shelf(tx, org, await profileOf(tx, org), await availableAxes(tx, org));
  }

  private live = () => ({ organization_id: this.org, active: true, deleted_at: null });

  /** Null when we do not sell it. Never a guess between things that look alike. */
  async find(name: string, asked: Asked = {}): Promise<Line | null> {
    const ask = fold(name);
    const goods = { ...this.live(), kind: { not: "service" } };
    if (this.profile.sellsProducts) {
      for (const code of new Set([said(asked.sku), name.trim()].filter(Boolean))) {
        const sku = { equals: literal(code), mode: "insensitive" as const };
        const product = await this.tx.products.findFirst({ where: { ...goods, sku } });
        if (product) return this.product(product, asked, ask);
        const variant = await this.tx.product_variants.findFirst({ where: { ...this.live(), sku } });
        const parent = variant && (await this.tx.products.findFirst({ where: { ...goods, id: variant.product_id } }));
        if (parent) return this.variant(parent, variant, ask);
      }
    }
    const kinds = [...(this.profile.sellsProducts ? ["physical", "digital"] : []), ...(this.profile.sellsServices ? ["service"] : [])];
    const named = (how: "equals" | "contains") => this.tx.products.findMany({ where: { ...this.live(), kind: { in: kinds }, name: { [how]: literal(name.trim()), mode: "insensitive" } }, orderBy: [{ name: "asc" }, { id: "asc" }], take: SEARCH });
    const exact = await named("equals");
    const pool = exact.length ? exact : await named("contains");
    if (!pool.length) return null;
    if (pool.length === 1) return this.product(pool[0], asked, ask);
    // Two products may even share one name: the price tells them apart for the customer, the code for us.
    return { key: `q:${ask}`, ask, name: name.trim(), qty: 1, status: "ambiguous", candidates: pool.slice(0, SHOWN).map((p) => ({ name: p.name, price: Number(p.price), sku: p.sku })) };
  }

  private async product(p: products, asked: Asked, ask: string): Promise<Line> {
    const about = { ask, name: p.name, qty: 1, refId: p.id, productId: p.id };
    if (p.kind === "service") return { ...about, key: `service:${p.id}`, status: "ok", refType: "service", kind: "service", unitPrice: Number(p.price) };
    const line = { ...about, key: `product:${p.id}`, refType: "product" as const, kind: p.kind === "digital" ? ("digital" as const) : ("physical" as const) };
    if (!p.has_variants) return { ...line, status: "ok", unitPrice: Number(p.price) };
    const options = this.coordinates(p, asked.options);
    const variants = await this.tx.product_variants.findMany({ where: { ...this.live(), product_id: p.id }, orderBy: { position: "asc" } });
    const fits = Object.keys(options).length ? variants.filter((v) => Object.entries(options).every(([k, value]) => optionsOf(v.axis_signature)[k] === value)) : [];
    const only = variants.length === 1 ? variants[0] : fits.length === 1 ? fits[0] : null;
    if (only) return this.variant(p, only, ask);
    const keys = axesIn(p).map((a) => a.fieldKey);
    const open = keys.filter((k) => !(k in options));
    // All was said and there is no such one: every choice is asked for again.
    return { ...line, status: "needs_options", options, missing: (!open.length && !fits.length ? keys : open).map((k) => this.axisName(k)) };
  }

  private variant(p: products, v: product_variants, ask: string): Line {
    return { key: `variant:${v.id}`, ask, status: "ok", refType: "variant", refId: v.id, productId: p.id, name: p.name, qty: 1, options: optionsOf(v.axis_signature), unitPrice: Number(v.price ?? p.price), kind: "physical" };
  }

  /** {"Colour":"Black"} or "black / 256GB": the customer uses a label in either language, the catalog keeps a value. */
  private coordinates(p: products, options: unknown): Record<string, string> {
    const axes = axesIn(p).map(({ fieldKey, values }) => {
      const field = this.axes.get(fieldKey);
      const names = [fieldKey, ...Object.values(nameOf(field?.label))].map(fold);
      return { key: fieldKey, names, values: new Map(values.flatMap((v) => [v, ...Object.values(this.labels(fieldKey, v))].filter(Boolean).map((word) => [fold(word), v] as const))) };
    });
    const out: Record<string, string> = {};
    const anywhere = (word: string) => {
      const axis = axes.find((a) => !(a.key in out) && a.values.has(word));
      if (axis) out[axis.key] = axis.values.get(word)!;
    };
    if (typeof options === "string") options.split(/[/,;،؛|]+/u).map(fold).filter(Boolean).forEach(anywhere);
    else {
      for (const [name, value] of Object.entries(valuesOf(options))) {
        const word = fold(said(value));
        const axis = axes.find((a) => a.names.includes(fold(name)) && a.values.has(word));
        if (axis) out[axis.key] = axis.values.get(word)!;
        else if (word) anywhere(word);
      }
    }
    return out;
  }

  private labels(key: string, value: string): Name {
    const options = (this.axes.get(key)?.options ?? []) as unknown as { value: string; label?: Name }[];
    return nameOf(options.find((o) => String(o.value) === value)?.label);
  }

  private axisName = (key: string): string => nameOf(this.axes.get(key)?.label).en || nameOf(this.axes.get(key)?.label).ar || key;

  /** "Oak Desk — Walnut / Medium": which one it is, in words the customer can check. */
  nameOf(line: Line, arabic = false): string {
    const chosen = Object.entries(line.options ?? {}).map(([k, v]) => { const { en, ar } = this.labels(k, v); return (arabic ? ar || en : en || ar) || v; });
    return chosen.length ? `${line.name} — ${chosen.join(" / ")}` : line.name;
  }

  /* ── Add-ons ────────────────────────────────────────────────────────── */

  /** Looked for only among what is offered with this very product, because its price belongs to the two of them together. */
  private async extra(name: string, asked: Asked, line: Line): Promise<Extra | null> {
    const host = await hostOf(this.tx, this.org, line.refType ?? "product", line.refId);
    if (!host) return null;
    const offers = await offersOn(this.tx, this.org, host);
    const ask = fold(name);
    const text = said(asked.text);
    const price = ({ pair, addition }: (typeof offers)[number]) => Number(pair.price ?? addition.default_price);
    const shown = (list: typeof offers): Candidate[] => list.map((o) => ({ name: o.addition.name, price: price(o), sku: null }));
    const about = { ask, name: name.trim(), qty: Math.min(MAX_QTY, Math.max(1, amount(asked.qty))) };
    const exact = offers.filter((o) => fold(o.addition.name) === ask);
    const pool = exact.length ? exact : offers.filter((o) => o.addition.name.toLowerCase().includes(ask));
    if (!pool.length) return { ...about, key: `add-x:${ask}`, status: "unavailable", text: text || null, offered: shown(offers) };
    if (pool.length > 1) return { ...about, key: `add-q:${ask}`, status: "ambiguous", candidates: shown(pool).slice(0, SHOWN) };
    const [{ pair, addition: a }] = pool;
    const wants = a.capture === "text" && !text;
    const declined = wants && a.capture_optional && asked.skipText === true;
    return {
      ...about, key: `addition:${a.id}`, status: !wants || declined ? "ok" : a.capture_optional ? "text_optional" : "needs_text", additionId: a.id, name: a.name, qty: Math.min(about.qty, capOf(a, pair)), unitPrice: price(pool[0]),
      scales: a.scales_with_parent, text: text ? cut(text, Math.max(1, a.capture_max)) : null, prompt: a.capture_label ? nameOf(a.capture_label) : null, declined,
    };
  }

  private async mergeExtras(line: Line, asked: Asked[]): Promise<Line> {
    let extras = line.extras ?? [];
    for (const one of asked) {
      const name = said(one.name);
      if (!name) continue;
      // What is no longer offered must still come off.
      if (amount(one.qty) <= 0) {
        extras = extras.filter((e) => e.ask !== fold(name) && fold(e.name) !== fold(name));
        continue;
      }
      const next = await this.extra(name, one, line);
      if (!next) continue;
      const same = (e: Extra) => e.key === next.key || e.ask === next.ask;
      const at = extras.findIndex(same);
      if (at < 0) extras = extras.length < MAX_EXTRAS ? [...extras, next] : extras;
      else extras = extras.flatMap((e, i) => (i === at ? [answered(next, e)] : same(e) ? [] : [e]));
    }
    return { ...line, extras };
  }

  /* ── The lines of a draft ───────────────────────────────────────────── */

  /** The customer says the total they want of each thing: 0 takes it off, and saying it again replaces it. */
  async merge(lines: Line[], asked: Asked): Promise<Line[]> {
    const name = said(asked.name) || said(asked.sku);
    if (!name) return lines;
    const qty = Math.min(MAX_QTY, amount(asked.qty));
    const found = await this.find(name, asked);
    if (qty <= 0) return lines.filter((l) => !(found && replaces(l, found, name)) && l.ask !== fold(name) && fold(l.name) !== fold(name));
    // Kept as a question, never dropped in silence: else the AI says "added" and the bill does not have it.
    let line: Line = { ...(found ?? { key: `x:${fold(name)}`, ask: fold(name), name, status: "unavailable" as const }), qty };
    line.extras = lines.find((l) => replaces(l, line, name))?.extras ?? [];
    if (Array.isArray(asked.additions) && resolvedOrOpen(line)) line = await this.mergeExtras(line, listOf(asked.additions));
    const at = lines.findIndex((l) => replaces(l, line, name));
    if (at < 0) return lines.length < MAX_LINES ? [...lines, line] : lines;
    return lines.flatMap((l, i) => (i === at ? [line] : replaces(l, line, name) ? [] : [l]));
  }

  /** Every line read again: the price they agree to is the price they pay, and what is gone cannot be sold. */
  async refresh(lines: Line[]): Promise<{ lines: Line[]; gone: string[]; repriced: string[] }> {
    const out: Line[] = [];
    const [gone, repriced]: [string[], string[]] = [[], []];
    for (const line of lines) {
      if (!resolved(line)) {
        // Perhaps only one of them is left by now, or none.
        const again = await this.find(line.name, { options: line.options });
        if (again) out.push(await this.refreshExtras({ ...again, ask: line.ask, qty: line.qty, extras: line.extras }, gone, repriced));
        else if (line.status === "unavailable") out.push(line);
        else gone.push(this.nameOf(line));
        continue;
      }
      const price = await this.priceOf(line);
      if (price === null) {
        gone.push(this.nameOf(line));
        continue;
      }
      if (price !== line.unitPrice) repriced.push(this.nameOf(line));
      out.push(await this.refreshExtras({ ...line, available: undefined, status: "ok", unitPrice: price }, gone, repriced));
    }
    return { lines: out, gone, repriced };
  }

  private async refreshExtras(line: Line, gone: string[], repriced: string[]): Promise<Line> {
    const extras: Extra[] = [];
    for (const old of line.extras ?? []) {
      const next = await this.extra(old.name, { qty: old.qty, text: old.text, skipText: old.declined }, line);
      // It was agreed on and is no longer offered: the customer hears that, and it leaves the bill.
      if (!next || (next.status === "unavailable" && old.additionId)) {
        gone.push(old.name);
        continue;
      }
      if (old.status === "ok" && next.unitPrice !== old.unitPrice) repriced.push(next.name);
      extras.push({ ...answered(next, old), ask: old.ask });
    }
    return { ...line, extras };
  }

  private async priceOf(line: Line): Promise<number | null> {
    const p = await this.tx.products.findFirst({ where: { ...this.live(), id: line.productId ?? "" } });
    // It has become something to choose from.
    if (!p || (line.refType === "product" && p.has_variants)) return null;
    if (line.refType !== "variant") return Number(p.price);
    const v = await this.tx.product_variants.findFirst({ where: { ...this.live(), id: line.refId, product_id: p.id } });
    return v && Number(v.price ?? p.price);
  }

  /** What there is none of leaves the order, and what there is too little of is for the customer to decide. */
  async stocked(lines: Line[]): Promise<{ lines: Line[]; dropped: string[]; short: Shortage[] }> {
    const out: Line[] = [];
    const dropped: string[] = [];
    const short: Shortage[] = [];
    for (const line of lines) {
      const available = resolved(line) ? await this.available(line) : null;
      if (available === null || available >= line.qty) out.push(line);
      else if (available <= 0) dropped.push(this.nameOf(line));
      else {
        out.push({ ...line, status: "short", available });
        short.push({ key: line.key, name: this.nameOf(line), available, qty: line.qty });
      }
    }
    return { lines: out, dropped, short };
  }

  /** Pieces nobody else was promised. Null when it never runs out. */
  private async available(line: Line): Promise<number | null> {
    if (line.kind === "physical") {
      const row = await this.tx.inventory.findUnique({ where: { product_id_variant_id: { product_id: line.productId!, variant_id: line.refType === "variant" ? line.refId! : "" } } });
      return Math.max(0, (row?.quantity ?? 0) - (row?.reserved_quantity ?? 0));
    }
    if (line.kind !== "digital") return null;
    const p = await this.tx.products.findFirst({ where: { id: line.productId, organization_id: this.org } });
    return p?.limit_mode === "limited" ? Math.max(0, (p.limit_qty ?? 0) - p.sold) : null;
  }
}

/** An add-on may already be named while it is still open which size the shirt has. */
const resolvedOrOpen = (line: Line): boolean => Boolean(line.refId);
const axesIn = (p: products): { fieldKey: string; values: string[] }[] =>
  listOf(p.variant_axes).map((a) => ({ fieldKey: said(a.fieldKey), values: (Array.isArray(a.values) ? a.values : []).map(String).filter(Boolean) })).filter((a) => a.fieldKey && a.values.length);

/** Whether the new line stands for the old one: the same thing, its variation, or the answer to a question about it. */
function replaces(old: Line, next: Line, name: string): boolean {
  if (old.key === next.key) return true;
  if (old.refType === "product" && next.refType === "variant" && next.productId === old.refId) return true;
  if (old.status === "ambiguous" && next.status === "ok" && old.candidates?.some((c) => c.name === next.name)) return true;
  return !resolved(old) && old.ask === fold(name);
}

/** The words they gave three messages ago, or their "nothing on it", still count when they now say "make it two". */
function answered(next: Extra, old: Extra): Extra {
  if (next.text || (next.status !== "needs_text" && next.status !== "text_optional")) return next;
  if (old.text) return { ...next, text: old.text, status: "ok" };
  return old.declined && next.status === "text_optional" ? { ...next, declined: true, status: "ok" } : next;
}
