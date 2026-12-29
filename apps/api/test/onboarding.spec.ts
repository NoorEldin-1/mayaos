import { AiSpine } from "../src/ai/spine.service";
import { ALWAYS_ON, AXES, BANK, findQuestion, PROMPT_FIELDS, sizeOf } from "../src/business/onboarding/bank";
import { assemble } from "../src/business/onboarding/assemble";
import { examplesFor } from "../src/business/onboarding/examples";
import { PromptLibrary } from "../src/business/onboarding/library.service";
import { callFor, PARTS, readPart } from "../src/business/onboarding/parts";
import { WorkspacePrompts } from "../src/business/onboarding/prompts.service";
import { allocate, MAX_TOTAL, MIN_TOTAL, problems, pruned, select, weightsFor } from "../src/business/onboarding/selector";
import { contextOf, type PartKey } from "../src/business/onboarding/templates";
import { PublishQueue } from "../src/posts/publish.queue";
import { fake, type Harness, startApp } from "./harness";

const env = { ...process.env };
const scene1 = { name: "Acme", industry: "restaurant_fnb", region: "Egypt", city: "Cairo", working_languages: ["Arabic", "English"], company_size: "6-20" };
const scene2 = { business_type: "B2C", active_channels: ["instagram", "x"], products_services: "Coffee" };
const contextFor = (one: object = scene1, two: object = scene2, pillars: string[] = []) => contextOf({ scene1: { ...one }, scene2: { ...two }, scene3: {}, later: {} }, pillars);
const partOf = (key: PartKey) => PARTS.find((p) => p.key === key)!;

/** The words that only the instructions of that part have. */
const KNOWN: [PartKey, string][] = [
  ["a1", "Produce the identity"], ["a2", "for the AI that talks to customers"], ["a3", "for the AI that works inside the team"], ["b1", "You are a content strategist"], ["b2", "You are a creative director"], ["b3", "You are an architect of carousels"],
  ["c", "You are an art director"], ["d", "You are a specialist in brand compliance"],
];
const GIVEN: Record<PartKey, Record<string, unknown>> = {
  a1: { brand_tagline: "Beans with a name", brand_voice_block: "Speak warmly and briefly.", domain_context: "Specialty coffee", languages: ["Arabic"], safe_language_allowed: ["Roasted this week"], safe_language_forbidden: ["old list"] },
  a2: { system_marketing: "You market Acme.", system_support: "You support Acme.", system_sales: "You sell for Acme." },
  a3: { system_hr: "You help the HR of Acme.", system_finance: "You help the finance of Acme.", system_operations: "You run Acme." },
  b1: { content_pillars: [{ id: "craft", name: "The Craft", frequency_weight: 0.6 }, { id: "people", name: "People", weight: 0.4 }] },
  b2: { visual_styles: [{ id: "s", name: "Morning", best_for_pillars: ["craft", "Nonsense"] }], cta_library: [{ id: "t", text: "Taste it", pillar: "the craft" }, { id: "u", text: "Ask", pillar: "Nonsense" }] },
  b3: { narrative_arc: { slide_count: 5 } },
  c: { image_base_style: "Warm light", image_negative_prompt: "logos", image_templates: {}, caption_templates: { instagram: { template: "x", max_length: 5 }, myspace: { template: "y", max_length: 9 } } },
  d: { safe_language_forbidden: ["best in the world"], content_formats: [{ id: "a", platforms: ["Twitter", "instagram"] }, { id: "b", platforms: ["youtube"] }], brand_hashtag_taxonomy: [] },
};

