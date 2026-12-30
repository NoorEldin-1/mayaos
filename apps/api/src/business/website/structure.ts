import { randomString } from "../../common/crypto";
import { cut } from "../../common/http";
import { localFile } from "../../media/media.service";

export type Bag = Record<string, unknown>;
export interface Section extends Bag { id: string; type: string }
export interface Page extends Bag { id: string; sections: Section[] }
export interface Structure extends Bag { pages: Page[] }
export type Lang = "ar" | "en";

/** The first ten are the reference's; the catalog and the questions came with our own pages. */
export const SECTION_TYPES = ["hero", "features", "about", "stats", "gallery", "pricing", "testimonials", "logos", "cta", "contact", "products", "faq"] as const;
export type SectionType = (typeof SECTION_TYPES)[number];
export const MAX_PAGES = 20;
export const MAX_SECTIONS = 30;
const MAX_LIST = 30;
const WORDS = ["eyebrow", "heading", "subheading", "body", "image_prompt", "caption"];
const VARIANTS = ["centered", "split", "image-left", "image-right"];
const ITEM_WORDS = ["icon", "title", "body", "value", "label", "caption", "image_prompt", "name", "price", "period", "cta", "quote", "author", "role", "question", "answer"];

/** An edit that does not fit the site, told to the person as it is. */
export class EditError extends Error {}

export const bag = (value: unknown): Bag => (value && typeof value === "object" && !Array.isArray(value) ? (value as Bag) : {});
export const bags = (value: unknown): Bag[] => (Array.isArray(value) ? value.filter((v): v is Bag => Boolean(v) && typeof v === "object" && !Array.isArray(v)) : []);
export const words = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
/** Our own picture, or one written into the site itself. */
export const ownImage = (url: unknown): url is string => typeof url === "string" && (localFile(url) !== null || /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(url));
const untagged = (value: unknown): string => words(value).replace(/<\/?[a-z!][^>]*>/gi, "").trim();
const fresh = (kind: "p" | "s"): string => `${kind}_${randomString(9, "abcdefghijklmnopqrstuvwxyz0123456789")}`;
export const slugOf = (value: unknown): string => words(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);

/** Whatever a model answered, as plain data of a sane size. */
export function tidy(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return cut(value, 2000);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth > 7) return null;
  if (Array.isArray(value)) return value.slice(0, MAX_LIST).map((v) => tidy(v, depth + 1));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 40).map(([k, v]) => [cut(k, 60), tidy(v, depth + 1)]));
  return null;
}

/** At least one page with at least one section. */
export const usable = (plan: unknown): boolean => bags(bag(plan).pages).some((p) => bags(p.sections).length > 0);

/** Every page and section gets an id that stays, so that an edit names what it changes and never a place in a list. */
export function normalize(input: Bag): Structure {
  const seen = new Set<string>();
  const stable = (id: unknown, kind: "p" | "s"): string => {
    let kept = typeof id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(id) && !seen.has(id) ? id : fresh(kind);
    while (seen.has(kept)) kept = fresh(kind);
    seen.add(kept);
    return kept;
  };
  const pages = bags(input.pages).slice(0, MAX_PAGES).map((page) => ({
    ...page, id: stable(page.id, "p"),
    sections: bags(page.sections).slice(0, MAX_SECTIONS).map((s) => ({ ...s, id: stable(s.id, "s"), type: words(s.type).toLowerCase() || "section" })),
  }));
  return { ...input, pages };
}

/* ── Changes by hand ──────────────────────────────────────────────────── */

const named = (value: unknown, otherwise: string, max = 120): string => cut(untagged(value), max) || otherwise;

export function addPage(s: Structure, title: string | null | undefined, lang: Lang): Structure {
  if (s.pages.length >= MAX_PAGES) throw new EditError(`A site can have ${MAX_PAGES} pages at most.`);
  const name = named(title, lang === "ar" ? "صفحة جديدة" : "New page");
  return normalize({ ...s, pages: [...s.pages, { title: name, slug: slugOf(name) || `page-${s.pages.length + 1}`, nav_label: cut(name, 20), sections: [{ type: "hero", heading: name, subheading: "" }] }] });
}

