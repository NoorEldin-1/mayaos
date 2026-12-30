import { z } from "zod";
import { parseDay } from "../business/support";
import { PAPER_KINDS } from "../business/legal/config";

const text = (max = 255) => z.string().min(1).max(max);
const maybe = (max = 255) => z.string().max(max).nullish();
const day = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!);
const url = z.url("The link is not valid.").max(2048).startsWith("http", "The link is not valid.").nullish();
const price = z.coerce.number().min(0).max(100_000).nullish();
export const FEATURES = ["all", "content", "ads", "inbox", "marketing", "sales", "support", "legal", "hr", "calls", "website", "reputation", "agent", "automations"] as const;

export interface PlatformResource {
  model: "ai_models" | "platform_prompts" | "legal_sources" | "announcements" | "status_incidents" | "customer_stories";
  label: string;
  schema: z.ZodObject;
  search: string[];
  filters?: string[];
  order?: object[];
}

/** Tables that belong to the platform and not to a workspace. Only platform admins reach them. */
export const PLATFORM_RESOURCES: Record<string, PlatformResource> = {
  models: {
    model: "ai_models", label: "name", search: ["name", "notes"], filters: ["kind"], order: [{ active: "desc" }, { name: "asc" }],
    schema: z.object({ name: z.string().max(100).regex(/^[\w.:/-]+$/, "Write the exact name the AI service uses, without spaces."), kind: z.enum(["text", "image"]).optional(), input_price: price, output_price: price, image_price: price, active: z.boolean().optional(), notes: maybe(1000),
      provider: z.enum(["openai", "gemini", "claude", "cloudflare", "cloudflare_run"]).nullish(), cost_multiplier: z.coerce.number().min(0).max(1000).optional(), is_default: z.boolean().optional(), sort: z.coerce.number().int().min(0).max(10_000).optional() }),
  },
  prompts: {
    model: "platform_prompts", label: "title", search: ["title", "body"], filters: ["kind", "feature"], order: [{ kind: "asc" }, { created_at: "desc" }],
    schema: z.object({ title: text(), kind: z.enum(["starter", "rule"]).optional(), feature: z.enum(FEATURES).optional(), language: z.enum(["ar", "en"]).nullish(), body: text(4000), active: z.boolean().optional() }),
  },
  sources: {
    model: "legal_sources", label: "title", search: ["title", "body", "country"], filters: ["kind"], order: [{ title: "asc" }],
    schema: z.object({ title: text(), country: maybe(), kind: z.enum(["all", ...PAPER_KINDS]).optional(), body: text(30_000), source_url: url, reviewed_on: day.nullish(), active: z.boolean().optional() }),
  },
  announcements: {
    model: "announcements", label: "title", search: ["title", "description"],
    schema: z.object({ title: text(), title_ar: maybe(), description: maybe(1000), description_ar: maybe(1000), color: z.enum(["INFO", "WARNING", "SUCCESS"]).optional(), active: z.boolean().optional(), ends_on: day.nullish() }),
  },
  incidents: {
    model: "status_incidents", label: "title", search: ["title", "body"], filters: ["state"], order: [{ started_at: "desc" }],
    schema: z.object({ title: text(), title_ar: maybe(), body: text(3000), body_ar: maybe(3000), state: z.enum(["investigating", "monitoring", "resolved"]).optional() }),
  },
  stories: {
    model: "customer_stories", label: "company", search: ["company", "quote", "person"],
    schema: z.object({
      company: text(), sector: maybe(), sector_ar: maybe(), quote: text(1500), quote_ar: maybe(1500), person: maybe(), role: maybe(), role_ar: maybe(), website: url, consent: z.boolean().optional(), published: z.boolean().optional(),
    }),
  },
};
