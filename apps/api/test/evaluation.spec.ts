import { linesOf, unbranded } from "../src/business/evaluation.controller";
import { environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

let h: Harness;
const env = environment();
const LIMITS = ["AI_PUBLIC_IP_DAILY", "AI_PUBLIC_DAILY_USD_CAP", "AI_GLOBAL_DAILY_USD_CAP"];
const says = (content: string | null) => fake(() => (content === null ? { status: 500, error: { message: "down" } } : { model: "gpt-4o-mini", choices: [{ message: { content } }], usage: { prompt_tokens: 30, completion_tokens: 20 } }));
const ask = async (body: object) => (await h.browser()).post("/api/public/evaluate", { language: "en", ...body });
const spent = (cost: number) => h.db.ai_usage.create({ data: { feature: "ai-evaluation", model: "gpt-4o-mini", cost } });

beforeAll(async () => {
  env.start();
  Object.assign(process.env, { AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "" });
  h = await startApp();
});
beforeEach(() => h.reset());
afterEach(async () => {
  jest.restoreAllMocks();
  for (const key of LIMITS) delete process.env[key];
  // These rows belong to nobody, so the reset leaves them.
  await h.db.ai_usage.deleteMany({ where: { organization_id: null } });
});
afterAll(async () => {
  for (const key of ["AI_RETRY_SLEEP_MS", "AI_TEXT_FALLBACKS"]) delete process.env[key];
  env.end();
  await h.app.close();
});

it("answers a choice, without an account", async () => {
  const calls = says("Our AI agents can sort those messages for you.");
  const { body } = await ask({ action: "mcq_response", question_index: 0, answer_text: "Answering customers" }).then((r) => r);
  expect(body).toEqual({ response: "Our AI agents can sort those messages for you." });
  const [system, user] = (calls[0].body as { messages: { content: string }[] }).messages;
  expect(system.content).toContain("Never mention any product name");
  expect(user.content).toBe('Question 1 of 5. The visitor chose: "Answering customers"');
  // What it cost belongs to no workspace.
  expect(await h.db.ai_usage.findMany({ where: { feature: { contains: "evaluation" } }, select: { organization_id: true } })).toEqual([{ organization_id: null }]);
});

it("knows what was answered before", async () => {
  const calls = says("We hear you.");
  const { status } = await ask({ action: "freetext_response", user_message: "I lose track of leads.", previous_answers: { q1: { text: "Sales", tag: "sales" }, q2: "Support", q3: { text: " " }, q4: 7 } });
  expect(status).toBe(200);
  const user = (calls[0].body as { messages: { content: string }[] }).messages[1].content;
  expect(user).toContain("q1: Sales\nq2: Support\n\n");
  expect(user).toContain("I lose track of leads.");
  expect(linesOf(null)).toBe("No previous answers.");
  expect(linesOf(Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`k${i}`, "x".repeat(900)]))).split("\n").map((l) => l.length <= 505)).toEqual(Array(10).fill(true));
});

it("names no product and promises no numbers", async () => {
  says("MayaOS fits you well. It saves you 73 percent of your time. Try HubSpot too.");
  expect((await ask({ action: "mcq_response", answer_text: "Time" })).body.response).toBe("our platform fits you well. Try our platform too.");
  expect([unbranded("مايا تساعدك، والمايات كثيرة", "ar"), unbranded("Ask maya-os or Mayan calendars", "en")]).toEqual(["منصتنا تساعدك، والمايات كثيرة", "Ask our platform or Mayan calendars"]);
});

it("refuses what it does not know, and what is too long", async () => {
  const calls = says("Hello");
  expect(await ask({ action: "mcq_typo", answer_text: "x" }).then((r) => [r.status, r.body])).toEqual([200, { error: "Unknown action" }]);
  expect((await ask({ answer_text: "x" })).status).toBe(422);
  expect((await ask({ action: "mcq_response", answer_text: "x".repeat(1001) })).status).toBe(422);
  expect((await ask({ action: "freetext_response", user_message: "x".repeat(4001) })).status).toBe(422);
  expect((await ask({ action: "freetext_response", user_message: "x", previous_answers: Array(21).fill("x") })).status).toBe(422);
  expect(calls).toEqual([]);
});

it("says when the AI is down", async () => {
  says(null);
  expect(await ask({ action: "freetext_response", user_message: "help" }).then((r) => [r.status, r.body])).toEqual([503, expect.objectContaining({ ai_failure: true })]);
});

it("stops at the budget of all visitors, and at that of the platform", async () => {
  const calls = says("Hello");
  await spent(1);
  process.env.AI_PUBLIC_DAILY_USD_CAP = "0.5";
  expect(await ask({ action: "mcq_response", answer_text: "x" }).then((r) => [r.status, r.body.reason_code])).toEqual([429, "public_cap_reached"]);
  process.env.AI_GLOBAL_DAILY_USD_CAP = "0.5";
  expect(await ask({ action: "mcq_response", answer_text: "x" }).then((r) => [r.status, r.body.reason_code])).toEqual([429, "global_cap_reached"]);
  expect(calls).toEqual([]);
});

it("stops one address for the day, and for the minute", async () => {
  says("Hello");
  process.env.AI_PUBLIC_IP_DAILY = "2";
  for (const text of ["a", "b"]) expect((await ask({ action: "mcq_response", answer_text: text })).status).toBe(200);
  expect(await ask({ action: "mcq_response", answer_text: "c" }).then((r) => [r.status, r.body.reason_code])).toEqual([429, "ip_daily_cap"]);
  process.env.AI_PUBLIC_IP_DAILY = "0";
  const rest: number[] = [];
  for (let i = 0; i < 8; i++) rest.push((await ask({ action: "mcq_response", answer_text: "d" })).status);
  expect(rest).toEqual([200, 200, 200, 200, 200, 200, 200, 429]);
});
