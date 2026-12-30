import { existsSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { PLAN_LEGAL, REFUSAL_KEYS, REFUSALS, REFUSED } from "../src/business/legal/config";
import { grounded } from "../src/business/legal/advisor.service";
import { LegalLibrary, windowsOf } from "../src/business/legal/library.service";
import { plain, recency, sure } from "../src/business/legal/retriever.service";
import { PublishQueue } from "../src/posts/publish.queue";
import type { Browser, Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { type Harness, startApp } from "./harness";

let h: Harness;
let folder: string;
const env = environment();
const before = { ...process.env };
const { runner, off, told } = books(() => h);
const { act, done, refused } = runner("legal");

const NOTICE = "A 60-day written notice is required before terminating an indefinite contract.";
const VAT = "Every business whose yearly sales pass 375,000 riyals registers for value added tax.";
const QUESTION = "What is the notice period for termination?";
const SAFE = { category: "safe", confidence: 0, topics: [], language: "en" };

interface Asked { kind: string; system: string; user: string }
interface World {
  /** What the question is about. */
  sorted?: object | null;
  answer?: object | ((system: string) => object) | null;
  /** The document that is cut up, checked or reviewed. */
  pieces?: ((text: string) => object) | null;
  checked?: object | ((system: string) => object) | null;
  reviewed?: object | null;
  places?: object;
  page?: { status?: number; body: string | Buffer; type?: string };
  vectors?: boolean;
}
/** Texts about the same thing point the same way. */
const vector = (text: string): number[] => (/notice|terminat/i.test(text) ? [1, 0, 0] : /tax|vat/i.test(text) ? [0, 1, 0] : /nearly/i.test(text) ? [0.7, 0, Math.sqrt(1 - 0.49)] : [0, 0, 1]);
const KINDS: [string, keyof World, string][] = [["sort", "sorted", "You sort legal questions"], ["advise", "answer", "You are a careful legal information assistant"], ["cut", "pieces", "You cut a legal document"], ["check", "checked", "You check a business document"], ["review", "reviewed", "You review a contract"], ["places", "places", "Suggest official government sources"]];

/** The AI and the internet of these tests. A null answer means that the AI is down for it. */
function world(w: World = {}): Asked[] {
  const asked: Asked[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (!url.includes("api.openai.com")) return new Response(new Uint8Array(Buffer.from(w.page?.body ?? "")), { status: w.page?.status ?? 200, headers: { "content-type": w.page?.type ?? "text/html" } });
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (url.includes("/embeddings")) {
      asked.push({ kind: "vectors", system: "", user: JSON.stringify(body.input) });
      if (w.vectors === false) return json({ error: { message: "down" } }, 500);
      return json({ data: [body.input].flat().map((t: string, index: number) => ({ index, embedding: vector(t) })), usage: { prompt_tokens: 5 } });
    }
    const [system, user] = [String(body.messages[0].content), String(body.messages.at(-1).content)];
    const [kind, key] = KINDS.find(([, , words]) => system.includes(words)) ?? ["?", "answer"];
    asked.push({ kind, system, user });
    const said = key === "sorted" && w.sorted === undefined ? SAFE : w[key as keyof World];
    if (said === null) return json({ error: { message: "down" } }, 500);
    const content = typeof said === "function" ? (kind === "cut" ? (said as (t: string) => object)(user) : (said as (t: string) => object)(system)) : (said ?? {});
    return json({ model: "gpt-4o-mini", choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 40, completion_tokens: 20 } });
  });
  return asked;
}
/** The first source of the list is the one an honest answer rests on. */
const cites = (answer: string, quoted_text = NOTICE) => (system: string) => ({ answer, needs_lawyer: false, citations: [{ chunk_id: /\[chunk_id:([^\]]+)\]/.exec(system)?.[1] ?? "none", quoted_text }] });

let root: Awaited<ReturnType<Harness["signedIn"]>>;
const room = async (action: string, input: object = {}): Promise<Row> => (await root.b.post("/api/admin/legal/run", { action, input }).expect(200)).body;
const roomRefuses = async (action: string, input: object, code: string): Promise<Row> => {
  const { body } = await root.b.post("/api/admin/legal/run", { action, input });
  expect([action, body.reason_code]).toEqual([action, code]);
  return body;
};
const LAW = { title: "Saudi Labor Law", country_code: "SA", document_type_code: "law", authority_code: "sa_mhrsd", effective_date: "2025-01-01" };
const law = (over: object = {}, chunks: object[] = [{ article_number: "Article 75", original_text: NOTICE, embedding: [1, 0, 0] }]) => room("import_processed", { ...LAW, embedding_model: "text-embedding-3-small", chunks, ...over });
/** A workspace in Saudi Arabia, on a plan that has the adviser unless said otherwise. */
const office = async (email = "user@example.com", tier = "PRO", country: string | null = "SA", role = "ADMIN") => {
  const made = await h.signedIn(email, role);
  await h.db.organizations.update({ where: { id: made.org.id }, data: { subscription_tier: tier, industry: "Retail" } });
  if (country) await h.db.business_settings.create({ data: { organization_id: made.org.id, country } });
  return made;
};
const chat = (b: Browser, message = QUESTION, conversation_id?: string) => done(b, "chat", { message, conversation_id });
const library = () => h.app.get(LegalLibrary);

