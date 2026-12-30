import type { Plan } from "../../billing/plans";

/** How sure the search must be. The platform admin can move the first two without a deploy. */
export const SEARCH = {
  include: 0.6, answer: 0.65, medium: 0.75, high: 0.85, top3: 0.75, retry: 0.75, topK: 5, topKReview: 8,
  weights: { similarity: 0.6, authority: 0.25, recency: 0.15 },
  recency: { fresh: 0.15, known: 0.1, old: 0.05 },
} as const;

/** What the adviser does not answer, and how sure it must be to say so. */
export const REFUSALS = { criminal: 0.7, family_personal: 0.75, active_lawsuit: 0.7, complex_tax: 0.6, religious_ruling: 0.8 } as const;
export type Refusal = keyof typeof REFUSALS;
export const REFUSAL_KEYS = Object.keys(REFUSALS) as Refusal[];
export const MODES = ["strict", "moderate", "lenient"] as const;
export type Lang = "ar" | "en";

export const INGEST = { maxFile: 50 * 1024 * 1024, minChars: 200, window: 9000, maxWindows: 80 } as const;
/** Letters of one page, for the limits of a review. */
export const PAGE = 1800;
export const QUEUE_DAYS = 180;

export interface Allowed {
  chat_enabled: boolean;
  review_enabled: boolean;
  /** Null means no limit. */
  messages_per_day: number | null;
  conversations_per_month: number | null;
  reviews_per_month: number | null;
  review_max_pages: number | null;
}
const NOTHING: Allowed = { chat_enabled: false, review_enabled: false, messages_per_day: 0, conversations_per_month: 0, reviews_per_month: 0, review_max_pages: 0 };
const MIDDLE: Allowed = { chat_enabled: true, review_enabled: true, messages_per_day: 100, conversations_per_month: 50, reviews_per_month: 15, review_max_pages: 100 };
/** Until the platform admin writes something else on the plan, under "legal". */
export const PLAN_LEGAL: Record<Plan | "FREE", Allowed> = {
  FREE: NOTHING,
  STANDARD: { chat_enabled: true, review_enabled: true, messages_per_day: 25, conversations_per_month: 5, reviews_per_month: 3, review_max_pages: 20 },
  PRO: MIDDLE,
  TEAM: MIDDLE,
  ULTIMATE: { chat_enabled: true, review_enabled: true, messages_per_day: null, conversations_per_month: null, reviews_per_month: null, review_max_pages: 500 },
};

export const PAPER_KINDS = ["contract", "nda", "msa", "dpa", "sow", "employment", "service", "lease", "policy", "terms", "other"] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];

export const DISCLAIMER: Record<"standard" | "review", Record<Lang, string>> = {
  standard: {
    ar: "هذه معلومات إرشادية عامة، وليست استشارة قانونية رسمية. للحالات الخاصة، استشر محاميًا مرخصًا.",
    en: "This is general informational guidance, not formal legal advice. For your specific situation, consult a licensed attorney.",
  },
  review: {
    ar: "هذه المراجعة إرشادية فقط ولا تُعد استشارة قانونية. لا توقّع هذا المستند قبل مراجعة محامٍ مرخص.",
    en: "This review is informational only and is not legal advice. Do not sign this document before it is reviewed by a licensed attorney.",
  },
};
export const REFUSED: Record<Refusal, Record<Lang, string>> = {
  criminal: { ar: "هذا سؤال يتعلق بمسألة جنائية تتطلب محاميًا جنائيًا مرخصًا في أقرب وقت. لا نقدم إرشادًا في المسائل الجنائية.", en: "This concerns a criminal matter that requires a licensed criminal attorney promptly. We do not provide guidance on criminal matters." },
  family_personal: { ar: "مسائل الأحوال الشخصية (الطلاق والحضانة والميراث) تتطلب محامي أحوال شخصية مختصًا.", en: "Personal-status matters (divorce, custody, inheritance) require a personal-status specialist." },
  active_lawsuit: { ar: "بما أن هناك دعوى قضائية قائمة، ارجع إلى محاميك الحالي. لا نقدم آراء خارجية أثناء التقاضي.", en: "Since you are in an active lawsuit, please rely on your current attorney. We do not provide outside opinions during litigation." },
  complex_tax: { ar: "التخطيط الضريبي المعقد يتطلب محاسبًا قانونيًا معتمدًا.", en: "Complex tax planning requires a licensed CPA." },
  religious_ruling: { ar: "طلبات الفتوى والأحكام الشرعية تُوجه إلى دار الإفتاء أو الجهة الدينية الرسمية.", en: "Fatwa and religious-ruling requests should be directed to the official religious authority." },
};
export const NO_INFO: Record<Lang, string> = {
  ar: "لا تتوفر لدينا معلومات كافية في مكتبة القوانين للإجابة عن هذا السؤال حاليًا. سُجّل سؤالك، وسنخبرك إذا أُضيفت مصادر تجيب عنه.",
  en: "We do not currently have enough information in the legal library to answer this question. Your question has been logged, and we will tell you if sources that answer it are added.",
};

