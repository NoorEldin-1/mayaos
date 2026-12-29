/** The sections the platform can open, close and give a budget: [key, name, how the AI calls of the section begin]. */
export const MODULES = [
  ["onboarding", "Onboarding & Prompts", "ai-onboarding"],
  ["operations-hub", "Operations Hub", "ai-operations-hub"],
  ["integrations", "Integrations", "ai-integrations"],
  ["support", "Support Engine", "ai-support-engine"],
  ["finance", "Finance", "ai-finance"],
  ["sales", "Sales", "ai-sales"],
  ["collections", "Collections", "ai-collections"],
  ["marketing", "Marketing", "ai-marketing"],
  ["warehouse", "Warehouse", "ai-warehouse"],
  ["products", "Products & Services", "ai-products"],
  ["reputation", "Reputation Intel", "ai-reputation"],
  ["google-scoring", "Google Scoring", "ai-google-scoring"],
  ["hr", "HR", "ai-hr"],
  ["time", "Time Management", "ai-time"],
  ["legal", "Legal Advisor", "ai-legal"],
  ["automations", "Smart Automations", "ai-automations"],
  ["usage", "Usage", "ai-usage"],
  ["call-center", "Voice / Call Center", "ai-voice-analysis"],
  ["business-intel", "Business Intelligence", "ai-business-intel"],
  ["evaluation", "Evaluation", "ai-evaluation"],
  ["agent", "AI Agent", "ai-agent"],
] as const;
export type ModuleKey = (typeof MODULES)[number][0];
export const MODULE_KEYS = MODULES.map(([key]) => key);

/** The longest beginning wins. Null for the website builder, which has a budget of its own. */
export function moduleOfFunction(fn: string | null | undefined): ModuleKey | null {
  if (!fn) return null;
  return [...MODULES].sort((a, b) => b[2].length - a[2].length).find(([, , prefix]) => fn.startsWith(prefix))?.[0] ?? null;
}
export const functionPrefix = (key: string): string | null => MODULES.find((m) => m[0] === key)?.[2] ?? null;

/** Sections whose screens had a name of their own before the list above. */
const FEATURE_MODULE: Record<string, ModuleKey> = {
  content: "marketing", ads: "marketing", calls: "call-center", inbox: "operations-hub", conversations: "operations-hub", operations: "operations-hub", google: "google-scoring",
  crm: "sales", stock: "warehouse", purchasing: "warehouse",
};
/** "content" writes its calls under "ai-marketing". */
export function functionOfFeature(feature: string): string {
  const key = FEATURE_MODULE[feature] ?? feature;
  return functionPrefix(key) ?? `ai-${key}`;
}
/** The name the rules and models of the platform admin use for a section. */
export const featureOfModule = (key: string): string => ({ "operations-hub": "inbox", "call-center": "calls" })[key] ?? key;
