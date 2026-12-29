import { z } from "zod";
import { AiRegistry } from "../src/ai/registry.service";
import { aiError, type AiCallMeta, AiSpine } from "../src/ai/spine.service";
import { CF_IMAGE, CF_TEXT } from "../src/ai/models";
import { PlatformService } from "../src/platform/platform.service";
import { fake, type Harness, startApp } from "./harness";

const env = { ...process.env };
const CF = "https://api.cloudflare.com/client/v4/accounts/acct/ai/v1";
const openai = (content: string, model = "gpt-4o-mini") => ({ model, choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 20 } });
const claude = (text: string) => ({ content: [{ type: "text", text }], usage: { input_tokens: 12, output_tokens: 5 } });
const hi = [{ role: "user" as const, content: "hi" }];

describe("the way to the AI", () => {
  let h: Harness;
  let ai: AiSpine;
  let registry: AiRegistry;
  let meta: AiCallMeta;
  beforeAll(async () => {
    h = await startApp();
    ai = h.app.get(AiSpine);
    registry = h.app.get(AiRegistry);
  });
  const clean = async () => {
    await h.db.$executeRawUnsafe("TRUNCATE platform_settings, ai_feature_routes");
    await h.db.ai_models.deleteMany({ where: { notes: "test" } });
    await h.db.ai_models.updateMany({ data: { active: true, is_default: false, cost_multiplier: 1 } });
    await h.db.ai_providers.updateMany({ data: { enabled: true, priority: 100, monthly_budget: null } });
  };
  beforeEach(async () => {
    process.env = { ...env, AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "", AI_IMAGE_FALLBACKS: "", OPENAI_API_KEY: "sk-test" };
    await clean();
    await h.reset();
    const { org, user } = await h.account();
    meta = { organizationId: org.id, userId: user.id, fn: "ai-sales", module: "sales", skill: "unit" };
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...env };
  });
  afterAll(async () => {
    await clean();
    await h.app.close();
  });
  const cloudflare = () => Object.assign(process.env, { CF_AI_TOKEN: "cf-token", CF_AI_BASE_URL: CF });
  const gate = (more: Record<string, string> = {}) => Object.assign(process.env, { AI_GATEWAY_ENABLED: "true", CF_ACCOUNT_ID: "acct", AI_GATEWAY_SLUG: "maya", CF_AIG_TOKEN: "aig", CF_AI_TOKEN: "cf-token", ...more });
  const rows = () => h.db.ai_usage.findMany({ orderBy: { skill: "asc" } });
  const model = (name: string, more: object = {}) => h.db.ai_models.create({ data: { name, kind: "text", notes: "test", ...more } });

  describe("text and JSON", () => {
    it("answers and writes down who asked, for what and at what cost", async () => {
      const calls = fake(() => ({ ...openai(" Hello there "), usage: { prompt_tokens: 10_000, completion_tokens: 20_000 } }));
      expect(await ai.text(meta, "Be kind.", "hi")).toBe("Hello there");
      expect(aiError(meta, false)).toBeNull();
      expect(calls[0]).toMatchObject({ path: "api.openai.com/v1/chat/completions", auth: "Bearer sk-test", body: { model: "gpt-4o-mini", temperature: 0.4, max_tokens: 1000, messages: [{ role: "system", content: "Be kind." }, { role: "user", content: "hi" }] } });
      const [row] = await rows();
      expect(row).toMatchObject({ organization_id: meta.organizationId, user_id: meta.userId, feature: "sales", function_name: "ai-sales", skill: "unit", provider: "openai", model: "gpt-4o-mini", input_tokens: 10_000, output_tokens: 20_000, source: "api", requested_model: null });
      expect(Number(row.cost)).toBeCloseTo(0.0135, 6);
    });

    it("counts a visitor without a workspace", async () => {
      fake(() => openai("Hello"));
      await ai.text({ organizationId: null, fn: "ai-website-build", module: "website" }, "s", "u");
      expect(await h.db.ai_usage.findFirst({ where: { function_name: "ai-website-build" } })).toMatchObject({ organization_id: null });
      // The table is emptied by workspace, and this row belongs to none.
      await h.db.ai_usage.deleteMany({});
    });

    it("reads JSON, and gives null for a broken or a wrong one", async () => {
      const shape = z.object({ subject: z.string() });
      let content = '```json\n{"subject":"Hi",}\n```';
      const calls = fake(() => openai(content));
      expect(await ai.json(meta, "Answer as JSON.", "u", shape)).toEqual({ subject: "Hi" });
      expect(calls[0].body.response_format).toEqual({ type: "json_object" });
      for (content of ["no idea", '{"subject":5}']) {
        expect(await ai.json(meta, "s", "u", shape)).toBeNull();
        expect(aiError(meta, true)).toBe("empty_response");
      }
    });

    it("gives null with the reason when the service fails", async () => {
      let answer: object = { status: 429, error: { message: "Rate limit reached" } };
      const calls = fake(() => answer);
      expect(await ai.text(meta, "s", "u")).toBeNull();
      expect(aiError(meta, true)).toBe("rate_limited");
      expect(calls).toHaveLength(3);
      answer = openai("");
      expect(await ai.text(meta, "s", "u")).toBeNull();
      expect(aiError(meta, true)).toBe("empty_response");
      delete process.env.OPENAI_API_KEY;
      expect(await ai.text(meta, "s", "u")).toBeNull();
      expect(aiError(meta, true)).toBe("ai_not_configured");
    });

    it("lets a refusal over money through, and spends nothing", async () => {
      const calls = fake(() => openai("x"));
      await h.db.organizations.update({ where: { id: meta.organizationId! }, data: { ai_enabled: false } });
      await expect(ai.text(meta, "s", "u")).rejects.toMatchObject({ reasonCode: "tenant_ai_disabled", status: 429 });
      expect(calls).toHaveLength(0);
    });

    it("adds the rules of the platform to the instructions", async () => {
      const rule = await h.db.platform_prompts.create({ data: { title: "r", kind: "rule", feature: "sales", body: "Never promise a refund." } });
      await h.app.get(PlatformService).changed();
      const calls = fake(() => openai("x"));
      await ai.text(meta, "Be kind.", "u");
      await ai.text({ ...meta, fn: "ai-finance", module: "finance" }, "Be kind.", "u");
      await h.db.platform_prompts.delete({ where: { id: rule.id } });
      expect(calls[0].body.messages[0].content).toMatch(/^Be kind\.[^]*Never promise a refund\./);
      expect(calls[1].body.messages[0].content).toBe("Be kind.");
    });

    it("sends a setting again in the way a newer model wants it", async () => {
      const calls = fake(({ body }) => {
        if (body.max_tokens) return { status: 400, error: { message: "Use 'max_completion_tokens' instead." } };
        return body.temperature === undefined ? openai("ok") : { status: 400, error: { message: "Unsupported value: 'temperature'" } };
      });
      expect(await ai.text(meta, "s", "u")).toBe("ok");
      expect(calls).toHaveLength(3);
      expect(calls[2].body).toMatchObject({ max_completion_tokens: 1000 });
    });
  });

  describe("one model after another", () => {
    it("goes to the next service when the first is out of credit", async () => {
      cloudflare();
      Object.assign(process.env, { AI_DEFAULT_TEXT_MODEL: CF_TEXT, AI_TEXT_FALLBACKS: "gpt-4o" });
      fake(({ path }) => (path.includes("cloudflare") ? { status: 429, errors: [{ message: "daily free allocation of 10,000 neurons", code: 4006 }] } : openai("from the fallback", "gpt-4o")));
      expect(await ai.chat(meta, hi)).toMatchObject({ text: "from the fallback", provider: "openai" });
    });

    it("stops at a request that is wrong everywhere", async () => {
      cloudflare();
      Object.assign(process.env, { AI_DEFAULT_TEXT_MODEL: "gpt-4o", AI_TEXT_FALLBACKS: CF_TEXT });
      const calls = fake(() => ({ status: 400, error: { message: "invalid_request: bad payload" } }));
      await expect(ai.chat(meta, hi)).rejects.toMatchObject({ reasonCode: "client_error" });
      expect(calls.map((c) => c.path)).toEqual(["api.openai.com/v1/chat/completions"]);
    });

    it("tries again when the service stumbles", async () => {
      let times = 0;
      fake(() => (++times < 3 ? { status: 503 } : openai("third time")));
      expect(await ai.text(meta, "s", "u")).toBe("third time");
      expect(await rows()).toHaveLength(1);
    });

    it("writes down which model was asked for when another answered", async () => {
      process.env.AI_TEXT_FALLBACKS = "gpt-4o-mini";
      fake(({ body }) => (body.model === "gpt-4o" ? { status: 500 } : openai("ok")));
      await ai.chat(meta, hi, { model: "gpt-4o" });
      expect(await rows()).toMatchObject([{ model: "gpt-4o-mini", requested_model: "gpt-4o" }]);
    });

    it("runs independent calls together, with one record each", async () => {
      let [open, most] = [0, 0];
      let failed = false;
      jest.spyOn(global, "fetch").mockImplementation(async (_url, init) => {
        most = Math.max(most, ++open);
        await new Promise((r) => setTimeout(r, 30));
        open--;
        if (String(init?.body).includes("part 2") && !failed) {
          failed = true;
          return new Response("overloaded", { status: 529 });
        }
        return new Response(JSON.stringify(openai('{"ok":true}')));
      });
      const call = (n: number) => ({ skill: `part_${n}`, messages: [{ role: "user" as const, content: `part ${n}` }] });
      const results = await ai.many(meta, { part1: call(1), part2: call(2), part3: call(3), part4: call(4) });
      expect(Object.keys(results)).toEqual(["part1", "part2", "part3", "part4"]);
      expect(results.part2.text).toBe('{"ok":true}');
      expect(most).toBe(4);
      expect((await rows()).map((r) => r.skill)).toEqual(["part_1", "part_2", "part_3", "part_4"]);
      expect(await ai.many(meta, {})).toEqual({});
    });

    it("hands over a stream piece by piece", async () => {
      const lines = [{ choices: [{ delta: { content: "Hel" } }] }, { choices: [{ delta: { content: "lo" } }] }, { choices: [], model: "gpt-4o-mini", usage: { prompt_tokens: 3, completion_tokens: 2 } }].map((p) => `data: ${JSON.stringify(p)}\n\n`).join("");
      jest.spyOn(global, "fetch").mockImplementation(async () => new Response(`${lines}data: [DONE]\n\n`));
      const pieces: string[] = [];
      expect(await ai.stream(meta, hi, {}, (t) => pieces.push(t))).toMatchObject({ text: "Hello", input: 3, output: 2 });
      expect(pieces).toEqual(["Hel", "lo"]);
      expect(await rows()).toMatchObject([{ input_tokens: 3, output_tokens: 2 }]);
    });
  });

  describe("Cloudflare", () => {
    beforeEach(cloudflare);

    it("speaks the language of OpenAI, without the JSON switch it ignores", async () => {
      const calls = fake(() => openai("ok", CF_TEXT));
      expect(await ai.chat(meta, hi, { model: CF_TEXT, json: true, maxTokens: 100 })).toMatchObject({ provider: "cloudflare", input: 10, output: 20 });
      expect(calls[0]).toMatchObject({ path: "api.cloudflare.com/client/v4/accounts/acct/ai/v1/chat/completions", auth: "Bearer cf-token", body: { model: CF_TEXT } });
      expect(calls[0].body.response_format).toBeUndefined();
    });

    it("takes over models whose own service has no key", async () => {
      delete process.env.OPENAI_API_KEY;
      process.env.AI_DEFAULT_TEXT_MODEL = CF_TEXT;
      expect(await ai.usableModel("gpt-4o")).toBe(CF_TEXT);
      expect(await ai.usableModel("@cf/meta/llama-3.1-8b-instruct-fast")).toBe("@cf/meta/llama-3.1-8b-instruct-fast");
      expect(await ai.imageModels(meta, { model: "gpt-image-1" })).toContain(CF_IMAGE);
      expect(await ai.ready()).toBe(true);
      delete process.env.CF_AI_BASE_URL;
      expect(await ai.ready()).toBe(false);
    });

    it("sends the models of partners to the right address", async () => {
      const calls = fake(({ path }) => (path.endsWith("/messages") ? claude("Hello from Claude") : openai("OK")));
      expect((await ai.chat(meta, hi, { model: "openai/gpt-4.1" })).text).toBe("OK");
      expect(await ai.chat(meta, [{ role: "system", content: "Be helpful." }, ...hi], { model: "anthropic/some-model", maxTokens: 64 })).toMatchObject({ text: "Hello from Claude", input: 12 });
      expect(calls.map((c) => c.path.split("/ai/v1/")[1])).toEqual(["chat/completions", "messages"]);
      expect(calls[1].body).toMatchObject({ model: "anthropic/some-model", system: "Be helpful.", max_tokens: 64, messages: [{ role: "user", content: "hi" }] });
    });

    it("makes pictures with its own models and with those of partners", async () => {
      const png = Buffer.from("PNG").toString("base64");
      let result: object = { image: png };
      const calls = fake(({ path }) => (path.startsWith("1.1.1.1") ? { real: "picture" } : { result }));
      expect(await ai.image(meta, "a logo", { model: CF_IMAGE })).toEqual({ bytes: Buffer.from("PNG"), model: CF_IMAGE });
      expect(calls[0].path).toMatch(/\/ai\/run\/@cf\/black-forest-labs\/flux-1-schnell$/);
      result = { state: "success", result: png };
      expect((await ai.image(meta, "a circle", { model: "openai/gpt-image-2", aspect: "16:9" }))?.bytes.toString()).toBe("PNG");
      expect(calls[1]).toMatchObject({ path: expect.stringMatching(/\/ai\/run$/), body: { model: "openai/gpt-image-2", input: { prompt: "a circle", aspect_ratio: "16:9" } } });
      // A link that stops working soon: the picture itself is what the caller gets.
      result = { result: "https://1.1.1.1/abc.png" };
      expect((await ai.image(meta, "a circle", { model: "openai/gpt-image-2" }))?.bytes.toString()).toContain("picture");
      expect(await h.db.ai_usage.findMany({ where: { model: "openai/gpt-image-2" } })).toMatchObject([{ provider: "cloudflare", images: 1 }, { provider: "cloudflare", images: 1 }]);
    });
  });

  describe("the gateway", () => {
    const sent = async (name: string, answer: object) => {
      const calls = fake(() => answer);
      await ai.chat(meta, hi, { model: name });
      return calls[0];
    };

    it("goes through one door and leaves the keys to Cloudflare", async () => {
      gate({ ANTHROPIC_API_KEY: "sk-ant", GEMINI_API_KEY: "g" });
      const first = await sent("gpt-4o", openai("ok"));
      expect(first.path).toBe("gateway.ai.cloudflare.com/v1/acct/maya/openai/chat/completions");
      expect(first.headers.get("cf-aig-authorization")).toBe("Bearer aig");
      expect(first.auth).toBeNull();
      expect(first.headers.get("cf-aig-byok-alias")).toBeNull();
      jest.restoreAllMocks();
      const gemini = await sent("gemini-2.5-flash", { candidates: [{ content: { parts: [{ text: "ok" }] } }] });
      expect(gemini.path).toContain("/google-ai-studio/v1beta/models/gemini-2.5-flash:generateContent");
      expect([gemini.query.get("key"), gemini.headers.get("x-goog-api-key")]).toEqual([null, null]);
      jest.restoreAllMocks();
      const anthropic = await sent("claude-some-model", claude("ok"));
      expect(anthropic.path).toContain("/anthropic/v1/messages");
      expect(anthropic.headers.get("x-api-key")).toBeNull();
      expect(anthropic.headers.get("anthropic-version")).toBe("2023-06-01");
      jest.restoreAllMocks();
      const own = await sent(CF_TEXT, openai("ok"));
      expect(own.path).toContain("/workers-ai/v1/chat/completions");
      expect(own.auth).toBe("Bearer cf-token");
      process.env.CF_BYOK_ALIAS_OPENAI = "mayaAi";
      jest.restoreAllMocks();
      expect((await sent("gpt-4o", openai("ok"))).headers.get("cf-aig-byok-alias")).toBe("mayaAi");
    });

    it("needs no key of our own for a stored one", async () => {
      gate();
      delete process.env.OPENAI_API_KEY;
      for (const name of ["gpt-4o", "claude-some-model"]) expect(await ai.usableModel(name)).toBe(name);
    });

    it("can be held to the models of Cloudflare, except for calls that may use a stored key", async () => {
      gate({ AI_GATEWAY_WORKERS_ONLY: "true", AI_DEFAULT_TEXT_MODEL: "gpt-4o-mini" });
      expect(await ai.usableModel("gpt-4o")).toBe(CF_TEXT);
      process.env.AI_DEFAULT_TEXT_MODEL = CF_TEXT;
      process.env.AI_TEXT_FALLBACKS = "gpt-4o";
      expect(await ai.textModels(meta, { model: "gemini-2.5-flash" })).toEqual([CF_TEXT]);
      expect(await ai.textModels(meta, { model: "gemini-2.5-flash", allowByok: true })).toEqual(["gemini-2.5-flash", "gpt-4o", CF_TEXT]);
      expect(await ai.imageModels(meta, { model: "gemini-3.1-flash-image" })).toEqual([CF_IMAGE]);
      expect(await ai.imageModels(meta, { model: "gemini-3.1-flash-image", allowByok: true })).toEqual(["gemini-3.1-flash-image", CF_IMAGE]);
      expect(await ai.imageModels(meta, { model: "openai/gpt-image-2" })).toEqual(["openai/gpt-image-2"]);

      const calls = fake(({ path }) => (path.includes("anthropic") ? claude("ok") : path.includes("images") ? { data: [{ b64_json: Buffer.from("PNG").toString("base64") }] } : openai("ok")));
      await ai.chat(meta, hi, { model: "claude-some-model" });
      expect(calls[0].path).toContain("/workers-ai/v1/chat/completions");
      await ai.chat(meta, hi, { model: "claude-some-model", allowByok: true });
      expect(calls[1].path).toContain("/anthropic/v1/messages");
      expect((await ai.image(meta, "a mascot", { model: "gpt-image-1", allowByok: true }))?.model).toBe("gpt-image-1");
      expect(await h.db.ai_usage.findFirst({ where: { model: "gpt-image-1" } })).toMatchObject({ provider: "openai", images: 1 });
    });

    it("changes nothing for a stored key when there is no gateway", async () => {
      Object.assign(process.env, { AI_GATEWAY_WORKERS_ONLY: "true", AI_DEFAULT_TEXT_MODEL: CF_TEXT });
      expect(await ai.textModels(meta, { model: "gemini-2.5-flash", allowByok: true })).toEqual([CF_TEXT]);
    });

    it("leaves out the temperature when Claude refuses it", async () => {
      gate();
      const calls = fake(({ body }) => (body.temperature === undefined ? claude("ok") : { status: 400, error: { message: "`temperature` is deprecated for this model." } }));
      expect((await ai.chat(meta, hi, { model: "claude-some-model", temperature: 0.6 })).text).toBe("ok");
      expect(calls).toHaveLength(2);
    });
  });

  describe("vectors, sound and pictures with words", () => {
    it("makes a vector for each text, in order, in portions", async () => {
      const calls = fake(({ body }) => ({ data: (body.input as string[]).map((t, index) => ({ index, embedding: [Number(t), 1] })).reverse(), usage: { prompt_tokens: 1000 } }));
      const texts = Array.from({ length: 100 }, (_, i) => String(i));
      expect(await ai.embed(meta, texts)).toEqual(texts.map((t) => [Number(t), 1]));
      expect(calls.map((c) => c.body.input.length)).toEqual([96, 4]);
      expect(calls[0].body.model).toBe("text-embedding-3-small");
      expect(await ai.embed(meta, [])).toEqual([]);
    });

    it("stays with Cloudflare where the platform runs on it, or where there is nothing else", async () => {
      cloudflare();
      const calls = fake(() => ({ result: { data: [[0.1, 0.2, 0.3]] } }));
      delete process.env.OPENAI_API_KEY;
      expect(await ai.embed({ ...meta, skill: "dedup" }, ["hello"])).toEqual([[0.1, 0.2, 0.3]]);
      Object.assign(process.env, { OPENAI_API_KEY: "sk-old", AI_DEFAULT_TEXT_MODEL: "anthropic/some-model" });
      await ai.embed(meta, ["hello"]);
      for (const c of calls) expect(c.path).toMatch(/\/ai\/run\/@cf\/baai\/bge-base-en-v1\.5$/);
      expect(calls).toHaveLength(2);
      expect(await h.db.ai_usage.findFirst({ where: { skill: "dedup" } })).toMatchObject({ provider: "cloudflare" });
    });

    it("writes down what was said, at a flat price", async () => {
      const calls = fake(() => ({ text: " We agreed on Sunday. " }));
      expect(await ai.transcribe(meta, Buffer.from("sound"), "call.mp3")).toBe("We agreed on Sunday.");
      expect(calls[0]).toMatchObject({ path: "api.openai.com/v1/audio/transcriptions", body: { model: "whisper-1" } });
      expect(calls[0].type).toContain("multipart/form-data");
      const [row] = await rows();
      expect(Number(row.cost)).toBe(0.05);
      jest.restoreAllMocks();
      cloudflare();
      delete process.env.OPENAI_API_KEY;
      const cf = fake(() => ({ result: { text: "Hello" } }));
      expect(await ai.transcribe(meta, Buffer.from("sound"), "call.mp3")).toBe("Hello");
      expect(cf[0].body).toEqual({ audio: Buffer.from("sound").toString("base64") });
    });

    it("speaks with the best voice there is and falls back to the next", async () => {
      process.env.ELEVENLABS_API_KEY = "el";
      const calls = fake(({ path }) => (path.includes("elevenlabs") ? { status: 401 } : { sound: 1 }));
      expect((await ai.speak(meta, "x".repeat(2000), "ar"))?.toString()).toBe('{"sound":1}');
      expect(calls[0]).toMatchObject({ path: "api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM", body: { model_id: "eleven_flash_v2_5" } });
      expect(calls[0].headers.get("xi-api-key")).toBe("el");
      expect(calls[1]).toMatchObject({ path: "api.openai.com/v1/audio/speech", body: { model: "gpt-4o-mini-tts", voice: "alloy" } });
      expect(calls[1].body.input).toHaveLength(1200);
      expect(await rows()).toMatchObject([{ model: "gpt-4o-mini-tts" }]);
      expect(await ai.speak(meta, "  ", "en")).toEqual(Buffer.alloc(0));
      delete process.env.ELEVENLABS_API_KEY;
      delete process.env.OPENAI_API_KEY;
      expect(await ai.speak(meta, "hello", "en")).toBeNull();
      expect(aiError(meta, true)).toBe("ai_not_configured");
    });

    it("reads the words in a picture", async () => {
      const calls = fake(() => openai("Total 250"));
      expect(await ai.ocr(meta, Buffer.from([0x89, 0x50, 1, 2]))).toBe("Total 250");
      expect(calls[0].body.messages[0].content[1].image_url.url).toMatch(/^data:image\/png;base64,/);
      jest.restoreAllMocks();
      cloudflare();
      delete process.env.OPENAI_API_KEY;
      const cf = fake(() => ({ result: { description: "A cat" } }));
      expect(await ai.ocr(meta, Buffer.from([1, 2]))).toBe("A cat");
      expect(cf[0].body).toMatchObject({ image: [1, 2] });
    });
  });

  describe("the registry", () => {
    it("can be switched off, and then only the server decides", async () => {
      Object.assign(process.env, { AI_REGISTRY_ENABLED: "false", AI_DEFAULT_TEXT_MODEL: "gpt-4o-mini", AI_TEXT_FALLBACKS: "gpt-4o,gemini-2.5-flash" });
      await h.db.ai_models.updateMany({ where: { name: "gpt-4o-mini" }, data: { active: false } });
      expect(await registry.defaultModel("text")).toBe("gpt-4o-mini");
      expect(await registry.fallbacks("text")).toEqual(["gpt-4o", "gemini-2.5-flash"]);
      expect(await registry.modelEnabled("gpt-4o-mini")).toBe(true);
      expect(await registry.providerFor("gpt-4o")).toBe("openai");
    });

    it("has a model for the platform and another for a section, and leaves out what is switched off", async () => {
      await model("my/model", { provider: "cloudflare", is_default: true });
      await model("keep-model", { provider: "cloudflare" });
      await model("off-model", { provider: "openai", active: false });
      await h.db.ai_feature_routes.create({ data: { module_key: "marketing", default_model: "route-model" } });
      process.env.AI_TEXT_FALLBACKS = "off-model,keep-model";
      expect(await registry.defaultModel("text")).toBe("my/model");
      expect(await registry.defaultModel("text", "marketing")).toBe("route-model");
      expect(await registry.providerFor("keep-model")).toBe("cloudflare");
      expect(await registry.fallbacks("text")).toEqual(["keep-model"]);
    });

    it("does not use a service that is off or over its budget, and tries the preferred one first", async () => {
      cloudflare();
      process.env.AI_TEXT_FALLBACKS = `gpt-4o,${CF_TEXT}`;
      await h.db.ai_providers.update({ where: { key: "cloudflare" }, data: { priority: 10, monthly_budget: 5 } });
      expect(await registry.fallbacks("text")).toEqual([CF_TEXT, "gpt-4o"]);
      expect(await registry.usable("cloudflare")).toBe(true);
      await h.db.ai_usage.create({ data: { organization_id: meta.organizationId, feature: "x", model: "m", provider: "cloudflare", cost: 6 } });
      expect(await registry.providerOverBudget("cloudflare_run")).toBe(true);
      expect(await registry.usable("cloudflare")).toBe(false);
      expect(await registry.usable("openai")).toBe(true);
      await h.db.ai_providers.update({ where: { key: "openai" }, data: { enabled: false } });
      await h.app.get(PlatformService).changed();
      expect(await registry.usable("openai")).toBe(false);
    });

    it("multiplies the cost", async () => {
      await h.db.ai_models.update({ where: { name: "gpt-4o" }, data: { cost_multiplier: 2 } });
      fake(() => ({ ...openai("ok", "gpt-4o"), usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 } }));
      await ai.chat(meta, hi, { model: "gpt-4o" });
      expect(Number((await rows())[0].cost)).toBeCloseTo(25);
    });

    it("is changed by the platform admin only", async () => {
      const { b, user } = await h.signedIn("boss@example.com");
      await b.get("/api/admin/ai-routing").expect(403);
      await h.db.users.update({ where: { id: user.id }, data: { isSuperAdmin: true } });
      await b.patch("/api/admin/records/models/gpt-4o", { active: false, cost_multiplier: 3 }).expect(200);
      expect(Number((await h.db.ai_models.findUniqueOrThrow({ where: { id: "gpt-4o" } })).cost_multiplier)).toBe(3);
      const { providers } = (await b.patch("/api/admin/ai-providers/openai", { priority: 5, monthly_budget: 40 }).expect(200)).body;
      expect(providers[0]).toMatchObject({ key: "openai", priority: 5, monthly_budget: 40 });
      await b.put("/api/admin/ai-routes/finance", { default_model: "gpt-4o" }).expect(422);
      await b.put("/api/admin/ai-routes/nowhere", { default_model: "gpt-4.1" }).expect(422);
      expect((await b.put("/api/admin/ai-routes/finance", { default_model: "gpt-4.1" }).expect(200)).body.routes).toMatchObject([{ module_key: "finance", default_model: "gpt-4.1" }]);
      expect(await registry.defaultModel("text", "finance")).toBe("gpt-4.1");
      await b.patch("/api/admin/records/models/gpt-4.1", { active: false }).expect(422);
      expect((await b.put("/api/admin/ai-routes/finance", { default_model: null }).expect(200)).body.routes).toEqual([]);
      await b.patch("/api/admin/records/models/gpt-4o-mini", { is_default: true }).expect(200);
      await b.patch("/api/admin/records/models/gpt-4.1", { is_default: true }).expect(200);
      expect(await h.db.ai_models.findMany({ where: { is_default: true }, select: { name: true } })).toEqual([{ name: "gpt-4.1" }]);
    });
  });
});