export function renamePage(s: Structure, id: string, title?: string | null, label?: string | null): Structure {
  if (!s.pages.some((p) => p.id === id)) throw new EditError("Page not found.");
  return normalize({
    ...s,
    pages: s.pages.map((p) => {
      if (p.id !== id) return p;
      const name = title ? named(title, words(p.title) || "Page") : null;
      // The menu follows the title, unless it was given a name of its own.
      const followed = name && (!words(p.nav_label) || words(p.nav_label) === cut(words(p.title), 20)) ? { nav_label: cut(name, 20) } : {};
      return { ...p, ...(name ? { title: name, ...followed } : {}), ...(label ? { nav_label: named(label, words(p.nav_label) || "Page", 60) } : {}) };
    }),
  });
}

/** Pages that are not named keep their order at the end. */
export function reorderPages(s: Structure, order: string[]): Structure {
  const first = [...new Set(order)].map((id) => s.pages.find((p) => p.id === id)).filter((p) => p !== undefined);
  return normalize({ ...s, pages: [...first, ...s.pages.filter((p) => !first.includes(p))] });
}

export function removePage(s: Structure, id: string): Structure {
  if (s.pages.length <= 1) throw new EditError("A site must keep at least one page.");
  const pages = s.pages.filter((p) => p.id !== id);
  if (pages.length === s.pages.length) throw new EditError("Page not found.");
  return normalize({ ...s, pages });
}

const homeOf = (s: Structure, el: string): Page => {
  const page = s.pages.find((p) => p.sections.some((x) => x.id === el));
  if (!page) throw new EditError("Element not found.");
  return page;
};
const withSections = (s: Structure, page: Page, sections: Bag[]): Structure => normalize({ ...s, pages: s.pages.map((p) => (p === page ? { ...p, sections } : p)) });

export function addSection(s: Structure, pageId: string, type: SectionType, lang: Lang): Structure {
  const page = s.pages.find((p) => p.id === pageId);
  if (!page) throw new EditError("Page not found.");
  if (page.sections.length >= MAX_SECTIONS) throw new EditError(`A page can have ${MAX_SECTIONS} sections at most.`);
  return withSections(s, page, [...page.sections, starter(type, lang)]);
}

export function moveSection(s: Structure, el: string, dir: number): Structure {
  const page = homeOf(s, el);
  const sections = [...page.sections];
  const from = sections.findIndex((x) => x.id === el);
  const to = from + (dir < 0 ? -1 : 1);
  if (to >= 0 && to < sections.length) [sections[from], sections[to]] = [sections[to], sections[from]];
  return withSections(s, page, sections);
}

export function removeSection(s: Structure, el: string): Structure {
  const page = homeOf(s, el);
  return withSections(s, page, page.sections.filter((x) => x.id !== el));
}

export function patchSection(s: Structure, el: string, changes: Bag): Structure {
  const page = homeOf(s, el);
  return withSections(s, page, page.sections.map((x) => (x.id === el ? changed(x, changes) : x)));
}

/** Only what a person can edit; text without tags. */
function changed(section: Section, changes: Bag): Section {
  const next: Section = { ...section };
  for (const key of WORDS) if (Object.hasOwn(changes, key) && (changes[key] === null || ["string", "number"].includes(typeof changes[key]))) next[key] = cut(untagged(changes[key]), 2000);
  // A new description means a new picture.
  if (words(next.image_prompt) !== words(section.image_prompt)) delete next.image_url;
  for (const key of ["hidden", "form"]) if (typeof changes[key] === "boolean") next[key] = changes[key];
  if (VARIANTS.includes(changes.variant as string)) next.variant = changes.variant;
  for (const key of ["cta", "cta_secondary"]) {
    if (!changes[key] || typeof changes[key] !== "object") continue;
    const [old, said] = [typeof section[key] === "string" ? { label: section[key] } : bag(section[key]), bag(changes[key])];
    next[key] = { ...old, ...(Object.hasOwn(said, "label") ? { label: cut(untagged(said.label), 120) } : {}), ...(Object.hasOwn(said, "href") ? { href: cut(words(said.href), 400) } : {}) };
  }
  if (Array.isArray(changes.items)) next.items = changes.items.slice(0, MAX_LIST).map((i) => item(i, bags(section.items))).filter((i) => i !== null);
  return next;
}

