import { Body, Controller, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { z } from "zod";
import { limitAi } from "../../ai/ai.controller";
import { AiSpine } from "../../ai/spine.service";
import { MinRole, Org } from "../../auth/context";
import { parse, pick } from "../../common/http";
import { Cache } from "../../common/redis";
import { ActionRegistry, refuse } from "../actions/registry";
import { type Actor, hasRole, Me } from "../support";
import { PromptLibrary } from "./library.service";
import { knownQuestions, LAST_SCENE, OnboardingService } from "./onboarding.service";
import { INSTRUCTION_MODULES, SYSTEM_MODULES, TEXT_FIELDS, WorkspacePrompts } from "./prompts.service";

const MAX_LETTERS = 60_000;
const answers = z.record(z.string().max(60), z.unknown()).refine((v) => JSON.stringify(v).length <= MAX_LETTERS, "This is too long.");
const about = { industry: z.string().max(120).nullish(), company_name: z.string().max(160).nullish(), region: z.string().max(120).nullish() };
const language = z.enum(["en", "ar"]).nullish().transform((v) => v ?? "en");
const long = z.string().max(8000).nullish();
const persona = z.object({
  brand_tagline: z.string().max(255).nullish(), brand_voice_block: long, domain_context: long, ...Object.fromEntries(SYSTEM_MODULES.map((m) => [`system_${m}`, long])),
  agent_instructions: z.object(Object.fromEntries(INSTRUCTION_MODULES.map((m) => [m, long]))).nullish(),
});

/** The first setup, and the two screens that change it later. A suggestion: no workspace is held here. */
@Controller("api/onboarding")
export class OnboardingController {
  constructor(
    private readonly onboarding: OnboardingService, private readonly library: PromptLibrary, private readonly prompts: WorkspacePrompts, private readonly ai: AiSpine, private readonly cache: Cache, private readonly registry: ActionRegistry,
  ) {}

  @Get()
  async index(@Me() me: Actor) {
    // First, because it closes a run that lost its worker.
    const run = await this.library.latest(me.org.id);
    const [row, own, ready, open] = await Promise.all([this.onboarding.row(me.org.id), this.prompts.active(me.org.id), this.ai.ready(), this.registry.enabled(me.org.id, "onboarding")]);
    const edits = hasRole(me.role, "ADMIN");
    return {
      ...(row ? pick(row, ["scene1", "scene2", "scene3_answers", "answers", "current_scene", "completed", "prompt_version"]) : { scene1: null, scene2: null, scene3_answers: null, answers: null, current_scene: 1, completed: false, prompt_version: null }),
      scene3_questions: knownQuestions(row?.scene3_questions), suggest: edits && open && !row?.completed && !row?.dismissed_at, may_edit: edits && open, ai_ready: ready,
      generation: run && row ? { status: row.generation_status, job_id: run.id, version: row.prompt_version, error: row.generation_status === "failed" ? row.generation_error : null } : null,
      persona: own ? pick(own, [...TEXT_FIELDS, "agent_instructions", "version", "generated_at"]) : null,
    };
  }

  @Post("suggest-setup")
  @HttpCode(200)
  @MinRole("ADMIN")
  async suggest(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ ...about, language }), body);
    await this.allowed(me, true);
    return this.onboarding.suggestSetup(me.org.id, me.user.id, data, data.language);
  }

  @Post("scene-hint")
  @HttpCode(200)
  @MinRole("ADMIN")
  async hint(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ scene_name: z.string().max(120), ...about, language }), body);
    await this.allowed(me, true);
    return this.onboarding.sceneHint(me.org.id, me.user.id, data.scene_name, data, data.language);
  }

  @Post("enhance-field")
  @HttpCode(200)
  @MinRole("ADMIN")
  async enhance(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ field: z.string().max(120), current_value: z.string().max(4000), ...about }), body);
    await this.allowed(me, true);
    return this.onboarding.enhance(me.org.id, me.user.id, data.field, data.current_value, data);
  }

  @Post("save-scene")
  @HttpCode(200)
  @MinRole("ADMIN")
  async saveScene(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ scene: z.union([z.literal(1), z.literal(2)]), answers, current_scene: z.number().int().min(1).max(4).nullish() }), body);
    await this.allowed(me);
    return { saved: true, current_scene: await this.onboarding.saveScene(me.org.id, data.scene, data.answers, data.current_scene ?? data.scene + 1) };
  }

  @Post("generate-questions")
  @HttpCode(200)
  @MinRole("ADMIN")
  async questions(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ scene1: answers, scene2: answers, language: z.enum(["en", "ar"]).nullish() }), body);
    await this.allowed(me, true);
    const arabic = Array.isArray(data.scene1.working_languages) && data.scene1.working_languages.some((l) => /^ar(abic)?$/i.test(String(l)));
    return this.onboarding.generateQuestions(me.org.id, me.user.id, data.scene1, data.scene2, data.language ?? (arabic ? "ar" : "en"));
  }

  @Post("save-answers")
  @HttpCode(200)
  @MinRole("ADMIN")
  async saveAnswers(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ answers, stay: z.boolean().nullish() }), body);
    await this.allowed(me);
    return { saved: true, current_scene: await this.onboarding.saveAnswers(me.org.id, data.answers, data.stay ?? false) };
  }

  @Post("save-progress")
  @HttpCode(200)
  @MinRole("ADMIN")
  async saveProgress(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ scene: z.number().int().min(1).max(LAST_SCENE), answers: answers.nullish() }), body);
    await this.allowed(me);
    return { saved: true, current_scene: await this.onboarding.saveProgress(me.org.id, data.scene, data.answers ?? {}) };
  }

  @Post("generate-prompts")
  @HttpCode(200)
  @MinRole("ADMIN")
  async generate(@Me() me: Actor) {
    await this.allowed(me, true);
    const job = await this.library.start(me.org.id, "onboarding");
    return { job_id: job.id, status: job.status };
  }

  @Get("status/:id")
  status(@Param("id") id: string, @Org() org: organizations) {
    return this.library.status(org.id, id);
  }

  @Post("complete")
  @HttpCode(200)
  @MinRole("ADMIN")
  async complete(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ answers: answers.nullish() }), body);
    await this.allowed(me);
    if (await this.onboarding.complete(me.org.id, data.answers ?? null)) await this.library.refreshRules(me.org.id);
    return { completed: true };
  }

  @Post("dismiss")
  @HttpCode(200)
  @MinRole("ADMIN")
  async dismiss(@Me() me: Actor) {
    await this.onboarding.dismiss(me.org.id);
    return { dismissed: true };
  }

  @Put("persona")
  @MinRole("ADMIN")
  async persona(@Body() body: unknown, @Me() me: Actor) {
    type Texts = Record<string, string | null | undefined>;
    const { agent_instructions: extra, ...texts } = parse(persona, body) as Record<string, unknown>;
    await this.allowed(me);
    return { version: await this.onboarding.updatePersona(me.org.id, texts as Texts, extra as Texts | null | undefined) };
  }

  @Put("profile")
  @MinRole("ADMIN")
  async profile(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ scene1: answers, scene2: answers, scene3_answers: answers.nullish(), answers: answers.nullish() }), body);
    await this.allowed(me, true);
    const job = await this.onboarding.updateProfile(me.org.id, { scene1: data.scene1, scene2: data.scene2, scene3_answers: data.scene3_answers, later: data.answers });
    return { job_id: job, regenerated: job !== null };
  }

  private async allowed(me: Actor, costs = false): Promise<void> {
    if (!(await this.registry.enabled(me.org.id, "onboarding"))) throw refuse("module_disabled", "This section is not enabled for your workspace.", { module: "onboarding" });
    if (costs) await limitAi(this.cache, me.user.id);
  }
}
