import { type Bag, type Lang, type SectionType, starter } from "./structure";

type Two = [en: string, ar: string];
interface Template {
  label: Two;
  category: Two;
  blurb: Two;
  brand: { primary: string; accent: string; font: string };
  pages: { title: Two; slug: string; sections: [type: SectionType, summary: string, more?: Bag][] }[];
}
const HOME: Two = ["Home", "الرئيسية"];
const split = { variant: "split" };
const right = { variant: "image-right" };

/** Where a site can start: the order of its sections and a look. The AI writes every word for the business. */
export const TEMPLATES: Record<string, Template> = {
  landing: {
    label: ["Landing page", "صفحة هبوط"], category: ["Landing", "صفحات هبوط"], blurb: ["One focused page for a product or a campaign.", "صفحة واحدة مركزة لمنتج أو حملة."], brand: { primary: "#1f3a8a", accent: "#0e7490", font: "Sora" },
    pages: [{ title: HOME, slug: "home", sections: [["hero", "The offer in one line, and what to do next"], ["logos", "Companies that use it"], ["features", "Three reasons to choose it"], ["stats", "Results in numbers"], ["testimonials", "What customers wrote"], ["cta", "One last invitation"]] }],
  },
  saas: {
    label: ["Software product", "منتج برمجي"], category: ["Software", "برمجيات"], blurb: ["A product site with prices and proof.", "موقع منتج بالأسعار وآراء العملاء."], brand: { primary: "#4338ca", accent: "#be185d", font: "Space Grotesk" },
    pages: [{ title: HOME, slug: "home", sections: [["hero", "What the product does, and a way to try it", split], ["logos", "Teams that use it"], ["features", "Four things it does well"], ["stats", "The product in numbers"], ["pricing", "The plans and what each one includes"], ["testimonials", "What teams wrote"], ["cta", "Start now"]] }],
  },
  business: {
    label: ["Company", "شركة"], category: ["Business", "شركات"], blurb: ["Several pages: home, about and contact.", "عدة صفحات: الرئيسية ومن نحن وتواصل معنا."], brand: { primary: "#115e59", accent: "#b45309", font: "Manrope" },
    pages: [
      { title: HOME, slug: "home", sections: [["hero", "What the company does, in one line", split], ["features", "The services"], ["stats", "The company in numbers"], ["cta", "An invitation to talk"]] },
      { title: ["About", "من نحن"], slug: "about", sections: [["about", "The story of the company"]] },
      { title: ["Contact", "تواصل معنا"], slug: "contact", sections: [["contact", "How to reach the company"]] },
    ],
  },
  agency: {
    label: ["Agency or studio", "وكالة أو استوديو"], category: ["Agency", "وكالات"], blurb: ["Services, selected work and clients.", "الخدمات وأعمال مختارة والعملاء."], brand: { primary: "#111827", accent: "#be123c", font: "Syne" },
    pages: [{ title: HOME, slug: "home", sections: [["hero", "A confident line about the studio"], ["features", "What the studio does"], ["gallery", "Selected projects"], ["testimonials", "What clients wrote"], ["cta", "Start a project"]] }],
  },
  restaurant: {
    label: ["Restaurant", "مطعم"], category: ["Restaurant", "مطاعم"], blurb: ["Signature dishes, the story and how to book.", "الأطباق المميزة والقصة وطريقة الحجز."], brand: { primary: "#991b1b", accent: "#b45309", font: "Fraunces" },
    pages: [{ title: HOME, slug: "home", sections: [["hero", "The cuisine and the mood, and a way to book a table"], ["about", "The story of the kitchen", right], ["gallery", "Signature dishes"], ["products", "The menu, from the catalog"], ["testimonials", "What guests wrote"], ["contact", "Where it is and how to book"]] }],
  },
  portfolio: {
    label: ["Portfolio", "معرض أعمال"], category: ["Portfolio", "معارض أعمال"], blurb: ["Your work, for freelancers and designers.", "أعمالك، للمستقلين والمصممين."], brand: { primary: "#18181b", accent: "#7e22ce", font: "Playfair Display" },
    pages: [{ title: HOME, slug: "home", sections: [["hero", "The name and what they make"], ["gallery", "Recent projects"], ["about", "A short biography", right], ["contact", "How to work together"]] }],
  },
  store: {
    label: ["Store", "متجر"], category: ["Store", "متاجر"], blurb: ["Your products and why to buy from you.", "منتجاتك ولماذا يشتري الناس منك."], brand: { primary: "#075985", accent: "#b45309", font: "Outfit" },
    pages: [{ title: HOME, slug: "home", sections: [["hero", "What the store sells", split], ["gallery", "Featured products"], ["products", "The catalog with its prices"], ["features", "Delivery, payment and returns, only as the business states them"], ["cta", "Order now"]] }],
  },
  event: {
    label: ["Event or conference", "فعالية أو مؤتمر"], category: ["Events", "فعاليات"], blurb: ["A page for a conference, a launch or a meetup.", "صفحة لمؤتمر أو إطلاق أو لقاء."], brand: { primary: "#1d4ed8", accent: "#0e7490", font: "Archivo" },
    pages: [{ title: HOME, slug: "home", sections: [["hero", "The event, its date and its place, and a way to register"], ["stats", "The event in numbers"], ["features", "What is on the agenda"], ["testimonials", "What speakers or guests said"], ["cta", "Keep a seat"]] }],
  },
  personal: {
    label: ["Personal page", "صفحة شخصية"], category: ["Personal", "شخصي"], blurb: ["A clean personal site or résumé.", "موقع شخصي أو سيرة ذاتية بشكل بسيط."], brand: { primary: "#334155", accent: "#0f766e", font: "Epilogue" },
    pages: [{ title: HOME, slug: "home", sections: [["hero", "The person, what they do and for whom", split], ["about", "Background and skills"], ["stats", "Experience in numbers"], ["contact", "How to connect"]] }],
  },
  clinic: {
    label: ["Clinic", "عيادة"], category: ["Health", "صحة"], blurb: ["Services, the doctors and booking a visit.", "الخدمات والأطباء وحجز الزيارة."], brand: { primary: "#155e75", accent: "#047857", font: "Plus Jakarta Sans" },
    pages: [{ title: HOME, slug: "home", sections: [["hero", "The care the clinic gives, and a way to book", split], ["features", "The services of the clinic"], ["stats", "The clinic in numbers"], ["testimonials", "What patients wrote"], ["contact", "Where it is and how to book"]] }],
  },
};

const at = (lang: Lang): 0 | 1 => (lang === "ar" ? 1 : 0);

/** What the AI fills in: the flow, with a line about each section. */
export const starterPlan = (t: Template): Bag => ({ pages: t.pages.map((p) => ({ title: p.title[0], slug: p.slug, sections: p.sections.map(([type, summary, more]) => ({ type, summary, ...more })) })) });
/** The same flow with words that say what belongs there, for the picture in the gallery. */
export const sample = (t: Template, lang: Lang): Bag => ({ pages: t.pages.map((p) => ({ title: p.title[at(lang)], nav_label: p.title[at(lang)], slug: p.slug, sections: p.sections.map(([type, , more]) => ({ ...starter(type, lang), ...more })) })) });