function item(value: unknown, before: Bag[]): unknown {
  if (typeof value === "string") return cut(untagged(value), 500) || null;
  const said = bag(value);
  const next: Bag = Object.fromEntries(ITEM_WORDS.filter((k) => Object.hasOwn(said, k)).map((k) => [k, cut(untagged(said[k]), 1000)]));
  if (Array.isArray(said.features)) next.features = said.features.map((f) => cut(untagged(f), 300)).filter(Boolean).slice(0, 15);
  if (typeof said.highlighted === "boolean") next.highlighted = said.highlighted;
  if (!Object.keys(next).length) return null;
  const picture = next.image_prompt ? before.find((b) => words(b.image_prompt) === next.image_prompt && ownImage(b.image_url)) : undefined;
  return picture ? { ...next, image_url: picture.image_url } : next;
}

/** A new section, ready to be filled in. Its words say what belongs there and claim nothing about the business. */
export function starter(type: SectionType, lang: Lang): Bag {
  const t = (en: string, ar: string): string => (lang === "ar" ? ar : en);
  const go = { label: t("Get in touch", "تواصل معنا"), href: "#contact" };
  switch (type) {
    case "hero": return { type, variant: "centered", eyebrow: "", heading: t("Your main headline", "العنوان الرئيسي"), subheading: t("One clear line about what you offer.", "سطر واضح عما تقدمه."), cta: go };
    case "about": return { type, variant: "image-left", eyebrow: "", heading: t("About us", "من نحن"), body: t("Tell your story here.", "احك قصتك هنا."), items: [], image_prompt: "the people and the place of this business at work, natural light" };
    case "stats": return { type, items: [{ value: "00", label: t("What you count", "ما الذي تحسبه") }, { value: "00", label: t("Another number", "رقم آخر") }, { value: "00", label: t("One more", "ورقم ثالث") }] };
    case "gallery": return { type, eyebrow: "", heading: t("Gallery", "معرض الصور"), items: [1, 2, 3].map((n) => ({ image_prompt: "a detail of the products or the work of this business", caption: t(`Picture ${n}`, `صورة ${n}`) })) };
    case "pricing": return { type, eyebrow: "", heading: t("Prices", "الأسعار"), items: [{ name: t("Package name", "اسم الباقة"), price: "00", period: "", features: [t("What is included", "ما الذي تشمله")], cta: go }] };
    case "testimonials": return { type, eyebrow: "", heading: t("What customers say", "ماذا يقول عملاؤنا"), items: [{ quote: t("Paste here what a customer wrote to you.", "ضع هنا ما كتبه لك أحد العملاء."), author: t("Customer name", "اسم العميل"), role: "" }] };
    case "logos": return { type, heading: t("We work with", "نعمل مع"), items: [{ name: t("Company one", "الشركة الأولى") }, { name: t("Company two", "الشركة الثانية") }] };
    case "cta": return { type, heading: t("Ready to start?", "جاهز نبدأ؟"), subheading: "", cta: go };
    case "contact": return { type, eyebrow: "", heading: t("Contact us", "تواصل معنا"), subheading: "", form: true, items: [] };
    case "products": return { type, eyebrow: "", heading: t("What we offer", "ما نقدمه"), subheading: "" };
    case "faq": return { type, eyebrow: "", heading: t("Questions", "أسئلة شائعة"), items: [{ question: t("A question customers ask", "سؤال يتكرر من العملاء"), answer: t("Your answer.", "إجابتك.") }] };
    default: return { type: "features", eyebrow: "", heading: t("What you get", "ما الذي تحصل عليه"), items: ["check", "star", "shield"].map((icon, n) => ({ icon, title: t(`Point ${n + 1}`, `ميزة ${n + 1}`), body: t("Describe it in a line.", "اشرحها في سطر.") })) };
  }
}

/* ── Pictures ─────────────────────────────────────────────────────────── */

export interface Slot { section: string; prompt: string; item: boolean; wide: boolean; order: number }

