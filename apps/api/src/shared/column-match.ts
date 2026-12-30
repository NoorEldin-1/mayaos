/**
 * Suggests which column of a file is which field. What this workspace confirmed before comes first, then the name of the column,
 * then what is in it. Nothing is ever applied by itself: a person sees each suggestion with its reason.
 */
import { ALIASES, LABELS, VALUES } from "./file-columns";
import { listOf, numberOf, plain, yesNo } from "./sheet";

/* ── What a name says ─────────────────────────────────────────────────── */

/**
 * Header words of real files. Several fields: the first this file has. "category" alone is left out on purpose, because our own
 * file of services has a column of that name that says online or offline.
 */
const WORDS: Record<string, string | readonly string[]> = {
  "product name": "name", "item name": "name", "service name": "name", "customer name": "name", "contact name": "name", "full name": "name", "lead name": "name", contact: "name", item: "name", title: "name",
  "product code": "sku", "item code": "sku", code: "sku", reference: "sku", ref: "sku", "unit price": "price", "selling price": "price", "retail price": "price", "unit cost": "cost", "cost price": "cost", cogs: "cost",
  quantity: "balance", qty: "balance", stock: "balance", "on hand": "balance", "reorder point": "minStock", minimum: "minStock", min: "minStock", ean: "barcode", upc: "barcode", unit: "uom", notes: ["notes", "description"], comments: ["notes", "description"], desc: "description", details: "description",
  vat: "taxRate", tax: "taxRate", "vat tax rate": "taxRate", duration: "durationMin", "duration minutes": "durationMin", minutes: "durationMin", attendees: "maxAttendees", seats: "maxAttendees", capacity: "maxAttendees", "work type": "taskType", "meeting platform": "platform", availability: "availableTime",
  warehouse: "warehouseCode", "warehouse name": "warehouseCode", store: "warehouseCode", shelf: "bin", "bin location": "bin", color: "colour", colour: "color", licence: "license", license: "licence", catalogue: "catalog", catalog: "catalogue",
  type: ["kind", "type"], "product type": ["kind", "type"], "parent sku": "variantOf", parent: "variantOf", image: "imageUrl", photo: "imageUrl", "image link": "imageUrl", "add ons": "additions", addons: "additions", extras: "additions", modifiers: "additions",
  organization: "company", organisation: "company", "company name": "company", business: "company", mail: "email", "email address": "email", mobile: "phone", telephone: "phone", tel: "phone", whatsapp: "phone", "phone number": "phone", "mobile number": "phone",
  sector: "industry", "lead source": "source", channel: "source", "lead score": "score", rating: "score", amount: "value", "deal amount": "value", budget: "value", "deal value": "value", "expected value": "value", "pipeline stage": "stage",
  "اسم المنتج": "name", "اسم الصنف": "name", "اسم الخدمة": "name", "اسم البند": "name", "اسم العميل": "name", "الاسم بالكامل": "name", "الاسم الكامل": "name", العميل: "name", الاسم: "name", اسم: "name", المنتج: "name", الصنف: "name", الخدمة: "name", البند: "name",
  "رمز المنتج": "sku", "رمز الصنف": "sku", "كود المنتج": "sku", "كود الصنف": "sku", "رقم الصنف": "sku", "رقم المنتج": "sku", الرمز: "sku", رمز: "sku", الكود: "sku", كود: "sku", المرجع: "sku",
  السعر: "price", سعر: "price", "سعر البيع": "price", "سعر الوحدة": "price", "سعر التجزئة": "price", التكلفة: "cost", تكلفة: "cost", "سعر التكلفة": "cost", "سعر الشراء": "cost", "تكلفة الوحدة": "cost",
  الكمية: "balance", كمية: "balance", المخزون: "balance", الرصيد: "balance", "الكمية المتاحة": "balance", المتوفر: "balance", "الحد الأدنى": "minStock", "الحد الأدنى للمخزون": "minStock", "حد إعادة الطلب": "minStock", "حد الطلب": "minStock", "تنبيه المخزون": "minStock",
  الباركود: "barcode", باركود: "barcode", "الرمز الشريطي": "barcode", الوحدة: "uom", وحدة: "uom", "وحدة القياس": "uom", "وحدة البيع": "uom", الوصف: "description", وصف: "description", ملاحظات: ["notes", "description"], التفاصيل: "description", تفاصيل: "description",
  الحالة: "status", حالة: "status", الضريبة: "taxRate", ضريبة: "taxRate", "نسبة الضريبة": "taxRate", "ضريبة القيمة المضافة": "taxRate", "القيمة المضافة": "taxRate", الفئة: "categoryPath", فئة: "categoryPath", التصنيف: "categoryPath", تصنيف: "categoryPath", القسم: "categoryPath",
  الوسوم: "tags", وسوم: "tags", الوسم: "tags", العلامات: "tags", "كلمات مفتاحية": "tags", "الكلمات المفتاحية": "tags", النوع: ["kind", "type"], نوع: ["kind", "type"], "نوع المنتج": ["kind", "type"],
  المستودع: "warehouseCode", مستودع: "warehouseCode", "رمز المستودع": "warehouseCode", "كود المستودع": "warehouseCode", المخزن: "warehouseCode", الفرع: ["warehouseCode", "location"], الصندوق: "bin", صندوق: "bin", الرف: "bin", رف: "bin", "موقع التخزين": "bin", "الموقع في المستودع": "bin",
  "النوع الرقمي": "dtype", "طريقة التسليم": "delivery", التسليم: "delivery", "رابط التسليم": "deliveryValue", "رابط التحميل": "deliveryValue", الرابط: "deliveryValue", الصورة: "imageUrl", صورة: "imageUrl", إضافات: "additions",
  "تنويعة من": "variantOf", "شكل من": "variantOf", "المنتج الأصلي": "variantOf", "رمز المنتج الأصلي": "variantOf", "كود المنتج الأصلي": "variantOf", الأصل: "variantOf",
  المدة: "durationMin", مدة: "durationMin", الدقائق: "durationMin", "المدة بالدقائق": "durationMin", الحضور: "maxAttendees", "عدد الحضور": "maxAttendees", السعة: "maxAttendees", المقاعد: "maxAttendees", المنصة: "platform", منصة: "platform", "نوع المهمة": "taskType",
  الموقع: "location", موقع: "location", المكان: "location", "أوقات التوفر": "availableTime", "وقت التوفر": "availableTime", التوفر: "availableTime", الدوام: "availableTime", "موقع العميل": "clientLocationRequired", "عند العميل": "clientLocationRequired",
  شركة: "company", "اسم الشركة": "company", المؤسسة: "company", البريد: "email", الإيميل: "email", ايميل: "email", الجوال: "phone", جوال: "phone", الموبايل: "phone", موبايل: "phone", "رقم الهاتف": "phone", "رقم الجوال": "phone", "رقم الموبايل": "phone", هاتف: "phone", واتساب: "phone",
  القطاع: "industry", مجال: "industry", مصدر: "source", القيمة: "value", قيمة: "value", الميزانية: "value", المرحلة: "stage", مرحلة: "stage",
};
const MEANS = new Map(Object.entries(WORDS).map(([word, to]) => [plain(word), typeof to === "string" ? [to] : to]));

