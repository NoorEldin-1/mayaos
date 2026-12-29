import { Injectable, Logger } from "@nestjs/common";
import { Prisma, type workspace_onboarding, type workspace_prompts } from "@prisma/client";
import { z } from "zod";
import { type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { refuse } from "../actions/registry";
import { AXES, BANK_VERSION, findQuestion, type Question } from "./bank";
import { answersOf, PromptLibrary } from "./library.service";
import { INSTRUCTION_MODULES, SYSTEM_MODULES, WorkspacePrompts } from "./prompts.service";
import { allocate, type Answers, problems, select, weightsFor } from "./selector";
import { type BusinessAnswers, GOVERNANCE_KEYS } from "./templates";

export type Lang = "en" | "ar";
export const LAST_SCENE = 10;
const GOALS = ["revenue", "costs", "efficiency", "team", "product", "automate"];
const MODULES = ["marketing", "sales", "hr", "finance"];
const VOICES = ["Professional", "Friendly", "Direct", "Witty", "Formal", "Bold"];
const KPIS = ["revenue_monthly", "customer_acquisition_cost", "churn_rate", "response_time", "social_engagement", "collection_rate", "employee_satisfaction"];
/** What each step is for. From its name alone the AI guesses wrong: "AI Persona" made it list job titles. */
const SCENES: Record<string, { purpose: string; collects: string }> = {
  "Business Identity": { purpose: "Record who the business is: its name, what it does, its size and where it works.", collects: "brand name, industry, country and city, team size, business model" },
  "Market & Team": { purpose: "Describe whom the business serves and how it reaches them.", collects: "ideal customer, B2B or B2C, biggest challenge, channels in use, main goal" },
  "AI Persona": { purpose: "Decide how the AI SOUNDS when it speaks for this brand: tone, formality, personality. It has nothing to do with the job of the user.", collects: "voice, tone, formality, humour, use of emoji, forbidden topics" },
  "Governance Protocols": { purpose: "Set what the AI may do by itself and what needs the approval of a person.", collects: "who approves content, automatic replies, actions allowed alone, actions that need approval" },
  "Goals & KPIs": { purpose: "Choose the goals to work towards and the numbers that show progress.", collects: "goals, numbers followed today, a growth target, the ideal customer" },
  "Budget & Pacing": { purpose: "Record the monthly marketing budget and where it is spent.", collects: "monthly budget range, whether an agency helps, paid advertising platforms" },
  "Data Orchestration": { purpose: "Bring what the business already has into MayaOS.", collects: "existing customers, another CRM, Google Analytics, Meta Pixel" },
  "Modules Selection": { purpose: "Choose which sections of MayaOS to begin with.", collects: "sections of MayaOS: marketing, sales, support, finance, collections, HR" },
};
/** Choice of the wizard: section of MayaOS. */
const SECTION: Record<string, string> = { "ai-marketing": "marketing", "ai-support-engine": "support", "ai-sales": "sales", "ai-finance": "finance", "ai-collections": "collections", "ai-hr": "hr" };
/** The question gives a range; the lower end is the useful number. */
const BUDGET: Record<string, number> = { under_500: 0, "500_2000": 500, "2000_5000": 2000, "5000_plus": 5000 };

const words = z.array(z.unknown()).catch([]).transform((l) => l.filter((v): v is string => typeof v === "string" && v.trim() !== ""));
const setup = z.object({ suggested_goals: words, suggested_kpis: words, suggested_modules: words, suggested_brand_voice: z.string().catch(""), suggested_target_market: z.string().catch(""), tip: z.string().catch("") });
const hint = z.object({ hint: z.string().min(1), examples: words });
const rewording = z.object({ questions: z.array(z.unknown()).min(1) });

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const list = (value: unknown): string[] | null => (Array.isArray(value) && value.length ? value.map(String) : null);
const json = (value: Answers | unknown[]): Prisma.InputJsonValue => value as Prisma.InputJsonValue;

interface About {
  industry?: string | null;
  company_name?: string | null;
  region?: string | null;
}

@Injectable()
export class OnboardingService {
  private readonly log = new Logger("onboarding");

  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly library: PromptLibrary, private readonly prompts: WorkspacePrompts) {}

  private meta(organizationId: string, userId: string, skill: string): AiCallMeta {
    return { organizationId, userId, fn: "ai-onboarding", module: "onboarding", skill };
  }

  row(organizationId: string): Promise<workspace_onboarding | null> {
    return this.db.workspace_onboarding.findUnique({ where: { organization_id: organizationId } });
  }

  /* ── Small helps of the AI ──────────────────────────────────────────── */

  /** Its own answer when the AI gives none: nobody should be stuck on the first day. */
  async suggestSetup(organizationId: string, userId: string, about: About, language: Lang) {
    const answer = await this.ai.json(
      this.meta(organizationId, userId, "suggest_setup"),
      `You advise businesses that set up MayaOS. Answer ONLY with a JSON object. Goals come from: ${GOALS.join(", ")}. Modules come from: ${MODULES.join(", ")}. brand_voice is one of: ${VOICES.join(", ")}. ` +
        `KPIs come from: ${KPIS.join(", ")}. Write suggested_target_market and tip in ${nameOf(language)}. ` +
        'Shape: {"suggested_goals":[],"suggested_kpis":[],"suggested_modules":[],"suggested_brand_voice":"","suggested_target_market":"","tip":""}',
      `Industry: ${about.industry ?? "General business"}\nCompany: ${about.company_name ?? "Unknown"}\nRegion: ${about.region ?? "Global"}\nSuggest a sensible start.`, setup, { temperature: 0.7, maxTokens: 800 },
    );
    return answer ?? {
      suggested_goals: ["revenue", "efficiency"], suggested_kpis: ["response_time"], suggested_modules: ["marketing", "sales"], suggested_brand_voice: "Professional",
      suggested_target_market: language === "ar" ? "الشركات الصغيرة والمتوسطة" : "Small and medium businesses", tip: language === "ar" ? "ابدأ بقسم أو قسمين ثم توسّع." : "Start with one or two sections and add more later.", ai_failure: true,
    };
  }

  async sceneHint(organizationId: string, userId: string, name: string, about: About, language: Lang) {
    const known = Object.hasOwn(SCENES, name) ? name : "Business Identity";
    const scene = SCENES[known];
    const answer = await this.ai.json(
      this.meta(organizationId, userId, "get_scene_hint"),
      "You help people fill in one step of a setup. Answer ONLY with JSON: " + `{"hint":"one helpful sentence about THIS step","examples":["ex1","ex2"]}. Give 2 or 3 examples. Write in ${nameOf(language)}. ` +
        "The examples MUST be answers that fit what this step collects, never job titles and never names of other software, unless the step asks for them.",
      `Step: ${known}\nPurpose: ${scene.purpose}\nIt collects: ${scene.collects}\nIndustry: ${about.industry ?? "General business"}\nCompany: ${about.company_name ?? "your company"}`, hint, { temperature: 0.7, maxTokens: 800 },
    );
    return answer ? { hint: answer.hint, examples: answer.examples.slice(0, 3) } : { hint: language === "ar" ? "اكتب بأكبر قدر ممكن من الوضوح والتحديد." : "Describe this as clearly and specifically as you can.", examples: [], ai_failure: true };
  }

  /** Gives the same text back when the AI fails, so that nobody loses a draft. */
  async enhance(organizationId: string, userId: string, field: string, value: string, about: About) {
    const better = await this.ai.text(
      this.meta(organizationId, userId, "enhance_field"),
      `You improve the text of one field in the setup of ${about.company_name ?? "a company"} (${about.industry ?? "general business"}). Keep its meaning and its language. Return ONLY the improved text, without an introduction and without quotes.`,
      `Field: ${field}\nCurrent text: ${value}\nReturn an improved version.`, { temperature: 0.7, maxTokens: 800 },
    );
    return better ? { enhanced: cut(better, 4000) } : { enhanced: value, ai_failure: true };
  }

  /* ── The steps ──────────────────────────────────────────────────────── */

  async saveScene(organizationId: string, scene: 1 | 2, answers: Answers, next: number): Promise<number> {
    const data = { ...(scene === 1 ? { scene1: json(answers) } : { scene2: json(answers) }), current_scene: next };
    const row = await this.db.workspace_onboarding.upsert({ where: { organization_id: organizationId }, update: data, create: { organization_id: organizationId, ...data } });
    if (scene === 1) await this.syncIdentity(organizationId, answers);
    return row.current_scene;
  }

  /** The rest of the platform reads these from the workspace. An empty answer never removes what is there. */
  private async syncIdentity(organizationId: string, answers: Answers): Promise<void> {
    const data = Object.fromEntries(([["name", "brand_name"], ["industry", "industry"], ["region", "region"], ["city", "city"]] as const).map(([from, to]) => [to, text(answers[from])]).filter(([, v]) => v)) as { brand_name?: string; industry?: string; region?: string; city?: string };
    if (Object.keys(data).length) await this.db.organizations.update({ where: { id: organizationId }, data });
  }

  /** The questions come from the bank; the AI may only say them in other words. */
  async generateQuestions(organizationId: string, userId: string, scene1: Answers, scene2: Answers, language: Lang) {
    const weights = weightsFor(scene1, scene2);
    const chosen = select(scene1, scene2, allocate(weights));
    for (const problem of problems(chosen)) this.log.warn(`${organizationId}: ${problem}`);
    const wanted = process.env.ONBOARDING_SCENE3_REWORD !== "false";
    const reworded = wanted ? await this.reword(organizationId, userId, chosen, scene1, scene2, language) : null;
    const questions = reworded ?? chosen;
    const data = { scene1: json(scene1), scene2: json(scene2), scene3_questions: json(questions), axes_weights: { ...weights }, scene3_bank_version: BANK_VERSION };
    const before = await this.row(organizationId);
    // Asking again from a later step must not send anybody back.
    const current_scene = Math.max(before?.current_scene ?? 1, 3);
    await this.db.workspace_onboarding.upsert({ where: { organization_id: organizationId }, update: { ...data, current_scene }, create: { organization_id: organizationId, ...data, current_scene } });
    return {
      questions, question_count: questions.length, axes_summary: Object.fromEntries(AXES.map((a) => [a, questions.filter((q) => q.axis === a).length])), axes_weights: weights, bank_version: BANK_VERSION,
      ai_failure: wanted && !reworded,
    };
  }

  private async reword(organizationId: string, userId: string, questions: Question[], scene1: Answers, scene2: Answers, language: Lang): Promise<Question[] | null> {
    const ar = language === "ar";
    const answer = await this.ai.json(
      this.meta(organizationId, userId, "generate_scene_questions"),
      "You adapt a questionnaire to one business. You get its profile and a list of questions with fixed ids. Reword each question and each option label so that it speaks to THIS business: its field, its customers, its size. Answer ONLY with JSON. " +
        `RULES: keep every id and every option value exactly as given; do not add, remove or reorder anything; do not change what a question asks, only how it says it. Keep questions under 90 characters. Write everything in ${nameOf(language)}. ` +
        'Shape: {"questions":[{"id":"vis_01","question":"...","options":[{"value":"...","label":"..."}]}]}',
      `Business profile:\n${JSON.stringify({ scene1, scene2 })}\n\nQuestions to reword:\n${JSON.stringify(questions.map((q) => ({ id: q.id, question: ar ? q.question_ar : q.question, options: (q.options ?? []).map((o) => ({ value: o.value, label: ar ? o.label_ar : o.label })) })))}`,
      rewording, { temperature: 0.7, maxTokens: 8000 },
    );
    if (!answer) return null;
    const byId = new Map(answer.questions.filter((r): r is Answers => r !== null && typeof r === "object").map((r) => [r.id, r]));
    return questions.map((q) => {
      const said = byId.get(q.id);
      if (!said) return q;
      const question = text(said.question);
      const labels = new Map((Array.isArray(said.options) ? said.options : []).filter((o): o is Answers => o !== null && typeof o === "object").map((o) => [String(o.value), text(o.label)]));
      const [qKey, oKey] = ar ? (["question_ar", "label_ar"] as const) : (["question", "label"] as const);
      return {
        ...q, ...(question ? { [qKey]: cut(question, 200) } : {}),
        ...(q.options ? { options: q.options.map((o) => { const label = labels.get(o.value); return label ? { ...o, [oKey]: cut(label, 120) } : o; }) } : {}),
      };
    });
  }

  /** With `stay` the step is not finished yet: the person leaves in the middle of it. */
  async saveAnswers(organizationId: string, answers: Answers, stay = false): Promise<number> {
    const before = await this.row(organizationId);
    const data = { scene3_answers: json(answers), current_scene: Math.max(before?.current_scene ?? 1, stay ? 3 : 4) };
    return (await this.db.workspace_onboarding.upsert({ where: { organization_id: organizationId }, update: data, create: { organization_id: organizationId, ...data } })).current_scene;
  }

  /** Only ever forwards: going back to look at a step does not undo the ones after it. */
  async saveProgress(organizationId: string, scene: number, answers: Answers): Promise<number> {
    const before = await this.row(organizationId);
    const data = { current_scene: Math.max(before?.current_scene ?? 1, Math.min(scene + 1, LAST_SCENE)), answers: json({ ...((before?.answers as Answers | null) ?? {}), ...answers }) };
    return (await this.db.workspace_onboarding.upsert({ where: { organization_id: organizationId }, update: data, create: { organization_id: organizationId, ...data } })).current_scene;
  }

  /** Saying it twice changes nothing the second time. Answers whether this was the first. */
  async complete(organizationId: string, given: Answers | null): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${organizationId} FOR UPDATE`;
      const row = await tx.workspace_onboarding.findUnique({ where: { organization_id: organizationId } });
      if (row?.completed) return false;
      const answers = given && Object.keys(given).length ? given : ((row?.answers as Answers | null) ?? {});
      const data = { answers: json(answers), completed: true, completed_at: new Date(), current_scene: LAST_SCENE, ...columnsOf(answers) };
      await tx.workspace_onboarding.upsert({ where: { organization_id: organizationId }, update: data, create: { organization_id: organizationId, ...data } });
      // A section that the platform closed stays closed: the wizard only opens what nobody decided about.
      const sections = (list(answers.modules) ?? []).map((m) => SECTION[m]).filter(Boolean);
      await tx.workspace_modules.createMany({ data: sections.map((module) => ({ organization_id: organizationId, module })), skipDuplicates: true });
      const where = { organization_id_module: { organization_id: organizationId, module: "operations-hub" } };
      const hub = await tx.workspace_modules.findUnique({ where });
      const settings = { ...((hub?.settings as Answers | null) ?? {}), ...governance(answers) } as Prisma.InputJsonObject;
      await tx.workspace_modules.upsert({ where, update: { settings }, create: { organization_id: organizationId, module: "operations-hub", settings } });
      return true;
    });
  }

  async dismiss(organizationId: string): Promise<void> {
    const data = { dismissed_at: new Date() };
    await this.db.workspace_onboarding.upsert({ where: { organization_id: organizationId }, update: data, create: { organization_id: organizationId, ...data } });
  }

  /* ── Afterwards ─────────────────────────────────────────────────────── */

  /** Writes the library again only when an answer changed that the library is made from: it costs money and minutes. */
  async updateProfile(organizationId: string, change: { scene1: Answers; scene2: Answers; scene3_answers?: Answers | null; later?: Answers | null }): Promise<string | null> {
    const before = await this.row(organizationId);
    const data = {
      scene1: json(change.scene1), scene2: json(change.scene2), ...(change.scene3_answers !== undefined ? { scene3_answers: json(change.scene3_answers ?? {}) } : {}),
      ...(change.later ? { answers: json({ ...((before?.answers as Answers | null) ?? {}), ...change.later }), ...columnsOf(change.later) } : {}),
    };
    const after = await this.db.workspace_onboarding.upsert({ where: { organization_id: organizationId }, update: data, create: { organization_id: organizationId, ...data } });
    await this.syncIdentity(organizationId, change.scene1);
    if (before && (await this.prompts.active(organizationId)) && inputsOf(answersOf(before)) === inputsOf(answersOf(after))) return null;
    return (await this.library.start(organizationId, "account_edit")).id;
  }

  /** A field that is not given keeps its text; so do the extra instructions. */
  async updatePersona(organizationId: string, texts: Record<string, string | null | undefined>, extra?: Record<string, string | null | undefined> | null): Promise<number> {
    const row = await this.prompts.write(organizationId, (current) => {
      const next: Record<string, unknown> = { ...(current ?? this.empty()) };
      for (const [field, value] of Object.entries(texts)) if (value !== undefined) next[field] = value ?? "";
      if (extra !== undefined) next.agent_instructions = Object.fromEntries(INSTRUCTION_MODULES.map((m) => [m, extra?.[m]?.trim() ?? ""]).filter(([, v]) => v));
      if (!text(next.system_marketing) && !text(next.brand_voice_block)) throw refuse("persona_would_be_empty", "Write how the brand speaks before you save.");
      return next;
    }, "settings");
    await this.db.workspace_onboarding.updateMany({ where: { organization_id: organizationId }, data: { prompt_version: row.version } });
    return row.version;
  }

  /** Before the first version there is nothing to change, so the sections keep their general instructions. */
  private empty(): Partial<workspace_prompts> {
    return Object.fromEntries(SYSTEM_MODULES.map((m) => [`system_${m}`, null]));
  }
}

const nameOf = (language: Lang): string => (language === "ar" ? "Arabic" : "English");

/** Answers that something else looks up by itself get a column; all of them stay together in `answers`. */
function columnsOf(answers: Answers) {
  const budget = String(answers.budget_monthly ?? "");
  const all = {
    goals: list(answers.goals), kpis: list(answers.kpis), growth_target: text(answers.growth_target), ideal_customer: text(answers.ideal_customer), budget_monthly: BUDGET[budget] ?? (budget && Number.isFinite(Number(budget)) ? Number(budget) : null),
    has_agency: typeof answers.has_agency === "boolean" ? answers.has_agency : null, paid_channels: list(answers.paid_channels), external_crm: text(answers.external_crm), priority_module: text(answers.priority_module),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null)) as { [K in keyof typeof all]?: NonNullable<(typeof all)[K]> };
}

/** Kept for the Operations Hub. Nothing is sent to a customer because of it: each section has its own switch for that. */
function governance(answers: Answers): Answers {
  const reply = String(answers.auto_reply_enabled ?? "");
  const all = {
    auto_reply_enabled: reply !== "" && reply !== "no", auto_reply_mode: text(reply), content_approval_flow: text(answers.content_approval_flow), auto_approval: list(answers.auto_approval),
    require_human_approval: list(answers.require_human_approval), governance_text: text(answers.governance_text), working_hours: answers.working_hours ?? null,
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null));
}

/** The answers the library is made from, written so that the order of the keys makes no difference. */
function inputsOf(answers: BusinessAnswers): string {
  const sorted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sorted);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== "").sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]));
    return String(value);
  };
  return JSON.stringify(sorted({ ...answers, later: Object.fromEntries(GOVERNANCE_KEYS.map((k) => [k, answers.later[k] ?? null])) }));
}

/** Questions saved long ago may name one that no longer exists. */
export const knownQuestions = (value: Prisma.JsonValue | undefined): Question[] => (Array.isArray(value) ? (value as unknown as Question[]).filter((q) => findQuestion(q?.id)) : []);
