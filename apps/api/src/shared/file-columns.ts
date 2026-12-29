/** What each file can carry, and the other words people use for the same thing. One list for the server and the browser. */

export const FILES = ["product", "service", "lead"] as const;
export type FileKind = (typeof FILES)[number];

/**
 * "categoryPath" and not "category": in a file of services "category" says online or offline.
 * A row with "variantOf" is a variation of that product, which is the only way to give red 5 pieces and blue 8.
 */
export const COLUMNS = {
  product: ["kind", "sku", "name", "description", "status", "price", "cost", "taxRate", "barcode", "uom", "balance", "minStock", "imageUrl", "dtype", "delivery", "deliveryValue", "categoryPath", "tags", "additions", "warehouseCode", "bin", "variantOf"],
  service: ["name", "description", "status", "cat", "type", "price", "cost", "taxRate", "durationMin", "maxAttendees", "platform", "taskType", "location", "availableTime", "clientLocationRequired", "imageUrl", "categoryPath", "tags", "additions"],
  lead: ["name", "company", "email", "phone", "industry", "source", "notes", "score", "value", "stage"],
} as const satisfies Record<FileKind, readonly string[]>;
/** What the screen calls each column. The words before a bracket or a dash also count when a header is matched. */
export const LABELS: Record<string, readonly [en: string, ar: string]> = {
  sku: ["SKU", "الكود (SKU)"], name: ["Name", "الاسم"], description: ["Description", "الوصف"], price: ["Price", "السعر"], cost: ["Cost", "التكلفة"], taxRate: ["Tax rate %", "نسبة الضريبة %"], uom: ["Unit", "الوحدة"],
  balance: ["Quantity", "الكمية"], minStock: ["Low-stock alert at", "التنبيه عند وصول المخزون إلى"], barcode: ["Barcode", "الباركود"], status: ["Status (active / inactive)", "الحالة (نشط / غير نشط)"], kind: ["Type — physical or digital (new rows only)", "النوع — مادي أو رقمي (للصفوف الجديدة فقط)"],
  dtype: ["Digital type (course / ebook / …)", "النوع الرقمي (دورة / كتاب / …)"], delivery: ["Digital delivery method", "طريقة التسليم الرقمي"], deliveryValue: ["Digital delivery link or code", "رابط التسليم الرقمي أو الكود"], imageUrl: ["Image link", "رابط الصورة"],
  categoryPath: ["Category (full path)", "التصنيف (المسار الكامل)"], tags: ["Tags", "الوسوم"], additions: ["Add-ons", "الإضافات"], warehouseCode: ["Warehouse (code)", "المستودع (الكود)"], bin: ["Bin (code)", "الرف (الكود)"], variantOf: ["Variation of — parent SKU", "شكل من — كود المنتج الأصلي"],
  type: ["Service type", "نوع الخدمة"], durationMin: ["Duration (minutes)", "المدة (بالدقائق)"], maxAttendees: ["Max attendees", "أقصى عدد للحضور"], platform: ["Meeting platform", "منصة الاجتماع"], taskType: ["Work type", "نوع العمل"], location: ["Location", "الموقع"], availableTime: ["Available time", "الأوقات المتاحة"],
  clientLocationRequired: ["At the customer (true / false)", "في موقع العميل (نعم / لا)"], company: ["Company", "الشركة"], email: ["Email", "البريد الإلكتروني"], phone: ["Phone", "الهاتف"], industry: ["Industry", "المجال"], source: ["Source", "المصدر"], notes: ["Notes", "ملاحظات"], score: ["Score (0–100)", "التقييم (0–100)"],
  value: ["Deal value", "قيمة الصفقة"], stage: ["Deal stage", "مرحلة الصفقة"],
};
/** Read, but not offered: it follows from the type. */
export const HIDDEN = ["cat"];
export const REQUIRED: Record<FileKind, readonly string[]> = { product: ["name", "price"], service: ["name", "price"], lead: ["name"] };

export const ROWS_MAX = 5000;

export const VALUES = {
  kind: ["physical", "digital"], status: ["active", "inactive"], dtype: ["course", "ebook", "software", "license", "other"], delivery: ["download_link", "portal_access", "sending_code"],
  uom: ["unit", "kg", "g", "litre", "box", "pack", "metre", "hour"], platform: ["zoom", "google_meet", "teams", "other"], type: ["time", "task", "instore", "onsite"],
  stage: ["new", "qualified", "proposal", "negotiation", "won", "lost"],
} as const;

/** Only words with one meaning. "Draft" is not here, because a draft may or may not be for sale. */
export const ALIASES: { [K in keyof typeof VALUES]?: Record<string, (typeof VALUES)[K][number]> } = {
  status: { enabled: "active", live: "active", published: "active", available: "active", نشط: "active", مفعل: "active", disabled: "inactive", archived: "inactive", hidden: "inactive", unpublished: "inactive", "غير نشط": "inactive", معطل: "inactive" },
  kind: { goods: "physical", stocked: "physical", shipped: "physical", مادي: "physical", virtual: "digital", downloadable: "digital", رقمي: "digital" },
  dtype: { licence: "license" },
  platform: { "microsoft teams": "teams", "ms teams": "teams", meet: "google_meet", gmeet: "google_meet", hangouts: "google_meet" },
  type: { session: "time", appointment: "time", booking: "time", deliverable: "task", "in person": "instore", "in branch": "instore", "at customer": "onsite", "at client": "onsite", field: "onsite" },
  uom: {
    piece: "unit", pieces: "unit", pcs: "unit", pc: "unit", each: "unit", ea: "unit", item: "unit", قطعة: "unit", kilogram: "kg", kilo: "kg", kgs: "kg", كجم: "kg", gram: "g", grams: "g", gm: "g",
    liter: "litre", liters: "litre", litres: "litre", ltr: "litre", meter: "metre", meters: "metre", metres: "metre", boxes: "box", carton: "box", packs: "pack", packet: "pack", hours: "hour", hr: "hour", hrs: "hour",
  },
  stage: { "proposal sent": "proposal", negotiating: "negotiation", "closed won": "won", "closed lost": "lost", جديد: "new", مؤهل: "qualified", "عرض سعر": "proposal", تفاوض: "negotiation", ناجحة: "won", خاسرة: "lost" },
};