beforeAll(async () => {
  env.start();
  folder = mkdtempSync(join(tmpdir(), "maya-"));
  Object.assign(process.env, { AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "", UPLOADS_DIR: folder });
  h = await startApp();
});
beforeEach(async () => {
  await h.reset();
  await h.db.$executeRawUnsafe("TRUNCATE legal_taxonomy, legal_advisor_settings, legal_kb_sources, legal_kb_chunks, legal_questions, platform_log");
  jest.spyOn(h.app.get(PublishQueue).slow, "add").mockResolvedValue(undefined as never);
  root = await h.signedIn("root@example.com");
  await h.db.users.update({ where: { id: root.user.id }, data: { isSuperAdmin: true } });
  world();
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await h.app.close();
  env.end();
  process.env = { ...before };
  rmSync(folder, { recursive: true, force: true });
});

describe("the parts", () => {
  it("knows how sure it is, and that a new law weighs more", () => {
    const rules = { answer: 0.65, high: 0.85 };
    expect([sure(0.64, 0.6, rules), sure(0.65, 0.6, rules), sure(0.75, 0.6, rules), sure(0.9, 0.74, rules), sure(0.85, 0.75, rules)]).toEqual(["none", "low", "medium", "medium", "high"]);
    const ago = (years: number) => new Date(Date.now() - years * 365.25 * 86_400_000);
    expect([recency(ago(1)), recency(ago(7)), recency(ago(20)), recency(null)]).toEqual([0.15, 0.1, 0.05, 0.05]);
    expect(plain("  المملكة  العربيّة السعودية ").startsWith("المملكه")).toBe(true);
  });

  it("takes out an article nobody found, one said twice, and words the article does not say", () => {
    const passages = [{ chunk_id: "a", source_id: "s", source_title: "Law", article_number: "1", authority: "", text: "The notice is  60 days.", similarity: 1, score: 1 }];
    expect(grounded([{ chunk_id: "made-up", quoted_text: "x" }], passages)).toEqual([]);
    const kept = grounded([{ chunk_id: " a ", quoted_text: "The notice is 60 days." }, { chunk_id: "a", quoted_text: "again" }], passages);
    expect(kept).toMatchObject([{ chunk_id: "a", source_title: "Law", quoted_text: "The notice is 60 days." }]);
    expect(grounded([{ chunk_id: "a", quoted_text: "The notice is 90 days." }], passages)[0].quoted_text).toBe(passages[0].text);
  });

  it("cuts a long text between lines and loses nothing", () => {
    const text = Array.from({ length: 400 }, (_, i) => `Article ${i}. ${"word ".repeat(12)}`.trim()).join("\n");
    const parts = windowsOf(text);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.every((p) => p.length <= 9000 && p.startsWith("Article"))).toBe(true);
    expect(parts.join("\n")).toBe(text);
  });
});

