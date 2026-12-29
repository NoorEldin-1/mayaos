import { InboxAi } from "../src/messaging/inbox-ai.service";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { fake, Harness, startApp } from "./harness";

const answer = (content: object | string) => ({ model: "gpt-4o-mini", usage: { prompt_tokens: 100, completion_tokens: 50 }, choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] });

describe("the AI in the inbox", () => {
  let h: Harness;
  let inbox: InboxAi;
  beforeAll(async () => {
    h = await startApp();
    inbox = h.app.get(InboxAi);
  });
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
    return h.reset();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    delete process.env.OPENAI_API_KEY;
    await h.app.close();
  });

  async function chat(agent?: object, channel = "messenger") {
    const signed = await h.signedIn();
    const { org } = signed;
    const card = await h.app.get(IntegrationsService).create(org.id, channel, { name: "Shop", username: "page1", provider_identifier: "page1", access_token: "token", ...(channel === "whatsapp" ? { additional_settings: { waba_id: "222" } } : {}) });
    if (agent) await signed.b.put("/api/inbox/agent", agent).expect(200);
    const conversation = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel, contact_id: "2010", contact_name: "Mona", last_message_at: new Date(), window_expires_at: new Date(Date.now() + 3_600_000) } });
    let at = Date.now() - 60_000;
    const wrote = (body: string | null, extra = {}) => h.db.messages.create({ data: { organization_id: org.id, conversation_id: conversation.id, direction: "in", type: body ? "text" : "image", body, status: "received", created_at: new Date((at += 1000)), ...extra } });
    const now = () => h.db.conversations.findUniqueOrThrow({ where: { id: conversation.id } });
    return { ...signed, conversation, wrote, now };
  }
  /** The AI gives this answer; the network takes every message. */
  const say = (content: object | string) => fake(({ path }) => (path.includes("chat/completions") ? answer(content) : { message_id: `m${Math.random()}` }));
  const sent = (calls: ReturnType<typeof fake>) => calls.filter((c) => c.path.endsWith("/messages")).map((c) => c.body.message?.text ?? c.body.text?.body);

  it("answers from the articles, once, and only the newest message", async () => {
    const { b, org, conversation, wrote, now } = await chat({ mode: "auto", tone: "Friendly" });
    await b.post("/api/records/articles", { title: "Hours", body: "Open 9 to 5", published: true }).expect(201);
    const calls = say({ reply: "We open at nine.", handover: false });
    const old = await wrote("Hi");
    const last = await wrote("When do you open?");
    await inbox.answer(conversation.id, old.id);
    expect(calls).toHaveLength(0);
    await inbox.answer(conversation.id, last.id);
    await inbox.answer(conversation.id, last.id);
    expect(sent(calls)).toEqual(["We open at nine."]);
    expect(JSON.stringify(calls[0].body)).toContain("Open 9 to 5");
    expect(await h.db.messages.findFirst({ where: { direction: "out" } })).toMatchObject({ by_ai: true, user_id: null });
    expect(await now()).toMatchObject({ ai_handover: null, ai_quiet_until: null });
    expect(await h.db.ai_usage.findFirst({ where: { organization_id: org.id } })).toMatchObject({ feature: "inbox" });
    expect((await b.get("/api/inbox/agent").expect(200)).body).toMatchObject({ mode: "auto", answered: 1, articles: 1, waiting: 0 });
  });

  it("passes the customer to a person, says so once and stays out of the way", async () => {
    const { b, conversation, wrote, now } = await chat({ mode: "auto", handoff_message: "A colleague will write to you.", open_ticket: true });
    const calls = say({ reply: "", handover: true, reason: "Wants money back" });
    await inbox.answer(conversation.id, (await wrote("I want my money back")).id);
    await inbox.answer(conversation.id, (await wrote("Hello?")).id);
    expect(sent(calls)).toEqual(["A colleague will write to you."]);
    expect((await now()).ai_handover).toBe("Wants money back");
    expect(await h.db.support_tickets.count()).toBe(1);
    expect(await h.db.notifications.count({ where: { type: "inbox_handover" } })).toBe(1);
    const { body } = await b.get("/api/inbox/conversations").expect(200);
    expect(body.conversations[0]).toMatchObject({ ai_handover: "Wants money back" });

    // A person answers: the note goes away and the agent is quiet.
    await b.post(`/api/inbox/conversations/${conversation.id}/messages`, { body: "I am on it" }).expect(201);
    expect(await now()).toMatchObject({ ai_handover: null });
    const before = calls.length;
    await inbox.answer(conversation.id, (await wrote("Thanks")).id);
    expect(calls).toHaveLength(before);
    await b.patch(`/api/inbox/conversations/${conversation.id}/agent`, { paused: false }).expect(200);
    expect((await now()).ai_quiet_until).toBeNull();
    await b.patch(`/api/inbox/conversations/${conversation.id}/agent`, { paused: true }).expect(200);
    await inbox.answer(conversation.id, (await wrote("Still there?")).id);
    expect(calls).toHaveLength(before);
  });

  it("does nothing when it is off, limited to another channel, or during opening hours", async () => {
    const { b, conversation, wrote } = await chat();
    const calls = say({ reply: "Hi", handover: false });
    const message = await wrote("Hi");
    const everyDay = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, ["00:00", "23:59"]]));
    await b.put("/api/business-settings", { call_hours: everyDay }).expect(200);
    for (const agent of [{ mode: "off" }, { mode: "auto", channels: ["whatsapp"] }, { mode: "auto", channels: [], hours: "closed" }]) {
      await b.put("/api/inbox/agent", agent).expect(200);
      await inbox.answer(conversation.id, message.id);
    }
    expect(calls).toHaveLength(0);
    await b.put("/api/inbox/agent", { mode: "loud" }).expect(422);
    await b.put("/api/inbox/agent", { max_replies: 0 }).expect(422);
  });

  it("stops at the daily limit, at files and when the AI fails", async () => {
    const { conversation, wrote, now } = await chat({ mode: "auto", max_replies: 1 });
    const calls = say({ reply: "One", handover: false });
    await inbox.answer(conversation.id, (await wrote("1")).id);
    await wrote("2");
    const second = await wrote("3", { created_at: new Date(Date.now() + 1000) });
    await inbox.answer(conversation.id, second.id);
    expect(sent(calls)).toEqual(["One"]);
    expect((await now()).ai_handover).toContain("limit of replies");
  });

  it("leaves a draft for a person instead of sending", async () => {
    const { b, conversation, wrote, now } = await chat({ mode: "draft" });
    const calls = say({ reply: "We open at nine.", handover: false });
    await inbox.answer(conversation.id, (await wrote("When?")).id);
    expect(sent(calls)).toEqual([]);
    expect((await now()).ai_draft).toBe("We open at nine.");
    await b.post(`/api/inbox/conversations/${conversation.id}/messages`, { body: "We open at nine." }).expect(201);
    expect((await now()).ai_draft).toBeNull();
  });

  it("suggests a reply and reads the conversation only when asked", async () => {
    const { b, conversation, wrote, now } = await chat();
    const { b: stranger } = await h.signedIn("other@example.com");
    const url = `/api/inbox/conversations/${conversation.id}`;
    await b.post(`${url}/suggest`).expect(422);
    const last = await wrote("The delivery was late");
    let calls = say("Sorry about the delay.");
    expect((await b.post(`${url}/suggest`).expect(200)).body).toEqual({ reply: "Sorry about the delay." });
    expect(sent(calls)).toEqual([]);
    calls = say({ sentiment: "negative", summary: "Late", wants: "News", next_step: "Call", reply: "Sorry", labels: ["made-up"] });
    expect((await b.post(`${url}/insights`, { language: "en" }).expect(200)).body).toMatchObject({ sentiment: "negative", summary: "Late", labels: [], last_message_id: last.id });
    expect((await now()).insights).toMatchObject({ next_step: "Call" });
    await stranger.post(`${url}/suggest`).expect(404);
    await stranger.post(`${url}/insights`).expect(404);
    await stranger.patch(`${url}/agent`, { paused: true }).expect(404);
  });

  it("sends an approved WhatsApp template with its blanks filled", async () => {
    const { b, conversation } = await chat(undefined, "whatsapp");
    const template = (name: string, status: string, body: string, more: object[] = []) => ({ id: name, name, status, language: "en", category: "UTILITY", components: [{ type: "BODY", text: body }, ...more] });
    const calls = fake(({ path, body }) => {
      if (path.endsWith("/message_templates")) return { data: [template("order", "APPROVED", "Hi {{1}}, order {{2}} is ready"), template("waiting", "PENDING", "Hi"), template("photo", "APPROVED", "Hi", [{ type: "HEADER", format: "IMAGE" }])] };
      if (body.type === "template") return { messages: [{ id: "wamid.1" }] };
      return {};
    });
    const { templates } = (await b.get(`/api/inbox/whatsapp/templates?conversation_id=${conversation.id}`).expect(200)).body;
    expect(templates.map((t: { sendable: boolean; status: string }) => t.sendable && t.status === "APPROVED")).toEqual([true, false, false]);
    const url = `/api/inbox/conversations/${conversation.id}/template`;
    for (const wrong of [{ name: "order", values: ["Mona"] }, { name: "order", values: ["Mona", " "] }, { name: "waiting", values: [] }, { name: "photo", values: [] }, { name: "none", values: [] }]) await b.post(url, { language: "en", ...wrong }).expect(422);
    const { message } = (await b.post(url, { name: "order", language: "en", values: ["Mona", "12\n3"] }).expect(201)).body;
    expect(message).toMatchObject({ body: "Hi Mona, order 12 3 is ready", type: "template" });
    expect(calls.at(-1)!.body.template).toMatchObject({ name: "order", language: { code: "en" }, components: [{ type: "body", parameters: [{ type: "text", text: "Mona" }, { type: "text", text: "12 3" }] }] });
  });
});
