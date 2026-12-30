import { lookup } from "dns/promises";
import request from "supertest";
import { readingOf } from "../src/business/calls/analysis.service";
import { gather, isGoodbye, numberOf, reject, sayAndHangup, signatureOf, signedBy } from "../src/business/calls/voice";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { appUrl } from "../src/mail/mail.service";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

jest.mock("dns/promises", () => ({ lookup: jest.fn() }));

let h: Harness;
const env = environment();
const { runner, off, says, told } = books(() => h);
const { act, done, refused } = runner("call-center");

const TOKEN = "twilio-token";
const NUMBER = "+15550001111";
const READ = { summary: "Omar wants a price list.", sentiment: "positive", intent: "prices", category: "sales", criticality: "urgent", action_items: [{ title: "Send the price list", description: "By email", assignee: null }], tags: ["prices"], module_routing: "sales" };

/** A workspace with a number, and Twilio calling it. */
async function line(over: { config?: object; number?: string } = {}) {
  const me = await h.signedIn();
  await done(me.b, "connect_provider", { account_sid: "AC1", auth_token: TOKEN, from: NUMBER });
  const config = over.config && (await done(me.b, "save_agent_config", { name: "Mona", language: "en", ...over.config })).config_id;
  const number = (await me.b.post("/api/calls/numbers", { phone_number: over.number ?? NUMBER, agent_config_id: config }).expect(201)).body;
  return { ...me, config, number };
}
const post = (path: string, params: Record<string, string>, token = TOKEN) =>
  request(h.app.getHttpServer()).post(`/api/voice/${path}`).set("Content-Type", "application/x-www-form-urlencoded").set("X-Twilio-Signature", signatureOf(appUrl(`/api/voice/${path}`), params, token)).send(new URLSearchParams(params).toString());
const ring = async (params: object = {}) => {
  const res = await post("inbound", { To: NUMBER, From: "+201001112222", CallSid: "CA1", ...params }).expect(200);
  return { xml: res.text, call: await h.db.calls.findFirstOrThrow({ orderBy: { created_at: "desc" } }) };
};
const fresh = (id: string) => h.db.calls.findUniqueOrThrow({ where: { id } });
const say = async (id: string, words: string) => (await post(`turn/${id}`, { SpeechResult: words, CallSid: "CA1" }).expect(200)).text;

beforeAll(async () => {
  env.start();
  Object.assign(process.env, { AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "" });
  h = await startApp();
});
beforeEach(async () => {
  await h.reset();
  (lookup as unknown as jest.Mock).mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  for (const key of ["AI_RETRY_SLEEP_MS", "AI_TEXT_FALLBACKS"]) delete process.env[key];
  env.end();
  await h.app.close();
});

