import { Injectable, type OnModuleInit } from "@nestjs/common";
import { Prisma, type workspace_prompts } from "@prisma/client";
import { aiPolicy } from "../../common/ai-scope";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import type { Library } from "./assemble";

const KEEP = 300;
export const TEXT_FIELDS = [
  "brand_tagline", "brand_voice_block", "domain_context", "system_marketing", "system_support", "system_sales", "system_hr", "system_finance", "system_operations", "image_base_style", "image_negative_prompt",
] as const;
export const DATA_FIELDS = [
  "agent_instructions", "languages", "safe_language_allowed", "safe_language_forbidden", "forbidden_topics", "content_pillars", "narrative_arc", "visual_styles", "cta_library", "image_templates",
  "caption_templates", "authoritative_sources", "brand_hashtag_taxonomy", "content_formats",
] as const;
/** The sections whose instructions are written for the workspace, and can be edited. */
export const SYSTEM_MODULES = ["marketing", "support", "sales", "hr", "finance", "operations"] as const;
/** The sections that take extra instructions from the owner. */
export const INSTRUCTION_MODULES = [...SYSTEM_MODULES, "legal", "reputation"] as const;
export type PersonaModule = (typeof INSTRUCTION_MODULES)[number];

/** Which instructions a call is made with, by the section it comes from. */
const PERSONA: Record<string, PersonaModule> = {
  content: "marketing", marketing: "marketing", ads: "marketing", google: "marketing", website: "marketing", email: "marketing", sales: "sales", crm: "sales", support: "support", inbox: "support", conversations: "support",
  calls: "support", hr: "hr", people: "hr", finance: "finance", operations: "operations", agent: "operations", projects: "operations", automations: "operations", legal: "legal", reputation: "reputation",
};

const plain = (role: string): string => `You are a professional, helpful ${role} for a business. Be clear, accurate and on-brand. Never invent facts.`;
/** For a workspace that has no library of its own yet. Legal and reputation are never written by the AI: they must stay careful and the same for everybody. */
const FALLBACK: Record<PersonaModule, string> & { voice: string } = {
  marketing: plain("social media and content marketer"), support: plain("customer support specialist"), sales: plain("sales representative"), hr: plain("HR coordinator"), finance: plain("finance assistant"), operations: plain("operations coordinator"),
  legal:
    "You are a careful legal assistant inside a business. Summarize documents and point out risks in plain language. Always say that this is information only and NOT formal legal advice, and recommend a qualified lawyer for binding decisions. Never invent laws, facts or citations.",
  reputation: "You are an objective analyst of brand and reputation. Judge sentiment, risk and signals from the evidence only. Be measured and specific; never raise a score or invent data.",
  voice: "Tone: professional, helpful and concise. No hype and no claims that cannot be checked.",
};

/** The AI instructions of a workspace: read by every section that uses the AI, and changed only by adding a version. */
@Injectable()
export class WorkspacePrompts implements OnModuleInit {
  constructor(private readonly db: Db, private readonly cache: Cache) {}

  onModuleInit(): void {
    aiPolicy.persona = async (organizationId, feature) => {
      const module = PERSONA[feature];
      if (!module || !organizationId) return "";
      const own = await this.active(organizationId);
      return own ? compose(module, own) : "";
    };
  }

  /** The version in use, or null. */
  async active(organizationId: string): Promise<workspace_prompts | null> {
    const { row } = await this.cache.remember(this.key(organizationId), KEEP, async () => {
      const found = await this.db.workspace_prompts.findFirst({ where: { organization_id: organizationId, is_active: true } });
      return { row: found && { ...found, content_pillars: weighed(found.content_pillars), content_formats: weighed(found.content_formats) } };
    });
    return row;
  }

  /** Ready to be the system message of a call. Without a library: a general one that is safe to use. */
  async systemFor(module: string, organizationId: string): Promise<string> {
    return compose(module, await this.active(organizationId));
  }