/** The pictures the site still waits for, the most seen first. Customers who are quoted get their initials: a made-up face beside a real name would be a lie. */
export function slotsOf(s: Structure): Slot[] {
  return s.pages.flatMap((p) => p.sections).filter((x) => x.hidden !== true).flatMap((x): Slot[] => {
    if (x.type === "gallery") return bags(x.items).filter((i) => words(i.image_prompt) && !ownImage(i.image_url)).map((i) => ({ section: x.id, prompt: words(i.image_prompt), item: true, wide: false, order: 2 }));
    const prompt = words(x.image_prompt) || words(x.heading) || words(x.subheading);
    if (!["hero", "about"].includes(x.type) || !prompt || ownImage(x.image_url)) return [];
    return [{ section: x.id, prompt, item: false, wide: x.type === "hero", order: x.type === "hero" ? 1 : 3 }];
  }).sort((a, b) => a.order - b.order);
}

/** Puts a picture where it was asked for, if that place still wants it. */
export function place(s: Structure, slot: Slot, url: string): Structure {
  let done = false;
  const sections = (all: Section[]): Section[] => all.map((x) => {
    if (x.id !== slot.section || done) return x;
    if (!slot.item) {
      if (ownImage(x.image_url) || (words(x.image_prompt) || words(x.heading) || words(x.subheading)) !== slot.prompt) return x;
      done = true;
      return { ...x, image_url: url };
    }
    return { ...x, items: (Array.isArray(x.items) ? x.items : []).map((i: unknown) => {
      if (done || words(bag(i).image_prompt) !== slot.prompt || ownImage(bag(i).image_url)) return i;
      done = true;
      return { ...bag(i), image_url: url };
    }) };
  });
  return { ...s, pages: s.pages.map((p) => ({ ...p, sections: sections(p.sections) })) };
}

/** Pictures are paid for once: a version that comes back, or an answer that forgot them, keeps those that still fit. Addresses that are not ours go. */
export function carry(from: Structure, to: Structure): Structure {
  const old = new Map(from.pages.flatMap((p) => p.sections).map((x) => [x.id, x]));
  const kept = (now: Bag, before: Bag | undefined): Bag => {
    if (ownImage(now.image_url)) return now;
    const { image_url: _gone, ...rest } = now;
    return before && ownImage(before.image_url) && (!words(now.image_prompt) || words(now.image_prompt) === words(before.image_prompt)) ? { ...rest, image_url: before.image_url } : rest;
  };
  return {
    ...to,
    pages: to.pages.map((p) => ({ ...p, sections: p.sections.map((x) => {
      const before = old.get(x.id);
      const items = bags(before?.items);
      return { ...kept(x, before), id: x.id, type: x.type, ...(Array.isArray(x.items) ? { items: x.items.map((i: unknown) => (i && typeof i === "object" && !Array.isArray(i) ? kept(i as Bag, items.find((b) => words(b.image_prompt) && words(b.image_prompt) === words(bag(i).image_prompt))) : i)) } : {}) };
    }) })),
  };
}

/** The sections of an older page, in the shape of the builder. */
export function sectionsOf(content: Bag): Bag[] {
  const list = (value: unknown): Bag[] => (Array.isArray(value) ? value.map(bag) : []);
  const faq = list(content.faq).map((f) => ({ question: f.q, answer: f.a }));
  return [
    { type: "hero", variant: "centered", heading: content.title, subheading: content.tagline, ...(content.form && content.cta ? { cta: { label: content.cta, href: "#contact" } } : {}) },
    ...list(content.sections).map((s) => ({ type: "about", variant: "image-left", heading: s.heading, body: s.body, items: Array.isArray(s.items) ? s.items : [] })),
    ...(content.products ? [{ type: "products", heading: content.language === "en" ? "What we offer" : "ما نقدمه" }] : []),
    ...(faq.length ? [{ type: "faq", heading: content.language === "en" ? "Questions" : "أسئلة شائعة", items: faq }] : []),
    ...(content.form ? [{ type: "contact", heading: content.language === "en" ? "Contact us" : "تواصل معنا", form: true, items: [], ...(content.cta ? { cta: { label: content.cta, href: "" } } : {}) }] : []),
  ];
}