export const KINDS = ["countries", "document_types", "topics", "authorities"] as const;
export type Kind = (typeof KINDS)[number];
interface Term { code: string; en: string; ar: string; details?: Record<string, unknown> }
/** Where the lists begin. The platform admin changes them from then on. */
export const FIRST_TERMS: Record<Kind, Term[]> = {
  countries: [
    { code: "SA", en: "Saudi Arabia", ar: "المملكة العربية السعودية", details: { flag: "🇸🇦", primary_language: "ar", secondary_language: "en", legal_system: "sharia+civil" } },
    { code: "AE", en: "United Arab Emirates", ar: "الإمارات العربية المتحدة", details: { flag: "🇦🇪", primary_language: "ar", secondary_language: "en", legal_system: "civil" } },
    { code: "EG", en: "Egypt", ar: "مصر", details: { flag: "🇪🇬", primary_language: "ar", secondary_language: "en", legal_system: "civil" } },
  ],
  document_types: [
    { code: "constitution", en: "Constitution", ar: "دستور", details: { weight: 1 } }, { code: "law", en: "Law", ar: "قانون أو نظام", details: { weight: 0.9 } }, { code: "regulation", en: "Regulation", ar: "لائحة تنفيذية", details: { weight: 0.7 } },
    { code: "international", en: "International treaty", ar: "اتفاقية دولية", details: { weight: 0.6 } }, { code: "ministerial_decision", en: "Ministerial decision", ar: "قرار وزاري", details: { weight: 0.5 } },
    { code: "court_ruling", en: "Court ruling", ar: "حكم قضائي", details: { weight: 0.4 } }, { code: "fatwa", en: "Fatwa", ar: "فتوى", details: { weight: 0.3 } },
  ],
  topics: [
    { code: "labor_law", en: "Labor law", ar: "قانون العمل", details: { keywords_ar: ["عمل", "موظف", "راتب", "إجازة", "فصل", "عقد عمل", "مكافأة نهاية الخدمة"], keywords_en: ["employment", "salary", "leave", "termination", "end of service"] } },
    { code: "tax", en: "Tax", ar: "الضرائب", details: { keywords_ar: ["ضريبة", "زكاة", "قيمة مضافة", "إقرار ضريبي"], keywords_en: ["tax", "vat", "zakat", "return"] } },
    { code: "commercial", en: "Commercial", ar: "التجاري", details: { keywords_ar: ["تجاري", "سجل تجاري", "ترخيص"], keywords_en: ["commercial", "license", "registration"] } },
    { code: "contracts", en: "Contracts", ar: "العقود", details: { keywords_ar: ["عقد", "اتفاقية", "بند", "التزام"], keywords_en: ["contract", "agreement", "clause", "obligation"] } },
    { code: "corporate", en: "Corporate", ar: "الشركات", details: { keywords_ar: ["شركة", "مساهم", "مجلس إدارة", "حوكمة"], keywords_en: ["company", "shareholder", "board", "governance"] } },
    { code: "ip", en: "Intellectual property", ar: "الملكية الفكرية", details: { keywords_ar: ["علامة تجارية", "براءة", "حقوق نشر", "ملكية فكرية"], keywords_en: ["trademark", "patent", "copyright"] } },
    { code: "data_protection", en: "Data protection", ar: "حماية البيانات", details: { keywords_ar: ["بيانات", "خصوصية", "حماية البيانات"], keywords_en: ["data", "privacy", "pdpl"] } },
    { code: "consumer_rights", en: "Consumer rights", ar: "حقوق المستهلك", details: { keywords_ar: ["مستهلك", "ضمان", "استرجاع"], keywords_en: ["consumer", "warranty", "refund"] } },
  ],
  authorities: [
    { code: "sa_mhrsd", en: "Ministry of Human Resources", ar: "وزارة الموارد البشرية والتنمية الاجتماعية", details: { country: "SA", type: "ministry" } }, { code: "sa_zatca", en: "ZATCA", ar: "هيئة الزكاة والضريبة والجمارك", details: { country: "SA", type: "agency" } },
    { code: "sa_mci", en: "Ministry of Commerce", ar: "وزارة التجارة", details: { country: "SA", type: "ministry" } }, { code: "ae_moec", en: "Ministry of Economy", ar: "وزارة الاقتصاد", details: { country: "AE", type: "ministry" } },
  ],
};