/** "Warranty (months)" is also "Warranty". */
const spellings = (label: string): string[] => {
  const head = plain(label.replace(/\s*[([（].*$/u, "").replace(/\s+[—–-]\s.*$/u, ""));
  return [...new Set([plain(label), head === "category" ? "" : head])].filter(Boolean);
};
/** Four letters on both sides, so that "id" and "no" do not mean half of the fields. */
const near = (a: string, b: string): boolean => a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a));

const SURE = 0.9;
const LOOSE = 0.5;
/** Every field a header could mean, and how strongly: its key, a known word, its label, or only a part of one of them. */
export function namesOf(header: string, fields: readonly string[], labels: Record<string, readonly string[]>): Map<string, number> {
  const key = plain(header);
  const found = new Map<string, number>();
  if (!key) return found;
  const direct = fields.find((f) => plain(f) === key);
  if (direct) found.set(direct, 1);
  const word = MEANS.get(key)?.find((f) => fields.includes(f));
  if (word && !found.has(word)) found.set(word, 0.95);
  const called = fields.find((f) => labels[f]?.some((l) => spellings(l).includes(key)));
  if (called && !found.has(called)) found.set(called, SURE);
  for (const f of fields) if (!found.has(f) && (near(key, plain(f)) || labels[f]?.some((l) => spellings(l).some((s) => near(key, s))))) found.set(f, LOOSE);
  return found;
}

/* ── What the cells say ───────────────────────────────────────────────── */

