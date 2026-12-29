import { cosine } from "../src/ai/embeddings";
import { AiFailure, AiQuotaError, classify, humanReason, isTerminal } from "../src/ai/failures";
import { extractJson } from "../src/ai/json";
import { costOf, providerOfName } from "../src/ai/models";
import { functionOfFeature, moduleOfFunction } from "../src/business/modules";
import { featureOf } from "../src/common/ai-scope";

describe("why the AI failed", () => {
  it.each([
    ['Anthropic error 400: {"error":{"type":"invalid_request_error","message":"Your credit balance is too low. Please go to Plans & Billing."}}', "quota_exhausted"],
    ['OpenAI error 429: {"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}', "quota_exhausted"],
    ["Provider error 402: payment required", "quota_exhausted"],
    ['Cloudflare Workers AI error 429: {"errors":[{"message":"daily free allocation of 10,000 neurons","code":4006}]}', "quota_exhausted"],
    ['OpenAI error 429: {"error":"Rate limit reached"}', "rate_limited"],
    ["OpenAI error 503: service unavailable", "provider_down"],
    ["No provider mapped for model gpt-4o.", "ai_not_configured"],
    ['OpenAI error 400: {"error":{"message":"Invalid request: messages[0].role"}}', "client_error"],
    ["something odd happened", "provider_error"],
  ])("reads %s", (message, code) => expect(classify(new Error(message))).toBe(code));

  it("keeps a reason that is already known, and stops only for a wrong request", () => {
    expect(classify(new AiQuotaError("plan_cap_reached", "Used up"))).toBe("plan_cap_reached");
    expect(classify(new AiFailure("x", "empty_response"))).toBe("empty_response");
    expect(classify(null)).toBe("provider_error");
    expect(isTerminal("client_error")).toBe(true);
    for (const code of ["quota_exhausted", "rate_limited", "provider_down"]) expect(isTerminal(code)).toBe(false);
    expect(humanReason("quota_exhausted")).toContain("out of credit or over its quota");
    expect(humanReason("rate_limited")).toContain("rate-limited");
    for (const code of ["provider_error", null]) expect(humanReason(code)).toBe("the AI request failed");
  });
});

describe("JSON in an answer", () => {
  it.each([
    ['{"a":1}', { a: 1 }],
    ['```json\n{"a":1}\n```', { a: 1 }],
    ['Here you go:\n```json\n{"a":1,"b":2}\n```', { a: 1, b: 2 }],
    ['{"a":1,"items":["x","y",],}', { a: 1, items: ["x", "y"] }],
    ['{"note":"a, }","ok":true}', { note: "a, }", ok: true }],
    ['{"note":"a, }","ok":true,}', { note: "a, }", ok: true }],
    ["totally not json", null],
  ])("reads %s", (text, value) => expect(extractJson(text)).toEqual(value));

  it("saves what arrived before the answer was cut", () => {
    expect(extractJson('{"name":"Bella","pages":[{"title":"Home","sections":[{"type":"hero","heading":"Authentic Ital')).toMatchObject({ name: "Bella", pages: [{ title: "Home", sections: [{ type: "hero" }] }] });
  });
});

describe("vectors, names and prices", () => {
  it("compares vectors", () => {
    expect(cosine([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([1, 0], [-1, 0])).toBe(-1);
    expect(cosine([3, 4], [4, 3])).toBeCloseTo(0.96);
    for (const [a, b] of [[[], []], [[1, 2], [1, 2, 3]], [[0, 0], [1, 1]]]) expect(cosine(a, b)).toBe(0);
  });

  it("knows which section a call belongs to", () => {
    expect(["ai-marketing", "ai-support-engine", "ai-voice-analysis", "ai-operations-hub", "ai-website-build", "", null].map(moduleOfFunction)).toEqual(["marketing", "support", "call-center", "operations-hub", null, null, null]);
    expect(["content", "inbox", "calls", "support", "website"].map(functionOfFeature)).toEqual(["ai-marketing", "ai-operations-hub", "ai-voice-analysis", "ai-support-engine", "ai-website"]);
    expect(["/api/app/sales/run", "/api/legal/draft", "/api/ai/improve"].map(featureOf)).toEqual(["sales", "legal", "content"]);
  });

  it("knows who serves a model and what it costs", () => {
    expect(["gpt-4o", "gemini-2.5-flash", "claude-x", "@cf/meta/llama-3.1-8b-instruct-fast", "openai/gpt-4.1", "openai/gpt-image-2", "mystery"].map(providerOfName)).toEqual(["openai", "gemini", "claude", "cloudflare", "cloudflare", "cloudflare_run", null]);
    expect(costOf({ model: "gpt-4o-mini-2024-07-18", input: 1e6, output: 1e6 })).toBeCloseTo(0.75);
    expect(costOf({ model: "mystery", input: 5 })).toBeNull();
  });
});