describe("the questions of the setup", () => {
  it("are well formed, and each shapes a real part of the library", () => {
    expect(BANK).toHaveLength(60);
    expect(new Set(BANK.map((q) => q.id)).size).toBe(BANK.length);
    for (const q of BANK) {
      expect(AXES).toContain(q.axis);
      expect(q.question && q.question_ar).toBeTruthy();
      expect(q.prompt_field_impact.length).toBeGreaterThan(0);
      for (const field of q.prompt_field_impact) expect(PROMPT_FIELDS).toContain(field);
      if (q.type.endsWith("_select")) expect(q.options?.length).toBeGreaterThan(1);
      if (q.type === "multi_field") expect(q.fields?.length).toBeGreaterThan(0);
      for (const o of q.options ?? []) expect(o.label && o.label_ar).toBeTruthy();
      expect(new Set(q.options?.map((o) => o.value)).size).toBe(q.options?.length ?? 0);
    }
    for (const id of ALWAYS_ON) expect(findQuestion(id)?.required).toBe(true);
    // The posts read these by name.
    for (const id of ["vis_02", "voi_01", "con_01", "con_04", "sup_01", "car_07"]) expect(findQuestion(id)).toBeDefined();
  });

  it("stay between 35 and 45 for every kind of business, the same ones every time", () => {
    for (const business_type of ["B2B", "B2C", "B2B2C"]) {
      for (const price_range of ["Budget", "Luxury"]) {
        for (const company_size of ["1-5", "50+"]) {
          for (const industry of ["finance", "restaurant_fnb"]) {
            for (const active_channels of [["email"], ["instagram", "tiktok"], ["linkedin"], []]) {
              for (const maya_primary_goal of ["grow_audience", "increase_sales"]) {
                const [one, two] = [{ industry, company_size, company_age: "Startup" }, { business_type, price_range, active_channels, maya_primary_goal, main_challenge: "retention" }];
                const weights = weightsFor(one, two);
                const plan = allocate(weights);
                const chosen = select(one, two, plan);
                expect(problems(chosen)).toEqual([]);
                expect(chosen.length).toBeGreaterThanOrEqual(MIN_TOTAL);
                expect(chosen.length).toBeLessThanOrEqual(MAX_TOTAL);
                expect(Object.values(weights).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
                for (const axis of AXES) expect(plan[axis]).toBeLessThanOrEqual(sizeOf(axis));
                expect(select(one, two, plan)).toEqual(chosen);
              }
            }
          }
        }
      }
    }
  });

  it("follow the business, and never drop what is always asked", () => {
    const luxury = weightsFor({ business_type: "B2C", price_range: "Luxury" }, {});
    expect(luxury.visual).toBeGreaterThan(luxury.finance);
    expect(weightsFor({ industry: "healthcare" }, {}).compliance).toBeGreaterThan(weightsFor({ industry: "fashion" }, {}).compliance);
    const gone = pruned({ company_size: "1-5" }, { price_range: "Budget", active_channels: ["email"] });
    expect(gone).toEqual(expect.arrayContaining(["ops_01", "fin_02", "car_07"]));
    expect(gone.filter((id) => ALWAYS_ON.includes(id))).toEqual([]);
  });
});

describe("the parts of the library", () => {
  it("show examples of other industries only, the same ones for one run", () => {
    for (const { key } of PARTS) {
      expect(examplesFor(key, "restaurant_fnb", 9, "x").map((e) => e.industry)).not.toContain("Food & Beverage");
      expect(examplesFor(key, "healthcare", 2, "x")).toEqual(examplesFor(key, "healthcare", 2, "x"));
    }
    expect(callFor(partOf("a1"), contextFor(), "run").messages[0].content).toContain("=== EXAMPLES ===");
    process.env.ONBOARDING_CALIBRATION_ENABLED = "false";
    expect(callFor(partOf("a1"), contextFor(), "run").messages[0].content).not.toContain("=== EXAMPLES ===");
    delete process.env.ONBOARDING_CALIBRATION_ENABLED;
  });

  it("get more room for Arabic, and pictures more for each channel", () => {
    const room = (key: PartKey, one: object, two: object = scene2) => callFor(partOf(key), contextFor(one, two), "run").options.maxTokens;
    expect(room("a1", { working_languages: ["English"] })).toBe(10_000);
    expect(room("a1", { working_languages: ["English", "Arabic"] })).toBe(15_000);
    expect(room("c", {}, { active_channels: ["instagram"] })).toBe(2300);
    expect(room("c", {}, { active_channels: ["instagram", "facebook", "x"] })).toBe(3900);
  });

  it("read fenced JSON and refuse half an answer", () => {
    expect(readPart(partOf("a1"), { text: '```json\n{"a":1}\n```', finish: "stop" } as never)).toEqual({ a: 1 });
    expect(() => readPart(partOf("a1"), { text: '{"a":1}', finish: "length" } as never)).toThrow("cut off");
    for (const text of ["", "[]", "{}", "sorry"]) expect(() => readPart(partOf("a1"), { text, finish: "stop" } as never)).toThrow("nothing that can be read");
  });

  it("are put together with real pillars, real limits and only the channels in use", () => {
    const warnings: string[] = [];
    const library = assemble(GIVEN, ["instagram", "x"], (w) => warnings.push(w));
    expect(library).toMatchObject({
      safe_language_forbidden: ["best in the world"], visual_styles: [{ best_for_pillars: ["The Craft"] }], cta_library: [{ pillar: "The Craft" }, { pillar: null }], content_formats: [{ id: "a", platforms: ["x", "instagram"] }],
      caption_templates: { instagram: { template: "x", max_length: 2200 }, myspace: { template: "y" } },
    });
    expect((library.caption_templates as Record<string, object>).myspace).not.toHaveProperty("max_length");
    expect(library.content_formats).toHaveLength(1);
    expect(warnings).toContain('The pillar "People" has no visual style.');
    expect(() => assemble({ b1: GIVEN.b1 }, [])).toThrow("no usable content");
  });
});

describe("the first setup", () => {
  let h: Harness;
  let library: PromptLibrary;
  let prompts: WorkspacePrompts;
  beforeAll(async () => {
    h = await startApp();
    library = h.app.get(PromptLibrary);
    prompts = h.app.get(WorkspacePrompts);
  });
  beforeEach(() => {
    process.env = { ...env, OPENAI_API_KEY: "sk-test", AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "" };
    return h.reset();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...env };
  });
  afterAll(() => h.app.close());

  type Answer = object | string | undefined;
  /** Answers each part, and what else is asked. `status` in an answer makes the call fail. */
  function ai(other: (system: string, user: string) => Answer = () => undefined, finish = "stop") {
    const asked: { key: PartKey | null; system: string; user: string }[] = [];
    fake(({ path, body }) => {
      if (!path.endsWith("/chat/completions")) return undefined;
      const [system, user] = [String(body.messages[0].content), String(body.messages.at(-1).content)];
      const key = KNOWN.find(([, words]) => system.includes(words))?.[0] ?? null;
      asked.push({ key, system, user });
      const answer = other(system, user) ?? (key ? GIVEN[key] : "OK");
      if (typeof answer === "object" && "status" in answer) return answer;
      return { model: "gpt-4o-mini", choices: [{ message: { content: typeof answer === "string" ? answer : JSON.stringify(answer) }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 20 } };
    });
    return asked;
  }
  const breaks = (key: PartKey, status = 500, message = "The model is overloaded") => (system: string) => (system.includes(KNOWN.find(([k]) => k === key)![1]) ? { status, error: { message } } : undefined);

  /** Does what the worker does, until nothing waits. */
  async function drain(times = 100): Promise<string[]> {
    const { slow } = h.app.get(PublishQueue);
    const done: string[] = [];
    while (times-- > 0) {
      const [job] = await slow.getJobs(["waiting", "delayed"], 0, 0, true);
      if (!job) break;
      await job.remove();
      done.push(job.name === "prompt-part" ? job.data.part : job.name);
      if (job.name === "prompt-part") await library.runPart(job.data.jobId, job.data.part);
      else await library.assemble(job.data.jobId);
    }
    return done;
  }
  const setUp = async (organization_id: string, more: object = {}) => h.db.workspace_onboarding.create({ data: { organization_id, scene1, scene2, scene3_answers: { voi_01: "warm" }, ...more } });
  /** A workspace with a finished first version. */
  async function finished(email?: string) {
    const made = await h.signedIn(email);
    await setUp(made.org.id);
    const asked = ai();
    const job = await library.start(made.org.id, "onboarding");
    await drain();
    return { ...made, job, asked };
  }

  describe("its steps", () => {
    it("are walked from the first to the last, left and found again", async () => {
      const { b, org } = await h.signedIn();
      const asked = ai((system) => (system.includes("You adapt a questionnaire") ? { questions: [{ id: "voi_01", question: "If Acme were a person?" }] } : undefined));
      expect((await b.get("/api/onboarding").expect(200)).body).toMatchObject({ current_scene: 1, completed: false, suggest: true, may_edit: true, ai_ready: true, generation: null, persona: null, scene3_questions: [] });
      expect((await b.post("/api/onboarding/save-scene", { scene: 1, answers: scene1 }).expect(200)).body).toEqual({ saved: true, current_scene: 2 });
      expect(await h.db.organizations.findUnique({ where: { id: org.id } })).toMatchObject({ brand_name: "Acme", industry: "restaurant_fnb", region: "Egypt", city: "Cairo" });
      expect((await b.post("/api/onboarding/save-scene", { scene: 2, answers: scene2 }).expect(200)).body.current_scene).toBe(3);

      const { body } = await b.post("/api/onboarding/generate-questions", { scene1, scene2, language: "en" }).expect(200);
      expect(body).toMatchObject({ ai_failure: false, bank_version: 1, question_count: body.questions.length });
      expect(Object.values(body.axes_summary as Record<string, number>).reduce((a, n) => a + n, 0)).toBe(body.question_count);
      expect(await h.db.ai_usage.findFirst()).toMatchObject({ organization_id: org.id, function_name: "ai-onboarding", skill: "generate_scene_questions" });

      // Leaving in the middle keeps the step; going on moves to the next.
      expect((await b.post("/api/onboarding/save-answers", { answers: { voi_01: "warm" }, stay: true }).expect(200)).body.current_scene).toBe(3);
      expect((await b.get("/api/onboarding")).body).toMatchObject({ current_scene: 3, scene1, scene2, scene3_answers: { voi_01: "warm" } });
      expect((await b.post("/api/onboarding/save-answers", { answers: { voi_01: "bold" } }).expect(200)).body.current_scene).toBe(4);

      const { body: run } = await b.post("/api/onboarding/generate-prompts").expect(200);
      expect(run.status).toBe("running");
      await drain(2);
      expect((await b.get(`/api/onboarding/status/${run.job_id}`).expect(200)).body).toMatchObject({ status: "running", ready: false, parts_total: 8, parts_completed: 2, progress_pct: 25 });
      expect((await b.get("/api/onboarding")).body.generation).toMatchObject({ status: "running", job_id: run.job_id });
      await drain();
      expect((await b.get(`/api/onboarding/status/${run.job_id}`)).body).toMatchObject({ status: "completed", ready: true, version: 1, progress_pct: 100, error: null });
      expect(asked.find((a) => a.key === "a1")?.user).toContain('"voi_01": "bold"');

      for (const [scene, answers, next] of [[4, { auto_reply_enabled: "yes_always", content_approval_flow: "owner_only" }, 5], [8, { modules: ["ai-marketing", "ai-support-engine"], budget_monthly: "2000_5000" }, 9], [5, { goals: ["increase_sales"] }, 9]] as const) {
        expect((await b.post("/api/onboarding/save-progress", { scene, answers }).expect(200)).body.current_scene).toBe(next);
      }
      expect((await b.post("/api/onboarding/complete", {}).expect(200)).body).toEqual({ completed: true });
      expect(await h.db.workspace_onboarding.findFirst()).toMatchObject({ completed: true, current_scene: 10, goals: ["increase_sales"], answers: { auto_reply_enabled: "yes_always", goals: ["increase_sales"] } });
      expect(Number((await h.db.workspace_onboarding.findFirst())!.budget_monthly)).toBe(2000);
      const modules = await h.db.workspace_modules.findMany({ orderBy: { module: "asc" } });
      expect(modules.map((m) => [m.module, m.enabled])).toEqual([["marketing", true], ["operations-hub", true], ["support", true]]);
      expect(modules[1].settings).toMatchObject({ auto_reply_enabled: true, auto_reply_mode: "yes_always", content_approval_flow: "owner_only" });

      // The rules of approval came after the library, so the part about them is written again and nothing else is paid for.
      asked.length = 0;
      expect(await drain()).toEqual(["a3", "prompt-assemble"]);
      expect(asked.map((a) => a.key)).toEqual(["a3"]);
      expect(asked[0].user).toContain("owner_only");
      expect(await prompts.active(org.id)).toMatchObject({ version: 2, system_marketing: "You market Acme." });

      // A second press changes nothing.
      await b.post("/api/onboarding/complete", { answers: { modules: ["ai-hr"] } }).expect(200);
      expect(await h.db.workspace_modules.count()).toBe(3);
      expect(await drain()).toEqual([]);
      expect((await b.get("/api/onboarding")).body).toMatchObject({ completed: true, suggest: false });
    });

    it("do not open a section that the platform closed", async () => {
      const { b, org } = await h.signedIn();
      await h.db.workspace_modules.create({ data: { organization_id: org.id, module: "hr", enabled: false } });
      await b.post("/api/onboarding/complete", { answers: { modules: ["ai-hr", "ai-sales", "unknown"], auto_reply_enabled: "no" } }).expect(200);
      expect((await h.db.workspace_modules.findMany({ orderBy: { module: "asc" } })).map((m) => [m.module, m.enabled])).toEqual([["hr", false], ["operations-hub", true], ["sales", true]]);
      expect((await h.db.workspace_modules.findFirst({ where: { module: "operations-hub" } }))!.settings).toMatchObject({ auto_reply_enabled: false });
    });

    it("are only a suggestion, which can be put away", async () => {
      const { b, org } = await h.signedIn();
      await b.get("/api/page-props").expect(200);
      await b.post("/api/onboarding/dismiss").expect(200);
      expect((await b.get("/api/onboarding")).body).toMatchObject({ suggest: false, completed: false, may_edit: true });
      const member = await h.signedIn("staff@example.com", "USER", org.id);
      expect((await member.b.get("/api/onboarding").expect(200)).body).toMatchObject({ suggest: false, may_edit: false });
      for (const path of ["save-scene", "save-answers", "save-progress", "generate-prompts", "complete", "dismiss", "suggest-setup"]) await member.b.post(`/api/onboarding/${path}`, {}).expect(403);
      await member.b.put("/api/onboarding/persona", {}).expect(403);
      await (await h.browser()).get("/api/onboarding").expect(401);
    });

    it("are closed with their section, and refuse values of the wrong shape", async () => {
      const { b, org } = await h.signedIn();
      for (const body of [{ scene: 3, answers: {} }, { scene: 1 }, { scene: 1, answers: { name: "x".repeat(60_001) } }]) await b.post("/api/onboarding/save-scene", body).expect(422);
      await b.post("/api/onboarding/save-progress", { scene: 11 }).expect(422);
      expect((await b.post("/api/onboarding/generate-prompts").expect(422)).body.message).toBe("Complete the wizard before generating prompts.");
      await h.db.workspace_modules.create({ data: { organization_id: org.id, module: "onboarding", enabled: false } });
      expect((await b.post("/api/onboarding/suggest-setup", { industry: "x" }).expect(403)).body.reason_code).toBe("module_disabled");
      expect((await b.get("/api/onboarding")).body).toMatchObject({ suggest: false, may_edit: false });
    });
  });

  describe("the helps of the AI", () => {
    it("suggest, hint and improve, and are counted by name", async () => {
      const { b } = await h.signedIn();
      const asked = ai((system) =>
        system.includes("You advise businesses") ? { suggested_goals: ["revenue", 5], suggested_modules: ["marketing"], suggested_brand_voice: "Bold", tip: "Start lean." }
        : system.includes("fill in one step") ? { hint: "Be clear.", examples: ["One", "Two", "Three", "Four"] } : system.includes("improve the text") ? "Better text" : undefined);
      expect((await b.post("/api/onboarding/suggest-setup", { industry: "Retail", language: "ar" }).expect(200)).body).toMatchObject({ suggested_goals: ["revenue"], suggested_kpis: [], suggested_brand_voice: "Bold" });
      expect((await b.post("/api/onboarding/scene-hint", { scene_name: "AI Persona" }).expect(200)).body).toEqual({ hint: "Be clear.", examples: ["One", "Two", "Three"] });
      expect((await b.post("/api/onboarding/enhance-field", { field: "governance_text", current_value: "no promises" }).expect(200)).body).toEqual({ enhanced: "Better text" });
      expect(asked[0].system).toContain("in Arabic");
      expect(asked[1].user).toContain("how the AI SOUNDS");
      expect((await h.db.ai_usage.findMany()).map((u) => u.skill).sort()).toEqual(["enhance_field", "get_scene_hint", "suggest_setup"]);
    });

    it("never hold anybody up when the AI is down", async () => {
      const { b } = await h.signedIn();
      ai(() => ({ status: 500, error: { message: "down" } }));
      expect((await b.post("/api/onboarding/suggest-setup", {}).expect(200)).body).toMatchObject({ ai_failure: true, suggested_goals: ["revenue", "efficiency"] });
      expect((await b.post("/api/onboarding/scene-hint", { scene_name: "Totally unknown" }).expect(200)).body).toMatchObject({ ai_failure: true, examples: [] });
      expect((await b.post("/api/onboarding/enhance-field", { field: "x", current_value: "my draft" }).expect(200)).body).toEqual({ enhanced: "my draft", ai_failure: true });
      const { body } = await b.post("/api/onboarding/generate-questions", { scene1, scene2 }).expect(200);
      expect(body.ai_failure).toBe(true);
      expect(body.questions[0]).toEqual(findQuestion(body.questions[0].id));
    });

    it("say so when the budget is used up", async () => {
      const { b, org } = await h.signedIn();
      ai();
      process.env.AI_TENANT_DAILY_USD_CAP = "1";
      await h.db.ai_usage.create({ data: { organization_id: org.id, cost: 2, feature: "x", function_name: "x", model: "x" } });
      expect((await b.post("/api/onboarding/generate-questions", { scene1, scene2 }).expect(429)).body.reason_code).toBe("tenant_cap_reached");
    });

    it("may say a question in other words and never change what it is", async () => {
      const { b } = await h.signedIn();
      const option = findQuestion("sup_01")!.options![0];
      ai(() => ({ questions: [{ id: "voi_01", question: "كيف تصف نبرة Acme؟" }, { id: "invented", question: "?" }, null, { id: "sup_01", options: [{ value: option.value, label: "بهدوء" }, { value: "invented", label: "Nope" }] }] }));
      const { body } = await b.post("/api/onboarding/generate-questions", { scene1, scene2 }).expect(200);
      const by = Object.fromEntries(body.questions.map((q: { id: string }) => [q.id, q]));
      // Without a chosen language, a business that works in Arabic is asked in Arabic.
      expect(by.voi_01).toEqual({ ...findQuestion("voi_01"), question_ar: "كيف تصف نبرة Acme؟" });
      expect(by.invented).toBeUndefined();
      expect(by.sup_01.options[0]).toEqual({ ...option, label_ar: "بهدوء" });
      expect(by.sup_01.options.map((o: { value: string }) => o.value)).toEqual(findQuestion("sup_01")!.options!.map((o) => o.value));
      expect(await h.db.workspace_onboarding.findFirst()).toMatchObject({ current_scene: 3, scene3_bank_version: 1 });
    });
  });

  describe("writing the library", () => {
    it("goes in waves, one call for each part, and the second knows the pillars of the first", async () => {
      const { org } = await h.signedIn();
      await setUp(org.id);
      const asked = ai();
      const job = await library.start(org.id, "onboarding");
      expect(await h.db.generation_job_parts.count({ where: { job_id: job.id } })).toBe(8);
      expect(await drain()).toEqual(["a1", "a2", "a3", "b1", "b3", "c", "b2", "d", "prompt-assemble"]);
      expect(asked).toHaveLength(8);
      for (const key of ["b2", "d"]) expect(asked.find((a) => a.key === key)?.system).toContain("PILLARS: The Craft, People.");
      const row = await prompts.active(org.id);
      expect(row).toMatchObject({ version: 1, generated_by: "onboarding", system_sales: "You sell for Acme.", content_pillars: [{ weight: 0.6 }, { weight: 0.4 }] });
      expect((await h.db.ai_usage.findMany()).map((u) => u.skill).sort()).toEqual(PARTS.map((p) => `prompt_part_${p.key}`).sort());

      // A part that is already there is not paid for twice.
      await h.db.generation_jobs.update({ where: { id: job.id }, data: { status: "running" } });
      await library.runPart(job.id, "a1");
      expect(asked).toHaveLength(8);
    });

    it("does without a part that is only useful", async () => {
      const { org } = await h.signedIn();
      await setUp(org.id);
      ai(breaks("b3"));
      const job = await library.start(org.id, "onboarding");
      await drain();
      expect(await library.status(org.id, job.id)).toMatchObject({ status: "completed", version: 1, parts_completed: 7 });
      expect((await prompts.active(org.id))!.narrative_arc).toBeNull();
    });

    it("tries a needed part once more by itself, then keeps the version in use and says why", async () => {
      const { org, b } = await finished();
      const asked = ai(breaks("a1"));
      const job = await library.start(org.id, "account_edit");
      const done = await drain();
      expect(done.filter((k) => k === "a1")).toHaveLength(2);
      expect(done.filter((k) => k === "a2")).toHaveLength(1);
      expect(asked.filter((a) => a.key === "a2")).toHaveLength(1);
      expect(await library.status(org.id, job.id)).toMatchObject({ status: "failed", error: "Required prompt part(s) failed: a1 — AI provider is temporarily down" });
      expect(await prompts.active(org.id)).toMatchObject({ version: 1 });
      // Still there after the page is opened again.
      expect((await b.get("/api/onboarding")).body).toMatchObject({ scene1, generation: { status: "failed", job_id: job.id, error: expect.stringContaining("temporarily down") } });

      ai();
      await b.post("/api/onboarding/generate-prompts").expect(200);
      await drain();
      expect((await b.get("/api/onboarding")).body).toMatchObject({ prompt_version: 2, generation: { status: "completed", error: null } });
    });

    it("recovers when the second try works", async () => {
      const { org } = await h.signedIn();
      await setUp(org.id);
      let broken = true;
      const fails = breaks("c");
      ai((system) => (broken ? fails(system) : undefined));
      const job = await library.start(org.id, "onboarding");
      await drain(9);
      broken = false;
      await drain();
      expect(await library.status(org.id, job.id)).toMatchObject({ status: "completed", version: 1 });
    });

    it("does not try again without credit, over the budget, or with half an answer twice", async () => {
      const { org } = await h.signedIn();
      await setUp(org.id);
      ai(breaks("a1", 429, "You exceeded your current quota, please check your plan and billing details."));
      let job = await library.start(org.id, "onboarding");
      expect((await drain()).filter((k) => k === "a1")).toHaveLength(1);
      expect((await library.status(org.id, job.id)).error).toContain("a1 — the AI provider is out of credit or over its quota");

      ai(undefined, "length");
      job = await library.start(org.id, "onboarding");
      await drain();
      expect(await h.db.generation_job_parts.findFirst({ where: { job_id: job.id, part: "a1" } })).toMatchObject({ status: "failed", error_code: "truncated", attempt: 2 });

      const asked = ai();
      process.env.AI_TENANT_DAILY_USD_CAP = "0.0000001";
      await h.db.ai_usage.create({ data: { organization_id: org.id, cost: 2, feature: "x", function_name: "x", model: "x" } });
      job = await library.start(org.id, "onboarding");
      expect((await drain()).filter((k) => k === "a1")).toHaveLength(1);
      expect(asked).toHaveLength(0);
      expect((await library.status(org.id, job.id)).status).toBe("failed");
    });

    it("lets a newer run take over, and closes one that lost its worker", async () => {
      const { org } = await h.signedIn();
      await setUp(org.id);
      ai();
      const first = await library.start(org.id, "onboarding");
      await drain(3);
      const second = await library.start(org.id, "onboarding");
      await drain();
      expect(await library.status(org.id, first.id)).toMatchObject({ status: "failed", error: "A newer run took the place of this one." });
      expect(await library.status(org.id, second.id)).toMatchObject({ status: "completed", version: 1 });

      const third = await library.start(org.id, "onboarding");
      const long = new Date(Date.now() - 21 * 60_000);
      await h.db.generation_job_parts.updateMany({ where: { job_id: third.id }, data: { started_at: long } });
      await h.db.$executeRaw`UPDATE "generation_jobs" SET "updated_at" = ${long} WHERE "id" = ${third.id}`;
      expect(await library.status(org.id, third.id)).toMatchObject({ status: "failed", error: "The run stopped before it was finished. Start it again." });
      expect(await prompts.active(org.id)).toMatchObject({ version: 1 });
    });

    it("goes on when the queue gave up on a part", async () => {
      const { org } = await h.signedIn();
      await setUp(org.id);
      ai();
      const job = await library.start(org.id, "onboarding");
      await library.lost(job.id, "a3", "stalled");
      await library.lost(job.id, "a3", "stalled");
      expect(await h.db.generation_job_parts.findFirst({ where: { job_id: job.id, part: "a3" } })).toMatchObject({ status: "failed", error_code: "provider_down" });
      await library.assembleFailed(job.id, "stalled");
      expect(await library.status(org.id, job.id)).toMatchObject({ status: "failed", error: "stalled" });
    });

    it("gives two versions written at the same moment two numbers, and one of them is in use", async () => {
      const { org } = await h.account();
      await Promise.all(["one", "two", "three"].map((brand_tagline) => prompts.write(org.id, (now) => ({ ...now, brand_tagline }), "settings")));
      const rows = await h.db.workspace_prompts.findMany({ orderBy: { version: "asc" } });
      expect(rows.map((r) => [r.version, r.is_active])).toEqual([[1, false], [2, false], [3, true]]);
      await expect(prompts.write(org.id, () => ({ brand_tagline: "four" }), "settings", async () => { throw new Error("no"); })).rejects.toThrow("no");
      expect(await h.db.workspace_prompts.count({ where: { is_active: true, version: 3 } })).toBe(1);
    });

    it("is never seen by another workspace", async () => {
      const { job, org } = await finished();
      const other = await h.signedIn("other@example.com");
      await other.b.get(`/api/onboarding/status/${job.id}`).expect(404);
      expect((await other.b.get("/api/onboarding")).body).toMatchObject({ persona: null, scene1: null });
      expect(await prompts.systemFor("sales", other.org.id)).not.toContain("Acme");
      expect(await prompts.systemFor("sales", org.id)).toContain("You sell for Acme.");
    });
  });

  describe("the instructions of a section", () => {
    it("are general until the workspace has its own", async () => {
      const { org } = await h.account();
      expect(await prompts.active(org.id)).toBeNull();
      expect(await prompts.systemFor("marketing", org.id)).toContain("social media and content marketer");
      expect(await prompts.systemFor("unknown", org.id)).toContain("helpful, professional business assistant");
      await prompts.write(org.id, () => ({ system_marketing: "You market Acme.", brand_voice_block: "Warm.", agent_instructions: { marketing: "No emoji.", legal: "Egyptian law." } }), "settings");
      expect(await prompts.systemFor("marketing", org.id)).toBe("You market Acme.\n\n---\nBRAND VOICE:\nWarm.\n\n---\nADDITIONAL INSTRUCTIONS:\nNo emoji.");
      // Careful and the same for everybody, whatever the library says.
      expect(await prompts.systemFor("legal", org.id)).toMatch(/NOT formal legal advice[\s\S]*Warm\.[\s\S]*Egyptian law\./);
      expect(await prompts.systemFor("reputation", org.id)).toContain("never raise a score");
    });

    it("are kept for five minutes and forgotten when asked", async () => {
      const { org } = await h.account();
      await prompts.write(org.id, () => ({ system_sales: "First." }), "settings");
      await prompts.active(org.id);
      await h.db.workspace_prompts.updateMany({ data: { system_sales: "Second." } });
      expect(await prompts.systemFor("sales", org.id)).toContain("First.");
      await prompts.forget(org.id);
      expect(await prompts.systemFor("sales", org.id)).toContain("Second.");
    });

    it("reach the AI of the sections, before the task", async () => {
      const { org, b } = await finished();
      const asked = ai((system) => (system.includes("You coach a salesperson") ? { next_step: "Call", why: "Now", message: "Hi" } : undefined));
      const { body: deal } = await b.post("/api/records/deals", { title: "Office plan", stage: "new", value: 5 }).expect(201);
      await b.post(`/api/sales/deals/${deal.id}/advice`);
      const { system } = asked.at(-1)!;
      expect(system.indexOf("You sell for Acme.")).toBe(0);
      expect(system.indexOf("You coach a salesperson")).toBeGreaterThan(system.indexOf("Speak warmly"));

      const other = await h.signedIn("other@example.com");
      const { body: theirs } = await other.b.post("/api/records/deals", { title: "Plan", stage: "new", value: 5 }).expect(201);
      await other.b.post(`/api/sales/deals/${theirs.id}/advice`);
      expect(asked.at(-1)!.system).not.toContain("Acme");
      expect(asked.at(-1)!.system).toMatch(/^You coach a salesperson/);
      expect(await prompts.active(org.id)).toMatchObject({ version: 1 });
    });
  });

  describe("changing it later", () => {
    it("adds a version with the changed texts and keeps the others", async () => {
      const { b, org } = await finished();
      expect((await b.put("/api/onboarding/persona", { brand_voice_block: "Short and dry.", agent_instructions: { sales: "Offer tea.", hr: "  " } }).expect(200)).body).toEqual({ version: 2 });
      expect((await b.get("/api/onboarding")).body).toMatchObject({ prompt_version: 2, persona: { version: 2, brand_voice_block: "Short and dry.", system_sales: "You sell for Acme.", agent_instructions: { sales: "Offer tea." } } });
      expect(await prompts.systemFor("sales", org.id)).toContain("Offer tea.");
      await b.put("/api/onboarding/persona", { brand_tagline: "New" }).expect(200);
      expect((await prompts.active(org.id))!.agent_instructions).toEqual({ sales: "Offer tea." });
      expect((await b.put("/api/onboarding/persona", { brand_voice_block: null, system_marketing: null }).expect(422)).body).toMatchObject({ reason_code: "persona_would_be_empty" });
      expect(await prompts.active(org.id)).toMatchObject({ version: 3 });

      // What the owner wrote survives a new library.
      ai();
      await library.start(org.id, "account_edit");
      await drain();
      expect(await prompts.active(org.id)).toMatchObject({ version: 4, brand_voice_block: "Speak warmly and briefly.", agent_instructions: { sales: "Offer tea." } });
    });

    it("can begin without the setup", async () => {
      const { b, org } = await h.signedIn();
      await b.put("/api/onboarding/persona", { brand_tagline: "Only this" }).expect(422);
      await b.put("/api/onboarding/persona", { brand_voice_block: "Warm." }).expect(200, { version: 1 });
      const text = await prompts.systemFor("sales", org.id);
      expect(text).toContain("sales representative");
      expect(text).toContain("Warm.");
    });

    it("writes the library again only for an answer it is made from", async () => {
      const { b, org } = await finished();
      await h.db.workspace_onboarding.updateMany({ data: { completed: true, current_scene: 10 } });
      const save = async (more: object) => (await b.put("/api/onboarding/profile", { scene1, scene2, scene3_answers: { voi_01: "warm" }, ...more }).expect(200)).body;
      const { name, ...rest } = scene1;
      expect(await save({ scene1: { ...rest, name } })).toEqual({ job_id: null, regenerated: false });
      expect(await save({ answers: { budget_monthly: "5000_plus" } })).toMatchObject({ regenerated: false });
      expect(await save({ answers: { governance_text: "Never promise a date." } })).toMatchObject({ regenerated: true, job_id: expect.any(String) });
      const asked = ai();
      await drain();
      expect(asked.find((a) => a.key === "a3")?.user).toContain("Never promise a date.");
      expect(await h.db.workspace_onboarding.findFirst()).toMatchObject({ completed: true, current_scene: 10, prompt_version: 2, answers: { budget_monthly: "5000_plus", governance_text: "Never promise a date." } });
      expect(await save({ scene1: { ...scene1, city: "Giza" }, answers: { governance_text: "Never promise a date." } })).toMatchObject({ regenerated: true });
      expect(await h.db.organizations.findUnique({ where: { id: org.id } })).toMatchObject({ city: "Giza" });
    });

    it("writes one when there is none, even if no answer changed", async () => {
      const { b, org } = await h.signedIn();
      await setUp(org.id);
      expect((await b.put("/api/onboarding/profile", { scene1, scene2 }).expect(200)).body.regenerated).toBe(true);
      expect((await h.db.workspace_onboarding.findFirst())!.scene3_answers).toEqual({ voi_01: "warm" });
    });
  });

  it("tells the AI that answers customers who it is", () => {
    expect(prompts.customerAgentRules()).toContain("never claim to be a person");
    expect(prompts.customerAgentRules()).toContain(prompts.languageMirrorRule());
    expect(h.app.get(AiSpine)).toBeDefined();
  });
});
