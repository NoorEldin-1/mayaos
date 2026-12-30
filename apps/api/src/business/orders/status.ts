/** Goods: held, fetched, packed, sent, handed over. */
export const PHYSICAL = ["new", "picking", "packing", "packed", "shipped", "delivered"] as const;
/** Work: asked for, given a time, being done, done. One job of an order goes through the same words. */
export const SERVICE = ["requested", "scheduled", "in_progress", "completed"] as const;
export const CANCELLED = "cancelled";
export const STATUSES = [...PHYSICAL, ...SERVICE, CANCELLED] as const;
/** Finished well, which a cancelled order is not. */
export const FULFILLED = ["delivered", "completed"];
export const TERMINAL = [...FULFILLED, CANCELLED];
export const OPEN = ["new", "picking", "packing", "packed", "shipped", "requested", "scheduled", "in_progress"];
/** The pieces are promised to the order and still on the shelf. */
export const RESERVING = ["new", "picking", "packing", "packed"];
/** The box is closed: what is said to be in it no longer changes. */
export const LOCKED = ["packed", "shipped", ...TERMINAL];
export const JOB_OPEN = ["requested", "scheduled", "in_progress"];
/** Labels may be made or made again. */
export const PARCELABLE = ["picking", "packing"];

export const STAGES = ["picking", "packing", "shipping", "delivery", "service"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_OF: Record<string, Stage> = { new: "picking", picking: "picking", packing: "packing", packed: "shipping", shipped: "delivery" };
const STAGE_FOR: Record<string, Stage> = { "new>picking": "picking", "picking>packing": "picking", "packing>packed": "packing", "packed>shipped": "shipping", "shipped>delivered": "delivery" };
/** There is nothing to scan yet on a new order: it is claimed from the queue. */
const SCANNABLE = ["picking>packing", "packing>packed", "packed>shipped", "shipped>delivered"];
/** The order moves by itself once every one of its boxes was scanned. */
const AUTO = ["packing>packed", "packed>shipped"];

export const PAYMENTS = ["unpaid", "link_sent", "partial", "paid", "refunded"] as const;
export const METHODS = ["cash", "card", "bank_transfer", "cod", "online"] as const;
export const KINDS = ["physical", "digital", "service", "mixed"] as const;

interface Moving { kind: string; status: string }
/** An order with both goods and work follows its goods; its jobs run beside it and hold back only the last step. */
export const flowFor = (kind: string): readonly string[] => (kind === "service" ? SERVICE : PHYSICAL);
export function nextOf({ kind, status }: Moving): string | null {
  const flow = flowFor(kind);
  const at = flow.indexOf(status);
  return at < 0 ? null : flow[at + 1] ?? null;
}
export const stageFor = (from: string, to: string): Stage | null => STAGE_FOR[`${from}>${to}`] ?? null;
export const scannable = (from: string, to: string): boolean => SCANNABLE.includes(`${from}>${to}`);
export const autoAdvances = (from: string, to: string): boolean => AUTO.includes(`${from}>${to}`);

/** Every step up to there, so that a jump still does what each step does. Empty when it goes back or nowhere. */
export function pathTo({ kind, status }: Moving, to: string): string[] {
  const flow = flowFor(kind);
  const [start, end] = [flow.indexOf(status), flow.indexOf(to)];
  return start < 0 || end <= start ? [] : flow.slice(start + 1, end + 1);
}

export function nextJob(from: string | null): string | null {
  const at = (SERVICE as readonly (string | null)[]).indexOf(from);
  return at < 0 ? null : SERVICE[at + 1] ?? null;
}

/** An order that is only work is wherever its jobs are; nobody sets it by hand. */
export function projectJobs(jobs: (string | null)[]): string {
  const live = jobs.filter((j): j is string => Boolean(j) && j !== CANCELLED);
  if (!live.length) return jobs.length ? CANCELLED : "requested";
  if (live.includes("in_progress")) return "in_progress";
  if (live.every((j) => j === "completed")) return "completed";
  return live.every((j) => j === "scheduled" || j === "completed") ? "scheduled" : "requested";
}

export const stampsFor = (status: string): { delivered_at?: Date; completed_at?: Date } => (status === "delivered" ? { delivered_at: new Date() } : status === "completed" ? { completed_at: new Date() } : {});

/** What the order is, from what is on it. */
export function kindOf(kinds: string[]): string {
  const goods = kinds.some((k) => k === "physical" || k === "digital");
  if (kinds.includes("service")) return goods ? "mixed" : "service";
  return kinds.includes("physical") ? "physical" : "digital";
}
