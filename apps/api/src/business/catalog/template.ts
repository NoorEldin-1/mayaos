/** The fields every workspace starts with. Raise VERSION when it changes and every workspace gets the new ones. */
export const VERSION = 2;
export const ENTITY_TYPES = ["product_physical", "product_digital", "service", "warehouse", "product_variant"] as const;
/** A variation has no form of its own in the settings. */
export const SHOWN_TYPES = ["product_physical", "product_digital", "service", "warehouse"] as const;

/** Tracking where stock sits is one decision: a warehouse without a place in it can never be saved. */
const LINKED: Record<string, string[][]> = { product_physical: [["warehouseId", "binId"]] };
export const partnersOf = (entity: string, key: string): string[] => (LINKED[entity] ?? []).filter((g) => g.includes(key)).flatMap((g) => g.filter((k) => k !== key));

export interface Seed {
  key: string;
  tier: "system" | "core";
  type: string;
  group: string;
  options?: string[];
  source?: string;
  value?: unknown;
  validation?: Record<string, unknown>;
  when?: string;
  /** r: required, t: in the table, f: filter, s: search, o: read only, a: the AI may fill it, k: the assistant may tell it. */
  is?: string;
}

const f = (tier: Seed["tier"], key: string, type: string, group: string, is = "", more: Partial<Seed> = {}): Seed => ({ tier, key, type, group, is, ...more });
const sys = f.bind(null, "system");
const core = f.bind(null, "core");
const NAME = sys("name", "text", "basics", "rtsk");
const SKU = sys("sku", "text", "basics", "ts");
const STATUS = sys("status", "select", "basics", "tf", { options: ["active", "inactive"], value: "active" });
const PRICE = sys("price", "currency", "pricing", "rt");
const COMMON = [
  core("description", "textarea", "basics", "sak"), core("imageUrl", "image", "basics"),
];
const MONEY = [core("cost", "currency", "pricing", "t"), core("taxRate", "decimal", "pricing", "", { validation: { min: 0, max: 100, precision: 2 } })];
const FILED = [core("categoryId", "category", "basics", "tf", { source: "categories" }), core("tags", "tags", "basics", "tf", { source: "tags" })];

export const TEMPLATE: Record<(typeof ENTITY_TYPES)[number], Seed[]> = {
  product_physical: [
    NAME, SKU, sys("kind", "select", "basics", "tfo", { options: ["physical", "digital"] }), STATUS, PRICE,
    sys("balance", "number", "stock", "t", { value: 0 }),
    sys("stockStatus", "select", "stock", "tfo", { options: ["in_stock", "low_stock", "out_of_stock", "discontinued", "quarantine"] }),
    ...COMMON, ...MONEY,
    core("minStock", "number", "stock", "", { value: 0, validation: { min: 0, integer: true } }),
    core("uom", "select", "stock", "", { options: ["unit", "kg", "g", "litre", "box", "pack", "metre", "hour"], value: "unit" }),
    core("barcode", "text", "stock", "s"),
    core("warehouseId", "reference", "stock", "f", { source: "warehouses" }), core("binId", "reference", "stock", "", { source: "bins" }),
    ...FILED,
  ],
  product_digital: [
    NAME, SKU, STATUS, PRICE,
    sys("delivery", "select", "delivery", "", { options: ["download_link", "portal_access", "sending_code"] }), sys("sold", "number", "delivery", "to"),
    ...COMMON, core("dtype", "select", "basics", "tf", { options: ["course", "ebook", "software", "license", "other"], value: "course" }),
    ...MONEY, core("deliveryValue", "text", "delivery"), ...FILED,
  ],
  service: [
    NAME, sys("cat", "select", "basics", "tfo", { options: ["online", "offline"] }), sys("type", "select", "basics", "tf", { options: ["time", "task", "instore", "onsite"] }), STATUS, PRICE,
    COMMON[0], ...MONEY,
    core("employeeId", "reference", "details", "t", { source: "employees", when: "time" }),
    core("durationMin", "number", "details", "r", { when: "time", value: 60, validation: { min: 1, integer: true } }),
    core("maxAttendees", "number", "details", "r", { when: "time", value: 1, validation: { min: 1, integer: true } }),
    core("platform", "select", "details", "", { when: "time", options: ["zoom", "google_meet", "teams", "other"], value: "google_meet" }),
    core("taskType", "text", "details", "r", { when: "task" }),
    core("location", "text", "details", "r", { when: "instore" }), core("availableTime", "text", "details", "", { when: "instore" }),
    core("clientLocationRequired", "boolean", "details", "", { when: "onsite" }), ...FILED,
  ],
  warehouse: [
    sys("name", "text", "basics", "rts"), sys("code", "text", "basics", "rts"), sys("status", "select", "basics", "tf", { options: ["active", "maintenance", "inactive"], value: "active" }),
    sys("skuCount", "number", "basics", "to"), sys("totalQty", "number", "basics", "to"), sys("lowStockCount", "number", "basics", "o"), sys("outOfStockCount", "number", "basics", "o"),
    core("address", "text", "contact", "s"), core("managerId", "reference", "contact", "ts", { source: "employees" }), core("contact", "text", "contact"),
  ],
  product_variant: [
    sys("sku", "text", "basics", "ts"), STATUS, core("price", "currency", "pricing", "t"), core("cost", "currency", "pricing"), core("barcode", "text", "basics", "s"), core("imageUrl", "image", "basics"),
  ],
};