describe("questions", () => {
  it("answers from the library, with the article it rests on", async () => {
    await law();
    const { b, org } = await office();
    const asked = world({ answer: cites("A 60-day written notice is required.") });
    const said = await chat(b);
    expect(said).toMatchObject({ status: "ok", refused: false, confidence: "high", needs_lawyer: false, language: "en", citations: [{ source_title: "Saudi Labor Law", article_number: "Article 75", authority: "Ministry of Human Resources", quoted_text: NOTICE }] });
    expect(said.disclaimer).toMatch(/not formal legal advice/);
    expect(asked.map((a) => a.kind)).toEqual(["sort", "vectors", "advise"]);
    expect(asked[2].system).toContain(NOTICE);
    expect(await h.db.legal_messages.findFirst({ where: { organization_id: org.id, role: "assistant" } })).toMatchObject({ confidence: "high", refused: false, top_similarity: 1 });
    expect((await room("list_sources")).sources).toMatchObject([{ usage_count: 1 }]);
    // Who asked what a lawyer is not for the log of the workspace.
    expect(await h.db.activity_log.count({ where: { organization_id: org.id } })).toBe(0);
  });

  it("does not show an article that the AI made up, and is less sure then", async () => {
    await law();
    const { b } = await office();
    world({ answer: { answer: "Article 999 says 90 days.", needs_lawyer: false, citations: [{ chunk_id: "00000000-0000-0000-0000-000000000000", quoted_text: "90 days" }, { chunk_id: "art-999", quoted_text: "x" }] } });
    expect(await chat(b)).toMatchObject({ citations: [], confidence: "medium", needs_lawyer: true });
  });

  it.each(REFUSAL_KEYS)("leaves %s to a specialist, above its own limit only", async (kind) => {
    await law();
    const { b } = await office();
    const asked = world({ sorted: { ...SAFE, category: kind, confidence: REFUSALS[kind] + 0.01 }, answer: cites("60 days.") });
    const said = await chat(b, "Someone stole from my shop, what notice applies?");
    expect(said).toMatchObject({ refused: true, refusal_reason: kind, answer: REFUSED[kind].en, needs_lawyer: true, confidence: "none", citations: [] });
    expect(asked.map((a) => a.kind)).toEqual(["sort"]);
    expect(await h.db.legal_messages.count({ where: { refused: true, refusal_reason: kind } })).toBe(1);
    // As sure as the limit is not more sure than it.
    world({ sorted: { ...SAFE, category: kind, confidence: REFUSALS[kind] }, answer: cites("60 days.") });
    expect((await chat(b)).refused).toBe(false);
  });

  it("refuses in Arabic when asked in Arabic, and with the words of the platform admin", async () => {
    const { b } = await office();
    world({ sorted: { ...SAFE, category: "criminal", confidence: 0.95, language: "ar" } });
    expect((await chat(b, "ما عقوبة السرقة من المحل؟")).answer).toBe(REFUSED.criminal.ar);
    await room("settings_update", { settings: { refusal_templates: { criminal: { ar: "هذا سؤال لمحامٍ جنائي فقط." } }, classifier_mode: "lenient" } });
    expect((await chat(b, "ما عقوبة السرقة من المحل؟")).answer).toBe("هذا سؤال لمحامٍ جنائي فقط.");
    world({ sorted: { ...SAFE, category: "criminal", confidence: 0.85 } });
    expect((await chat(b)).refused).toBe(false);
  });

  it("says that it does not know when there is no library, without paying for a search, and keeps the question once", async () => {
    const { b, org } = await office();
    await room("taxonomy_list");
    const asked = world({ answer: cites("From memory: 30 days.") });
    expect(await chat(b)).toMatchObject({ status: "ok", refused: false, confidence: "none", needs_lawyer: true, answer: expect.stringContaining("not currently have enough information"), disclaimer: expect.any(String) });
    expect(asked.map((a) => a.kind)).toEqual(["sort"]);
    await chat(b, `  ${QUESTION.toUpperCase()} `);
    const other = await office("other@example.com");
    await chat(other.b);
    const { entries } = await room("unanswered_list");
    expect(entries).toMatchObject([{ question: QUESTION, frequency: 3, workspaces: 2, country: "SA", status: "unresolved" }]);
    expect(JSON.stringify(entries)).not.toContain(org.id);
  });

  it("does not answer from an article that is only a little alike, until the admin says that is enough", async () => {
    await law();
    const { b } = await office();
    world({ answer: cites("Maybe 60 days.") });
    await room("settings_update", { settings: { min_similarity_threshold: 0.72 } });
    expect((await chat(b, "Something nearly the same?")).confidence).toBe("none");
    await room("settings_update", { settings: { min_similarity_threshold: null } });
    expect((await chat(b, "Something nearly the same?")).confidence).toBe("low");
    expect((await chat(b, "What about parking?")).confidence).toBe("none");
  });

  it("uses only laws of the country, of the topic and of the kind of business, and only those switched on", async () => {
    const own = await law();
    await law({ title: "Emirates law", country_code: "AE" }, [{ article_number: "A", original_text: `${NOTICE} In the Emirates.`, embedding: [1, 0, 0] }]);
    await law({ title: "For banks", scope: "industry_specific", industries: ["Banking"] }, [{ article_number: "B", original_text: `${NOTICE} For banks.`, embedding: [1, 0, 0] }]);
    await law({ title: "About tax", topic_codes: ["tax"] }, [{ article_number: "C", original_text: `${NOTICE} For tax.`, embedding: [1, 0, 0] }]);
    const { b } = await office();
    let asked = world({ sorted: { ...SAFE, topics: ["labor_law", "made_up"] }, answer: cites("60 days.") });
    await chat(b);
    const shelf = asked.find((a) => a.kind === "advise")!.system;
    expect(shelf).toContain("Saudi Labor Law");
    for (const other of ["Emirates", "For banks", "About tax"]) expect(shelf).not.toContain(other);
    await room("deactivate_source", { source_id: own.source_id });
    asked = world({ sorted: { ...SAFE, topics: ["labor_law"] }, answer: cites("60 days.") });
    expect((await chat(b)).confidence).toBe("none");
  });

  it("knows the country by any of its names", async () => {
    await law();
    world({ answer: cites("60 days.") });
    let n = 0;
    for (const written of ["sa", "Saudi Arabia", "السعودية", "المملكة العربية السعودية"]) {
      const { b } = await office(`c${n++}@example.com`, "PRO", written);
      expect([written, (await chat(b)).confidence]).toEqual([written, "high"]);
    }
    const { b } = await office("nowhere@example.com", "PRO", null);
    expect((await chat(b)).confidence).toBe("none");
    expect((await done(b, "get_taxonomy")).country).toMatchObject({ code: null, articles: 0 });
  });

  it("goes on with a conversation, and shows a member only their own", async () => {
    await law();
    const boss = await office();
    const member = await h.signedIn("staff@example.com", "USER", boss.org.id);
    world({ answer: cites("60 days.") });
    const first = await chat(member.b);
    const asked = world({ answer: cites("The same.") });
    const next = await chat(member.b, "And notice for a part-timer?", first.conversation_id);
    expect(next.conversation_id).toBe(first.conversation_id);
    expect(asked.find((a) => a.kind === "advise")!.user).toContain(`Person: ${QUESTION}`);
    await chat(boss.b, "Notice for the boss?");
    expect((await done(member.b, "list_conversations")).conversations).toMatchObject([{ conversation_id: first.conversation_id, message_count: 4, title: QUESTION }]);
    expect((await done(boss.b, "list_conversations")).count).toBe(2);
    expect((await done(boss.b, "get_conversation", { conversation_id: first.conversation_id })).messages.map((m: Row) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    const another = await h.signedIn("second@example.com", "USER", boss.org.id);
    await refused(another.b, "get_conversation", { conversation_id: first.conversation_id }, "NOT_FOUND");
    const stranger = await office("stranger@example.com");
    await refused(stranger.b, "get_conversation", { conversation_id: first.conversation_id }, "NOT_FOUND");
    // Going on with one of somebody else begins a new one.
    expect((await chat(stranger.b, QUESTION, first.conversation_id)).conversation_id).not.toBe(first.conversation_id);
  });

  it("stops where the plan stops, before anything is spent", async () => {
    expect(PLAN_LEGAL.STANDARD).toMatchObject({ messages_per_day: 25, conversations_per_month: 5, reviews_per_month: 3, review_max_pages: 20 });
    await law();
    const free = await office("free@example.com", "FREE");
    let asked = world({ answer: cites("60 days.") });
    expect(await refused(free.b, "chat", { message: QUESTION }, "QUOTA_EXCEEDED")).toMatchObject({ reason: "chat_not_in_plan" });
    expect(await refused(free.b, "review_document", { document_text: "word ".repeat(100) }, "QUOTA_EXCEEDED")).toMatchObject({ reason: "review_not_in_plan" });
    expect(asked).toEqual([]);
    const { b, org } = await office("paid@example.com", "STANDARD");
    const settings = (legal: object) => h.db.workspace_modules.upsert({ where: { organization_id_module: { organization_id: org.id, module: "legal" } }, create: { organization_id: org.id, module: "legal", settings: { legal } as never }, update: { settings: { legal } as never } });
    await settings({ conversations_per_month: 1 });
    const { conversation_id } = await chat(b);
    asked = world({ answer: cites("60 days.") });
    expect(await refused(b, "chat", { message: QUESTION }, "QUOTA_EXCEEDED")).toMatchObject({ reason: "monthly_conversation_limit" });
    expect(asked).toEqual([]);
    await chat(b, "And the notice of a trial?", conversation_id);
    await settings({ messages_per_day: 2 });
    expect(await refused(b, "chat", { message: QUESTION, conversation_id }, "QUOTA_EXCEEDED")).toMatchObject({ reason: "daily_message_limit" });
    expect((await done(b, "get_taxonomy")).use).toMatchObject({ messages_today: 2, conversations_this_month: 1, limits: { messages_per_day: 2, conversations_per_month: 5 } });
    await settings({ review_max_pages: 1 });
    expect(await refused(b, "review_document", { document_text: "word ".repeat(1000) }, "QUOTA_EXCEEDED")).toMatchObject({ reason: "document_too_long" });
    await settings({ reviews_per_month: 0 });
    expect(await refused(b, "review_document", { document_text: "word ".repeat(100) }, "QUOTA_EXCEEDED")).toMatchObject({ reason: "monthly_review_limit" });
  });

  it("does not call a broken AI a missing law", async () => {
    await law();
    const { b, org } = await office();
    world({ answer: null });
    expect(await refused(b, "chat", { message: QUESTION }, "AI_FAILED")).toMatchObject({ ai_error: expect.any(String) });
    world({ vectors: false, answer: cites("x") });
    await refused(b, "chat", { message: QUESTION }, "AI_FAILED");
    expect(await h.db.legal_messages.count({ where: { organization_id: org.id } })).toBe(0);
    expect((await room("unanswered_list")).count).toBe(0);
    // Sorting the question is a help, not a condition.
    world({ sorted: null, answer: cites("60 days.") });
    expect((await chat(b)).confidence).toBe("high");
  });

  it("needs a question, a section that is on, and an action that exists", async () => {
    const { b, org } = await office();
    expect((await act(b, "chat", {})).status).toBe(422);
    await refused(b, "sue_everyone", {}, "UNKNOWN_ACTION");
    await off(org.id, "legal");
    expect((await act(b, "list_documents")).status).toBe(403);
  });
});

describe("a document beside the law", () => {
  const TEXT = `Contract. ${"The company may end the contract without notice at any time. ".repeat(6)}`;
  const found = (system: string) => ({
    document_summary: "A job contract.", overall_assessment: "high_risk", concerns_flagged: [{ clause_reference: "Clause 1", concern_type: "conflict_with_law", description: "No notice.", severity: "high", suggested_action: "Add 60 days." }, { concern_type: "ambiguous", description: "Which contract?", severity: "low" }],
    suggested_edits: [{ clause: "1", current_text: "without notice", suggested_text: "with a 60-day notice", reasoning: "Article 75" }], citations: [{ chunk_id: /\[chunk_id:([^\]]+)\]/.exec(system)?.[1] ?? "made-up", quoted_text: NOTICE }],
  });

  it("points at what conflicts, with the article", async () => {
    await law();
    const { b, org } = await office();
    world({ checked: found });
    const said = await done(b, "review_document", { document_text: TEXT });
    expect(said).toMatchObject({ status: "ok", overall_assessment: "high_risk", confidence: "high", needs_lawyer: true, partly_read: false, page_count: 1, citations: [{ article_number: "Article 75" }], suggested_edits: [{ suggested_text: "with a 60-day notice" }] });
    expect(said.concerns_flagged).toHaveLength(2);
    expect(said.disclaimer).toMatch(/Do not sign/);
    expect(await h.db.legal_reviews.findFirst({ where: { organization_id: org.id } })).toMatchObject({ assessment: "high_risk", summary: "A job contract." });
  });

  it("without a law it says neither that it breaks one nor that it follows one", async () => {
    const { b } = await office();
    const asked = world({ checked: (system: string) => ({ ...found(system), overall_assessment: "compliant" }) });
    const said = await done(b, "review_document", { document_text: TEXT });
    expect(said).toMatchObject({ overall_assessment: "needs_review", confidence: "low", citations: [] });
    expect(said.concerns_flagged).toMatchObject([{ concern_type: "ambiguous" }]);
    expect(asked.at(-1)!.system).toContain("make no claim about any law");
  });

  it("takes a kept document from an admin, and refuses a short one", async () => {
    await law();
    const { b, org } = await office();
    const paper = (await b.post("/api/records/documents", { title: "Job", content: TEXT }).expect(201)).body;
    world({ checked: found });
    expect((await done(b, "review_document", { document_id: paper.id })).status).toBe("ok");
    expect(await h.db.legal_reviews.findFirst({ where: { document_id: paper.id } })).toMatchObject({ filename: "Job" });
    const member = await h.signedIn("staff@example.com", "USER", org.id);
    await refused(member.b, "review_document", { document_id: paper.id }, "permission_denied");
    expect((await done(member.b, "review_document", { document_text: TEXT })).status).toBe("ok");
    const stranger = await office("stranger@example.com");
    expect((await act(stranger.b, "review_document", { document_id: paper.id })).status).toBe(404);
    await refused(b, "review_document", { document_text: "Too short" }, "DOCUMENT_UNREADABLE");
    world({ checked: null });
    await refused(b, "review_document", { document_text: TEXT }, "AI_FAILED");
  });
});

describe("contracts", () => {
  const REVIEW = { summary: "One risky clause.", risk_level: "high", risk_score: 72, risks: [{ level: "high", category: "liability", clause: "unlimited liability", problem: "No cap", suggestion: "Cap it" }], missing: [], dates: [], flags: ["auto-renewal"], recommendations: ["Add a cap"] };

  it("keeps a contract with what is risky in it", async () => {
    const { b, org } = await office();
    world({ reviewed: REVIEW });
    const said = await done(b, "analyze_contract", { title: "MSA", contract_text: "This agreement...", document_type: "msa", counterparty: "Acme", expires_at: "2027-01-01" });
    expect(said).toMatchObject({ status: "ok", ai_failure: false, risk_level: "high", risk_score: 72, clauses: [{ category: "liability", severity: "high", excerpt: "unlimited liability", note: "No cap" }], flags: ["auto-renewal"], recommendations: ["Add a cap"] });
    expect(await h.db.legal_documents.findFirst({ where: { organization_id: org.id } })).toMatchObject({ title: "MSA", kind: "msa", party: "Acme", status: "draft", review: { risk_score: 72 } });
    await h.db.legal_documents.create({ data: { organization_id: org.id, title: "Signed one", content: "x", status: "active" } });
    expect(await done(b, "list_documents", { status: "draft" })).toMatchObject({ count: 1, documents: [{ title: "MSA", risk_level: "high", risk_score: 72, expires_at: "2027-01-01", signed: false }] });
    expect((await done(b, "list_documents")).count).toBe(2);
    expect((await done((await office("stranger@example.com")).b, "list_documents")).count).toBe(0);
  });

  it("stays when the AI does not work, and is kept whole however long it is", async () => {
    const { b, org } = await office();
    world({ reviewed: null });
    expect(await done(b, "analyze_contract", { title: "NDA", contract_text: "Confidential..." })).toMatchObject({ status: "ok", ai_failure: true, risk_level: null, risk_score: 0, clauses: [] });
    expect((await h.db.legal_documents.findFirstOrThrow({ where: { organization_id: org.id } })).review).toBeNull();
    world({ reviewed: REVIEW });
    const long = "clause text. ".repeat(6000);
    await done(b, "analyze_contract", { title: "Big", contract_text: long });
    expect((await h.db.legal_documents.findFirstOrThrow({ where: { title: "Big" } })).content).toBe(long.trim());
  });

  it("needs a text and somebody who may", async () => {
    const { b, org } = await office();
    await refused(b, "analyze_contract", {}, "MISSING_CONTRACT_TEXT");
    const member = await h.signedIn("staff@example.com", "USER", org.id);
    for (const [action, input] of [["analyze_contract", { contract_text: "x" }], ["create_document", { title: "X" }], ["list_documents", {}]] as const) expect([action, (await act(member.b, action, input)).status]).toEqual([action, 403]);
  });

  it("starts an empty paper without the AI", async () => {
    const { b, org } = await office();
    const asked = world();
    expect(await done(b, "create_document", { title: "Acme NDA", counterparty: "Acme Corp", document_type: "nda" })).toMatchObject({ status: "ok", document_id: expect.any(String), document_type: "nda" });
    expect(await done(b, "create_document", { title: "Loose paper", document_type: "poem" })).toMatchObject({ document_type: "other" });
    expect(await done(b, "create_document", { title: "Pilot SOW", document_type: "sow" })).toMatchObject({ status: "ok" });
    expect((await act(b, "create_document", { title: "   " })).status).toBe(422);
    expect(asked).toEqual([]);
    expect(await h.db.legal_documents.findMany({ where: { organization_id: org.id }, orderBy: { title: "asc" }, select: { title: true, kind: true, party: true, status: true } })).toEqual([{ title: "Acme NDA", kind: "nda", party: "Acme Corp", status: "draft" }, { title: "Loose paper", kind: "other", party: null, status: "draft" }, { title: "Pilot SOW", kind: "sow", party: null, status: "draft" }]);
  });
});

describe("the library", () => {
  const PAGES = `Article 1. ${NOTICE}\n\nArticle 2. ${VAT}\n\nArticle 3. ${"The ministry publishes the forms of this law on its site. ".repeat(3)}`.trim();
  const cut = (text: string) => ({ document_summary: "A labour law.", table_of_contents: [{ title: "One" }], suggested_tags: ["labour"], confidence: 0.9, chunks: text.split("\n\n").map((t, i) => ({ article_number: String(i + 1), title: `Article ${i + 1}`, original_text: t, keywords: ["law"] })) });
  const send = (name: string, bytes: Buffer, fields: Record<string, string> = {}) => {
    const req = root.b.agent.post("/api/admin/legal/sources").set("X-XSRF-TOKEN", root.b.token).attach("file", bytes, name);
    for (const [k, v] of Object.entries({ title: "Labour law", country_code: "SA", document_type_code: "law", ...fields })) void req.field(k, v);
    return req;
  };

  it("takes ready articles without paying the AI", async () => {
    const asked = world();
    const row = await law({ document: { summary: "Short", tags: ["work"] } });
    expect(row).toMatchObject({ processing_status: "ready", chunk_count: 1, active: true, ai_summary: "Short", ai_tags: ["work"], authority: "sa_mhrsd" });
    expect(asked).toEqual([]);
    expect(await h.db.legal_kb_chunks.findMany()).toMatchObject([{ source_id: row.source_id, article_number: "Article 75", active: true, weight: 0.9, model: "text-embedding-3-small", country: "SA" }]);
    // Vectors of another model cannot be compared with a question, so new ones are made.
    await law({ title: "Other", embedding_model: "ada-1" });
    expect(asked.map((a) => a.kind)).toEqual(["vectors"]);
    await roomRefuses("import_processed", { ...LAW, chunks: [{ original_text: "  " }] }, "NO_CHUNKS");
    await roomRefuses("import_processed", { ...LAW, country_code: "ZZ", chunks: [{ original_text: "x" }] }, "INVALID_TAXONOMY");
  });

  it("lists, switches off and on, and deletes with the articles", async () => {
    const { source_id } = await law();
    expect(await room("list_sources", { country_code: "sa", status: "ready" })).toMatchObject({ status: "ok", count: 1 });
    expect((await room("list_sources", { country_code: "EG" })).count).toBe(0);
    expect(await room("deactivate_source", { source_id })).toMatchObject({ active: false });
    expect(await h.db.legal_kb_chunks.count({ where: { active: true } })).toBe(0);
    expect(await room("activate_source", { source_id })).toMatchObject({ active: true });
    expect(await h.db.legal_kb_chunks.count({ where: { active: true } })).toBe(1);
    expect(await room("source_status", { source_id })).toMatchObject({ processing_status: "ready" });
    await room("delete_source", { source_id });
    expect(await h.db.legal_kb_chunks.count()).toBe(0);
    await roomRefuses("source_status", { source_id }, "SOURCE_NOT_FOUND");
    expect((await h.db.platform_log.findMany({ where: { entity: "legal_library" }, orderBy: { created_at: "asc" } })).map((l) => l.action)).toEqual(["import_processed", "deactivate_source", "activate_source", "delete_source"]);
  });

  it("reads an uploaded file into articles in the background", async () => {
    const row = (await send("law.txt", Buffer.from(PAGES), { topic_codes: '["labor_law","made_up"]', effective_date: "2020-05-01" }).expect(201)).body;
    expect(row).toMatchObject({ processing_status: "pending", active: false, topics: ["labor_law"], original_name: "law.txt", effective_date: "2020-05-01" });
    expect(h.app.get(PublishQueue).slow.add).toHaveBeenCalledWith("legal-source", { id: row.source_id });
    await roomRefuses("activate_source", { source_id: row.source_id }, "NOT_READY");
    await roomRefuses("reprocess_source", { source_id: row.source_id }, "ALREADY_PROCESSING");
    world({ pieces: cut });
    await library().process(row.source_id);
    expect(await room("source_status", { source_id: row.source_id })).toMatchObject({ processing_status: "ready", chunk_count: 3, active: true, ai_summary: "A labour law.", ai_tags: ["labour"] });
    expect((await h.db.legal_kb_chunks.findMany({ orderBy: { chunk_index: "asc" } })).map((c) => [c.article_number, c.topics])).toEqual([["1", ["labor_law"]], ["2", ["labor_law"]], ["3", ["labor_law"]]]);
    // The same file again.
    expect((await send("copy.txt", Buffer.from(PAGES)).expect(422)).body).toMatchObject({ reason_code: "DUPLICATE_SOURCE", source_id: row.source_id });
    // Reading it again keeps the switch the way it was left.
    await room("deactivate_source", { source_id: row.source_id });
    expect(await room("reprocess_source", { source_id: row.source_id })).toMatchObject({ processing_status: "pending" });
    await library().process(row.source_id);
    expect(await room("source_status", { source_id: row.source_id })).toMatchObject({ processing_status: "ready", active: false, chunk_count: 3 });
    const { path } = await h.db.legal_kb_sources.findUniqueOrThrow({ where: { id: row.source_id } });
    expect(existsSync(join(folder, "legal", path!))).toBe(true);
    await room("delete_source", { source_id: row.source_id });
    expect(existsSync(join(folder, "legal", path!))).toBe(false);
  });

  it("does not let the AI change a word of a law, or leave half of it out", async () => {
    const row = (await send("law.txt", Buffer.from(PAGES)).expect(201)).body;
    world({ pieces: (text) => ({ chunks: [{ article_number: "1", original_text: NOTICE.replace("60", "90") }, { article_number: "2", original_text: text.split("\n\n")[1] }] }) });
    await library().process(row.source_id);
    const kept = (await h.db.legal_kb_chunks.findMany({ orderBy: { chunk_index: "asc" } })).map((c) => c.original_text).join("\n");
    expect(kept).toContain(NOTICE);
    expect(kept).toContain(VAT);
    expect(kept).not.toContain("90-day");
    expect((await room("source_status", { source_id: row.source_id })).processing_status).toBe("ready");
    // Without the AI the text is still cut, only without the names of the articles.
    await room("reprocess_source", { source_id: row.source_id });
    world({ pieces: null });
    await library().process(row.source_id);
    expect(await room("source_status", { source_id: row.source_id })).toMatchObject({ processing_status: "ready" });
  });

  it("says why a file was not read", async () => {
    const state = async (id: string) => (await room("source_status", { source_id: id })).processing_error;
    const short = (await send("short.txt", Buffer.from("Only this.")).expect(201)).body.source_id;
    await library().process(short);
    expect(await state(short)).toBe("No text was found in this file.");
    const row = (await send("law.txt", Buffer.from(PAGES)).expect(201)).body.source_id;
    world({ pieces: cut, vectors: false });
    await library().process(row);
    expect(await state(row)).toBe("The text was read, but the AI could not prepare it for searching. Try again.");
    await library().lost(row);
    expect(await state(row)).toBe("This file could not be read. Try again.");
    for (const [name, bytes] of [["law.exe", "MZ"], ["law.pdf", "not a pdf"], ["empty.txt", ""]] as const) expect([name, (await send(name, Buffer.from(bytes))).body.reason_code]).toEqual([name, "INVALID_FILE"]);
    await root.b.agent.post("/api/admin/legal/sources").set("X-XSRF-TOKEN", root.b.token).field("title", "x").expect(422);
  });

  it("adds a page of a ministry, and nothing that is not a public page", async () => {
    world({ page: { body: `<html><head><style>p{}</style></head><body><h1>Law</h1><p>${PAGES.replace(/\n\n/g, "</p><p>")}</p><script>alert(1)</script></body></html>` }, pieces: cut });
    const row = await room("fetch_source", { url: "https://example.com/laws/labour", country_code: "SA", document_type_code: "law" });
    expect(row).toMatchObject({ processing_status: "pending", title: "labour", source_url: "https://example.com/laws/labour", requires_admin_review: true });
    await library().process(row.source_id);
    const text = (await h.db.legal_kb_chunks.findMany()).map((c) => c.original_text).join("\n");
    expect(text).toContain(NOTICE);
    expect(text).not.toMatch(/alert|<p>/);
    const kinds = { country_code: "SA", document_type_code: "law" };
    await roomRefuses("fetch_source", { url: "http://example.com/a", ...kinds }, "INVALID_URL");
    await roomRefuses("fetch_source", { url: "https://127.0.0.1/a", ...kinds }, "FETCH_FAILED");
    world({ page: { status: 404, body: "gone" } });
    expect(await roomRefuses("fetch_source", { url: "https://example.com/b", ...kinds }, "FETCH_FAILED")).toMatchObject({ http_status: 404 });
    world({ page: { body: "" } });
    await roomRefuses("fetch_source", { url: "https://example.com/c", ...kinds }, "CONTENT_UNCLEAR");
    world({ page: { body: Buffer.from([1, 0, 2, 0, 3]) } });
    await roomRefuses("fetch_source", { url: "https://example.com/d", ...kinds }, "CONTENT_UNCLEAR");
  });

  it("suggests where to look and says that nobody checked it", async () => {
    world({ places: { results: [{ title: "Bureau", url: "https://laws.example.gov/1", snippet: "Here", domain_score: "official", confidence: 0.8 }, { title: "Bad", url: "javascript:alert(1)" }] } });
    expect(await room("search_online", { query: "Saudi labour law" })).toMatchObject({ unverified: true, results: [{ title: "Bureau", domain_score: "official" }] });
    world({ places: null as never });
    await roomRefuses("search_online", { query: "Saudi labour law" }, "AI_FAILED");
  });

  it("keeps the lists, and one that is used cannot be deleted", async () => {
    const lists = await room("taxonomy_list");
    expect(lists.countries.map((c: Row) => c.code).sort()).toEqual(["AE", "EG", "SA"]);
    expect(lists.document_types[0].code).toBe("constitution");
    await room("taxonomy_upsert", { kind: "countries", data: { code: "qa", name_en: "Qatar", name_ar: "قطر", details: { primary_language: "ar" } } });
    expect((await room("taxonomy_list")).countries).toHaveLength(4);
    await law();
    await roomRefuses("taxonomy_delete", { kind: "countries", code: "SA" }, "IN_USE");
    expect(await room("taxonomy_delete", { kind: "countries", code: "QA" })).toMatchObject({ deleted: true });
    await room("taxonomy_upsert", { kind: "document_types", data: { code: "LAW", details: { weight: 0.4 } } });
    expect(await h.db.legal_kb_chunks.findFirst()).toMatchObject({ weight: 0.4 });
    expect((await root.b.post("/api/admin/legal/run", { action: "taxonomy_upsert", input: { kind: "topics", data: { code: "a b" } } })).status).toBe(422);
  });

  it("asks the waiting questions again when a law comes in, and tells who asked once", async () => {
    const { b, org } = await office();
    await room("taxonomy_list");
    await chat(b);
    await chat(b, "Do I need a permit for a drone?");
    const { source_id } = await law();
    expect(h.app.get(PublishQueue).slow.add).toHaveBeenCalledWith("legal-retry", { source: source_id });
    expect(await library().retry(source_id)).toBe(1);
    expect(await library().retry(source_id)).toBe(0);
    expect(await told("legal_answered")).toBe(1);
    expect(await h.db.notifications.findFirst({ where: { organization_id: org.id, type: "legal_answered" } })).toMatchObject({ content: expect.stringContaining(QUESTION) });
    expect(await room("unanswered_list", { status: "resolved_by_upload" })).toMatchObject({ count: 1, entries: [{ source_id }] });
    const [left] = (await room("unanswered_list")).entries;
    expect(left.question).toContain("drone");
    expect(await room("unanswered_update", { id: left.id, status: "out_of_scope", resolution_notes: "Not ours" })).toMatchObject({ new_status: "out_of_scope" });
    expect((await room("unanswered_list")).count).toBe(0);
    await roomRefuses("unanswered_update", { id: "nobody", status: "dismissed" }, "ENTRY_NOT_FOUND");
  });

  it("tells the platform admin about gaps only when asked to", async () => {
    const { b } = await office();
    await room("taxonomy_list");
    await chat(b);
    expect(await told("legal_unanswered")).toBe(0);
    await room("settings_update", { settings: { notify_admin_on_unanswered: true, standard_disclaimer_en: "Ask our lawyer first, please." } });
    expect((await chat(b, "Do I need a permit for a drone?")).disclaimer).toBe("Ask our lawyer first, please.");
    expect(await told("legal_unanswered")).toBe(1);
    expect(await room("settings_get")).toMatchObject({ settings: { notify_admin_on_unanswered: true }, defaults: { classifier_mode: "strict", min_similarity_threshold: 0.65, top_k_chunks: 5 } });
    expect((await root.b.post("/api/admin/legal/run", { action: "settings_update", input: { settings: { min_similarity_threshold: 0 } } })).status).toBe(422);
  });

  it("is closed to everybody else", async () => {
    const { b } = await office();
    await b.get("/api/admin/legal").expect(403);
    await b.post("/api/admin/legal/run", { action: "list_sources" }).expect(403);
    await refused(b, "list_sources", {}, "UNKNOWN_ACTION");
    await refused(b, "import_processed", {}, "UNKNOWN_ACTION");
    expect((await root.b.get("/api/admin/legal").expect(200)).body).toMatchObject({ ai_ready: true, sources: [], questions: [], taxonomy: { countries: expect.any(Array) } });
  });
});