/** What this workspace calls its own things: the surest thing a cell can say. */
export interface Vocabulary { warehouses: string[]; bins: string[]; categories: string[]; tags: string[]; additions: string[]; options: Record<string, string[]> }
export const NO_WORDS: Vocabulary = { warehouses: [], bins: [], categories: [], tags: [], additions: [], options: {} };
export type Kind = "name" | "text" | "money" | "percent" | "integer" | "sku" | "barcode" | "set" | "boolean" | "tags" | "additions" | "path" | "warehouse" | "bin" | "parent" | "url" | "email" | "phone" | "options" | "date";
export type Reason = { code: "memory" | "name" | "loose" } | { code: "looks"; what: string } | { code: "known"; what: string; hits: number; of: number };
export interface Suggestion {
  /** "" is a column this workspace leaves out. */
  field: string;
  source: "memory" | "name" | "values" | "loose";
  sure: boolean;
  reason: Reason;
  /** The name says one thing and the cells another. */
  check: boolean;
  /** What the cells add to a name that already matched. */
  also?: Reason;
}

const KINDS: Record<string, Kind> = {
  name: "name", sku: "sku", barcode: "barcode", price: "money", cost: "money", taxRate: "percent", balance: "integer", minStock: "integer", deliveryValue: "url", imageUrl: "url", categoryPath: "path", tags: "tags", additions: "additions", warehouseCode: "warehouse", bin: "bin", variantOf: "parent",
  durationMin: "integer", maxAttendees: "integer", clientLocationRequired: "boolean", email: "email", phone: "phone", score: "integer", value: "money", ...Object.fromEntries(Object.keys(VALUES).map((k) => [k, "set" as const])),
};
const OWN: Record<string, Kind> = { number: "integer", decimal: "money", currency: "money", boolean: "boolean", date: "date", select: "options", multi_select: "options", url: "url", email: "email" };
/** The kind of value a column of ours holds, or a field of the workspace by its type. */
export const kindOf = (field: string, type?: string): Kind => (type ? OWN[type] : KINDS[field]) ?? "text";

const SETS = Object.fromEntries(Object.entries(VALUES).map(([k, words]) => [k, new Set([...words, ...Object.keys(ALIASES[k as keyof typeof VALUES] ?? {})].map(plain))]));
const MOST: Record<string, number> = { status: 6, kind: 4, uom: 12 };
const READ = 200;

/** GTIN with a right check digit: nothing else looks like it. */
export function isEan(value: string): boolean {
  const text = value.replace(/\s/g, "");
  if (!/^(\d{8}|\d{12,14})$/.test(text)) return false;
  const sum = [...text.slice(0, -1)].reverse().reduce((s, d, i) => s + Number(d) * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === Number(text.at(-1));
}

/** An arrow or a slash is a path. A spaced dash only between titles: "6.7 inch - 256GB" is a description. */
const isPath = (v: string): boolean => /[›/>]/.test(v) || (v.includes(" - ") && v.split(" - ").every((s) => s.trim() && !/\d/.test(s) && s.trim().split(/\s+/).length <= 5));

export function profile(cells: readonly string[], known: Vocabulary = NO_WORDS) {
  const values = cells.slice(0, READ).map((c) => c.trim()).filter(Boolean);
  const share = (test: (v: string) => boolean): number => (values.length ? values.filter(test).length / values.length : 0);
  const set = (words: string[]) => new Set(words.map(plain).filter(Boolean));
  const each = (words: Set<string>) => (v: string) => { const parts = listOf(v); return parts.length > 0 && parts.every((p) => words.has(plain(p))); };
  const numbers = values.map(numberOf).filter((n) => n !== null);
  const [warehouses, bins, categories, tags, additions] = [known.warehouses, known.bins, known.categories, known.tags, known.additions].map(set);
  const distinct = new Set(values.map(plain)).size;
  return {
    sample: values[0] ?? "", filled: values.length, distinct, varied: values.length ? distinct / values.length : 0, length: values.length ? values.reduce((s, v) => s + v.length, 0) / values.length : 0,
    numeric: share((v) => numberOf(v) !== null), whole: share((v) => Number.isInteger(numberOf(v))), fractions: numbers.some((n) => !Number.isInteger(n)),
    letters: share((v) => /\p{L}/u.test(v)), code: share((v) => /^[\p{L}\p{N}][\p{L}\p{N}._/-]{1,39}$/u.test(v)), ean: share(isEan), long: share((v) => /^\d{8,14}$/.test(v.replace(/\s/g, ""))),
    url: share((v) => /^https?:\/\/\S+$/i.test(v)), email: share((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)), phone: share((v) => /^\+?[\d٠-٩][\d٠-٩ ().-]{6,18}$/.test(v)), date: share((v) => /^(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})(\s|T|$)/.test(v)),
    list: share((v) => /[|;،؛\n\t]|,\s/.test(v)), path: share(isPath), boolean: share((v) => yesNo(v) !== null),
    set: (name: string) => share((v) => SETS[name]?.has(plain(v)) ?? false),
    warehouses: share((v) => warehouses.has(plain(v))), bins: share((v) => bins.has(plain(v))), tags: share(each(tags)),
    // "Gift wrap 25 SAR" names the add-on before its price.
    additions: share((v) => listOf(v).every((p) => additions.has(plain(p)) || additions.has(plain(p.replace(/[\d٠-٩.,٫٬]+.*$/, ""))))),
    // The whole cell, or the last level of it.
    categories: share((v) => categories.has(plain(v)) || categories.has(plain(v.split(/[›/>]| - /).filter((s) => s.trim()).at(-1)))),
    options: (field: string) => { const words = set(known.options[field] ?? []); return words.size ? share(each(words)) : 0; },
  };
}
export type Profile = ReturnType<typeof profile>;