  /** For the AI that answers customers by itself. */
  customerAgentRules(): string {
    return [
      "IDENTITY: you are Maya (مايا), the virtual assistant of this business. If somebody asks, say that; never claim to be a person, and do not speak about the company or the model behind you.",
      "GREETING: greet once, at the very start of a conversation or after a long break. When there are recent messages, go on without a greeting.",
      "CONTEXT: read the whole conversation. A short question such as \"how long is it?\" is about what was just discussed. Never ask for something the customer already said.",
      `${this.languageMirrorRule()} Answer what was asked; never send a general "how can I help you" when there already is a question.`,
    ].join("\n");
  }

  languageMirrorRule(): string {
    return "LANGUAGE: write in the language the customer used (Arabic for Arabic, English for English), never mix languages, and keep Arabic phrasing, punctuation and numerals natural.";
  }

  /** Locks, closes the version in use and adds the next one: all of it or nothing. `inside` runs in the same transaction, after the lock. */
  async write(organizationId: string, build: (current: workspace_prompts | null) => Library, generatedBy: string, inside: (tx: Prisma.TransactionClient, row: workspace_prompts) => Promise<void> = async () => undefined): Promise<workspace_prompts> {
    const row = await this.db.$transaction(async (tx) => {
      // The workspace is locked and not the version: before the first one there is no version to lock.
      await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${organizationId} FOR UPDATE`;
      const current = await tx.workspace_prompts.findFirst({ where: { organization_id: organizationId, is_active: true } });
      const last = await tx.workspace_prompts.aggregate({ where: { organization_id: organizationId }, _max: { version: true } });
      const data = columns(build(current));
      await tx.workspace_prompts.updateMany({ where: { organization_id: organizationId, is_active: true }, data: { is_active: false } });
      const added = await tx.workspace_prompts.create({ data: { ...data, organization_id: organizationId, version: (last._max.version ?? 0) + 1, generated_by: generatedBy } });
      await inside(tx, added);
      return added;
    });
    await this.forget(organizationId);
    return row;
  }

  forget(organizationId: string): Promise<void> {
    return this.cache.forget(this.key(organizationId));
  }
  private key(organizationId: string): string {
    return `prompts:${organizationId}`;
  }
}

function compose(module: string, own: workspace_prompts | null): string {
  const written = own && (SYSTEM_MODULES as readonly string[]).includes(module) ? own[`system_${module}` as "system_sales"] : null;
  const system = written?.trim() || FALLBACK[module as PersonaModule] || "You are a helpful, professional business assistant.";
  const voice = own ? own.brand_voice_block?.trim() : FALLBACK.voice;
  const extra = (own?.agent_instructions as Record<string, string> | null)?.[module]?.trim();
  // What the owner added comes last, so it wins over what was generated.
  return [system, voice && `BRAND VOICE:\n${voice}`, extra && `ADDITIONAL INSTRUCTIONS:\n${extra}`].filter(Boolean).join("\n\n---\n");
}

/** The AI calls it "frequency_weight" now and then. */
function weighed(value: Prisma.JsonValue): Prisma.JsonValue {
  if (!Array.isArray(value)) return value;
  return value.map((v) => (v && typeof v === "object" && !Array.isArray(v) && v.weight === undefined && v.frequency_weight !== undefined ? { ...v, weight: v.frequency_weight } : v));
}

/** Only known fields, each in the shape its column has: an AI may answer with a list where a text was asked. */
function columns(library: Library): Partial<Prisma.workspace_promptsUncheckedCreateInput> {
  const text = (value: unknown): string | null => {
    const t = Array.isArray(value) ? value.map(String).join(", ") : value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return cut(t.trim(), 20_000) || null;
  };
  return Object.fromEntries([
    ...TEXT_FIELDS.map((f) => [f, text(library[f])]), ...DATA_FIELDS.map((f) => [f, library[f] === null || library[f] === undefined ? Prisma.DbNull : library[f]]),
  ]) as Partial<Prisma.workspace_promptsUncheckedCreateInput>;
}