describe("the words of the telephone company", () => {
  it("signs like the example in Twilio's own documents", () => {
    const params = { CallSid: "CA1234567890ABCDE", Caller: "+14158675310", Digits: "1234", From: "+14158675310", To: "+18005551212" };
    const url = "https://mycompany.com/myapp.php?foo=1&bar=2";
    expect(signatureOf(url, params, "12345")).toBe("GvWf1cFY/Q7PnoempGyD5oXAezc=");
    expect(signedBy(url, params, "GvWf1cFY/Q7PnoempGyD5oXAezc=", "12345")).toBe(true);
    expect([signedBy(url, { ...params, Digits: "9" }, "GvWf1cFY/Q7PnoempGyD5oXAezc=", "12345"), signedBy(url, params, "", "12345"), signedBy(url, params, "GvWf1cFY/Q7PnoempGyD5oXAezc=", "")]).toEqual([false, false, false]);
  });

  it("speaks, listens, and escapes what it says", () => {
    const xml = gather("https://x.test/turn/1?a=1&b=2", 'Tom & "Jerry" <b>');
    expect(xml).toContain('<Gather input="speech" action="https://x.test/turn/1?a=1&amp;b=2" method="POST" speechTimeout="auto" language="en-US" actionOnEmptyResult="true"><Say voice="Polly.Joanna">Tom &amp; &quot;Jerry&quot; &lt;b&gt;</Say></Gather>');
    expect(xml).toMatch(/catch that\. Goodbye\.<\/Say><Hangup\/><\/Response>$/);
    expect(gather("https://x.test", "أهلا", "ar")).toContain('language="ar-EG" actionOnEmptyResult="true"><Say voice="Polly.Zeina">أهلا</Say>');
    expect(sayAndHangup("Bye")).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<Response><Say voice="Polly.Joanna">Bye</Say><Hangup/></Response>');
    expect(reject()).toContain("This number is not configured. Goodbye.");
  });

  it("knows a goodbye and a phone number", () => {
    expect(["OK, goodbye", "That’s all", "شكرا مع السلامة"].map(isGoodbye)).toEqual([true, true, true]);
    expect(["Good morning", "What is the price?", "السلام عليكم"].map(isGoodbye)).toEqual([false, false, false]);
    expect([numberOf("+20 100 111 2222"), numberOf("0020 1001112222"), numberOf("12"), numberOf("hello")]).toEqual(["+201001112222", "+201001112222", null, null]);
  });

  it("keeps what is usable of a strange answer", () => {
    expect(readingOf({ summary: ["x"], sentiment: "angry", criticality: 5, module_routing: "space", tags: ["a", 4, "a", ""], action_items: [{ title: ["no"] }, "x", { title: ` ${"t".repeat(300)}`, description: 7, assignee: "Mona" }] })).toEqual({
      summary: null, sentiment: null, intent: null, category: null, criticality: "standard", module_routing: "general", tags: ["a"], action_items: [{ title: expect.stringMatching(/^t+/), description: null, assignee: "Mona" }],
    });
    expect(readingOf(null)).toMatchObject({ tags: [], action_items: [] });
  });
});