interface Fit { score: number; reason?: Reason }
const looks = (score: number, what: string): Fit => ({ score, reason: { code: "looks", what } });

/** How well the cells fit a field. Null: they cannot be that field, whatever the column is called. */
export function fitOf(p: Profile, field: string, kind: Kind, parentLike: () => number): Fit | null {
  if (!p.filled) return { score: 0 };
  const known = (what: string, part: number): Fit => ({ score: 0.9, reason: { code: "known", what, hits: Math.round(part * p.filled), of: p.filled } });
  const onlyNumbers = p.numeric >= 0.95;
  switch (kind) {
    case "money":
    case "percent":
      if (p.numeric < 0.6) return null;
      return !onlyNumbers ? { score: 0.2 } : kind === "percent" ? looks(0.6, "numbers") : looks(p.fractions ? 0.7 : 0.6, "prices");
    case "integer": return p.numeric < 0.6 ? null : p.whole >= 0.95 ? looks(0.6, "whole_numbers") : { score: 0.2 };
    case "sku": return p.code >= 0.9 && p.varied >= 0.9 ? looks(0.5, "codes") : { score: p.letters > 0.8 && p.length > 30 ? 0.05 : 0.2 };
    case "barcode": return p.ean >= 0.9 ? looks(0.9, "barcodes") : p.long >= 0.9 ? looks(0.6, "barcodes") : { score: 0.1 };
    case "set": return p.set(field) >= 0.95 ? looks(0.9, field === "status" || field === "kind" ? field : "choices") : p.distinct > (MOST[field] ?? 8) ? null : { score: 0.1 };
    case "boolean": return p.boolean >= 0.95 ? looks(0.9, "yes_no") : p.distinct > 3 ? null : { score: 0 };
    case "tags": return onlyNumbers ? null : p.tags >= 0.5 ? known("tags", p.tags) : p.list >= 0.5 ? looks(0.6, "list") : { score: 0.2 };
    case "additions": return onlyNumbers ? null : p.additions >= 0.5 ? known("additions", p.additions) : { score: 0.2 };
    case "path":
      if (onlyNumbers) return null;
      if (p.categories >= 0.5) return known("categories", p.categories);
      // Products share a category; nobody shares a description.
      return p.path >= 0.5 ? (p.varied <= 0.6 || p.filled < 3 ? looks(0.6, "paths") : { score: 0.3 }) : { score: 0.2 };
    case "warehouse": return p.warehouses >= 0.8 ? known("warehouses", p.warehouses) : { score: p.distinct <= 5 ? 0.2 : 0.05 };
    case "bin": return p.bins >= 0.8 ? known("bins", p.bins) : { score: 0.2 };
    case "parent": return parentLike() >= 0.8 ? looks(0.7, "codes") : { score: 0.1 };
    case "url": return p.url >= 0.8 ? looks(0.6, "urls") : { score: onlyNumbers ? 0.05 : 0.3 };
    case "email": return p.email >= 0.8 ? looks(0.6, "emails") : { score: 0.1 };
    case "phone": return p.phone >= 0.8 ? looks(0.6, "phones") : p.numeric < 0.1 && p.phone === 0 ? null : { score: 0.1 };
    case "options": { const part = p.options(field); return part >= 0.8 ? known("options", part) : { score: 0.1 }; }
    case "date": return p.date >= 0.9 ? looks(0.6, "dates") : { score: onlyNumbers ? 0.05 : 0.1 };
    case "name": return onlyNumbers ? null : p.letters >= 0.8 && p.varied >= 0.8 ? looks(0.4, "names") : { score: 0.2 };
    default: return p.letters >= 0.5 ? looks(0.3, "text") : { score: 0.1 };
  }
}

