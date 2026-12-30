import type { Prisma } from "@prisma/client";
import { ActionRegistry } from "../src/business/actions/registry";
import { asksForTicket, corrected, isCritical, isThanks, lineFor, onlyGreets, priorityIn, problemIn, type Reading, scoreIn, splitDraft } from "../src/business/desk/rules";
import { type DeskSettings, deskOf } from "../src/business/desk/desk.service";
import { SupportSpine, type Written } from "../src/business/desk/spine.service";
import { TicketTriage } from "../src/business/desk/triage.service";
import { HubAnalyzer } from "../src/business/hub/analyze.service";
import { InboundService } from "../src/messaging/inbound.service";
import { InboxAi } from "../src/messaging/inbox-ai.service";
import { PublishQueue } from "../src/posts/publish.queue";
import { bandFor } from "../src/shared/support";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ago = (ms: number) => new Date(Date.now() - ms);
const READ: Reading = { intent: "question", category: "General", priority: "normal", sentiment: "neutral", confidence: 0.95, requires_human: false, reply: "Two days.", summary: "" };

describe("customer support", () => {
  let h: Harness;
  let spine: SupportSpine;
  let triage: TicketTriage;
  let queued: { name: string; data: Record<string, unknown> }[];
  const env = environment();
  const kit = books(() => h);
  const { act, done, refused } = kit.runner("support");
  beforeAll(async () => {
    h = await startApp();
    spine = h.app.get(SupportSpine);
    triage = h.app.get(TicketTriage);
  });
  beforeEach(async () => {
    env.start();
    await h.reset();
    queued = [];
    jest.spyOn(h.app.get(PublishQueue).queue, "add").mockImplementation(async (name, data) => { queued.push({ name, data }); return undefined as never; });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    await h.app.close();
  });

  type Desk = Partial<Prisma.support_settingsUncheckedCreateInput>;
  type Ticket = Partial<Prisma.support_ticketsUncheckedCreateInput>;
  /** A workspace with WhatsApp and a customer who wrote. */
  async function shop(settings: Desk = {}, said = "Where is my parcel now please?", contact: object = {}) {
    const signed = await h.signedIn();
    const org = signed.org.id;
    const card = await kit.connect(org, "whatsapp");
    if (Object.keys(settings).length) await h.db.support_settings.create({ data: { organization_id: org, ...settings } });
    const c = await h.db.conversations.create({ data: { organization_id: org, integration_id: card.id, channel: "whatsapp", contact_id: "201055500011", contact_name: "Mona", last_message_at: new Date(), window_expires_at: new Date(Date.now() + HOUR), ...contact } });
    let at = Date.now() - 5 * MINUTE;
    const wrote = (body: string) => h.db.messages.create({ data: { organization_id: org, conversation_id: c.id, direction: "in", type: "text", body, status: "received", created_at: new Date((at += 1000)) } });
    await wrote(said);
    let key = 0;
    /** The customer writes, and the message goes the way of the hub. */
    const turn = async (message: string, reading: Partial<Reading> = {}, more: Partial<Written> = {}) => {
      await wrote(message);
      return spine.process({ organizationId: org, conversation: c, message, key: `k${++key}`, bridge: { ...READ, reply: "", ...reading }, ...more });
    };
    /** The same without the hub: support reads the message itself. */
    const direct = async (message: string, more: Partial<Written> = {}) => {
      await wrote(message);
      return spine.process({ organizationId: org, conversation: c, message, key: `d${++key}`, ...more });
    };
    return { ...signed, org, c, wrote, turn, direct };
  }
  /** What the AI reads in a message, and how close texts are to each other. Null: the AI is down. */
  function thinks(content: unknown = {}, vectors?: (text: string) => number[]) {
    const read = content && typeof content === "object" && !("reply" in content) ? { detected_intent: "question", category: "Delivery", priority: "medium", sentiment: "neutral", ai_confidence: 0.95, requires_human: false, suggested_reply: "It arrives tomorrow.", ...content } : content;
    return fake(({ path, body }) => {
      if (path.includes("facebook")) return { messages: [{ id: `wa${Math.random()}` }] };
      if (path.includes("sendgrid")) return { status: 202, headers: { "X-Message-Id": "sg1" } };
      if (path.includes("gmail")) return { id: "g1" };
      if (path.endsWith("/embeddings")) return vectors ? { data: (body.input as string[]).map((t, index) => ({ index, embedding: vectors(t) })), usage: { prompt_tokens: 5 } } : { status: 500, error: { message: "down" } };
      if (content === null) return { status: 500, error: { message: "down" } };
      return { model: "gpt-4o-mini", choices: [{ message: { content: typeof read === "string" ? read : JSON.stringify(read) } }], usage: { prompt_tokens: 20, completion_tokens: 10 } };
    });
  }
  type Calls = ReturnType<typeof fake>;
  const sent = (calls: Calls): string[] => calls.filter((x) => x.path.endsWith("/messages")).map((x) => x.body.text?.body);
  const asked = (calls: Calls) => calls.filter((x) => x.path.includes("chat/completions"));
  const only = () => h.db.support_tickets.findFirstOrThrow({ orderBy: { number: "desc" } });
  const actions = async () => (await h.db.support_action_log.findMany({ orderBy: [{ created_at: "asc" }] })).map((l) => l.action);
  let number = 100;
  const ticket = (organization_id: string, data: Ticket = {}) => h.db.support_tickets.create({ data: { organization_id, number: ++number, subject: "Matter", ...data } });
  const said = (ticket_id: string, organization_id: string, body: string) => h.db.support_messages.create({ data: { ticket_id, organization_id, body } });

  describe("the rules", () => {
    it("raise the priority and the mood by the words, and never lower them", () => {
      const of = (message: string, more: Partial<Reading> = {}) => { const { priority, sentiment } = corrected({ ...READ, ...more }, message); return [priority, sentiment]; };
      expect(of("hello")).toEqual(["normal", "neutral"]);
      expect(of("this is URGENT")).toEqual(["high", "neutral"]);
      expect(of("الموضوع عاجل وأنا زعلان")).toEqual(["high", "angry"]);
      expect(of("I will take legal action")).toEqual(["urgent", "neutral"]);
      expect(of("هرفع قضية عليكم")).toEqual(["urgent", "neutral"]);
      expect(of("I am disappointed", { sentiment: "angry", priority: "urgent" })).toEqual(["urgent", "angry"]);
      expect(isCritical("محامي")).toBe(true);
      expect(isCritical("my order")).toBe(false);
      expect(["medium", "Critical", "high", "", "x", null].map(priorityIn)).toEqual(["normal", "urgent", "high", null, null, null]);
    });

    it("know a thank-you from a thank-you with a but", () => {
      const yes: [string, string][] = [["thank you, solved!", "neutral"], ["شكرا اتحلت", "neutral"], ["تسلم ايدك", "positive"], ["Thanks, but one more thing", "positive"]];
      const no: [string, string][] = [["thanks but it is still broken", "neutral"], ["شكرا بس لسه ما اشتغل", "neutral"], ["thanks a lot", "angry"], ["ok", "positive"], [`thank you ${"very ".repeat(20)}much`, "neutral"]];
      for (const [text, mood] of yes) expect([text, isThanks(text, mood)]).toEqual([text, true]);
      for (const [text, mood] of no) expect([text, isThanks(text, mood)]).toEqual([text, false]);
    });

    it("find the message that says what is wrong", () => {
      for (const text of ["Hiii", "??", "hello there", "السلام عليكم", "شو صار", "any update?"]) expect([text, onlyGreets(text)]).toEqual([text, true]);
      for (const text of ["My laptop does not start", "الشاشة مكسورة من امبارح", "broken screen"]) expect([text, onlyGreets(text)]).toEqual([text, false]);
      expect(problemIn("Hiii", ["Hiii", "ok", "The screen is broken", "older"])).toBe("The screen is broken");
      expect(problemIn("Hiii", ["ok"])).toBe("Hiii");
      expect(asksForTicket("افتحلي تذكرة")).toBe(true);
    });

    it("read a score only from a message that is nothing else", () => {
      expect(["5", " 4 ", "٣", "۲", "5.", "5 ⭐", "1!"].map(scoreIn)).toEqual([5, 4, 3, 2, 5, 5, 1]);
      for (const text of ["6", "0", "5 stars please", "10", "", null, "I want 3"]) expect([text, scoreIn(text)]).toEqual([text, null]);
    });

    it("keep the notes for the colleague out of the message", () => {
      expect(splitDraft('{"reply":"Hello **Mona**","agent_note":"Check the order"}')).toEqual({ reply: "Hello Mona", note: "Check the order" });
      expect(splitDraft("مسودة للمراجعة — لا ترسل\n---\nأهلا منى\n\nملاحظة للوكيل: تأكد من الطلب")).toEqual({ reply: "أهلا منى", note: "مسودة للمراجعة — لا ترسل\nملاحظة للوكيل: تأكد من الطلب" });
      expect(splitDraft("Note: your order ships Monday")).toEqual({ reply: "Note: your order ships Monday", note: "" });
      expect(splitDraft(null)).toEqual({ reply: "", note: "" });
    });

    it("never let what is urgent fall below its own place", () => {
      expect([bandFor(10, "normal"), bandFor(40, "normal"), bandFor(60, "low"), bandFor(90, "low"), bandFor(10, "high"), bandFor(10, "urgent")]).toEqual(["low", "medium", "high", "critical", "high", "critical"]);
    });

    it("decide who answers, and the first one that fits wins", async () => {
      const s = await deskOf(h.db, "nobody");
      const table: [string, Partial<Reading>, string, { mode?: string; message?: string; bridge?: boolean; set?: Partial<DeskSettings> }?][] = [
        ["by hand", { requires_human: true }, "queue_for_human", { mode: "manual" }],
        ["asks for a person", { requires_human: true }, "escalate"],
        ["angry", { sentiment: "angry" }, "escalate"],
        ["angry, switch off", { sentiment: "angry" }, "auto_reply", { set: { escalate_on_negative_sentiment: false } }],
        ["urgent", { priority: "urgent" }, "escalate"],
        ["urgent, switch off", { priority: "urgent" }, "auto_reply", { set: { escalate_on_critical_priority: false } }],
        ["not sure enough for the articles", { confidence: 0.7 }, "create_ticket"],
        ["below the least", { confidence: 0.7 }, "create_ticket", { set: { kb_confidence_threshold: 0.5, confidence_min: 0.8 } }],
        ["a sure greeting", { intent: "greeting", confidence: 0.9 }, "auto_reply"],
        ["a sure greeting, half by hand", { intent: "greeting", confidence: 0.9 }, "auto_reply", { mode: "semi_auto" }],
        ["a greeting it is less sure of", { intent: "greeting", confidence: 0.8 }, "create_ticket"],
        ["a complaint", { intent: "complaint" }, "create_ticket"],
        ["a cancellation", { intent: "cancellation" }, "create_ticket"],
        ["half by hand", {}, "create_ticket", { mode: "semi_auto" }],
        ["a question", {}, "auto_reply"],
        ["another mode", {}, "queue_for_human", { mode: "other" }],
        ["a legal matter, also by hand", {}, "escalate", { mode: "manual", message: "my lawyer will call" }],
        ["asks for a ticket", {}, "create_ticket", { message: "open a ticket please" }],
        ["from the hub", {}, "create_ticket", { bridge: true }],
      ];
      for (const [name, reading, wanted, how = {}] of table) expect([name, spine.route({ ...s, ...how.set }, how.mode ?? "auto", { ...READ, ...reading }, how.message ?? "a question", Boolean(how.bridge))]).toEqual([name, wanted]);
    });
  });

  describe("a new matter", () => {
    it("is answered at once when the AI is sure, and no ticket is opened", async () => {
      const s = await shop();
      const calls = thinks();
      const r = await s.direct("When does it arrive exactly?");
      expect(r).toMatchObject({ success: true, routing: "auto_reply", reply: "It arrives tomorrow.", sent: true });
      expect(sent(calls)).toEqual(["It arrives tomorrow."]);
      expect(await h.db.support_tickets.count()).toBe(0);
      expect(await h.db.support_sessions.findFirstOrThrow()).toMatchObject({ conversation_id: s.c.id, status: "active", mode: "auto", auto_reply_count: 1, near_reply_limit: false });
      expect(await actions()).toEqual(["classify", "route", "auto_reply"]);
      expect(asked(calls)[0].body.messages[0].content).toContain("PRIORITY — critical");
      // It is in the inbox as well.
      expect(await h.db.messages.findFirstOrThrow({ where: { direction: "out" } })).toMatchObject({ body: "It arrives tomorrow.", by_ai: true });
    });

    it("opens a ticket when the AI is away, and still tells its number", async () => {
      const s = await shop();
      const calls = thinks(null);
      const r = await s.direct("My laptop does not start");
      expect(r).toMatchObject({ routing: "create_ticket", classification: { confidence: 0, ai_failure: true }, ack: "opened", ack_sent: true });
      const t = await only();
      expect(t).toMatchObject({ status: "open", priority: "normal", subject: "My laptop does not start", ai_confidence: 0, ai_draft: null, session_id: r.session_id, contact_phone: "201055500011" });
      expect(sent(calls)).toEqual([lineFor("opened", t.number, false)]);
    });

    it("carries what the hub understood, and opens on the message that says something", async () => {
      const s = await shop({}, "الشاشة مكسورة من امبارح");
      const calls = thinks();
      const r = await s.turn("هاي", { intent: "complaint", category: "Repair", sentiment: "negative", priority: "high" }, { recent: ["هاي", "الشاشة مكسورة من امبارح"] });
      const t = await only();
      expect(t).toMatchObject({ id: r.ticket!.id, intent: "complaint", category: "Repair", sentiment: "negative", priority: "high", summary: "الشاشة مكسورة من امبارح", triage_band: "high" });
      expect(await h.db.support_messages.findMany()).toMatchObject([{ body: "الشاشة مكسورة من امبارح", author: "customer", sender_name: "Mona" }]);
      expect(sent(calls)).toEqual([lineFor("opened", t.number, true)]);
      expect(asked(calls)).toHaveLength(0);
    });

    it("goes to a person when it is angry or legal", async () => {
      const s = await shop({ response_mode: "manual" });
      thinks();
      const r = await s.turn("I will call my lawyer about this", { priority: "low" });
      expect(r).toMatchObject({ routing: "escalate", ticket: { status: "escalated" } });
      expect(await only()).toMatchObject({ priority: "urgent", triage_band: "critical", triage_recommendation: "Escalate to a senior agent now" });
      expect(await h.db.support_sessions.findFirstOrThrow()).toMatchObject({ status: "escalated" });
      expect(await kit.told("ticket_escalated")).toBe(1);
    });

    it("waits for a person by hand, and on a channel that is off", async () => {
      const s = await shop({ enabled_channels: ["email"] });
      thinks();
      expect(await s.turn("I want to know about my parcel")).toMatchObject({ routing: "queue_for_human", ack: "opened", ack_sent: true });
      expect(await h.db.support_sessions.findFirstOrThrow()).toMatchObject({ status: "waiting_human" });
      expect(await kit.told("ticket_waiting")).toBe(1);
    });

    it("does nothing while support is paused", async () => {
      const s = await shop({ is_enabled: false });
      thinks();
      expect(await s.turn("Hello, are you there today?")).toEqual({ success: false, reason_code: "support_disabled" });
      expect(await h.db.support_sessions.count()).toBe(0);
    });

    it("stops answering by itself at the limit", async () => {
      const s = await shop({ max_auto_replies_per_conversation: 2 });
      thinks();
      await s.direct("First question about it");
      expect(await h.db.support_sessions.findFirstOrThrow()).toMatchObject({ auto_reply_count: 1, near_reply_limit: false });
      await s.direct("Second question about it");
      expect(await h.db.support_sessions.findFirstOrThrow()).toMatchObject({ auto_reply_count: 2, near_reply_limit: true });
      expect(await s.direct("Third question about it")).toMatchObject({ routing: "queue_for_human" });
      expect(await h.db.support_sessions.findFirstOrThrow()).toMatchObject({ mode: "manual", status: "waiting_human" });
    });

    it("never sends what the filter holds back", async () => {
      const s = await shop();
      const calls = thinks({ suggested_reply: "Your card 4111 1111 1111 1111 is fine" });
      expect(await s.direct("Is my card saved with you?")).toMatchObject({ routing: "auto_reply", reply: "Thanks for reaching out — how can we help further?", sent: true });
      expect(sent(calls)).toEqual(["Thanks for reaching out — how can we help further?"]);
      expect(await h.db.governance_logs.findFirstOrThrow({ where: { action: "content_blocked" } })).toMatchObject({ engine: "support", decision: "blocked" });
    });

    it("belongs to a known customer only when the phone is theirs", async () => {
      const s = await shop();
      thinks();
      const mona = await kit.customer(s.org, { name: "Mona", phone: "+201055500011" });
      await s.turn("The parcel did not come");
      expect(await only()).toMatchObject({ contact_id: mona.id });
      const c = await h.db.conversations.create({ data: { organization_id: s.org, integration_id: s.c.integration_id, channel: "messenger", contact_id: "24031201055500011" } });
      await spine.process({ organizationId: s.org, conversation: c, message: "A stranger with a problem", key: "x", bridge: READ });
      expect(await only()).toMatchObject({ contact_id: null, contact_phone: null });
      expect(await h.db.crm_contacts.count()).toBe(1);
    });

    it("joins the ticket the same customer has about it already", async () => {
      const s = await shop();
      const mona = await kit.customer(s.org, { name: "Mona", phone: "+201055500011" });
      const [same, other] = [await ticket(s.org, { contact_id: mona.id }), await ticket(s.org, { contact_id: mona.id })];
      await said(same.id, s.org, "parcel is late");
      await said(other.id, s.org, "wrong invoice");
      const calls = thinks({}, (t) => (t.includes("parcel") ? [1, 0] : [0, 1]));
      expect(await s.turn("my parcel is late again")).toMatchObject({ ticket: { id: same.id }, ack: "appended", ack_sent: true });
      expect(sent(calls)).toEqual([lineFor("appended", same.number, false)]);
      expect(await h.db.support_tickets.count()).toBe(2);
      // Said to be a new matter: nothing is compared.
      await s.turn("my parcel is late again", {}, { newTicket: true });
      expect(await h.db.support_tickets.count()).toBe(3);
    });
  });

  describe("one more message", () => {
    /** With a ticket open already. */
    async function open(settings: Desk = {}, data: Ticket = {}) {
      const s = await shop(settings);
      const t = await ticket(s.org, { conversation_id: s.c.id, ...data });
      const now = () => h.db.support_tickets.findUniqueOrThrow({ where: { id: t.id } });
      return { ...s, t, now };
    }

    it("closes the matter with a thank-you, in the language of the customer", async () => {
      const s = await open({}, { status: "in_progress" });
      const calls = thinks();
      expect(await s.turn("شكرا اتحلت", {}, { bridgeReply: "العفو" })).toMatchObject({ follow_up: "resolved_with_thanks", ack: "thanks", ticket: { status: "ai_solved" } });
      expect((await s.now()).solved_at).not.toBeNull();
      expect(sent(calls)).toEqual([lineFor("thanks", s.t.number, true)]);
      expect(await h.db.support_messages.findMany()).toMatchObject([{ author: "customer", body: "شكرا اتحلت" }]);
      // What a person solved stays as it was.
      await h.db.support_tickets.update({ where: { id: s.t.id }, data: { status: "solved" } });
      expect(await s.turn("many thanks to you")).toMatchObject({ follow_up: "resolved_with_thanks", ticket: { status: "solved" } });
      // "Again" says that the matter came back, so this one is opened again.
      expect(await s.turn("thanks, it broke again")).toMatchObject({ follow_up: "follow_up_reply", reopened: true, ticket: { status: "open" } });
    });

    it("escalates the same ticket when the customer is angry, and opens no second one", async () => {
      const s = await open({ escalate_on_negative_sentiment: false });
      const calls = thinks();
      expect(await s.turn("This is unacceptable, do something")).toMatchObject({ follow_up: "escalated", ack: "escalated", ticket: { id: s.t.id, status: "escalated" } });
      expect(await s.now()).toMatchObject({ priority: "urgent", sentiment: "angry", triage_band: "critical" });
      expect(await h.db.support_tickets.count()).toBe(1);
      expect(sent(calls)).toEqual([lineFor("escalated", s.t.number, false)]);
      expect(await kit.told("ticket_escalated")).toBe(1);
    });

    it("answers with the words of the hub, once, and counts the first answer", async () => {
      const s = await open();
      const calls = thinks();
      const r = await s.turn("Any news about the parcel?", { summary: "Waits for a parcel" }, { bridgeReply: "It is on its way." });
      expect(r).toMatchObject({ follow_up: "follow_up_reply", reply: "It is on its way.", sent: true, ack: null });
      expect(asked(calls)).toHaveLength(0);
      expect(await s.now()).toMatchObject({ summary: "Waits for a parcel", first_reply_at: expect.any(Date), session_id: r.session_id });
      expect(await h.db.support_messages.findMany({ where: { author: "ai" } })).toMatchObject([{ body: "It is on its way.", delivery_status: "sent" }]);
      // The same intake again reaches nobody twice.
      expect(await s.turn("Any news about the parcel?", {}, { bridgeReply: "It is on its way.", key: "k1" })).toMatchObject({ sent: false, reason: "duplicate" });
      expect(sent(calls)).toHaveLength(1);
    });

    it("says that the message was added when there is nothing to answer, or it is held back", async () => {
      const s = await open();
      const calls = thinks();
      expect(await s.turn("One more thing about it")).toMatchObject({ reason: "empty_reply", ack: "appended", ack_sent: true });
      expect(await s.turn("And the card number?", {}, { bridgeReply: "It is 4111 1111 1111 1111" })).toMatchObject({ reason: "content_filter", ack: "appended", ack_sent: true, reply: "" });
      expect(sent(calls)).toEqual(Array(2).fill(lineFor("appended", s.t.number, false)));
      expect(await h.db.support_messages.count({ where: { author: "ai" } })).toBe(0);
      expect((await s.now()).first_reply_at).toBeNull();
    });

    it("raises the priority, tells the one who has the ticket, and says so to the customer first", async () => {
      const s = await open();
      await h.db.support_tickets.update({ where: { id: s.t.id }, data: { assignee_id: s.user.id } });
      const calls = thinks();
      expect(await s.turn("this is urgent please", {}, { bridgeReply: "We look at it." })).toMatchObject({ priority_raised: true });
      expect(await s.now()).toMatchObject({ priority: "high", triage_band: "high" });
      expect(sent(calls)).toEqual([`${lineFor("raised", s.t.number, false)}\n\nWe look at it.`]);
      expect(await h.db.notifications.findFirstOrThrow({ where: { type: "ticket_raised" } })).toMatchObject({ user_id: s.user.id, url: `/support?ticket=${s.t.id}` });
      // It never falls again, and the mood follows the newest message.
      await s.turn("ok, a small question", { priority: "low", sentiment: "positive" });
      expect(await s.now()).toMatchObject({ priority: "high", sentiment: "positive" });
    });

    it("opens a solved ticket again, never a closed one", async () => {
      const s = await open({}, { status: "ai_solved", solved_at: ago(HOUR) });
      const calls = thinks();
      expect(await s.turn("It broke down once more", {}, { bridgeReply: "Sorry about that." })).toMatchObject({ reopened: true, ticket: { status: "open" } });
      expect((await s.now()).solved_at).toBeNull();
      expect(sent(calls)[0]).toContain("reopened your ticket");
      await h.db.support_tickets.update({ where: { id: s.t.id }, data: { status: "closed" } });
      await s.turn("It broke down for the third time");
      expect(await h.db.support_tickets.count()).toBe(2);
    });

    it("leaves it to a person by hand and at the limit", async () => {
      const s = await open({ response_mode: "manual" });
      thinks();
      expect(await s.turn("Any news about the parcel?", {}, { bridgeReply: "Soon." })).toMatchObject({ follow_up: "queued_for_human", ack: "appended", reply: "" });
      await h.db.support_sessions.updateMany({ data: { mode: "auto", auto_reply_count: 5 } });
      expect(await s.turn("Hello, any news about it?", {}, { bridgeReply: "Soon." })).toMatchObject({ follow_up: "queued_for_human" });
      expect(await kit.told("ticket_waiting")).toBe(2);
    });

    it("lands on the ticket it names, only when that is theirs", async () => {
      const s = await open();
      thinks();
      const mona = await kit.customer(s.org, { name: "Mona", phone: "+201055500011" });
      const [theirs, foreign] = [await ticket(s.org, { contact_id: mona.id }), await ticket(s.org)];
      expect(await s.turn("About the other one", {}, { named: `#${theirs.number}` })).toMatchObject({ ticket: { id: theirs.id } });
      expect(await s.turn("About somebody else", {}, { named: String(foreign.number) })).toMatchObject({ ticket: { id: s.t.id } });
      expect(await h.db.support_messages.count({ where: { ticket_id: foreign.id } })).toBe(0);
    });

    it("writes down why the customer did not get it", async () => {
      const s = await open();
      fake(({ path }) => (path.includes("facebook") ? { status: 400, error: { message: "Recipient not found", code: 100 } } : { status: 500 }));
      expect(await s.turn("Any news about the parcel?", {}, { bridgeReply: "Soon." })).toMatchObject({ sent: false });
      expect(await h.db.support_messages.findFirstOrThrow({ where: { author: "ai" } })).toMatchObject({ delivery_status: "failed", delivery_error: expect.any(String) });
      expect((await s.now()).first_reply_at).toBeNull();
    });
  });

  describe("the desk", () => {
    it("creates a ticket by hand, with the times that were promised", async () => {
      const s = await shop();
      await done(s.b, "save_sla_policy", { policy: { priority: "critical", first_response_target: 15, resolution_target: 120 } });
      await refused(s.b, "create_ticket", { priority: "high" }, "validation_failed");
      const mona = await kit.customer(s.org, { name: "Mona", phone: "+201055500011" });
      const { ticket_id } = await done(s.b, "create_ticket", { customer_name: "Mona", customer_phone: "01055500011", priority: "critical", category: "Billing", channel: "whatsapp", message: "Charged twice" });
      const t = await only();
      expect(t).toMatchObject({ id: ticket_id, priority: "urgent", category: "Billing", contact_id: mona.id, status: "open", subject: "Charged twice", session_id: expect.any(String) });
      expect(Math.round((+t.due_at! - +t.created_at) / MINUTE)).toBe(15);
      expect(Math.round((+t.resolution_due_at! - +t.created_at) / MINUTE)).toBe(120);
      // A new rule is for new tickets.
      await done(s.b, "save_sla_policy", { policy: { priority: "urgent", first_response_target: 5, resolution_target: 60 } });
      expect((await only()).due_at).toEqual(t.due_at);
    });

    it("lets the AI read what a customer said, and escalates what needs a person", async () => {
      const s = await shop();
      thinks({ detected_intent: "complaint", category: "Billing", sentiment: "angry", priority: "high", suggested_reply: "We are sorry." });
      const r = await done(s.b, "create_ticket_direct", { message_content: "You charged me twice!", customer_name: "Karim", customer_email: "k@example.com", channel: "email" });
      expect(r).toMatchObject({ escalated: true, ai_response: "We are sorry.", analysis: { intent: "complaint", priority: "high", sentiment: "angry", triage_band: "high" } });
      expect(await only()).toMatchObject({ status: "escalated", contact_email: "k@example.com", ai_draft: "We are sorry." });
      await refused(s.b, "create_ticket_direct", { message_content: " " }, "empty_message");
    });

    it("gives a ticket to the support person with the least to do, and reaches them", async () => {
      const s = await shop();
      const worker = async (email: string, department: string, more: object = {}) => {
        const { user } = await h.signedIn(email, "USER", s.org);
        await h.db.hr_employees.create({ data: { organization_id: s.org, name: email, email, phone: "+201077700011", department, status: "active", user_id: user.id, ...more } });
        return user.id;
      };
      thinks();
      await done(s.b, "create_ticket", { customer_name: "Nobody yet" });
      expect((await only()).assignee_id).toBeNull();
      const [busy, free] = [await worker("busy@example.com", "Support"), await worker("free@example.com", "خدمة العملاء")];
      await worker("cook@example.com", "Kitchen");
      await worker("gone@example.com", "Support", { status: "terminated" });
      await ticket(s.org, { assignee_id: busy });
      queued = [];
      await done(s.b, "create_ticket", { customer_name: "Lina", message: "Where is it?" });
      const t = await only();
      expect(t.assignee_id).toBe(free);
      expect(await h.db.notifications.findFirstOrThrow({ where: { type: "ticket_assigned", user_id: free } })).toMatchObject({ url: `/support?ticket=${t.id}` });
      expect(queued).toContainEqual({ name: "ticket-assigned", data: { id: t.id } });
      await kit.connect(s.org, "gmail");
      const calls = thinks();
      await triage.reachAssignee(t.id);
      expect(calls.filter((c) => c.path.includes("gmail"))).toHaveLength(1);
      expect(sent(calls)[0] ?? calls.find((c) => c.path.endsWith("/messages"))).toBeTruthy();
      // An own choice wins.
      await done(s.b, "create_ticket", { customer_name: "Omar", assigned_to: busy });
      expect((await only()).assignee_id).toBe(busy);
      await refused(s.b, "create_ticket", { customer_name: "Omar", assigned_to: "nobody" }, "assignee_not_found");
    });

    it("changes only what is known, and keeps the way the customer came", async () => {
      const s = await shop();
      const t = await ticket(s.org, { channel: "gmail", status: "open", triage_score: 20 });
      expect(await done(s.b, "update_ticket", { ticket_id: t.id, channel: "email", priority: "nonsense", ticket_status: "strange" })).toEqual({ status: "ok", changed: [] });
      expect(await done(s.b, "update_ticket", { ticket_id: t.id, priority: "critical", ticket_status: "resolved", category: "Billing" })).toMatchObject({ changed: ["priority", "category", "status"] });
      expect(await h.db.support_tickets.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({ channel: "gmail", priority: "urgent", status: "solved", solved_at: expect.any(Date), triage_band: "critical", triage_score: 35 });
      expect((await h.db.support_action_log.findFirstOrThrow({ where: { action: "update" } })).details).toMatchObject({ old_status: "open", new_status: "solved" });
      await refused(s.b, "update_ticket", { ticket_id: "nope" }, "ticket_not_found");
      const other = await h.signedIn("other@example.com");
      await refused(other.b, "update_ticket", { ticket_id: t.id, subject: "Mine" }, "ticket_not_found");
    });

    it("deletes a ticket and keeps the line that says so", async () => {
      const s = await shop();
      const t = await ticket(s.org);
      await said(t.id, s.org, "x");
      await done(s.b, "delete_ticket", { ticket_id: t.id });
      expect([await h.db.support_tickets.count(), await h.db.support_messages.count()]).toEqual([0, 0]);
      expect(await h.db.support_action_log.findFirstOrThrow({ where: { action: "delete" } })).toMatchObject({ ticket_id: null, details: { ticket_number: t.number } });
    });

    it("sends the answer of a person, and says what became of it", async () => {
      const s = await shop();
      const t = await ticket(s.org, { conversation_id: s.c.id });
      const now = () => h.db.support_tickets.findUniqueOrThrow({ where: { id: t.id } });
      await refused(s.b, "send_reply", { ticket_id: t.id, message: "  " }, "empty_message");
      fake(({ path }) => (path.includes("facebook") ? { status: 400, error: { message: "Recipient not found", code: 100 } } : { status: 500 }));
      expect(await done(s.b, "send_reply", { ticket_id: t.id, message: "Hello" })).toMatchObject({ success: true, sent: false, reason_human: expect.any(String) });
      expect(await now()).toMatchObject({ status: "open", first_reply_at: null });
      const calls = thinks();
      expect(await done(s.b, "send_reply", { ticket_id: t.id, message: "Hello again" })).toMatchObject({ sent: true, reason: null, channel: "whatsapp" });
      expect(sent(calls)).toEqual(["Hello again"]);
      expect(await now()).toMatchObject({ status: "in_progress", first_reply_at: expect.any(Date) });
      expect((await h.db.support_messages.findMany({ orderBy: { created_at: "asc" } })).map((m) => [m.author, m.delivery_status])).toEqual([["team", "failed"], ["team", "sent"]]);
      // Nobody can be reached.
      const lost = await ticket(s.org);
      expect(await done(s.b, "send_reply", { ticket_id: lost.id, message: "Hello" })).toMatchObject({ sent: false, reason: "no_recipient" });
      // An escalated one waits for somebody to approve it.
      await h.db.support_tickets.update({ where: { id: t.id }, data: { status: "escalated" } });
      await refused(s.b, "send_reply", { ticket_id: t.id, message: "Hello" }, "requires_approval");
      expect(await done(s.b, "send_reply", { ticket_id: t.id, message: "Approved", approved: true })).toMatchObject({ sent: true });
      expect((await now()).status).toBe("escalated");
    });

    it("logs what a customer said elsewhere the way a message comes in", async () => {
      const s = await shop();
      const t = await ticket(s.org, { conversation_id: s.c.id });
      const calls = thinks({ sentiment: "angry" });
      expect(await done(s.b, "process_follow_up", { ticket_id: t.id, message_content: "Called and shouted" })).toMatchObject({ action: "escalated", ack: "escalated", ack_sent: true, ticket: { status: "escalated" } });
      thinks({ suggested_reply: "It is on its way." });
      expect(await done(s.b, "process_follow_up", { ticket_id: t.id, message_content: "Any news about it?" })).toMatchObject({ action: "follow_up_reply", reply: expect.stringContaining("on its way"), sent: true, auto_reply_count: 1 });
      expect(sent(calls)).toHaveLength(1);
      await refused(s.b, "process_follow_up", { ticket_id: t.id, message_content: "" }, "empty_message");
      await h.db.support_settings.create({ data: { organization_id: s.org, is_enabled: false } });
      await refused(s.b, "process_follow_up", { ticket_id: t.id, message_content: "Hello?" }, "support_disabled");
    });

    it("may not speak for a customer from a screen", async () => {
      const s = await shop();
      const res = await act(s.b, "process_message", { message_content: "x" });
      expect(res.body.reason_code).toBe("UNKNOWN_ACTION");
      thinks();
      const r = (await h.app.get(ActionRegistry).run({ organizationId: s.org, me: null, via: "flow" }, "SupportEngine", "process_message", { message_content: "My laptop does not start", contact_phone: "+201055500099", contact_name: "Zed", channel: "web" })) as { routing: string };
      expect(r.routing).toBe("auto_reply");
    });

    it("keeps its settings in range, and asks before it is paused", async () => {
      const s = await shop();
      const save = (settings: object, more: object = {}) => ({ settings, ...more });
      expect(await refused(s.b, "save_settings", save({ nonsense: 1 }), "unknown_setting_key")).toMatchObject({ field: "nonsense" });
      expect(await refused(s.b, "save_settings", save({ csat_threshold: 6 }), "invalid_setting_range")).toMatchObject({ field: "csat_threshold", min: 1, max: 5 });
      for (const bad of [{ response_mode: "x" }, { confidence_auto: "a" }, { max_clarify_attempts: 1.5 }, { enabled_channels: ["pigeon"] }, { csat_enabled: "yes" }, { ai_instructions: { reply_tone: "rude" } }]) await refused(s.b, "save_settings", save(bad), "invalid_setting_range");
      await refused(s.b, "save_settings", save({ is_enabled: false }), "confirmation_required");
      expect(await done(s.b, "save_settings", save({ is_enabled: false }, { i_understand_support_will_pause: true }))).toMatchObject({ status: "saved", changed_keys: ["is_enabled"], audit_log_id: expect.any(String) });
      expect(await done(s.b, "save_settings", save({ is_enabled: false, response_mode: "auto" }, { i_understand_support_will_pause: true }))).toEqual({ status: "saved", changed_keys: [] });
      await done(s.b, "save_settings", save({ enabled_channels: ["whatsapp", "gmail"], ai_instructions: { reply_tone: "friendly", system_addendum: "Offer tea" } }));
      expect((await s.b.get("/api/support/settings").expect(200)).body.settings).toMatchObject({ is_enabled: false, enabled_channels: ["whatsapp", "email"], ai_instructions: { reply_tone: "friendly", system_addendum: "Offer tea" } });
      await refused(s.b, "save_sla_policy", { policy: { priority: "x" } }, "invalid_priority");
      await refused(s.b, "save_sla_policy", { policy: { priority: "low", first_response_target: 0, resolution_target: 5 } }, "invalid_targets");
      const member = await h.signedIn("member@example.com", "USER", s.org);
      for (const [action, input] of [["save_settings", save({ csat_threshold: 2 })], ["save_sla_policy", { policy: {} }], ["resolve_session", { satisfaction_score: 5 }]] as const) await refused(member.b, action, input, "permission_denied");
      await kit.off(s.org, "support");
      await refused(s.b, "get_dashboard", {}, "module_disabled");
    });
  });

  describe("how it went", () => {
    /** Solved, and the customer was asked. */
    async function solved(settings: Desk = {}) {
      const s = await shop(settings);
      const t = await ticket(s.org, { conversation_id: s.c.id, status: "in_progress" });
      const now = () => h.db.support_tickets.findUniqueOrThrow({ where: { id: t.id } });
      const session = () => h.db.support_sessions.findFirstOrThrow({ orderBy: { created_at: "desc" } });
      const answers = async (body: string) => { const m = await s.wrote(body); await h.app.get(InboxAi).answer(s.c.id, m.id); return m; };
      return { ...s, t, now, session, answers };
    }

    it("asks the customer when the manager gives no score, and once only", async () => {
      const s = await solved();
      const calls = thinks();
      expect(await done(s.b, "resolve_session", { ticket_id: s.t.id })).toMatchObject({ success: true, survey_sent: true, survey_reason: null, csat_triggered: false });
      expect(sent(calls)).toEqual([expect.stringContaining(`from 1 (bad) to 5 (great) to rate the support you received on ticket #${s.t.number}`)]);
      expect(await s.now()).toMatchObject({ status: "solved", solved_at: expect.any(Date) });
      expect(await s.session()).toMatchObject({ status: "resolved", score: null, survey_sent_at: expect.any(Date), resolved_by: s.user.id });
      await refused(s.b, "resolve_session", { ticket_id: s.t.id, satisfaction_score: 5 }, "already_resolved");
    });

    it("needs a score where nobody can be asked", async () => {
      const s = await solved({ csat_enabled: false });
      await refused(s.b, "resolve_session", { ticket_id: s.t.id }, "invalid_score");
      await refused(s.b, "resolve_session", { ticket_id: s.t.id, satisfaction_score: 6 }, "invalid_score");
      await refused(s.b, "resolve_session", { satisfaction_score: 5 }, "session_not_found");
      const lost = await ticket(s.org);
      await h.db.support_settings.updateMany({ data: { csat_enabled: true } });
      await refused(s.b, "resolve_session", { ticket_id: lost.id }, "invalid_score");
      expect(await done(s.b, "resolve_session", { ticket_id: lost.id, satisfaction_score: 2, resolution_note: "Refunded" })).toMatchObject({ csat_triggered: true, survey_sent: false });
      expect(await s.session()).toMatchObject({ score: 2, score_source: "agent", resolution_note: "Refunded" });
      expect(await kit.told("ticket_csat")).toBe(1);
    });

    it("says why the question did not go out", async () => {
      const s = await solved();
      Object.assign(process.env, { SEND_ENABLED: "false" });
      thinks();
      expect(await done(s.b, "resolve_session", { ticket_id: s.t.id })).toMatchObject({ survey_sent: false, survey_reason: "send_disabled", survey_reason_human: expect.any(String) });
      expect((await s.session()).survey_sent_at).toBeNull();
    });

    it("reads a digit as the score, also while a person looks after the conversation", async () => {
      const s = await solved();
      const calls = thinks();
      await done(s.b, "resolve_session", { ticket_id: s.t.id });
      await h.db.conversations.update({ where: { id: s.c.id }, data: { ai_quiet_until: new Date(Date.now() + HOUR) } });
      const m = await s.answers("٥");
      expect(await s.session()).toMatchObject({ score: 5, score_source: "customer", survey_answered_at: expect.any(Date) });
      expect(await s.now()).toMatchObject({ rating: 5, status: "solved" });
      expect(await kit.told("ticket_csat")).toBe(1);
      expect(await h.db.operations_intake.findFirstOrThrow()).toMatchObject({ message_id: m.id, intake_status: "auto_executed", executed_actions: [{ type: "csat_recorded", status: "executed" }] });
      // The agent of the inbox is off, so the thanks wait for a person. The AI was never asked.
      expect(sent(calls)).toHaveLength(1);
      expect(asked(calls)).toHaveLength(0);
      // One answer counts.
      await s.answers("1");
      expect((await s.session()).score).toBe(5);
    });

    it("brings an unhappy customer back to a person, and thanks them", async () => {
      const s = await solved();
      await h.db.operations_hub_settings.create({ data: { organization_id: s.org, is_enabled: true } });
      const calls = thinks();
      await done(s.b, "resolve_session", { ticket_id: s.t.id });
      await s.answers("2");
      expect(await s.now()).toMatchObject({ status: "escalated", solved_at: null, rating: 2, triage_recommendation: "Low CSAT (2/5) — a senior agent should follow up with the customer" });
      expect((await s.session()).status).toBe("escalated");
      expect(sent(calls)[1]).toContain("a senior team member will follow up");
      expect((await h.db.support_messages.findMany({ orderBy: { created_at: "asc" } })).map((x) => x.author)).toEqual(["customer", "ai"]);
    });

    it("takes a digit for a digit without a question, after a week, and on a closed ticket", async () => {
      const s = await solved();
      thinks();
      await s.answers("3");
      expect(await h.db.support_sessions.count()).toBe(0);
      await done(s.b, "resolve_session", { ticket_id: s.t.id });
      await h.db.support_sessions.updateMany({ data: { survey_sent_at: ago(8 * 24 * HOUR) } });
      await s.answers("1");
      expect((await s.session()).score).toBeNull();
      await h.db.support_sessions.updateMany({ data: { survey_sent_at: new Date() } });
      await h.db.support_tickets.updateMany({ data: { status: "closed" } });
      await s.answers("1");
      expect(await s.now()).toMatchObject({ status: "closed", rating: 1 });
    });

    it("reaches the reader also where the agent was never set up", async () => {
      const s = await shop();
      const card = await h.db.integrations.findFirstOrThrow({ where: { organization_id: s.org, identifier: "whatsapp" } });
      const receive = (id: string, body: string) => h.app.get(InboundService).receive(card, { contactId: "201055500011", id, content: { type: "text", body, attachments: null } });
      await receive("m1", "hello");
      expect(queued.filter((q) => q.name === "inbox-agent")).toHaveLength(0);
      await receive("m2", "4");
      expect(queued.filter((q) => q.name === "inbox-agent")).toHaveLength(1);
    });

    it("follows up by hand", async () => {
      const s = await solved();
      expect(await done(s.b, "csat_followup", { ticket_id: s.t.id })).toEqual({ action: "none" });
      expect(await done(s.b, "csat_followup", { ticket_id: s.t.id, satisfaction_score: 4 })).toEqual({ action: "review_requested" });
      expect(await done(s.b, "csat_followup", { ticket_id: s.t.id, satisfaction_score: 4, threshold: 5 })).toEqual({ action: "escalated" });
      expect((await s.now()).status).toBe("escalated");
    });
  });

  describe("in time", () => {
    const at = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

    it("finds what is late and what nearly is, and tells the team once", async () => {
      const s = await shop();
      const late = await ticket(s.org, { created_at: at(-120), due_at: at(-60), resolution_due_at: at(600) });
      const near = await ticket(s.org, { created_at: at(-90), due_at: at(10), resolution_due_at: at(600) });
      await ticket(s.org, { created_at: at(-120), due_at: at(-60), status: "solved" });
      await ticket(s.org, { created_at: at(-90), due_at: at(10), first_reply_at: at(-20) });
      expect(await done(s.b, "check_sla")).toEqual({ success: true, breaches_found: 1, breaches: null });
      expect((await done(s.b, "check_sla", { include_details: true })).breaches).toMatchObject([{ ticket_id: late.id, type: "first_response" }]);
      expect(await done(s.b, "predict_sla_risk")).toMatchObject({ at_risk_count: 1, at_risk: [{ ticket_id: near.id, sla_type: "first_response", minutes_left: 10 }] });
      expect((await done(s.b, "predict_sla_risk", { threshold_pct: 0.1 })).at_risk_count).toBe(2);
      await triage.watch();
      await triage.watch();
      expect([await kit.told("ticket_sla_breach"), await kit.told("ticket_sla_at_risk")]).toEqual([1, 1]);
      expect(await h.db.support_tickets.findMany({ where: { sla_at_risk: true } })).toMatchObject([{ id: near.id }]);
      await h.db.support_tickets.update({ where: { id: near.id }, data: { first_reply_at: new Date() } });
      await triage.watch();
      expect(await h.db.support_tickets.count({ where: { sla_at_risk: true } })).toBe(0);
    });

    it("closes what was solved long enough ago, by the hours of the workspace", async () => {
      const s = await shop({ auto_close_resolved_hours: 5 });
      const [old, fresh, open] = [await ticket(s.org, { status: "ai_solved", solved_at: at(-301) }), await ticket(s.org, { status: "solved", solved_at: at(-299) }), await ticket(s.org)];
      await triage.closeSolved();
      const status = async (id: string) => (await h.db.support_tickets.findUniqueOrThrow({ where: { id } })).status;
      expect([await status(old.id), await status(fresh.id), await status(open.id)]).toEqual(["closed", "solved", "open"]);
      await h.db.support_tickets.update({ where: { id: fresh.id }, data: { solved_at: at(-400) } });
      await kit.off(s.org, "support");
      await triage.closeSolved();
      expect(await status(fresh.id)).toBe("solved");
    });

    it("scores how soon a ticket needs somebody", async () => {
      const s = await shop();
      const mona = await kit.customer(s.org);
      const t = await ticket(s.org, { contact_id: mona.id, sentiment: "angry", priority: "high", created_at: at(-120), due_at: at(-60) });
      await ticket(s.org, { contact_id: mona.id });
      expect(await done(s.b, "triage_score", { ticket_id: t.id })).toMatchObject({ triage_score: 71, band: "high", factors: { sentiment: 20, priority: 20, repeat_contact: 6, sla_risk: 25 } });
      expect(await done(s.b, "triage_score", { classification: { sentiment: "positive", priority: "low" } })).toMatchObject({ triage_score: 10, band: "low" });
    });
  });

  describe("help of the AI", () => {
    it("drafts a reply with the articles that fit, and keeps its note apart", async () => {
      const s = await shop();
      await h.db.support_articles.createMany({ data: [{ organization_id: s.org, title: "Delivery", body: "Two days.", published: true }, { organization_id: s.org, title: "Refunds", body: "Within 14 days.", published: true }, { organization_id: s.org, title: "Delivery secret", body: "x", published: false }] });
      const t = await ticket(s.org, { subject: "Delivery", status: "escalated" });
      await said(t.id, s.org, "When is the delivery?");
      const near = (x: string) => (x.toLowerCase().includes("delivery") ? [1, 0] : [0, 1]);
      const calls = thinks({ reply: "In two days.", agent_note: "Check the address" }, near);
      const delivery = await h.db.support_articles.findFirstOrThrow({ where: { title: "Delivery" } });
      expect(await done(s.b, "suggest_agent_reply", { ticket_id: t.id, tone: "friendly" })).toMatchObject({ suggested_reply: "In two days.", agent_note: "Check the address", kb_sources: [delivery.id], requires_approval: true, ai_failure: false });
      const [system, user] = asked(calls)[0].body.messages.map((m: { content: string }) => m.content);
      expect(system).toContain("Tone: friendly");
      expect(JSON.parse(user).articles).toEqual([{ title: "Delivery", body: "Two days." }]);
      // The articles are measured once.
      const again = thinks({ reply: "In two days." }, near);
      await done(s.b, "suggest_agent_reply", { ticket_id: t.id });
      expect(again.filter((c) => c.path.endsWith("/embeddings")).flatMap((c) => c.body.input)).toHaveLength(1);
      thinks(null);
      expect(await done(s.b, "suggest_agent_reply", { ticket_id: t.id })).toMatchObject({ suggested_reply: "", ai_failure: true, ai_error: expect.any(String) });
    });

    it("sums a ticket up for the next colleague", async () => {
      const s = await shop();
      const { user } = await h.signedIn("next@example.com", "USER", s.org);
      const t = await ticket(s.org, { sentiment: "negative" });
      await said(t.id, s.org, "It is broken");
      thinks({ reply: 0, summary: "A broken device", sentiment: "angry", attempted: ["restart"], suggested_action: "Replace it" });
      expect(await done(s.b, "summarize_for_handoff", { ticket_id: t.id, assignee_id: user.id })).toMatchObject({ summary: "A broken device", sentiment: "angry", attempted: ["restart"], suggested_action: "Replace it" });
      expect((await h.db.support_tickets.findUniqueOrThrow({ where: { id: t.id } })).assignee_id).toBe(user.id);
      expect(await h.db.notifications.findFirstOrThrow({ where: { type: "ticket_handoff" } })).toMatchObject({ user_id: user.id, content: expect.stringContaining("A broken device") });
      thinks(null);
      expect(await done(s.b, "summarize_for_handoff", { ticket_id: t.id })).toMatchObject({ summary: "Handoff requested.", sentiment: "negative", ai_failure: true });
    });

    it("asks one question back, as often as allowed", async () => {
      const s = await shop();
      const calls = thinks("Which order do you mean?");
      const unclear = { message_content: "it does not work", classification: { ai_confidence: 0.4 } };
      expect(await done(s.b, "auto_clarify", unclear)).toEqual({ action: "clarify_sent", question: "Which order do you mean?", attempts: 1 });
      expect(await done(s.b, "auto_clarify", { ...unclear, attempt: 1 })).toEqual({ action: "ticket", attempts: 1 });
      expect(await done(s.b, "auto_clarify", { message_content: "x", ai_confidence: 0.9 })).toEqual({ action: "ticket", attempts: 0 });
      expect(asked(calls)).toHaveLength(1);
      thinks(null);
      expect(await done(s.b, "auto_clarify", unclear)).toMatchObject({ action: "ticket", ai_failure: true });
    });

    it("gathers the questions nobody can answer, and drafts an article for the third", async () => {
      const s = await shop();
      const calls = thinks({ reply: 0, title: "Delivery abroad", draft: "We deliver to [countries]." }, (x) => (x.includes("abroad") ? [1, 0] : [0, 1]));
      const ask = (question: string) => done(s.b, "capture_knowledge_gap", { question });
      expect(await ask("Do you deliver abroad?")).toMatchObject({ cluster_size: 1, proposed_article: null, status: "pending_review" });
      expect(await ask("Gift wrapping?")).toMatchObject({ cluster_size: 1 });
      expect(await ask("Shipping abroad?")).toMatchObject({ cluster_size: 2, proposed_article: null });
      expect(asked(calls)).toHaveLength(0);
      expect(await ask("abroad?")).toMatchObject({ cluster_size: 3, proposed_article: { title: "Delivery abroad", draft: "We deliver to [countries]." } });
      await refused(s.b, "capture_knowledge_gap", { question: " " }, "empty_question");
    });

    it("compares only the open tickets of one customer", async () => {
      const s = await shop();
      const [mona, omar] = [await kit.customer(s.org, { name: "Mona", email: "m@example.com" }), await kit.customer(s.org, { name: "Omar", email: "o@example.com", phone: null })];
      const own = await ticket(s.org, { contact_id: mona.id });
      const others = await ticket(s.org, { contact_id: omar.id });
      for (const t of [own, others]) await said(t.id, s.org, "parcel is late");
      const find = (input: object) => done(s.b, "detect_duplicate", { message_content: "late parcel", ...input });
      expect(await find({})).toMatchObject({ duplicate: false, reason: "customer_id_required" });
      expect(await find({ ticket_id: own.id })).toEqual({ duplicate: true, ticket_id: own.id, confidence: 1, ambiguous: false });
      const calls = thinks({}, () => [1, 0]);
      expect(await find({ contact_id: mona.id })).toEqual({ duplicate: true, ticket_id: own.id, confidence: 1, ambiguous: false });
      await said((await ticket(s.org, { contact_id: mona.id })).id, s.org, "parcel is lost");
      expect(await find({ contact_id: mona.id })).toMatchObject({ duplicate: false, ticket_id: null, ambiguous: true });
      expect(calls.length).toBeGreaterThan(0);
      thinks();
      expect(await find({ contact_id: mona.id })).toMatchObject({ duplicate: false, reason: "embedding_unavailable" });
    });
  });

  it("gives the hub one answer for the customer, and counts it all", async () => {
    const s = await shop();
    await h.db.operations_hub_settings.create({ data: { organization_id: s.org, is_enabled: true } });
    const hub = h.app.get(HubAnalyzer);
    const calls = kit.says({ classification: "Broken", criticality_score: 0.1, confidence: 0.95, reply: "We look at it.", suggested_actions: [{ type: "route_to_support", parameters: { summary: "A broken lamp", sentiment: "frustrated", priority: "medium" } }] });
    const m = await s.wrote("The lamp I bought is broken");
    expect((await hub.run({ organizationId: s.org, conversationId: s.c.id, messageId: m.id, channel: "whatsapp", content: m.body })).actions).toMatchObject([{ type: "reply_message", status: "skipped" }, { status: "executed", detail: expect.stringMatching(/^routed to support: create_ticket — ticket #\d+ — reply sent$/) }]);
    const t = await only();
    expect(t).toMatchObject({ sentiment: "negative", summary: "A broken lamp", intent: "support_request" });
    expect(sent(calls)).toEqual([lineFor("opened", t.number, false)]);
    const more = await s.wrote("Can somebody look at it today?");
    await hub.run({ organizationId: s.org, conversationId: s.c.id, messageId: more.id, channel: "whatsapp", content: more.body });
    expect(sent(calls)[1]).toBe("We look at it.");
    await ticket(s.org, { status: "ai_solved", solved_at: new Date(), channel: "email", intent: "question" });

    const board = (await s.b.get("/api/support/dashboard").expect(200)).body;
    expect(board).toMatchObject({ stats: { open: 1, auto_resolved: 1, deflection_rate: 50, total: 2 }, funnel: { incoming: 2, auto: 1, human: 1, escalated: 0 }, by_channel: expect.arrayContaining([{ name: "whatsapp", value: 1 }, { name: "email", value: 1 }]) });
    expect(board.recent_tickets).toHaveLength(2);
    expect((await s.b.get(`/api/support/tickets/${t.id}`).expect(200)).body).toMatchObject({ session: { mode: "auto", auto_reply_count: 1 }, triage: { band: expect.any(String), factors: { sentiment: 15 } }, log: expect.arrayContaining([expect.objectContaining({ action: "ticket_created" })]) });
  });
});