describe("a call to an ordinary number", () => {
  it("answers, remembers, says goodbye and is read afterwards", async () => {
    const { org, config } = await line({ config: { greeting: "Hello from Nile", business_name: "Nile", system_prompt: "You sell coffee.", max_tokens: 900, temperature: 0.2 } });
    await h.db.products.create({ data: { organization_id: org.id, name: "Latte", price: 80 } });
    const calls = says("The latte costs 80.");
    const { xml, call } = await ring();
    expect(xml).toContain('<Say voice="Polly.Joanna">Hello from Nile</Say>');
    expect(xml).toContain(appUrl(`/api/voice/turn/${call.id}`));
    expect(call).toMatchObject({ organization_id: org.id, direction: "inbound", status: "active", call_status: "in-progress", phone: "+201001112222", to_number: NUMBER, call_sid: "CA1", agent_config_id: config, agent: "Mona", language: "en" });
    // Twilio asked twice.
    await ring();
    expect(await h.db.calls.count()).toBe(1);

    expect(await say(call.id, "How much is the latte?")).toMatch(/<Gather .+The latte costs 80\./s);
    const { messages, max_tokens, temperature } = calls.at(-1)!.body;
    expect([max_tokens, temperature]).toEqual([300, 0.2]);
    expect(messages[0].content).toContain("You sell coffee. You represent Nile. This is a live phone call");
    expect(messages[0].content).toContain('"name":"Latte"');
    expect(messages.slice(1)).toEqual([{ role: "assistant", content: "Hello from Nile" }, { role: "user", content: "How much is the latte?" }]);
    const last = await say(call.id, "That's all, goodbye");
    expect(last).toContain("The latte costs 80. Thank you for calling. Goodbye.");
    expect(last).not.toContain("<Gather");

    says({ ...READ, wants: "buy", answered: true, clear: true, next: true });
    await post(`status/${call.id}`, { CallStatus: "completed", CallDuration: "42" }).expect(200);
    const after = await fresh(call.id);
    expect(after).toMatchObject({ status: "ended", call_status: "completed", duration_seconds: 42, summary: READ.summary, sentiment: "positive", criticality: "urgent", module_routing: "sales", outcome: "lead", tags: ["prices"], ended_at: expect.any(Date) });
    expect(after.transcript).toHaveLength(5);
    expect(await h.db.crm_contacts.findUniqueOrThrow({ where: { id: after.contact_id! } })).toMatchObject({ phone: "+201001112222", source: "call" });
    expect(await h.db.operations_intake.findMany()).toMatchObject([{ chunk_key: `voice:${call.id}`, intake_status: "pending_approval", channel: "voice_call", source_type: "voice_analysis", tag: "sales", ai_suggested_actions: [{ type: "create_task", parameters: { title: "Send the price list", description: "By email", priority: "urgent" } }] }]);
    expect(await told("ops_approval_needed")).toBe(1);
    // The same report again changes nothing, and nobody can go on talking.
    await post(`status/${call.id}`, { CallStatus: "completed", CallDuration: "42" }).expect(200);
    expect(await h.db.crm_activities.count()).toBe(1);
    expect(await say(call.id, "Hello?")).toContain("This call has ended.");
  });

  it("asks again after silence, and says something when the AI is down", async () => {
    await line();
    const calls = says(null);
    const { xml, call } = await ring();
    expect(xml).toMatch(/you&#0?39;ve reached .+\. How can I help you today\?/);
    const silent = await say(call.id, "");
    expect(silent).toMatch(/<Gather.+Could you say it again\?/s);
    expect(calls).toHaveLength(0);
    expect((await fresh(call.id)).transcript).toHaveLength(1);
    expect(await say(call.id, "Are you open?")).toMatch(/<Gather.+let me have someone follow up with you\./s);
    // What the caller said is kept, and the call is saved without a summary.
    await post(`status/${call.id}`, { CallStatus: "completed" }).expect(200);
    const after = await fresh(call.id);
    expect(after).toMatchObject({ status: "ended", summary: null, sentiment: null });
    expect(after.transcript).toMatchObject([{ from: "agent" }, { from: "caller", text: "Are you open?" }, { from: "agent" }]);
  });

  it("speaks Arabic when it is asked to", async () => {
    await line({ config: { language: "ar", business_name: "النيل" } });
    const calls = says("أهلا بك");
    const { xml, call } = await ring();
    expect(xml).toContain('language="ar-EG"');
    expect(xml).toContain("أهلًا بك في النيل. كيف أقدر أساعدك؟");
    expect(await say(call.id, "شكرا مع السلامة")).toContain("أهلا بك شكرًا لاتصالك. مع السلامة.");
    expect(calls[0].body.messages[0].content).toContain("Speak Arabic");
  });

  it("ends after twenty-five exchanges", async () => {
    await line({ config: {} });
    says("Go on.");
    const { call } = await ring();
    await h.db.calls.update({ where: { id: call.id }, data: { transcript: Array.from({ length: 24 }, () => [{ from: "caller", text: "x" }, { from: "agent", text: "y" }]).flat() } });
    expect(await say(call.id, "And then?")).toContain("Go on. Thank you for calling. Goodbye.");
  });

  it("only takes a message when it may not talk by itself", async () => {
    await line({ config: { autopilot: false } });
    const calls = says();
    const { call } = await ring();
    const xml = await say(call.id, "Call me about the order");
    expect(xml).toContain("someone will follow up with you. Thank you for calling. Goodbye.");
    expect(xml).not.toContain("<Gather");
    expect(calls).toHaveLength(0);
  });

  it("records only when it was switched on, and tells the caller", async () => {
    await line({ config: { record_calls: true, live_sentiment: true, greeting: "Hi" } });
    const calls = says({ sentiment: "negative" });
    const { xml, call } = await ring();
    expect(xml).toContain("Hi This call is recorded.");
    await say(call.id, "One");
    await say(call.id, "This is terrible");
    const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 100 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 30)); };
    await until(async () => (await told("call_unhappy")) > 0);
    expect(calls.filter((c) => c.path === "api.twilio.com/2010-04-01/Accounts/AC1/Calls/CA1/Recordings.json").map((c) => c.body)).toEqual([{ RecordingStatusCallback: appUrl(`/api/voice/recording/${call.id}`) }]);
    expect((await fresh(call.id)).sentiment).toBe("negative");
    await post(`recording/${call.id}`, { RecordingUrl: "javascript:alert(1)" }).expect(200);
    expect((await fresh(call.id)).recording_url).toBeNull();
    await post(`recording/${call.id}`, { RecordingUrl: "https://api.twilio.com/rec/RE1" }).expect(200);
    expect((await fresh(call.id)).recording_url).toBe("https://api.twilio.com/rec/RE1");
  });

  it("hangs up politely on what it does not know, and refuses a wrong signature", async () => {
    const { org } = await line();
    says();
    expect((await post("inbound", { To: "+19990000000", From: "+1" }).expect(200)).text).toContain("This number is not configured. Goodbye.");
    expect((await post("turn/nothing", { SpeechResult: "x" }).expect(200)).text).toContain("this call could not be found");
    await post("status/nothing", { CallStatus: "completed" }).expect(200);
    await post("inbound", { To: NUMBER, From: "+201001112222" }, "other").expect(403);
    await request(h.app.getHttpServer()).post("/api/voice/inbound").set("Content-Type", "application/x-www-form-urlencoded").send(new URLSearchParams({ To: NUMBER }).toString()).expect(403);
    expect(await h.db.calls.count()).toBe(0);
    const { call } = await ring();
    await post(`turn/${call.id}`, { SpeechResult: "x" }, "other").expect(403);
    await post(`status/${call.id}`, { CallStatus: "completed" }, "other").expect(403);
    await post(`recording/${call.id}`, { RecordingUrl: "https://x.test/a" }, "other").expect(403);
    expect(await fresh(call.id)).toMatchObject({ status: "active", recording_url: null });
    await off(org.id, "call-center");
    expect((await post("inbound", { To: NUMBER, From: "+1", CallSid: "CA9" }).expect(200)).text).toContain("not configured");
    // Without an account there is nothing to check a signature with.
    await h.db.integrations.deleteMany({});
    await post("inbound", { To: NUMBER, From: "+1" }).expect(403);
  });

  it("gives a number to the workspace whose key signed the call", async () => {
    const thief = await h.signedIn("thief@example.com");
    await done(thief.b, "connect_provider", { account_sid: "AC9", auth_token: "own" });
    await thief.b.post("/api/calls/numbers", { phone_number: NUMBER }).expect(201);
    const { org } = await line();
    says();
    expect((await ring()).call.organization_id).toBe(org.id);
  });

  it("finds the call by its name when the number reports it, and one nobody spoke in is missed", async () => {
    await line();
    const calls = says();
    const { call } = await ring();
    await post("status", { CallSid: "CA1", CallStatus: "ringing" }).expect(200);
    expect(await fresh(call.id)).toMatchObject({ status: "active", call_status: "ringing" });
    await post("status", { CallSid: "CA1", CallStatus: "no-answer", CallDuration: "-5" }).expect(200);
    expect(await fresh(call.id)).toMatchObject({ status: "ended", call_status: "no-answer", duration_seconds: 0, outcome: "missed" });
    expect(calls).toHaveLength(0);
  });
});

