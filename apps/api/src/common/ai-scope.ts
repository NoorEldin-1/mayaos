import { AsyncLocalStorage } from "async_hooks";

/** Who an AI call is made for. Set per request by the auth guard, and by hand for background work. */
export interface AiScope {
  organizationId: string | null;
  userId: string | null;
  feature: string;
}
export const aiScope = new AsyncLocalStorage<AiScope>();

export interface AiCall {
  model: string;
  input?: number;
  output?: number;
  images?: number;
  /** For a price that does not follow from the tokens, such as a minute of sound. */
  cost?: number;
  provider?: string;
  fn?: string;
  skill?: string;
  source?: "api" | "batch";
  requested_model?: string;
  /** Who it is for, when that is not the request under way. */
  by?: AiScope;
}

/** Filled in by QuotaService and UsageMeter; code that calls a model without Nest's injection reports here too. */
export const aiMeter: { check: () => Promise<void>; record: (call: AiCall) => Promise<void> } = {
  check: async () => undefined,
  record: async () => undefined,
};

/** Filled in by PlatformService: what the owner of the platform decided about the AI. */
export const aiPolicy: {
  check: () => Promise<void>;
  /** Empty when nothing was chosen. */
  model: (kind: "text" | "reasoning" | "image", feature: string) => Promise<string>;
  rules: (feature: string) => Promise<string[]>;
  /** Filled in by WorkspacePrompts: how the AI of this workspace speaks in a section. Empty until it has a library of its own. */
  persona: (organizationId: string | null, feature: string) => Promise<string>;
  price: (model: string) => Promise<{ input: number | null; output: number | null; image: number | null; multiplier: number } | null>;
} = { check: async () => undefined, model: async () => "", rules: async () => [], persona: async () => "", price: async () => null };

const FEATURES: Record<string, string> = {
  ai: "content", strategy: "content", ads: "ads", "meta-ads-manager": "ads", "tiktok-ads": "ads", "linkedin-ads": "ads", "twitter-ads": "ads", "google-ads": "ads",
};

/** "/api/legal/draft" belongs to "legal". */
export function featureOf(path: string): string {
  const [, , first, second] = path.split("/");
  // "/api/app/sales/run" and "/api/v1/sales/run" are requests to Sales.
  const part = (first === "app" || first === "v1" ? second : first) ?? "other";
  return FEATURES[part] ?? (part.includes("ads") ? "ads" : part);
}
