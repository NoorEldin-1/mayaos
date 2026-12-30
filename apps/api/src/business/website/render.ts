import { type Bag, bag, bags, type Lang, ownImage, slugOf, words } from "./structure";

/** Shown to a visitor beside the site itself. */
export interface RenderExtras {
  /** The preview: every section can be clicked, and hidden ones are still there. */
  editable?: boolean;
  /** The catalog of the business, for the section that shows it. */
  products?: { name: string; price: number; description: string | null }[];
  currency?: string;
  /** Where the contact form goes. Without it the published page has no form. */
  form?: string;
  /** The address of the page, for link previews. */
  url?: string;
  credit?: string | null;
}
export interface SiteLook { name: string; language: Lang; structure: unknown; brand: unknown }

export const FONTS: Record<string, string> = {
  Inter: "Inter", Poppins: "Inter", Montserrat: "Inter", Sora: "Inter", "Space Grotesk": "Inter", Manrope: "Manrope", Outfit: "Inter", "Plus Jakarta Sans": "Plus Jakarta Sans", Archivo: "Inter",
  "Playfair Display": "Inter", Fraunces: "Inter", "DM Serif Display": "Inter", "Cormorant Garamond": "Inter", Lora: "Inter", Epilogue: "Inter", Syne: "Inter",
  Cairo: "Cairo", Tajawal: "Tajawal", Almarai: "Almarai", "IBM Plex Sans Arabic": "IBM Plex Sans Arabic",
};
const SERIF = ["Playfair Display", "Fraunces", "DM Serif Display", "Cormorant Garamond", "Lora"];
const ARABIC = ["Cairo", "Tajawal", "Almarai", "IBM Plex Sans Arabic"];
const PRIMARY = "#1f2937";
const T = {
  menu: ["Pages", "الصفحات"], popular: ["Most chosen", "الأكثر اختيارا"], name: ["Your name", "الاسم"], phone: ["Phone", "رقم الهاتف"], email: ["Email", "البريد الإلكتروني"], message: ["Your message", "رسالتك"], send: ["Send", "إرسال"],
  hidden: ["Hidden from visitors", "مخفي عن الزوار"], empty: ["Nothing to show here yet", "لا يوجد ما يظهر هنا بعد"], catalog: ["Your products appear here once they are in Products & Services", "تظهر منتجاتك هنا عند إضافتها في المنتجات والخدمات"],
  thanks: ["Thank you", "شكرا لك"], got: ["We got your message and will get back to you.", "وصلتنا رسالتك وسنتواصل معك."], back: ["Back to the site", "العودة إلى الموقع"], busy: ["Too many messages came from here. Please try again in an hour.", "وصلت رسائل كثيرة من هنا. حاول مرة أخرى بعد ساعة."], reach: ["Write a phone number or an email so we can answer.", "اكتب رقم هاتف أو بريدا إلكترونيا حتى نرد عليك."],
} as const;