describe("reading a call", () => {
  const ingest = async (b: Awaited<ReturnType<Harness["signedIn"]>>["b"], input: object = {}) => (await done(b, "ingest_call", input)).call_id as string;

  it("takes calls from outside and keeps odd values out", async () => {
    const { b, org } = await h.signedIn();
    const id = await ingest(b, { direction: "sideways", status: "zzz", outcome: "won", caller_name: "Omar", caller_number: "+2010", duration_seconds: -4, transcript_turns: [{ speaker: "caller", content: " Hi " }, "x", { speaker: "robot", content: "There" }, { speaker: "agent", content: "" }] });
    expect(await fresh(id)).toMatchObject({ organization_id: org.id, direction: "inbound", status: "ended", call_status: "completed", outcome: null, duration_seconds: 0, transcript: [{ from: "caller", text: "Hi" }, { from: "caller", text: "There" }] });
    const other = await h.signedIn("other@example.com");
    const theirs = await h.db.conversations.create({ data: { organization_id: other.org.id, channel: "whatsapp", contact_id: "1", integration_id: "x" } as never });
    expect((await fresh(await ingest(b, { status: "ringing", outcome: "voicemail", conversation_id: theirs.id }))).conversation_id).toBeNull();
    expect((await done(b, "get_call", { voice_call_id: id })).transcript).toEqual([{ turn_index: 0, speaker: "caller", content: "Hi" }, { turn_index: 1, speaker: "caller", content: "There" }]);
    await refused(other.b, "get_call", { call_id: id }, "CALL_NOT_FOUND");
    await refused(b, "get_call", {}, "CALL_NOT_FOUND");
  });

  it("writes what the AI understood and asks the hub once, only for a call with a conversation", async () => {
    const { b, org } = await h.signedIn();
    const calls = says(READ);
    const talk = { transcript_turns: [{ speaker: "caller", content: "Send me prices" }, { speaker: "agent", content: "Sure" }] };
    const alone = await ingest(b, talk);
    expect(await done(b, "analyze_call", { voice_call_id: alone })).toMatchObject({ status: "ok", ai_failure: false, sentiment: "positive", criticality: "urgent", module_routing: "sales", action_items: 1 });
    expect(calls[0].body.messages[1].content).toContain("Caller: Send me prices\nAI Agent: Sure");
    expect(await h.db.operations_intake.count()).toBe(0);
    const talkers = await h.db.conversations.create({ data: { organization_id: org.id, channel: "whatsapp", contact_id: "1", integration_id: "x" } as never });
    const linked = await ingest(b, { ...talk, conversation_id: talkers.id });
    await done(b, "analyze_call", { call_id: linked });
    await done(b, "analyze_call", { call_id: linked });
    const intake = await h.db.operations_intake.findFirstOrThrow();
    expect([await h.db.operations_intake.count(), Number(intake.criticality_score), intake.conversation_id, intake.tag]).toEqual([1, 0.9, talkers.id, "sales"]);
    // A decision that was made is not asked for again.
    await h.db.operations_intake.update({ where: { id: intake.id }, data: { intake_status: "rejected" } });
    await done(b, "analyze_call", { call_id: linked });
    expect((await h.db.operations_intake.findFirstOrThrow()).intake_status).toBe("rejected");
  });

  it("leaves the call as it was when the AI fails, and says when there is nothing to read", async () => {
    const { b } = await h.signedIn();
    says(null);
    const id = await ingest(b, { transcript: "Caller: hello" });
    expect(await done(b, "analyze_call", { call_id: id })).toMatchObject({ ai_failure: true });
    expect(await fresh(id)).toMatchObject({ summary: null, criticality: null, ai_model: null });
    expect(await done(b, "analyze_call", { call_id: await ingest(b) })).toMatchObject({ skipped: true, reason: "no_transcript" });
    says("not json");
    expect(await done(b, "analyze_call", { call_id: id })).toMatchObject({ ai_failure: true });
    await refused(b, "analyze_call", { call_id: "x" }, "CALL_NOT_FOUND");
  });

  it("turns a recording into text when there is nothing else, with the key of the account", async () => {
    const { b } = await h.signedIn();
    await done(b, "connect_provider", { account_sid: "AC1", auth_token: TOKEN });
    let broken = false;
    const calls = fake(({ path }) => (path.includes("twilio") ? (broken ? { status: 404 } : { sound: 1 }) : path.includes("transcriptions") ? { text: "I want a refund" } : { model: "m", choices: [{ message: { content: JSON.stringify(READ) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    const id = await ingest(b, { recording_url: "https://api.twilio.com/2010-04-01/Accounts/AC1/Recordings/RE1" });
    expect(await done(b, "analyze_call", { call_id: id })).toMatchObject({ ai_failure: false, summary: READ.summary });
    expect(calls[0]).toMatchObject({ path: "api.twilio.com/2010-04-01/Accounts/AC1/Recordings/RE1.mp3", auth: `Basic ${Buffer.from(`AC1:${TOKEN}`).toString("base64")}` });
    expect(calls.at(-1)!.body.messages[1].content).toContain("I want a refund");
    const sound = await b.get(`/api/calls/${id}/recording`).expect(200);
    expect(sound.headers["content-type"]).toContain("audio/mpeg");
    broken = true;
    expect(await done(b, "analyze_call", { call_id: id })).toMatchObject({ skipped: true, reason: "transcription_failed", ai_failure: true });
    await b.get(`/api/calls/${id}/recording`).expect(404);
    // The key goes to nobody else, and an address inside our own network is not opened.
    broken = false;
    await done(b, "analyze_call", { call_id: await ingest(b, { recording_url: "https://files.example.com/a.mp3" }) });
    expect(calls.find((c) => c.path.startsWith("files."))!.auth).toBeNull();
    (lookup as unknown as jest.Mock).mockResolvedValue([{ address: "10.0.0.5", family: 4 }]);
    expect(await done(b, "analyze_call", { call_id: await ingest(b, { recording_url: "https://inside.example.com/a.mp3" }) })).toMatchObject({ reason: "transcription_failed" });
    const other = await h.signedIn("other@example.com");
    await other.b.get(`/api/calls/${id}/recording`).expect(404);
  });
});

describe("the numbers and the setup", () => {
  it("counts, filters and searches the calls of this workspace only", async () => {
    const { b, org } = await h.signedIn();
    const other = await h.signedIn("other@example.com");
    await done(other.b, "ingest_call", { caller_name: "Stranger" });
    for (const input of [{ caller_name: "Omar", duration_seconds: 60, outcome: "resolved" }, { caller_name: "Sara", caller_number: "+20555", duration_seconds: 30, direction: "outbound" }, { status: "in-progress" }]) await done(b, "ingest_call", input);
    await h.db.calls.updateMany({ where: { organization_id: org.id, caller_name: "Omar" }, data: { sentiment: "positive" } });
    const board = await done(b, "get_dashboard");
    expect(board).toMatchObject({ total_calls: 3, active: 1, completed: 2, resolved: 1, today: 3, avg_duration_seconds: 45, by_sentiment: { positive: 1 }, by_outcome: { resolved: 1 } });
    expect([board.daily.length, board.daily.at(-1), board.recent.length]).toEqual([14, { date: expect.any(String), inbound: 2, answered: 2 }, 3]);
    expect((await b.get("/api/calls/dashboard").expect(200)).body.total_calls).toBe(3);
    const names = async (input: object) => (await done(b, "list_calls", input)).calls.map((c: { caller_name: string | null }) => c.caller_name);
    expect(await names({ filter: "completed" })).toEqual(["Sara", "Omar"]);
    expect(await names({ filter: "active" })).toEqual([null]);
    expect([await names({ direction: "outbound" }), await names({ search: "omar" }), await names({ search: "555" })]).toEqual([["Sara"], ["Omar"], ["Sara"]]);
    expect(await done(b, "list_calls", { per_page: 1, page: 2 })).toMatchObject({ total: 3, page: 2, per_page: 1, calls: [{ caller_name: "Sara" }] });
    expect((await done(b, "list_calls", { per_page: 900, filter: "zzz" })).per_page).toBe(100);
  });

  it("keeps who answers, with limits and without losing what was not sent", async () => {
    const { b } = await h.signedIn();
    const made = await done(b, "save_agent_config", { name: "Mona", temperature: 9, max_tokens: 90_000, record_calls: true });
    expect(made).toMatchObject({ created: true, toggles: { record_calls: true, autopilot: true, live_sentiment: false } });
    await h.db.voice_agent_configs.update({ where: { id: made.config_id }, data: { metadata: { record_calls: true, own: 1 } } });
    expect(await done(b, "save_agent_config", { config_id: made.config_id, greeting: "Hi", autopilot: false })).toMatchObject({ created: false, toggles: { record_calls: true, autopilot: false } });
    expect(await h.db.voice_agent_configs.findFirstOrThrow()).toMatchObject({ name: "Mona", system_prompt: "You are a helpful voice assistant.", language: "auto", greeting: "Hi", temperature: 2, max_tokens: 4000, metadata: { own: 1, record_calls: true, autopilot: false } });
    expect(await done(b, "get_agent_config")).toMatchObject({ count: 1, configs: [{ name: "Mona", autopilot: false }] });
    await refused(b, "save_agent_config", {}, "MISSING_NAME");
    await refused(b, "save_agent_config", { config_id: "x", name: "A" }, "CONFIG_NOT_FOUND");
    const other = await h.signedIn("other@example.com");
    await refused(other.b, "save_agent_config", { config_id: made.config_id, name: "A" }, "CONFIG_NOT_FOUND");
  });

  it("keeps the account encrypted, shows no key, and asks for both parts", async () => {
    const { b, org } = await h.signedIn();
    for (const input of [{}, { account_sid: "AC1" }, { auth_token: "x" }, { account_sid: "../AC1", auth_token: "x" }]) await refused(b, "connect_provider", input, "MISSING_EXTERNAL_CREDS");
    expect(await done(b, "connect_provider", { account_sid: "AC12345", auth_token: TOKEN, from: "+1500" })).toMatchObject({ stored: true, verified: false });
    await done(b, "connect_provider", { account_sid: "AC12345", auth_token: "newer" });
    const [card, ...more] = await h.db.integrations.findMany({ where: { organization_id: org.id } });
    expect(more).toHaveLength(0);
    expect(card.access_token).not.toContain("newer");
    expect(h.app.get(IntegrationsService).open(card)).toMatchObject({ access_token: "newer", additional_settings: { from: "+1500" } });
    const setup = await b.get("/api/calls/phone").expect(200);
    expect(setup.body).toMatchObject({ connected: true, account: "…2345", from: "+1500", voice_url: appUrl("/api/voice/inbound") });
    expect(setup.text).not.toContain("newer");
    expect(JSON.stringify(await h.db.activity_log.findMany())).not.toContain("newer");
  });

  it("adds, changes, links and removes numbers", async () => {
    const { b, number, config } = await line({ config: {} });
    await b.post("/api/calls/numbers", { phone_number: "+1 555 000 1111" }).expect(422);
    await b.post("/api/calls/numbers", { phone_number: "12" }).expect(422);
    await b.post("/api/calls/numbers", { phone_number: "+15550002222", agent_config_id: "x" }).expect(422);
    expect((await b.patch(`/api/calls/numbers/${number.id}`, { label: "Sales" }).expect(200)).body).toMatchObject({ label: "Sales", agent_config_id: config, is_active: true });
    const link = () => b.post(`/api/calls/numbers/${number.id}/link`);
    fake(() => ({ incoming_phone_numbers: [] }));
    expect((await link().expect(422)).body.reason_code).toBe("NUMBER_NOT_FOUND");
    fake(() => ({ status: 401 }));
    expect((await link().expect(422)).body.reason_code).toBe("PROVIDER_REFUSED");
    const calls = fake(({ method }) => (method === "GET" ? { incoming_phone_numbers: [{ sid: "PN1", phone_number: NUMBER }] } : {}));
    expect((await link().expect(200)).body.linked_at).toEqual(expect.any(String));
    expect(calls[1]).toMatchObject({ path: "api.twilio.com/2010-04-01/Accounts/AC1/IncomingPhoneNumbers/PN1.json", body: { VoiceUrl: appUrl("/api/voice/inbound"), StatusCallback: appUrl("/api/voice/status") } });
    const other = await h.signedIn("other@example.com");
    await other.b.patch(`/api/calls/numbers/${number.id}`, { label: "Mine" }).expect(404);
    await other.b.del(`/api/calls/numbers/${number.id}`).expect(404);
    await b.del(`/api/calls/numbers/${number.id}`).expect(204);
    expect(await h.db.voice_numbers.count()).toBe(0);
  });

  it("lets members look, managers set the assistant, and admins the account", async () => {
    const { org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const { b: manager } = await h.signedIn("manager@example.com", "MANAGER", org.id);
    await done(member, "get_dashboard");
    await act(member, "save_agent_config", { name: "A" }).expect(403);
    await done(manager, "save_agent_config", { name: "A" });
    await act(manager, "connect_provider", { account_sid: "AC1", auth_token: "x" }).expect(403);
    await manager.post("/api/calls/numbers", { phone_number: NUMBER }).expect(403);
    await off(org.id, "call-center");
    await refused(manager, "get_dashboard", {}, "module_disabled");
  });
});