/* ── Both together ────────────────────────────────────────────────────── */

export interface MatchInput {
  headers: readonly string[];
  rows: readonly Record<string, string>[];
  /** What the file may be read into, in the order of the list. */
  fields: readonly string[];
  /** The type of each field of the workspace itself. */
  types?: Record<string, string>;
  /** Other names of a field: what the screen calls it. */
  labels?: Record<string, readonly string[]>;
  /** Header as `plain` writes it, and what it was confirmed to be. */
  memory?: Record<string, string>;
  known?: Vocabulary;
}

/**
 * The best pair first, and each column and each field once, so "Cost Center" cannot take the cost away from "Cost" by coming first.
 * Cells alone suggest a field only when they fit it clearly better than the next one: a column of whole numbers can be anything.
 */
export function matchColumns({ headers, rows, fields, types = {}, labels = {}, memory = {}, known = NO_WORDS }: MatchInput): Record<string, Suggestion | null> {
  const names = Object.fromEntries(fields.map((f) => [f, [...(LABELS[f] ?? []), ...(labels[f] ?? [])]]));
  const values = new Map<string, Set<string>>();
  const valuesOf = (h: string) => { if (!values.has(h)) values.set(h, new Set(rows.map((r) => plain(r[h])).filter(Boolean))); return values.get(h)!; };
  const pairs: { header: string; total: number; suggestion: Suggestion }[] = [];
  const out: Record<string, Suggestion | null> = {};
  for (const header of headers) {
    out[header] = null;
    const p = profile(rows.slice(0, READ).map((r) => r[header] ?? ""), known);
    let part: number | null = null;
    // A parent code is also the code of another row.
    const parentLike = (): number => (part ??= Math.max(0, ...headers.filter((h) => h !== header).map((h) => { const own = rows.map((r) => plain(r[header])).filter(Boolean); return own.length ? own.filter((v) => valuesOf(h).has(v)).length / own.length : 0; })));
    const fit = (f: string) => fitOf(p, f, kindOf(f, types[f]), parentLike);

    const kept = Object.hasOwn(memory, plain(header)) ? memory[plain(header)] : undefined;
    if (kept === "") { out[header] = { field: "", source: "memory", sure: true, reason: { code: "memory" }, check: false }; continue; }
    // A field that was deleted since then is guessed again.
    if (kept !== undefined && fields.includes(kept)) {
      const check = fit(kept) === null;
      pairs.push({ header, total: 3, suggestion: { field: kept, source: "memory", sure: !check, reason: { code: "memory" }, check } });
      continue;
    }
    const called = namesOf(header, fields, names);
    const byValue: { field: string; score: number; reason: Reason }[] = [];
    for (const field of fields) {
      const name = called.get(field) ?? 0;
      const v = fit(field);
      if (name >= SURE) pairs.push({ header, total: 2 + name + (v ? 0.1 * v.score : -0.5), suggestion: { field, source: "name", reason: { code: "name" }, sure: v !== null && (!p.filled || v.score >= 0.3), check: v === null, ...(v && v.score >= 0.6 && v.reason ? { also: v.reason } : {}) } });
      else if (name) { if (v && v.score >= 0.3) pairs.push({ header, total: 1 + name + 0.5 * v.score, suggestion: { field, source: "loose", reason: v.reason ?? { code: "loose" }, sure: false, check: false } }); }
      else if (v?.reason && v.score >= 0.6) byValue.push({ field, score: v.score, reason: v.reason });
    }
    const [best, next] = byValue.sort((a, b) => b.score - a.score);
    if (best && (!next || best.score - next.score >= 0.25)) pairs.push({ header, total: best.score, suggestion: { field: best.field, source: "values", reason: best.reason, sure: best.score >= 0.9, check: false } });
  }
  const taken = new Set<string>();
  for (const { header, suggestion } of pairs.sort((a, b) => b.total - a.total)) {
    if (out[header] || taken.has(suggestion.field)) continue;
    out[header] = suggestion;
    taken.add(suggestion.field);
  }
  return out;
}