/** Every text a person or a model wrote goes through here on its way into the page. */
export const esc = (value: unknown): string => words(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
export const hex = (value: unknown, otherwise: string): string => (typeof value === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ? value : otherwise);

/** Black or white, whichever can be read on this colour. */
function inkOn(color: string): string {
  const full = color.length === 4 ? [...color.slice(1)].map((c) => c + c).join("") : color.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? "#111418" : "#ffffff";
}

/**
 * The whole site as one page of HTML, the same for the preview and for visitors. This is the only place where a site gets its look.
 * Text is escaped, colours are checked, fonts and icons come from a list, and pictures are only our own, so nothing written in a site can run in it.
 */
export function renderSite(site: SiteLook, extras: RenderExtras = {}): string {
  return new Drawing(site, extras).page();
}

/** What a visitor sees after the form, in the look of the site. */
export function renderAnswer(site: SiteLook, back: string, how: "thanks" | "reach" | "busy"): string {
  const at = site.language === "ar" ? 1 : 0;
  return new Drawing(site, {}).shell(`<main class="answer"><div class="wrap"><h1>${how === "thanks" ? T.thanks[at] : T.message[at]}</h1><p class="lead">${T[how === "thanks" ? "got" : how][at]}</p><p><a class="btn main" href="${esc(back)}">${T.back[at]}</a></p></div></main>`, "");
}

class Drawing {
  private readonly pages: Bag[];
  private readonly at: 0 | 1;
  private readonly contact: string;

  constructor(private readonly site: SiteLook, private readonly extras: RenderExtras) {
    this.at = site.language === "ar" ? 1 : 0;
    this.pages = bags(bag(site.structure).pages);
    const page = this.pages.findIndex((p) => bags(p.sections).some((s) => s.type === "contact" && s.hidden !== true));
    this.contact = page < 0 ? "" : "#contact";
  }

  private say = (key: keyof typeof T): string => T[key][this.at];

  page(): string {
    let anchored = this.pages.some((p, i) => this.anchor(p, i) === "contact");
    const body = this.pages.map((page, i) => {
      const sections = bags(page.sections).map((s) => {
        const hidden = s.hidden === true;
        if (hidden && !this.extras.editable) return "";
        const html = this.section(s);
        const id = !hidden && !anchored && s.type === "contact" ? ' id="contact"' : "";
        if (id) anchored = true;
        if (!this.extras.editable) return html && id ? `<div${id}>${html}</div>` : html;
        const inside = html || `<section class="sec"><div class="wrap center"><p>${this.say(s.type === "products" ? "catalog" : "empty")}</p></div></section>`;
        return `<div class="edit${hidden ? " off" : ""}"${id} tabindex="0" role="button" aria-label="${esc(s.heading) || esc(s.type)}" data-el-id="${esc(s.id)}" data-el-type="${esc(s.type)}">${hidden ? `<span class="tag">${this.say("hidden")}</span>` : ""}${inside}</div>`;
      }).join("");
      return `<div id="${esc(this.anchor(page, i))}"${this.extras.editable ? ` data-page="${esc(page.id)}"` : ""}>${sections}</div>`;
    }).join("");
    return this.shell(`${this.top()}<main>${body}</main>${this.foot()}`, this.extras.editable ? BRIDGE : "");
  }

  shell(body: string, script: string): string {
    const brand = bag(this.site.brand);
    const primary = hex(brand.primary, PRIMARY);
    const accent = hex(brand.accent, primary);
    const first = bags(this.pages[0]?.sections)[0] ?? {};
    const about = esc(words(first.subheading).slice(0, 200) || words(first.body).slice(0, 200));
    const name = esc(this.site.name);
    const { display, text, link } = this.fonts(brand.font);
    const head = [
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">', `<title>${name}</title>`, about && `<meta name="description" content="${about}">`,
      `<meta property="og:title" content="${name}">`, about && `<meta property="og:description" content="${about}">`, this.extras.url && `<link rel="canonical" href="${esc(this.extras.url)}">`, this.image(first.image_url) && `<meta property="og:image" content="${this.image(first.image_url)}">`,
      `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${link}">`,
      `<style>:root{--brand:${primary};--on-brand:${inkOn(primary)};--accent:${accent};--on-accent:${inkOn(accent)};--display:${display};--text:${text}}${CSS}${this.extras.editable ? EDITOR : ""}</style>`,
    ].filter(Boolean).join("");
    return `<!doctype html>\n<html lang="${this.site.language}" dir="${this.at ? "rtl" : "ltr"}"><head>${head}</head><body>${body}${script}</body></html>`;
  }

  /** Only names from the list reach the address of the fonts. Arabic text always gets a font that has Arabic letters. */
  private fonts(wanted: unknown): { display: string; text: string; link: string } {
    const display = Object.hasOwn(FONTS, words(wanted)) ? words(wanted) : this.at ? "IBM Plex Sans Arabic" : "Manrope";
    const text = FONTS[display];
    const arabic = this.at && !ARABIC.includes(display) ? "IBM Plex Sans Arabic" : null;
    const names = [...new Set([display, text, ...(arabic ? [arabic] : [])])];
    const stack = (font: string): string => [`'${font}'`, ...(arabic ? [`'${arabic}'`] : []), SERIF.includes(font) ? "Georgia,serif" : "system-ui,sans-serif"].join(",");
    // A font that has no bold is asked for as it is.
    const weights = (font: string): string => (font === "DM Serif Display" ? "" : font === "Almarai" ? ":wght@400;700;800" : font === "Tajawal" ? ":wght@400;500;700;800" : ":wght@400;500;600;700");
    return { display: stack(display), text: stack(text), link: `https://fonts.googleapis.com/css2?${names.map((n) => `family=${n.replace(/ /g, "+")}${weights(n)}`).join("&amp;")}&amp;display=swap` };
  }

  private anchor = (page: Bag, i: number): string => slugOf(page.slug) || `page-${i + 1}`;

  private links(): string {
    if (this.pages.length < 2) return "";
    return this.pages.slice(0, 7).map((p, i) => [esc(p.nav_label) || esc(p.title), this.anchor(p, i)]).filter(([label]) => label).map(([label, id]) => `<a href="#${esc(encodeURIComponent(id))}">${label}</a>`).join("");
  }

  private top(): string {
    const links = this.links();
    return `<header class="top"><div class="wrap"><strong class="name">${esc(this.site.name)}</strong>${links ? `<nav aria-label="${this.say("menu")}">${links}</nav>` : ""}</div></header>`;
  }

  private foot(): string {
    const links = this.links();
    return `<footer class="foot"><div class="wrap"><div><strong class="name">${esc(this.site.name)}</strong>${this.extras.credit ? `<p>${esc(this.extras.credit)}</p>` : ""}</div>${links ? `<div class="links">${links}</div>` : ""}<p class="small">© ${new Date().getUTCFullYear()} ${esc(this.site.name)}</p></div></footer>`;
  }

  /* ── Sections ───────────────────────────────────────────────────────── */

  private section(s: Bag): string {
    switch (words(s.type).toLowerCase()) {
      case "hero": return this.hero(s);
      case "features": case "services": return this.features(s);
      case "about": return this.about(s);
      case "stats": case "metrics": return this.stats(s);
      case "gallery": return this.gallery(s);
      case "pricing": case "plans": return this.pricing(s);
      case "testimonials": case "reviews": return this.quotes(s);
      case "logos": case "clients": return this.logos(s);
      case "cta": return this.cta(s);
      case "contact": return this.contactUs(s);
      case "products": return this.products(s);
      case "faq": return this.faq(s);
      // The site has its own footer.
      case "footer": return "";
      default: return this.other(s);
    }
  }

  private hero(s: Bag): string {
    const picture = this.image(s.image_url);
    const text = `${this.eyebrow(s)}${tag("h1", esc(s.heading))}${tag("p", esc(s.subheading), "lead")}${this.buttons(s)}`;
    if (!text) return "";
    if (picture && s.variant === "split") return `<section class="hero"><div class="wrap two"><div>${text}</div><img class="pic" src="${picture}" alt=""></div></section>`;
    if (picture) return `<section class="hero on"><img class="behind" src="${picture}" alt=""><div class="wrap center">${text}</div></section>`;
    return `<section class="hero plain"><div class="wrap${s.variant === "split" ? "" : " center"}">${text}</div></section>`;
  }

  private features(s: Bag): string {
    const cards = items(s).map((i) => [esc(i.title ?? i.heading ?? i.name ?? i.text), esc(i.body ?? i.description), icon(words(i.icon))]).filter(([title]) => title)
      .map(([title, body, mark]) => `<li class="card">${mark}<h3>${title}</h3>${tag("p", body)}</li>`);
    return cards.length ? this.block(s, `<ul class="grid ${columns(cards.length)}">${cards.join("")}</ul>`) : "";
  }

  private about(s: Bag): string {
    const picture = this.image(s.image_url);
    const points = items(s).map((i) => esc(i.text ?? i.title)).filter(Boolean).map((p) => `<li>${icon("check")}<span>${p}</span></li>`).join("");
    const text = `${this.eyebrow(s)}${tag("h2", esc(s.heading))}${tag("p", esc(s.body ?? s.subheading), "lead")}${points && `<ul class="points">${points}</ul>`}${this.buttons(s)}`;
    if (!text) return "";
    if (!picture) return `<section class="sec"><div class="wrap narrow">${text}</div></section>`;
    const img = `<img class="pic" src="${picture}" alt="">`;
    return `<section class="sec"><div class="wrap two">${s.variant === "image-right" ? `<div>${text}</div>${img}` : `${img}<div>${text}</div>`}</div></section>`;
  }

  private stats(s: Bag): string {
    const cells = items(s).map((i) => [esc(i.value ?? i.number), esc(i.label ?? i.title)]).filter(([value]) => value).map(([value, label]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`);
    return cells.length ? this.block(s, `<dl class="stats">${cells.join("")}</dl>`, "band") : "";
  }

  private gallery(s: Bag): string {
    const tiles = items(s).map((i) => [this.image(i.image_url), esc(i.caption ?? i.title ?? i.text)]).filter(([picture, caption]) => picture || caption)
      .map(([picture, caption]) => `<li><figure>${picture ? `<img src="${picture}" alt="${caption}" loading="lazy">` : '<span class="blank"></span>'}${tag("figcaption", caption)}</figure></li>`);
    return tiles.length ? this.block(s, `<ul class="gallery">${tiles.join("")}</ul>`, "soft") : "";
  }

  private pricing(s: Bag): string {
    const cards = items(s).filter((i) => words(i.name ?? i.title)).map((i) => {
      const best = i.highlighted === true || i.popular === true;
      const lines = (Array.isArray(i.features) ? i.features : []).map((f: unknown) => esc(typeof f === "object" ? (bag(f).title ?? bag(f).label) : f)).filter(Boolean).map((f) => `<li>${icon("check")}<span>${f}</span></li>`).join("");
      return `<li class="card price${best ? " best" : ""}">${best ? `<span class="tag">${this.say("popular")}</span>` : ""}<h3>${esc(i.name ?? i.title)}</h3>${words(i.price) ? `<p class="amount">${esc(i.price)}<small>${esc(i.period)}</small></p>` : ""}${lines && `<ul class="points">${lines}</ul>`}${this.button(i.cta, best ? "main" : "")}</li>`;
    });
    return cards.length ? this.block(s, `<ul class="grid ${columns(cards.length)}">${cards.join("")}</ul>`, "soft") : "";
  }

  private quotes(s: Bag): string {
    const cards = items(s).map((i) => ({ quote: esc(i.quote ?? i.body ?? i.text), author: words(i.author ?? i.name), role: esc(i.role) })).filter((q) => q.quote)
      .map((q) => `<li class="card"><blockquote>${q.quote}</blockquote>${q.author ? `<p class="who"><span aria-hidden="true">${esc([...q.author][0])}</span><b>${esc(q.author)}${q.role && `<small>${q.role}</small>`}</b></p>` : ""}</li>`);
    return cards.length ? this.block(s, `<ul class="grid ${columns(cards.length)}">${cards.join("")}</ul>`) : "";
  }

  private logos(s: Bag): string {
    const names = items(s).map((i) => esc(i.name ?? i.title ?? i.text)).filter(Boolean).map((n) => `<li>${n}</li>`).join("");
    return names && `<section class="sec tight"><div class="wrap center">${tag("p", esc(s.heading), "eyebrow")}<ul class="logos">${names}</ul></div></section>`;
  }

  private cta(s: Bag): string {
    const text = `${this.eyebrow(s)}${tag("h2", esc(s.heading))}${tag("p", esc(s.subheading ?? s.body), "lead")}${this.buttons(s)}`;
    return text && `<section class="sec"><div class="wrap"><div class="call">${text}</div></div></section>`;
  }

  private contactUs(s: Bag): string {
    const rows = items(s).map((i) => [esc(i.label), words(i.value ?? i.body ?? i.text), icon(words(i.icon) || "mail")]).filter(([, value]) => value)
      .map(([label, value, mark]) => `<li>${mark}<div>${tag("small", label)}${reachable(value)}</div></li>`).join("");
    const intro = `${this.eyebrow(s)}${tag("h2", esc(s.heading))}${tag("p", esc(s.subheading ?? s.body), "lead")}${rows && `<ul class="ways">${rows}</ul>`}`;
    const form = s.form !== false && (this.extras.form || this.extras.editable) ? this.form(typeof s.cta === "string" ? s.cta : bag(s.cta).label) : "";
    if (!intro && !form) return "";
    return `<section class="sec soft"><div class="wrap ${form ? "two" : "narrow"}"><div>${intro}</div>${form}</div></section>`;
  }

  /** A plain form, so it works without any script. "website" is a trap: people do not see it. */
  private form(label: unknown): string {
    const field = (name: string, title: string, type: string, more: string): string => `<label>${title}<input name="${name}" type="${type}" ${more}></label>`;
    return `<form class="card form" method="post" action="${esc(this.extras.form ?? "#")}">${field("name", this.say("name"), "text", 'required maxlength="255" autocomplete="name"')}${field("phone", this.say("phone"), "tel", 'maxlength="50" autocomplete="tel" dir="ltr"')}${field("email", this.say("email"), "email", 'maxlength="255" autocomplete="email" dir="ltr"')}<label>${this.say("message")}<textarea name="message" rows="4" maxlength="3000"></textarea></label><label class="trap" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><button class="btn main" type="submit">${esc(label) || this.say("send")}</button></form>`;
  }

  private products(s: Bag): string {
    const money = (n: number): string => new Intl.NumberFormat(this.at ? "ar-EG" : "en", { style: "currency", currency: this.extras.currency || "USD", maximumFractionDigits: 2 }).format(n);
    const cards = (this.extras.products ?? []).map((p) => `<li class="card"><h3>${esc(p.name)}</h3>${tag("p", esc(p.description))}${p.price > 0 ? `<p class="amount small">${esc(money(p.price))}</p>` : ""}</li>`);
    return cards.length ? this.block(s, `<ul class="grid ${columns(cards.length)}">${cards.join("")}</ul>`) : "";
  }

  private faq(s: Bag): string {
    const rows = items(s).map((i) => [esc(i.question ?? i.q ?? i.title), esc(i.answer ?? i.a ?? i.body)]).filter(([q, a]) => q && a).map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`);
    return rows.length ? this.block(s, `<div class="faq">${rows.join("")}</div>`) : "";
  }

  /** A type nobody foresaw keeps its words. */
  private other(s: Bag): string {
    const cards = items(s).map((i) => [esc(i.title ?? i.name ?? i.question ?? i.label ?? i.value ?? i.text), esc(i.body ?? i.description ?? i.answer ?? i.role ?? i.quote)]).filter(([a, b]) => a || b).map(([a, b]) => `<li class="card">${tag("h3", a)}${tag("p", b)}</li>`);
    const list = cards.length ? `<ul class="grid ${columns(cards.length)}">${cards.join("")}</ul>` : "";
    const buttons = this.buttons(s);
    return list || buttons || words(s.heading) || words(s.body ?? s.subheading) ? this.block({ ...s, subheading: s.subheading ?? s.body }, list + buttons) : "";
  }

  /* ── Shared parts ───────────────────────────────────────────────────── */

  private block(s: Bag, inside: string, look = ""): string {
    const head = `${this.eyebrow(s)}${tag("h2", esc(s.heading))}${tag("p", esc(s.subheading), "lead")}`;
    return `<section class="sec ${look}"><div class="wrap">${head && `<div class="head">${head}</div>`}${inside}</div></section>`;
  }

  private eyebrow = (s: Bag): string => tag("p", esc(s.eyebrow), "eyebrow");

  private buttons(s: Bag): string {
    const both = this.button(s.cta, "main") + this.button(s.cta_secondary, "");
    return both && `<p class="buttons">${both}</p>`;
  }

  private button(cta: unknown, look: string): string {
    const { label, href } = typeof cta === "string" ? { label: cta, href: "" } : (bag(cta) as { label?: unknown; href?: unknown });
    if (!esc(label)) return "";
    const to = words(href);
    // "#" goes nowhere, so it leads to the place where somebody can write.
    const safe = /^(https?:\/\/|mailto:|tel:)/i.test(to) ? esc(to) : /^#[^#\s]+$/.test(to) ? `#${esc(encodeURIComponent(decoded(to.slice(1))))}` : this.contact;
    return safe ? `<a class="btn ${look}" href="${safe}">${esc(label)}</a>` : "";
  }

  private image = (url: unknown): string => (ownImage(url) ? esc(url) : "");
}

const decoded = (text: string): string => { try { return decodeURIComponent(text); } catch { return text; } };
const tag = (name: string, inside: string, look = ""): string => (inside ? `<${name}${look && ` class="${look}"`}>${inside}</${name}>` : "");
/** A list of words is as good as a list of cards. */
const items = (s: Bag): Bag[] => [s.items, s.cards, s.plans].find(Array.isArray)?.map((i: unknown) => (typeof i === "object" ? bag(i) : { text: i })) ?? [];
const columns = (n: number): string => (n === 1 ? "c1" : n === 2 || n === 4 ? "c2" : "c3");
function reachable(value: string): string {
  const href = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(value) ? `mailto:${value}` : /^\+?[\d\s()-]{7,20}$/.test(value) ? `tel:${value.replace(/[^\d+]/g, "")}` : null;
  return href ? `<a dir="ltr" href="${esc(href)}">${esc(value)}</a>` : `<span>${esc(value)}</span>`;
}

const ICONS: Record<string, string> = {
  check: '<path d="M20 6 9 17l-5-5"/>', star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.500l6.1-.9z"/>', zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>', shield: '<path d="M12 21c5-2 8-5 8-10V5l-8-3-8 3v6c0 5 3 8 8 10z"/>',
  heart: '<path d="M12 20 4.5 12.500a5 5 0 0 1 7.5-6.5 5 5 0 0 1 7.5 6.500z"/>', rocket: '<path d="M9 15 6 12c1-5 5-9 14-9 0 9-4 13-9 14zM6 12H3l2-4h3M12 18v3l4-2v-3M5 16c-1 1-2 5-2 5s4-1 5-2"/>', sparkles: '<path d="m12 3 2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 16v4M17 18h4"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>', users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M19 15a6 6 0 0 1 3 6"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  phone: '<path d="M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>', "map-pin": '<path d="M12 21s7-6 7-11a7 7 0 1 0-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z"/>', award: '<circle cx="12" cy="8" r="5"/><path d="m8.5 12.5-1.5 8.5 5-3 5 3-1.5-8.5"/>', lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  truck: '<path d="M2 5h12v11H2zM14 9h4l4 4v3h-8"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>', gift: '<path d="M4 12v9h16v-9M2 8h20v4H2zM12 8v13M12 8S7 8 7 5s4-3 5 3c1-6 5-6 5-3s-5 3-5 3z"/>', leaf: '<path d="M5 19C4 9 10 4 20 4c0 10-5 16-13 14M4 21c2-6 6-9 11-11"/>',
};
/** Chosen by name: a model never draws one. */
const icon = (name: string): string => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${Object.hasOwn(ICONS, name) ? ICONS[name] : ICONS.check}</svg>`;

const CSS = `
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:72px}
body{margin:0;color:#14181f;background:#fff;font:400 1.0625rem/1.7 var(--text);-webkit-font-smoothing:antialiased;overflow-wrap:anywhere}
h1,h2,h3{font-family:var(--display);line-height:1.2;margin:0;text-wrap:balance}[dir=ltr] h1,[dir=ltr] h2{letter-spacing:-.02em}
h1{font-size:clamp(2.1rem,1.3rem + 3.6vw,3.8rem);font-weight:700}h2{font-size:clamp(1.6rem,1.2rem + 1.7vw,2.4rem);font-weight:700}h3{font-size:1.15rem;font-weight:600}
p{margin:0}ul,dl,dd,figure,blockquote{margin:0;padding:0;list-style:none}img{display:block;max-width:100%}a{color:inherit}small{font-size:.85rem;font-weight:400}
.wrap{max-width:1120px;margin:0 auto;padding:0 24px}.narrow{max-width:760px}.center{text-align:center}.center .buttons{justify-content:center}.center .lead,.center h1{margin-inline:auto}
.sec{padding:clamp(52px,8vw,96px) 0}.tight{padding:36px 0}.soft{background:#f5f6f8}.band{background:var(--brand);color:var(--on-brand)}
.head{max-width:680px;margin-bottom:40px}.lead{margin-top:16px;max-width:62ch;font-size:1.15rem;opacity:.82}.eyebrow{margin-bottom:12px;font-size:.9rem;font-weight:600;color:var(--accent)}
.band .eyebrow,.call .eyebrow,.on .eyebrow,.plain .eyebrow{color:inherit;opacity:.85}
.top{position:sticky;top:0;z-index:5;background:#fff;border-bottom:1px solid #e6e8ec}.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:24px;min-height:64px}
.name{font-family:var(--display);font-size:1.15rem;font-weight:700}.top nav{display:flex;gap:4px 22px;overflow-x:auto;padding:12px 0;white-space:nowrap}.top a,.links a{text-decoration:none;font-size:.95rem;font-weight:500}.top a:hover,.links a:hover{text-decoration:underline}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:10px 24px;border:1px solid currentColor;border-radius:10px;font:600 1rem/1.3 var(--text);text-decoration:none;color:inherit;background:none;cursor:pointer}
.btn.main{background:var(--brand);color:var(--on-brand);border-color:var(--brand)}.btn:hover{opacity:.88}.btn:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid var(--accent);outline-offset:3px}.buttons{display:flex;flex-wrap:wrap;gap:12px;margin-top:28px}
.hero{position:relative;padding:clamp(64px,11vw,136px) 0}.hero h1{max-width:18ch}.plain{background:var(--brand);color:var(--on-brand)}.on{color:#fff;background:#14181f}.behind{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.42}.on .wrap{position:relative}
.plain .btn.main,.on .btn.main,.call .btn.main{background:#fff;color:#14181f;border-color:#fff}
.two{display:grid;grid-template-columns:1fr 1fr;gap:clamp(28px,5vw,64px);align-items:center}.pic{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:14px}
.grid{display:grid;gap:20px}.c2{grid-template-columns:repeat(2,1fr)}.c3{grid-template-columns:repeat(3,1fr)}.c1{max-width:480px}
.card{background:#fff;color:#14181f;border:1px solid #e1e4e9;border-radius:14px;padding:26px}.card p{margin-top:8px;color:#4b5462}.ico{width:24px;height:24px;flex:none;color:var(--accent)}.card>.ico{display:block;margin-bottom:16px}
.points{display:grid;gap:10px;margin-top:20px}.points li{display:flex;gap:10px}.points .ico{width:20px;height:20px;margin-top:4px}
.stats{display:flex;flex-wrap:wrap;gap:28px 64px}.stats div{display:flex;flex-direction:column-reverse}.stats dd{font:700 clamp(2rem,1.5rem + 2vw,3rem)/1.2 var(--display)}.stats dt{opacity:.85}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:18px}.gallery img,.blank{display:block;width:100%;aspect-ratio:1;object-fit:cover;border-radius:12px;background:#dfe3e8}figcaption{margin-top:10px;font-weight:500}
.price{display:flex;flex-direction:column}.price .btn{margin-top:auto}.price .points{margin-bottom:24px}.amount{font:700 2.1rem/1.3 var(--display);color:#14181f!important}.amount small{margin-inline-start:6px;color:#4b5462}.amount.small{font-size:1.15rem}.best{border:2px solid var(--brand)}
.tag{display:inline-block;align-self:flex-start;margin-bottom:12px;padding:3px 10px;border-radius:6px;background:var(--brand);color:var(--on-brand);font-size:.8rem;font-weight:600}
blockquote{font-size:1.08rem}.who{display:flex;align-items:center;gap:12px;margin-top:20px!important}.who span{display:grid;place-items:center;width:42px;height:42px;border-radius:50%;background:var(--accent);color:var(--on-accent);font-weight:700}.who b{color:#14181f;font-weight:600}.who small{display:block;color:#4b5462}
.logos{display:flex;flex-wrap:wrap;justify-content:center;gap:12px 40px;font:600 1.15rem/1.4 var(--display);color:#5b6472}
.call{padding:clamp(36px,6vw,64px);border-radius:18px;background:var(--brand);color:var(--on-brand)}
.ways{display:grid;gap:16px;margin-top:28px}.ways li{display:flex;gap:14px}.ways small{display:block;color:#4b5462}.ways span,.ways a{font-weight:600}
.form{display:grid;gap:14px}.form label{display:grid;gap:6px;font-size:.95rem;font-weight:500}.form input,.form textarea{width:100%;min-height:46px;padding:10px 12px;border:1px solid #c6ccd4;border-radius:8px;font:400 1rem/1.5 var(--text);background:#fff;color:inherit}[dir=rtl] .form input{text-align:right}.trap{position:absolute!important;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
details{border-bottom:1px solid #e1e4e9;padding:18px 0}summary{cursor:pointer;font-weight:600}details p{margin-top:10px;color:#4b5462}
.foot{background:#14181f;color:#fff;padding:48px 0 28px}.foot .wrap{display:flex;flex-wrap:wrap;justify-content:space-between;gap:24px 48px}.foot p{opacity:.72}.links{display:flex;flex-wrap:wrap;gap:10px 24px}.foot .small{flex-basis:100%;font-size:.85rem;border-top:1px solid #343a45;padding-top:20px}
.answer{padding:18vh 0}.answer .btn{margin-top:28px}
@media(max-width:820px){.two,.c3{grid-template-columns:1fr}.c2{grid-template-columns:1fr}.wrap{padding:0 18px}.top .wrap{flex-wrap:wrap;gap:0 24px}.top nav{padding:0 0 12px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
`.replace(/\n/g, "");

const EDITOR = ".edit{position:relative;cursor:pointer}.edit:hover,.edit:focus-visible{outline:2px dashed #2563eb;outline-offset:-2px}.edit.picked{outline:3px solid #2563eb;outline-offset:-3px}.edit.off>section{opacity:.35}.edit>.tag{position:absolute;z-index:3;inset-block-start:12px;inset-inline-start:12px;background:#14181f;color:#fff}";

/** Only in the preview, inside a frame without an origin: it can send the id of a section to the editor, and nothing else. */
const BRIDGE = `<script>(function(){
function pick(n){parent.postMessage({source:"maya-preview",type:"select",id:n.getAttribute("data-el-id")},"*")}
function near(t){return t&&t.closest?t.closest("[data-el-id]"):null}
document.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();var n=near(e.target);if(n)pick(n)},true);
document.addEventListener("submit",function(e){e.preventDefault()},true);
document.addEventListener("keydown",function(e){if(e.key==="Enter"&&e.target.hasAttribute&&e.target.hasAttribute("data-el-id")){e.preventDefault();pick(e.target)}});
window.addEventListener("message",function(e){var d=e.data||{},find=function(a,v){return Array.prototype.find.call(document.querySelectorAll("["+a+"]"),function(x){return x.getAttribute(a)===v})};
if(d.type==="highlight"){document.querySelectorAll(".picked").forEach(function(x){x.classList.remove("picked")});var n=d.id&&find("data-el-id",d.id);if(n){n.classList.add("picked");n.scrollIntoView({block:"nearest"})}}
if(d.type==="scroll"){var p=find("data-page",d.page);if(p)p.scrollIntoView({block:"start"})}});
})();</script>`;
