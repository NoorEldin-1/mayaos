import { renderAnswer, renderSite } from "../src/business/website/render";
import { addPage, addSection, carry, moveSection, normalize, ownImage, patchSection, place, removePage, removeSection, renamePage, reorderPages, SECTION_TYPES, sectionsOf, slotsOf, starter, tidy, usable, type Lang, type Structure } from "../src/business/website/structure";
import { sample, starterPlan, TEMPLATES } from "../src/business/website/templates";

const PIC = "data:image/png;base64,AAAA";
const site = (sections: object[], more: object = {}) => ({ name: "Nile Coffee", language: "en" as Lang, brand: null, structure: normalize({ pages: [{ title: "Home", slug: "home", sections }] }), ...more });
const two = (): Structure => normalize({ pages: [{ title: "Home", nav_label: "Home", sections: [{ type: "hero", heading: "Hi" }, { type: "about", heading: "Us", body: "Story" }, { type: "cta", heading: "Go" }] }, { title: "Contact", sections: [{ type: "contact", heading: "Write" }] }] });

describe("the drawing of a site", () => {
  it("shows words as words, wherever they are", () => {
    const bad = '<script>alert(1)</script>"><img src=x onerror=alert(1)>';
    const every = SECTION_TYPES.map((type) => ({ ...starter(type, "en"), eyebrow: bad, heading: bad, subheading: bad, body: bad, cta: { label: bad, href: "javascript:alert(1)" }, items: [{ title: bad, body: bad, value: bad, label: bad, name: bad, price: bad, quote: bad, author: bad, question: bad, answer: bad, caption: bad, icon: bad, features: [bad] }] }));
    for (const editable of [false, true]) {
      const html = renderSite({ ...site(every), name: bad, brand: { primary: "red;}</style><script>", accent: "#12", font: "Evil'; url(x)" } }, { editable, products: [{ name: bad, price: 5, description: bad }], form: "/w/x", credit: bad });
      const clean = html.replace(/<script>\(function[\s\S]*?<\/script>/, "");
      expect(clean).not.toMatch(/<script|<img src=x|javascript:|Evil|red;/i);
      expect(clean).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(clean).toContain("--brand:#1f2937");
    }
  });

  it("has nothing of the editor and no scripts for visitors", () => {
    const structure = site([{ type: "hero", heading: "Hello" }, { type: "about", heading: "Secret", hidden: true }]);
    const seen = renderSite(structure);
    expect(seen).not.toMatch(/<script|data-el-id|data-page|Secret/);
    const edit = renderSite(structure, { editable: true });
    expect(edit).toMatch(/data-el-id="s_\w+"[^>]*>/);
    expect(edit).toContain("Hidden from visitors");
    expect(edit).toContain("maya-preview");
  });

  it("turns to Arabic, with a font that has Arabic letters", () => {
    const html = renderSite({ ...site([{ type: "hero", heading: "قهوة النيل" }, { type: "contact", heading: "تواصل" }]), language: "ar", brand: { font: "Playfair Display" } }, { form: "/w/x" });
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain("IBM+Plex+Sans+Arabic");
    expect(html).toContain("رقم الهاتف");
  });

  it("shows only pictures that are ours, and a picture behind the title", () => {
    const html = renderSite(site([{ type: "hero", heading: "A", image_url: PIC }, { type: "about", heading: "B", image_url: "https://evil.example/x.png" }, { type: "gallery", items: [{ caption: "C", image_url: "http://127.0.0.1/x.png" }] }]));
    expect(html).toContain(`<img class="behind" src="${PIC}"`);
    expect(html).not.toMatch(/evil\.example|127\.0\.0\.1/);
    expect(ownImage("https://evil.example/storage/media/x.png")).toBe(false);
  });

  it("reads sites written in other ways, and leaves empty sections out", () => {
    const html = renderSite(site([{ type: "features", items: ["Fast", { title: "Fresh" }] }, { type: "hero", heading: "T", cta: "Call us" }, { type: "contact", heading: "Write" }, { type: "newsletter", heading: "Odd one", items: ["kept"] }, { type: "stats", items: [] }, { type: "footer", heading: "no" }]));
    for (const words of ["<h3>Fast</h3>", "<h3>Fresh</h3>", 'href="#contact">Call us</a>', "Odd one", "kept"]) expect(html).toContain(words);
    expect(html).not.toContain('class="stats"');
  });

  it("has no buttons that go nowhere", () => {
    expect(renderSite(site([{ type: "hero", heading: "T", cta: { label: "Dead", href: "#" } }]))).not.toContain("Dead");
    expect(renderSite(site([{ type: "hero", heading: "T", cta: { label: "Call", href: "tel:+20100" } }]))).toContain('href="tel:+20100"');
  });

  it("keeps the anchors of the menu apart", () => {
    const html = renderSite({ ...site([]), structure: normalize({ pages: [{ title: "الرئيسية", slug: "الرئيسية", sections: [{ type: "hero", heading: "x" }] }, { title: "Contact", slug: "contact", sections: [{ type: "contact", heading: "y" }] }] }) }, { form: "/w/x" });
    expect(html.match(/id="contact"/g)).toHaveLength(1);
    expect(html).toContain(`href="#${encodeURIComponent("الرئيسية")}"`);
    expect(html).toContain('<form class="card form" method="post" action="/w/x">');
  });

  it("answers the form in the look of the site", () => {
    const page = (how: "thanks" | "reach" | "busy") => renderAnswer(site([]), "/w/x", how);
    expect(page("thanks")).toContain("We got your message");
    expect(page("reach")).toContain("Write a phone number or an email");
    expect(page("busy")).toContain("try again in an hour");
  });

  it("draws every template in both languages", () => {
    expect(Object.keys(TEMPLATES)).toHaveLength(10);
    for (const [key, t] of Object.entries(TEMPLATES)) {
      expect([key, usable(starterPlan(t))]).toEqual([key, true]);
      for (const lang of ["ar", "en"] as Lang[]) expect([key, renderSite({ name: t.label[0], language: lang, structure: sample(t, lang), brand: t.brand }).length > 4000]).toEqual([key, true]);
    }
  });
});

describe("changes by hand", () => {
  const types = (s: Structure, page = 0) => s.pages[page].sections.map((x) => x.type);

  it("give every page and section a name that stays", () => {
    const one = two();
    expect(normalize(one)).toEqual(one);
    const id = one.pages[0].sections[0].id;
    const again = normalize({ pages: [{ id: "x y", sections: [{ id, type: "Hero" }, { id, type: "cta" }] }] });
    expect(again.pages[0].id).toMatch(/^p_\w{9}$/);
    expect(again.pages[0].sections[0]).toMatchObject({ id, type: "hero" });
    expect(again.pages[0].sections[1].id).not.toBe(id);
  });

  it("add, rename, order and remove pages", () => {
    const start = two();
    const [home, contact] = start.pages.map((p) => p.id);
    const added = addPage(start, "  <b>Our</b> menu ", "en");
    expect(added.pages[2]).toMatchObject({ title: "Our menu", slug: "our-menu", sections: [{ type: "hero", heading: "Our menu" }] });
    expect(addPage(start, null, "ar").pages[2].title).toBe("صفحة جديدة");
    expect(renamePage(start, home, "Start").pages[0]).toMatchObject({ title: "Start", nav_label: "Start" });
    expect(renamePage(renamePage(start, home, null, "Menu name"), home, "Start").pages[0]).toMatchObject({ title: "Start", nav_label: "Menu name" });
    expect(reorderPages(start, [contact, "nobody"]).pages.map((p) => p.id)).toEqual([contact, home]);
    const left = removePage(start, home);
    expect(left.pages).toHaveLength(1);
    expect(() => removePage(left, contact)).toThrow("at least one page");
    expect(() => renamePage(start, "nobody", "x")).toThrow("Page not found.");
    let many = start;
    while (many.pages.length < 20) many = addPage(many, "p", "en");
    expect(() => addPage(many, "p", "en")).toThrow("20 pages");
  });

  it("add, move, change and remove sections", () => {
    const start = two();
    const [hero, about] = start.pages[0].sections.map((x) => x.id);
    for (const type of SECTION_TYPES) expect(types(addSection(start, start.pages[1].id, type, "ar"), 1)).toEqual(["contact", type]);
    expect(types(moveSection(start, hero, 1))).toEqual(["about", "hero", "cta"]);
    expect(types(moveSection(start, hero, -1))).toEqual(["hero", "about", "cta"]);
    expect(types(removeSection(start, about))).toEqual(["hero", "cta"]);
    const changed = patchSection(start, about, { heading: "<i>New</i>", id: "hack", type: "hero", image_url: "https://x.example/a.png", hidden: true, cta: { label: "Go", href: "/x" }, items: [" one ", "", { title: "t", evil: 1 }] });
    expect(changed.pages[0].sections[1]).toEqual({ id: about, type: "about", heading: "New", body: "Story", hidden: true, cta: { label: "Go", href: "/x" }, items: ["one", { title: "t" }] });
    expect(() => patchSection(start, "nobody", {})).toThrow("Element not found.");
  });

  it("ask for a new picture when its description changes", () => {
    const start = normalize({ pages: [{ sections: [{ type: "hero", heading: "H", image_prompt: "a", image_url: PIC }, { type: "gallery", items: [{ image_prompt: "x", image_url: PIC }, { image_prompt: "y" }] }] }] });
    const [hero, gallery] = start.pages[0].sections;
    expect(slotsOf(start).map((s) => s.prompt)).toEqual(["y"]);
    expect(slotsOf(patchSection(start, hero.id, { image_prompt: "b" })).map((s) => s.prompt)).toEqual(["b", "y"]);
    // The words beside a picture do not cost a new one.
    expect(slotsOf(patchSection(start, gallery.id, { items: [{ image_prompt: "x", caption: "new" }] }))).toEqual([]);
    const filled = place(start, slotsOf(start)[0], PIC);
    expect(slotsOf(filled)).toEqual([]);
    // An answer of the AI that forgot the pictures, or made one up.
    const kept = carry(filled, normalize({ pages: [{ sections: [{ id: hero.id, type: "hero", heading: "New", image_prompt: "a" }, { type: "about", image_url: "https://evil.example/a.png", heading: "x" }] }] }));
    expect(kept.pages[0].sections[0].image_url).toBe(PIC);
    expect(kept.pages[0].sections[1]).not.toHaveProperty("image_url");
  });

  it("no faces are made for people who are quoted", () => {
    expect(slotsOf(normalize({ pages: [{ sections: [{ type: "testimonials", items: [{ quote: "q", author: "a", image_prompt: "face" }] }] }] }))).toEqual([]);
  });

  it("what a model answers is cut to a sane size", () => {
    const deep = tidy({ a: "x".repeat(5000), list: Array(99).fill(1), f: () => 1, n: { a: { b: { c: { d: { e: { f: { g: { h: 1 } } } } } } } } }) as Record<string, unknown[]>;
    expect(deep.a.length).toBeLessThanOrEqual(2000);
    expect(deep.list).toHaveLength(30);
    expect(deep.f).toBeNull();
    expect(JSON.stringify(deep.n)).not.toContain('"h"');
    expect([usable({}), usable({ pages: [] }), usable({ pages: [{ sections: [] }] }), usable({ pages: [{ sections: [{}] }] })]).toEqual([false, false, false, true]);
  });

  it("an older page becomes the same site", () => {
    const made = sectionsOf({ title: "Nile", tagline: "Fresh", cta: "Ask", form: true, products: true, language: "en", faq: [{ q: "Open?", a: "Yes" }], sections: [{ heading: "What", body: "Coffee", items: ["Beans"] }] });
    expect(made.map((s) => s.type)).toEqual(["hero", "about", "products", "faq", "contact"]);
    const html = renderSite(site(made), { form: "/w/x", products: [{ name: "Latte", price: 80, description: null }], currency: "EGP" });
    for (const words of ["Fresh", "Beans", "Latte", "Open?", ">Ask</button>"]) expect(html).toContain(words);
  });
});
