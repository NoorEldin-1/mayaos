import type { Prisma } from "@prisma/client";
import { HubAnalyzer } from "../src/business/hub/analyze.service";
import { blockedBy } from "../src/business/hub/content-filter";
import { HubDecisions } from "../src/business/hub/decisions.service";
import type { Incoming } from "../src/business/hub/governance";
import { ActionRegistry } from "../src/business/actions/registry";
import { InboxAi } from "../src/messaging/inbox-ai.service";
import type { Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);

describe("the operations hub", () => {
  let h: Harness;
  let hub: HubAnalyzer;
  const env = environment();
  const kit = books(() => h);
  const { act, done, refused } = kit.runner("operations-hub");
  beforeAll(async () => {
    h = await startApp();
    hub = h.app.get(HubAnalyzer);
  });
  beforeEach(async () => {
    env.start();
    await h.reset();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    await h.app.close();
  });

  type Settings = Partial<Prisma.operations_hub_settingsUncheckedCreateInput>;
  /** A workspace with WhatsApp, a customer who wrote, and the hub at work. */
  async function shop(settings: Settings = {}, said = "When do you open?") {
    const signed = await h.signedIn();
    const org = signed.org.id;
    const card = await kit.connect(org, "whatsapp");
    await h.db.operations_hub_settings.create({ data: { organization_id: org, is_enabled: true, ...settings } });
    const c = await h.db.conversations.create({ data: { organization_id: org, integration_id: card.id, channel: "whatsapp", contact_id: "201055500011", contact_name: "Mona", last_message_at: new Date(), window_expires_at: new Date(Date.now() + 60 * MINUTE) } });
    let at = Date.now() - 5 * MINUTE;
    const wrote = (body: string | null, more: object = {}) => h.db.messages.create({ data: { organization_id: org, conversation_id: c.id, direction: "in", type: "text", body, status: "received", created_at: new Date((at += 1000)), ...more } });
    const first = await wrote(said);
    const incoming = (more: Partial<Incoming> = {}): Incoming => ({ organizationId: org, conversationId: c.id, messageId: first.id, channel: "whatsapp", content: said, ...more });
    const set = (data: Settings) => h.db.operations_hub_settings.update({ where: { organization_id: org }, data: data as Prisma.operations_hub_settingsUncheckedUpdateInput });
    return { ...signed, org, c, first, wrote, incoming, set };
  }
  /** What the AI says about the message. */
  const thinks = (more: object = {}) => kit.says({ classification: "Opening hours", criticality_score: 0.1, confidence: 0.95, reply: "We open at nine.", suggested_actions: [], ...more });
  type Calls = ReturnType<typeof fake>;
  const asked = (calls: Calls) => calls.filter((x) => x.path.includes("chat/completions"));
  const sent = (calls: Calls): string[] => calls.filter((x) => x.path.endsWith("/messages")).map((x) => x.body.text?.body);
  const logs = (where: Prisma.governance_logsWhereInput = {}) => h.db.governance_logs.findMany({ where, orderBy: { created_at: "asc" } });
  const intake = () => h.db.operations_intake.findFirstOrThrow({ orderBy: { created_at: "desc" } });
  const waiting = (org: string, data: Partial<Prisma.operations_intakeUncheckedCreateInput> = {}) => h.db.operations_intake.create({ data: { organization_id: org, intake_status: "pending_approval", ai_suggested_actions: [{ type: "create_task", parameters: { title: "Call back" } }], ...data } });

  describe("the gate", () => {
    /** Each reason stops the message before the AI is asked, and is written down. */
    async function stopped(incoming: Incoming, status: string, reason_code: string, action: string) {
      const calls = thinks();
      const result = await hub.run(incoming);
      expect(result).toMatchObject({ status, reason_code, reason_human: expect.stringMatching(/ \/ .*[\u0600-\u06ff]/) });
      expect(calls).toHaveLength(0);
      expect(await logs({ id: result.governance_log_id! })).toMatchObject([{ action, decision: "blocked", reason_code, correlation_id: result.correlation_id }]);
      return result;
    }

    it("stops a workspace without a subscription first, then one with the hub off", async () => {
      const s = await shop({ is_enabled: false });
      await h.db.organizations.update({ where: { id: s.org }, data: { suspended_at: new Date() } });
      await stopped(s.incoming(), "subscription_inactive", "SUBSCRIPTION_INACTIVE", "subscription_inactive");
      await h.db.organizations.update({ where: { id: s.org }, data: { suspended_at: null } });
      await stopped(s.incoming(), "hub_disabled", "HUB_DISABLED", "hub_disabled");
      await h.db.operations_hub_settings.deleteMany();
      await stopped(s.incoming(), "hub_disabled", "HUB_DISABLED", "hub_disabled");
    });

    it("answers only where it was switched on", async () => {
      const s = await shop();
      // Nothing chosen: the three of Meta, and not a mailbox.
      await stopped(s.incoming({ channel: "gmail" }), "channel_disabled", "CHANNEL_DISABLED", "channel_disabled");
      await s.set({ enabled_channels: ["email"] });
      await stopped(s.incoming(), "channel_disabled", "CHANNEL_DISABLED", "channel_disabled");
      await s.set({ enabled_channels: [] });
      await stopped(s.incoming(), "channel_disabled", "CHANNEL_DISABLED", "channel_disabled");
      // An address of Gmail is a mailbox under another name.
      await s.set({ enabled_channels: ["gmail"] });
      thinks();
      expect((await hub.run(s.incoming({ channel: "outlook" }))).status).toBe("auto_executed");
    });

    it("reads a message once, also when it is asked twice at the same moment", async () => {
      const s = await shop();
      await waiting(s.org, { message_id: s.first.id, deleted_at: new Date() });
      await stopped(s.incoming(), "duplicate_message", "DUPLICATE_MESSAGE", "dedup");
      const next = await s.wrote("Hello?");
      const calls = thinks();
      const both = await Promise.all([hub.run(s.incoming({ messageId: next.id })), hub.run(s.incoming({ messageId: next.id }))]);
      expect(both.map((r) => r.status).sort()).toEqual(["auto_executed", "duplicate_message"]);
      expect(sent(calls)).toHaveLength(1);
    });

    it("cools down after many answers, and after many turns", async () => {
      const s = await shop({ rate_limit_max_replies: 2, rate_limit_window_seconds: 60, anti_loop_max_intakes: 2 });
      const said = (created_at: Date) => h.db.messages.create({ data: { organization_id: s.org, conversation_id: s.c.id, direction: "out", by_ai: true, body: "x", created_at } });
      await said(ago(10_000));
      await said(ago(20_000));
      expect(await stopped(s.incoming(), "rate_limited", "RATE_LIMITED", "rate_limited")).toMatchObject({ retry_after_seconds: 60 });
      // Zero means no limit.
      await s.set({ rate_limit_max_replies: 0 });
      await waiting(s.org, { conversation_id: s.c.id });
      await waiting(s.org, { conversation_id: s.c.id });
      expect(await stopped(s.incoming(), "anti_loop", "ANTI_LOOP", "anti_loop")).toMatchObject({ retry_after_seconds: 600 });
      await h.db.operations_intake.updateMany({ data: { created_at: ago(11 * MINUTE) } });
      thinks();
      expect((await hub.run(s.incoming())).status).toBe("auto_executed");
    });
  });

  describe("what may happen by itself", () => {
    it("draws the line where the mode says", async () => {
      const s = await shop();
      const cases: [string, number, number, string | undefined][] = [
        ["balanced", 0.79, 0.7, undefined], ["balanced", 0.8, 0.99, "criticality"], ["balanced", 0.1, 0.69, "low_confidence"],
        ["lenient", 0.89, 0.5, undefined], ["lenient", 0.9, 0.99, "criticality"], ["lenient", 0.1, 0.49, "low_confidence"],
        ["strict", 0.49, 0.9, undefined], ["strict", 0.5, 0.99, "criticality"], ["strict", 0.1, 0.89, "low_confidence"],
      ];
      for (const [ops_mode, criticality_score, confidence, reason] of cases) {
        await s.set({ ops_mode, rate_limit_max_replies: 0 });
        thinks({ criticality_score, confidence });
        const r = await hub.run(s.incoming({ messageId: (await s.wrote("Hi")).id }));
        expect([ops_mode, criticality_score, confidence, r.pending_reason]).toEqual([ops_mode, criticality_score, confidence, reason]);
      }
      // The slider belongs to the balanced mode.
      await s.set({ ops_mode: "balanced", confidence_threshold: 0.3 });
      thinks({ confidence: 0.3 });
      expect((await hub.run(s.incoming({ messageId: (await s.wrote("Hi")).id }))).status).toBe("auto_executed");
      thinks();
      expect(await hub.run(s.incoming({ messageId: (await s.wrote("Hi")).id, manualOverride: true }))).toMatchObject({ status: "pending_approval", pending_reason: "manual_override" });
      thinks({ criticality_score: 1, confidence: 0 });
      expect((await hub.run(s.incoming({ messageId: (await s.wrote("Hi")).id, outbound: true }))).status).toBe("auto_executed");
    });

    it("answers, and writes down why it was allowed to", async () => {
      const s = await shop();
      await h.db.support_articles.create({ data: { organization_id: s.org, title: "Hours", body: "Open 9 to 5", published: true } });
      const calls = thinks();
      const r = await hub.run(s.incoming());
      expect(r).toMatchObject({ status: "auto_executed", auto_reply: "We open at nine.", actions: [{ type: "reply_message", status: "executed", detail: "reply sent" }] });
      expect(sent(calls)).toEqual(["We open at nine."]);
      expect(await intake()).toMatchObject({ id: r.intake_id, message_id: s.first.id, intake_status: "auto_executed", channel: "whatsapp", correlation_id: r.correlation_id });
      expect(await logs()).toMatchObject([{ action: "auto_executed", decision: "allowed", payload: { intake_id: r.intake_id, channel: "whatsapp" } }]);
      const prompt = JSON.stringify(asked(calls)[0].body);
      for (const part of ["Open 9 to 5", "Maya", "routine support", "0.2-0.4", "0.8-1.0", "NEVER invent or state a ticket number"]) expect(prompt).toContain(part);
    });

    it("tells the AI what was said before, and which files came", async () => {
      const s = await shop({}, "x".repeat(700));
      for (let i = 0; i < 5; i++) await s.wrote(`Line ${i}`);
      const last = await s.wrote(null, { type: "image", attachments: [{ kind: "image", name: "broken.jpg", url: "https://x.io/a.jpg" }] });
      const calls = thinks();
      await hub.run(s.incoming({ messageId: last.id }));
      const { messages } = JSON.parse(asked(calls)[0].body.messages.at(-1).content) as { messages: Row[] };
      expect(messages.map((m) => m.text)).toEqual(["Line 0", "Line 1", "Line 2", "Line 3", "Line 4", "[photo received: broken.jpg]"]);
    });

    it("holds a hot message for a person, and still answers the customer", async () => {
      const s = await shop();
      const manager = await h.signedIn("manager@example.com", "MANAGER", s.org);
      const calls = thinks({ classification: "Threatens to sue", criticality_score: 0.95, reply: "I am sorry. A colleague is looking at it.", suggested_actions: [{ type: "create_task", parameters: { title: "Call the lawyer" } }] });
      const r = await hub.run(s.incoming());
      expect(r).toMatchObject({ status: "pending_approval", pending_reason: "criticality", holding_reply_sent: true, criticality_score: 0.95 });
      expect(sent(calls)).toEqual(["I am sorry. A colleague is looking at it."]);
      expect(await h.db.work_tasks.findMany()).toMatchObject([{ title: "Approval needed: Threatens to sue", priority: "urgent", source: "ops_approval", intake_id: r.intake_id }]);
      expect(await h.db.notifications.count({ where: { type: "ops_approval_needed", user_id: manager.user.id } })).toBe(1);
      expect(await logs()).toMatchObject([{ action: "pending_approval", decision: "allowed" }]);

      // Approved: what was suggested happens, and the customer does not read the same answer again.
      const after = await done(manager.b, "decide", { intake_id: r.intake_id, decision: "approve", decision_token: "t1" });
      expect(after.actions).toMatchObject([{ type: "reply_message", status: "skipped" }, { type: "create_task", status: "executed" }]);
      expect(sent(calls)).toHaveLength(1);
      expect(await h.db.work_tasks.findFirst({ where: { source: "ops_approval" } })).toMatchObject({ status: "done" });
      expect(await h.db.work_tasks.count({ where: { title: "Call the lawyer", status: "todo" } })).toBe(1);
    });

    it("tells the owner on WhatsApp when we know their number", async () => {
      const s = await shop();
      await h.db.hr_employees.create({ data: { organization_id: s.org, name: "Owner", user_id: s.user.id, phone: "+20 100 777 8888" } });
      const calls = thinks({ criticality_score: 0.9, classification: "Refund" });
      await hub.run(s.incoming());
      expect(sent(calls)).toEqual(["We open at nine.", "A customer message needs your approval: Refund"]);
    });

    it("waits for a person when nothing may run by itself", async () => {
      const s = await shop({ auto_execute: false });
      const calls = thinks({ reply: "", suggested_actions: [{ type: "create_task", parameters: { title: "Look" } }] });
      expect(await hub.run(s.incoming())).toMatchObject({ status: "pending_approval", pending_reason: "manual_override", holding_reply_sent: true });
      expect(sent(calls)).toEqual(["Thanks for reaching out — a member of our team is looking at this and will get back to you shortly."]);
      expect(await h.db.work_tasks.count({ where: { title: "Look" } })).toBe(0);
    });

    it("sends nothing at all while the agent only prepares drafts, or is stopped here", async () => {
      const s = await shop({ auto_reply_enabled: false });
      let calls = thinks();
      const r = await hub.run(s.incoming());
      expect(r).toMatchObject({ status: "pending_approval", pending_reason: "ai_agent_off", holding_reply_sent: false });
      expect(sent(calls)).toEqual([]);
      const conversation = () => h.db.conversations.findUniqueOrThrow({ where: { id: s.c.id } });
      expect((await conversation()).ai_draft).toBe("We open at nine.");
      // A draft is seen in the inbox; nobody is called for it.
      expect(await h.db.work_tasks.count()).toBe(0);
      expect(await done(s.b, "decide", { intake_id: r.intake_id, decision: "approve", decision_token: "a" })).toMatchObject({ status: "executed", irreversible_actions: ["reply_message"] });
      expect(sent(calls)).toEqual(["We open at nine."]);
      expect((await conversation()).ai_draft).toBeNull();

      await s.set({ auto_reply_enabled: true });
      await h.db.conversations.update({ where: { id: s.c.id }, data: { ai_paused: true } });
      calls = thinks({ reply: "Second" });
      const paused = await hub.run(s.incoming({ messageId: (await s.wrote("Hi")).id }));
      expect(paused).toMatchObject({ pending_reason: "ai_agent_off" });
      expect(sent(calls)).toEqual([]);
      // The colleague answers by hand: the old draft can no longer be approved.
      await h.app.get(InboxAi).personReplied(s.c.id);
      expect(await h.db.operations_intake.findUniqueOrThrow({ where: { id: paused.intake_id } })).toMatchObject({ intake_status: "cancelled", decision_note: "A person answered." });
    });

    it("only says what would happen in a rehearsal", async () => {
      const s = await shop();
      const calls = thinks({ suggested_actions: [{ type: "notify", parameters: { message: "Hot" } }] });
      expect(await hub.run(s.incoming({ dryRun: true }))).toMatchObject({ status: "simulated", reason_code: "SIMULATED", auto_reply: "We open at nine.", suggested_actions: [{ type: "reply_message" }, { type: "notify" }] });
      expect(sent(calls)).toEqual([]);
      expect(await h.db.operations_intake.count()).toBe(0);
      expect(await kit.told("ops_alert")).toBe(0);
      expect(await logs()).toMatchObject([{ action: "simulated", reason_code: "SIMULATED", decision: "allowed" }]);
      expect((await h.db.conversations.findUniqueOrThrow({ where: { id: s.c.id } })).contact_tag).toBeNull();
    });
  });

  describe("when the AI fails", () => {
    it("tells the customer once, in their language, and keeps the reason", async () => {
      const s = await shop({}, "امتى بتفتحوا؟");
      const calls = kit.says(null);
      const r = await hub.run(s.incoming());
      expect(r).toMatchObject({ status: "ai_failure", fallback_reply_sent: true, error_class: "network" });
      expect(sent(calls)).toEqual(["شكراً لرسالتك — لقد وصلتنا وسيرد عليك أحد أعضاء فريقنا قريباً."]);
      expect(await intake()).toMatchObject({ intake_status: "error", pending_reason: r.ai_error });
      expect(await logs()).toMatchObject([{ action: "ai_failure", decision: "blocked", reason_code: "AI_FAILURE" }]);
      expect(await hub.run(s.incoming({ messageId: (await s.wrote("ألو")).id }))).toMatchObject({ status: "ai_failure", fallback_reply_sent: false });
      expect(sent(calls)).toHaveLength(1);
    });

    it("does not take an answer in another form for a yes", async () => {
      const s = await shop();
      kit.says("I cannot do that");
      expect(await hub.run(s.incoming())).toMatchObject({ status: "ai_failure", error_class: "parse_error", ai_error: "empty_response" });
      kit.says({});
      expect(await hub.run(s.incoming({ messageId: (await s.wrote("Hi")).id }))).toMatchObject({ status: "handed_over", handover: "The customer needs a person." });
    });

    it("spends nothing past the plan, and says how much was used", async () => {
      const s = await shop();
      await h.db.users.updateMany({ data: { isSuperAdmin: false } });
      await h.db.organizations.update({ where: { id: s.org }, data: { ai_cap: 1 } });
      await h.db.ai_usage.create({ data: { organization_id: s.org, feature: "inbox", model: "gpt-4o-mini", cost: 1.5 } });
      const calls = thinks();
      expect(await hub.run(s.incoming())).toMatchObject({ status: "limit_reached", reason_code: "PLAN_LIMIT", ai_error: "plan_allowance_reached", limit_context: { used: 1.5, cap: 1, window: "monthly" } });
      expect(calls).toHaveLength(0);
      expect((await h.db.messages.findUniqueOrThrow({ where: { id: s.first.id } })).meta).toMatchObject({ ai_status: "deferred_quota", deferred_reason: "plan_allowance_reached" });
      expect(await logs()).toMatchObject([{ action: "plan_limit", reason_code: "PLAN_LIMIT" }]);
    });

    it("throws its answer away when the customer wrote meanwhile", async () => {
      const s = await shop();
      const calls = thinks();
      expect((await hub.run(s.incoming(), async () => false)).status).toBe("superseded");
      expect(sent(calls)).toEqual([]);
      expect(await h.db.operations_intake.count()).toBe(0);
      const newer = await s.wrote("One more thing");
      await h.app.get(InboxAi).answer(s.c.id, s.first.id);
      expect(asked(calls)).toHaveLength(1);
      expect((await logs()).map((l) => l.reason_code)).toEqual(["DEBOUNCED_SUPERSEDED", "DEBOUNCED_SUPERSEDED"]);
      await h.app.get(InboxAi).answer(s.c.id, newer.id);
      expect(sent(calls)).toEqual(["We open at nine."]);
    });
  });

  describe("the last look before the customer", () => {
    const plain = { blocked_reply_patterns: null, max_reply_chars: 4000 };
    it("knows cards, keys, numbers of people and the workspace's own words", () => {
      const cases: [string, string | null][] = [
        ["Your card 4111 1111 1111 1111 was charged", "credit_card"], ["كارتك ٤١١١١١١١١١١١١١١١", "credit_card"], ["Order 4111111111111112", null], ["SSN 123-45-6789", "ssn"], ["Use sk-abcdefghijklmnop1234", "credential"], ["AKIAABCDEFGHIJKLMNOP", "credential"],
        ["-----BEGIN RSA PRIVATE KEY-----", "credential"], ["ghp_abcdefghij0123456789", "credential"], ["xoxb-1234567890-ab", "credential"], ["We open at nine, call 01000000000.", null], ["", null],
      ];
      for (const [text, found] of cases) expect([text, blockedBy(text, plain)]).toEqual([text, found]);
      expect(blockedBy("Our COMPETITOR is bad", { ...plain, blocked_reply_patterns: [" competitor ", ""] })).toBe("blocked_pattern");
      expect(blockedBy("1234567", { ...plain, max_reply_chars: 6 })).toBe("too_long");
    });

    it("keeps such an answer back and calls a person", async () => {
      const s = await shop();
      const calls = thinks({ reply: "Pay with 4111 1111 1111 1111" });
      await h.app.get(InboxAi).answer(s.c.id, s.first.id);
      expect(sent(calls)).toEqual([]);
      expect((await intake()).executed_actions).toMatchObject([{ status: "failed", detail: "reply blocked: content_filter:credit_card", last_error_class: "permanent" }]);
      expect(await logs({ reason_code: "CONTENT_BLOCKED" })).toHaveLength(1);
      expect((await h.db.conversations.findUniqueOrThrow({ where: { id: s.c.id } })).ai_handover).toContain("could not be delivered");
    });
  });

  describe("the actions", () => {
    it("joins the tasks of one conversation and only raises their priority", async () => {
      const s = await shop();
      const task = async (parameters: object) => {
        thinks({ suggested_actions: [{ type: "create_task", parameters }] });
        await hub.run(s.incoming({ messageId: (await s.wrote("Hi")).id }));
      };
      await task({ title: "Call back", priority: "high" });
      await task({ title: "Bring samples", description: "Blue ones", priority: "low" });
      expect(await h.db.work_tasks.findMany()).toMatchObject([{ title: "Call back", priority: "high", notes: "• Bring samples — Blue ones", source: "analyze_message" }]);
      await h.db.work_tasks.updateMany({ data: { status: "done" } });
      await task({ title: "New", priority: "medium" });
      expect(await h.db.work_tasks.findFirst({ where: { title: "New" } })).toMatchObject({ priority: "normal" });
    });

    it("makes one lead for a conversation", async () => {
      const s = await shop({}, "How much is the big one?");
      const lead = async (notes: string) => {
        thinks({ suggested_actions: [{ type: "create_lead", parameters: { name: "Mona", company: "Nile", notes } }] });
        await hub.run(s.incoming({ messageId: (await s.wrote("Price?")).id }));
      };
      await lead("Wants the big one");
      await lead("Wants two");
      const leads = await h.db.crm_contacts.findMany({ where: { lead_status: { not: null } } });
      expect(leads).toMatchObject([{ company: "Nile", conversation_id: s.c.id }]);
      expect((await h.db.crm_activities.findMany({ where: { contact_id: leads[0].id }, orderBy: { created_at: "asc" } })).map((a) => a.content)).toEqual([expect.stringContaining("created from intake"), "New request in the same conversation: Wants two"]);
      await kit.off(s.org, "sales");
      await lead("Three");
      expect((await intake()).executed_actions).toMatchObject([{ status: "executed" }, { type: "create_lead", status: "failed", last_error_class: "permanent" }]);
    });

    it("opens a ticket and gives the customer its real number", async () => {
      const s = await shop({}, "الجهاز اتكسر");
      const broken = { reply: "نأسف لذلك.", suggested_actions: [{ type: "route_to_support", parameters: { summary: "الجهاز وصل مكسورًا", category: "Delivery", priority: "critical" } }] };
      const calls = thinks(broken);
      expect((await hub.run(s.incoming())).actions).toMatchObject([{ type: "reply_message", status: "skipped" }, { type: "route_to_support", status: "executed" }]);
      const ticket = await h.db.support_tickets.findFirstOrThrow();
      expect(ticket).toMatchObject({ subject: "الجهاز وصل مكسورًا", summary: "الجهاز وصل مكسورًا", priority: "urgent", status: "escalated", category: "Delivery", conversation_id: s.c.id, channel: "whatsapp", contact_phone: "201055500011" });
      expect(sent(calls)).toEqual([`شكراً لتواصلك 🙏 فتحنا لك تذكرة دعم رقم #${ticket.number}، وفريقنا هيرد عليك في أقرب وقت.`]);
      thinks(broken);
      await hub.run(s.incoming({ messageId: (await s.wrote("لسه مستني")).id }));
      expect(await h.db.support_tickets.count()).toBe(1);
      expect(await h.db.support_messages.count({ where: { ticket_id: ticket.id, body: "لسه مستني" } })).toBe(1);
      await kit.off(s.org, "support");
      thinks(broken);
      await hub.run(s.incoming({ messageId: (await s.wrote("ألو")).id }));
      expect((await intake()).executed_actions).toMatchObject([{ status: "skipped" }, { status: "failed", detail: "engine not enabled for action [route_to_support]" }]);
    });

    it("tells the managers, and says plainly what it cannot do", async () => {
      const s = await shop();
      thinks({ suggested_actions: [{ type: "notify", message: "Big order", reason: "500 pieces" }, { type: "launch_rocket", parameters: {} }, "nonsense", { no: "type" }] });
      expect((await hub.run(s.incoming())).actions).toMatchObject([{ type: "reply_message", status: "executed" }, { type: "notify", status: "executed" }, { type: "launch_rocket", status: "failed", detail: "engine not enabled for action [launch_rocket]", last_error_class: "permanent" }]);
      expect(await h.db.notifications.findFirstOrThrow({ where: { type: "ops_alert" } })).toMatchObject({ content: "Big order: 500 pieces", url: "/inbox" });
    });
  });

  describe("who is writing", () => {
    it("trusts what we know over what the AI thinks, and writes it once", async () => {
      const s = await shop();
      const tagOf = async () => {
        thinks({ tag: "new_lead" });
        await h.db.conversations.updateMany({ data: { contact_tag: null } });
        await hub.run(s.incoming({ messageId: (await s.wrote("Hi")).id }));
        const { contact_tag, tag_source } = await h.db.conversations.findUniqueOrThrow({ where: { id: s.c.id } });
        return [contact_tag, tag_source];
      };
      expect(await tagOf()).toEqual(["new_lead", "ai"]);
      await kit.customer(s.org, { phone: "+201055500011", lifecycle: "customer" });
      expect(await tagOf()).toEqual(["existing_customer", "rule"]);
      const staff = await h.db.hr_employees.create({ data: { organization_id: s.org, name: "Mona", phone: "+20 105 550 0011" } });
      expect(await tagOf()).toEqual(["employee", "rule"]);
      await h.db.hr_employees.update({ where: { id: staff.id }, data: { user_id: s.user.id } });
      expect(await tagOf()).toEqual(["owner", "rule"]);
      thinks({ tag: "robot" });
      await hub.run(s.incoming({ messageId: (await s.wrote("Hi")).id }));
      expect((await h.db.conversations.findUniqueOrThrow({ where: { id: s.c.id } })).contact_tag).toBe("owner");
    });

    it("classifies one contact, and all that have no tag", async () => {
      const s = await shop();
      kit.says({ tag: "existing_customer", confidence: 0.8, reasoning: "Asks about their order" });
      expect(await done(s.b, "classify_contact", { contact_name: "Mona", content: "My order?" })).toMatchObject({ tag: "existing_customer", confidence: 0.8, ai_failure: false });
      expect(await done(s.b, "backfill_tags", {})).toEqual({ status: "completed", scanned: 1, tagged: 1, quota_reached: false });
      expect(await done(s.b, "backfill_tags", { limit: 500 })).toMatchObject({ scanned: 0 });
      await h.db.conversations.updateMany({ data: { contact_tag: null } });
      kit.says(null);
      expect(await done(s.b, "classify_contact", {})).toMatchObject({ tag: "new_lead", confidence: 0, ai_failure: true });
      expect(await done(s.b, "backfill_tags", {})).toMatchObject({ scanned: 1, tagged: 0 });
      await h.db.organizations.update({ where: { id: s.org }, data: { ai_enabled: false } });
      expect(await done(s.b, "backfill_tags", {})).toMatchObject({ scanned: 0, tagged: 0, quota_reached: true });
      const member = await h.signedIn("member@example.com", "USER", s.org);
      await refused(member.b, "backfill_tags", {}, "permission_denied");
    });
  });

  describe("a part of a conversation", () => {
    const suggested_actions = [{ type: "create_task", parameters: { title: "Follow up" } }, { type: "create_lead", parameters: { name: "Mona" } }, { type: "reply_message", parameters: { content: "Hi" } }, { type: "order_confirm" }];

    it("leads to work for the team, never to a message", async () => {
      const s = await shop();
      const calls = kit.says({ tag: "new_lead", suggested_actions });
      expect(await done(s.b, "analyze_chunk", { conversation_id: s.c.id, chunk_key: "k1", last_user_input: "Price?", channel: "whatsapp" })).toMatchObject({ status: "auto_executed", tag: "new_lead", actions: [{ type: "create_task", status: "executed" }, { type: "create_lead", status: "executed" }] });
      expect(sent(calls)).toEqual([]);
      expect(await done(s.b, "analyze_chunk", { conversation_id: s.c.id, chunk_key: "k1" })).toMatchObject({ status: "duplicate_chunk" });
      expect(asked(calls)).toHaveLength(1);
      // A customer we have needs no lead, and the owner needs nothing.
      kit.says({ tag: "existing_customer", suggested_actions });
      expect((await done(s.b, "analyze_chunk", { chunk_key: "k2" })).actions.map((a: Row) => a.type)).toEqual(["create_task"]);
      kit.says({ tag: "owner", suggested_actions });
      expect((await done(s.b, "analyze_chunk", { chunk_key: "k3" })).actions).toEqual([]);
      await s.set({ routing_config: { chunk_routing: { owner: { task_enabled: true } } } });
      expect((await done(s.b, "analyze_chunk", { chunk_key: "k4" })).actions.map((a: Row) => a.type)).toEqual(["create_task"]);
      // A conversation of somebody else is not pointed at.
      expect(await done(s.b, "analyze_chunk", { conversation_id: "not-ours", chunk_key: "k5" })).toMatchObject({ status: "auto_executed" });
      expect(await h.db.operations_intake.findFirstOrThrow({ where: { chunk_key: "k5" } })).toMatchObject({ conversation_id: null, source_type: "chunk" });
      kit.says(null);
      expect(await done(s.b, "analyze_chunk", { chunk_key: "k6" })).toMatchObject({ status: "ai_failure" });
      await s.set({ is_enabled: false });
      expect(await done(s.b, "analyze_chunk", { chunk_key: "k7" })).toMatchObject({ status: "blocked", reason_code: "HUB_DISABLED" });
      const member = await h.signedIn("member@example.com", "USER", s.org);
      await refused(member.b, "analyze_chunk", {}, "permission_denied");
    });
  });

  describe("decisions", () => {
    it("approves once for one key, and tells a second person that it is done", async () => {
      const s = await shop();
      const { id } = await waiting(s.org);
      const first = await done(s.b, "decide", { intake_id: id, decision: "approve", decision_token: "a", note: "Fine" });
      expect(first).toMatchObject({ status: "executed", intake_id: id, irreversible_actions: ["create_task"], revertible_actions: [], actions: [{ status: "executed" }] });
      expect(await done(s.b, "decide", { intake_id: id, decision: "approve", decision_token: "a" })).toEqual(first);
      const again = await act(s.b, "decide", { intake_id: id, decision: "reject", decision_token: "b" });
      expect([again.status, again.body.reason_code]).toEqual([409, "already_decided"]);
      expect(await h.db.work_tasks.count({ where: { title: "Call back" } })).toBe(1);
      expect(await h.db.operations_intake.findUniqueOrThrow({ where: { id } })).toMatchObject({ intake_status: "executed", decided_by: s.user.id, decision_note: "Fine" });
      expect(await logs({ action: "manager_decision" })).toMatchObject([{ payload: { decision: "approve", decided_by: s.user.id } }]);
    });

    it("lets one of two people win who press at the same moment", async () => {
      const s = await shop();
      const other = await h.signedIn("manager@example.com", "MANAGER", s.org);
      const calls = thinks();
      const { id } = await waiting(s.org, { conversation_id: s.c.id, channel: "whatsapp", ai_suggested_actions: [{ type: "reply_message", parameters: { content: "Yes" } }] });
      const both = await Promise.all([act(s.b, "decide", { intake_id: id, decision: "approve", decision_token: "a" }), act(other.b, "decide", { intake_id: id, decision: "approve", decision_token: "b" })]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(sent(calls)).toEqual(["Yes"]);
      // The same press sent twice is one decision.
      const next = await waiting(s.org);
      const twice = await Promise.all([1, 2].map(() => act(s.b, "decide", { intake_id: next.id, decision: "approve", decision_token: "same" })));
      expect(twice.map((r) => r.status)).toEqual([200, 200]);
      expect(await h.db.work_tasks.count({ where: { title: "Call back" } })).toBe(1);
    });

    it("rejects without doing anything", async () => {
      const s = await shop();
      const { id } = await waiting(s.org);
      expect(await done(s.b, "decide", { intake_id: id, decision: "reject", decision_token: "a" })).toMatchObject({ status: "cancelled" });
      expect(await h.db.work_tasks.count()).toBe(0);
    });

    it("refuses what is not a decision", async () => {
      const s = await shop();
      const { id } = await waiting(s.org);
      await refused(s.b, "decide", { intake_id: id, decision: "maybe", decision_token: "a" }, "INVALID_DECISION");
      await refused(s.b, "decide", { intake_id: id, decision: "approve" }, "missing_decision_token");
      await refused(s.b, "decide", { intake_id: "none", decision: "approve", decision_token: "a" }, "NOT_FOUND");
      const stranger = await h.signedIn("stranger@example.com");
      await refused(stranger.b, "decide", { intake_id: id, decision: "approve", decision_token: "a" }, "NOT_FOUND");
      const member = await h.signedIn("member@example.com", "USER", s.org);
      await refused(member.b, "decide", { intake_id: id, decision: "approve", decision_token: "a" }, "permission_denied");
      await refused(member.b, "revert_decision", { intake_id: id }, "permission_denied");
      await h.db.operations_intake.update({ where: { id }, data: { created_at: ago(4321 * MINUTE) } });
      const late = await act(s.b, "decide", { intake_id: id, decision: "approve", decision_token: "a" });
      expect([late.status, late.body.reason_code]).toEqual([400, "intake_expired"]);
      expect((await h.db.operations_intake.findUniqueOrThrow({ where: { id } })).intake_status).toBe("expired");
      // Messages come in through the queue, not through the door.
      await refused(s.b, "analyze_message", { content: "Hi" }, "UNKNOWN_ACTION");
      expect(await h.app.get(ActionRegistry).run({ organizationId: s.org, me: null, via: "job" }, "OperationsHub", "analyze_message", { message_id: "x", channel: "fax" })).toMatchObject({ reason_code: "CHANNEL_DISABLED" });
    });

    it("can be taken back for one minute, as far as that is possible", async () => {
      const s = await shop();
      const actions = [{ type: "notify", status: "executed" }, { type: "create_task", status: "pending" }];
      const { id } = await waiting(s.org, { intake_status: "executed", executed_actions: actions, undo_window_expires_at: new Date(Date.now() + 60_000) });
      expect(await done(s.b, "revert_decision", { intake_id: id, note: "Mistake" })).toMatchObject({ status: "reverted", reverted_actions: ["create_task"], irreversible_actions: ["notify"] });
      expect(await h.db.operations_intake.findUniqueOrThrow({ where: { id } })).toMatchObject({ intake_status: "cancelled", undo_window_expires_at: null, decision_note: "Mistake", executed_actions: [{ status: "executed" }, { status: "reverted" }] });
      await refused(s.b, "revert_decision", { intake_id: id }, "undo_window_expired");

      const next = await waiting(s.org);
      await done(s.b, "decide", { intake_id: next.id, decision: "approve", decision_token: "a" });
      const { undo_window_expires_at: until } = await h.db.operations_intake.findUniqueOrThrow({ where: { id: next.id } });
      expect(until!.getTime() - Date.now()).toBeGreaterThan(30_000);
      expect(until!.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
      await h.db.operations_intake.update({ where: { id: next.id }, data: { undo_window_expires_at: ago(1000) } });
      await refused(s.b, "revert_decision", { intake_id: next.id }, "undo_window_expired");
    });

    it("tries again what failed, three times, and not what was done", async () => {
      const s = await shop();
      const member = await h.signedIn("member@example.com", "USER", s.org);
      const calls = thinks();
      const failed = { type: "reply_message", parameters: { content: "Yes" }, status: "failed", last_error_class: "transient" };
      const task = { type: "create_task", parameters: { title: "Done" }, status: "executed" };
      const { id } = await waiting(s.org, { intake_status: "executed", conversation_id: s.c.id, channel: "whatsapp", executed_actions: [task, failed, { type: "fly", parameters: {}, status: "failed", last_error_class: "permanent" }, { ...task, status: "pending" }] });
      expect(await done(member.b, "retry_action", { intake_id: id })).toMatchObject({ retried: [{ index: 1, status: "executed", retry_attempt: 1 }], skipped: [{ index: 2, reason: "permanent_error_requires_force" }], retry_count: 1, retry_max: 3 });
      expect(sent(calls)).toEqual(["Yes"]);
      expect(await done(member.b, "retry_action", { intake_id: id, action_indices: [0] })).toMatchObject({ retried: [], skipped: [{ index: 0, reason: "already_executed" }] });
      expect(await done(member.b, "retry_action", { intake_id: id, include_pending: true })).toMatchObject({ retried: [{ index: 3, status: "executed" }], retry_count: 3 });
      await refused(member.b, "retry_action", { intake_id: id }, "retry_budget_exceeded");
      await refused(member.b, "retry_action", { intake_id: id, force: true }, "permission_denied");
      expect(await done(s.b, "retry_action", { intake_id: id, force: true })).toMatchObject({ retried: [{ index: 2, status: "failed" }], retry_count: 4 });
      const gone = await waiting(s.org, { intake_status: "expired" });
      expect((await act(s.b, "retry_action", { intake_id: gone.id })).status).toBe(400);
    });

    it("lets old requests go, with one line for all of them", async () => {
      const s = await shop({ pending_expiry_minutes: 60 });
      const old = [await waiting(s.org, { created_at: ago(61 * MINUTE) }), await waiting(s.org, { created_at: ago(70 * MINUTE) })];
      const young = await waiting(s.org, { created_at: ago(59 * MINUTE) });
      await h.db.work_tasks.create({ data: { organization_id: s.org, title: "Approval needed", source: "ops_approval", intake_id: old[0].id } });
      await h.app.get(HubDecisions).expire();
      await h.app.get(HubDecisions).expire();
      expect((await h.db.operations_intake.findMany({ where: { intake_status: "pending_approval" } })).map((i) => i.id)).toEqual([young.id]);
      expect(await logs()).toMatchObject([{ reason_code: "INTAKE_EXPIRED", payload: { expired: 2, pending_expiry_minutes: 60 } }]);
      expect((await h.db.work_tasks.findFirstOrThrow()).status).toBe("done");
    });
  });

  describe("settings", () => {
    const save = (settings: object, more: object = {}) => ({ settings, ...more });

    it("saves what changed and says so in the log", async () => {
      const { b, org } = await h.signedIn();
      expect(await done(b, "save_settings", save({ is_enabled: true, ops_mode: "strict", confidence_threshold: 0.7, enabled_channels: ["gmail", "outlook", "whatsapp"] }))).toMatchObject({ status: "saved", changed_keys: ["is_enabled", "ops_mode", "enabled_channels"], audit_log_id: expect.any(String) });
      expect(await h.db.operations_hub_settings.findUniqueOrThrow({ where: { organization_id: org.id } })).toMatchObject({ is_enabled: true, ops_mode: "strict", enabled_channels: ["email", "whatsapp"], anti_loop_max_intakes: 60 });
      expect(await done(b, "save_settings", save({ ops_mode: "strict" }))).toEqual({ status: "saved", changed_keys: [] });
      expect(await logs()).toMatchObject([{ action: "save_settings", decision: "allowed", payload: { changed_keys: ["is_enabled", "ops_mode", "enabled_channels"] } }]);
      expect((await b.get("/api/inbox/agent").expect(200)).body).toMatchObject({ mode: "auto", channels: ["email", "whatsapp"] });
    });

    it("refuses a wrong value and saves none of the others", async () => {
      const { b, org } = await h.signedIn();
      expect(await refused(b, "save_settings", save({ auto_execute: false, hacker: 1 }), "unknown_setting_key")).toMatchObject({ field: "hacker" });
      const wrong: [string, unknown][] = [
        ["confidence_threshold", 1.1], ["confidence_threshold", "high"], ["reply_debounce_seconds", 31], ["anti_loop_window_seconds", 59], ["anti_loop_max_intakes", 0], ["pending_expiry_minutes", 43_201], ["pending_expiry_minutes", 90.5], ["ops_mode", "wild"],
        ["omni_support_mode", "robot"], ["is_enabled", "yes"], ["auto_execute", null], ["enabled_channels", "whatsapp"], ["blocked_reply_patterns", [1]], ["routing_config", "x"],
      ];
      for (const [field, value] of wrong) expect(await refused(b, "save_settings", save({ auto_execute: false, [field]: value }), "invalid_setting_range")).toMatchObject({ field });
      expect(await h.db.operations_hub_settings.count({ where: { organization_id: org.id } })).toBe(0);
      expect(await done(b, "save_settings", save({ anti_loop_max_intakes: 60, omni_support_mode: "ai_first", blocked_reply_patterns: ["competitor"] }))).toMatchObject({ changed_keys: ["omni_support_mode", "blocked_reply_patterns"] });
      expect(await done(b, "save_settings", save({ omni_support_mode: null, blocked_reply_patterns: null }))).toMatchObject({ changed_keys: ["omni_support_mode", "blocked_reply_patterns"] });
    });

    it("asks twice before everything is switched off, and only listens to an admin", async () => {
      const s = await shop();
      await refused(s.b, "save_settings", save({ is_enabled: false }), "disable_confirmation_required");
      await refused(s.b, "save_settings", save({ is_enabled: false }, { i_understand_inbound_will_queue: "yes" }), "disable_confirmation_required");
      expect(await done(s.b, "save_settings", save({ is_enabled: false }, { i_understand_inbound_will_queue: true }))).toMatchObject({ changed_keys: ["is_enabled"] });
      const manager = await h.signedIn("manager@example.com", "MANAGER", s.org);
      await refused(manager.b, "save_settings", save({ ops_mode: "lenient" }), "permission_denied");
    });
  });

  describe("numbers", () => {
    it("counts what is open now and at a moment before", async () => {
      const s = await shop();
      await waiting(s.org, { criticality_score: 0.9, channel: "billing" });
      await waiting(s.org, { intake_status: "error", created_at: ago(2 * 24 * 60 * MINUTE) });
      await h.db.work_tasks.create({ data: { organization_id: s.org, title: "Late", due_at: ago(MINUTE), assignee_id: s.user.id } });
      await h.db.support_tickets.create({ data: { organization_id: s.org, number: 1, subject: "Broken", due_at: ago(MINUTE) } });
      const now = await done(s.b, "get_dashboard");
      expect(now.counters).toEqual({ intake_pending: 2, intake_pending_approval: 1, intake_failed: 1, tasks_open: 1, tasks_overdue: 1, tickets_open: 1, tickets_breaching_sla: 1 });
      expect(now).toMatchObject({ top_pending_approvals: [{ criticality_score: 0.9, channel: "billing" }], top_overdue_tasks: [{ title: "Late", assignee: "User" }], top_sla_breaches: [{ ticket_number: 1 }] });
      expect((await done(s.b, "get_dashboard", { as_of: ago(24 * 60 * MINUTE).toISOString() })).counters).toMatchObject({ intake_pending: 1, intake_pending_approval: 0, intake_failed: 1, tasks_open: 0 });
      expect(await refused(s.b, "get_dashboard", { as_of: ago(31 * 24 * 60 * MINUTE).toISOString() }, "as_of_too_old")).toMatchObject({ max_days: 30 });
      await refused(s.b, "get_dashboard", { as_of: "yesterday-ish" }, "as_of_too_old");
    });

    it("draws the days, hours and weeks", async () => {
      const s = await shop();
      await waiting(s.org);
      await h.db.work_tasks.create({ data: { organization_id: s.org, title: "x", status: "done", completed_at: new Date() } });
      await h.db.governance_logs.create({ data: { organization_id: s.org, action: "hub_disabled", decision: "blocked", reason_code: "HUB_DISABLED" } });
      await h.db.governance_logs.create({ data: { organization_id: s.org, action: "auto_executed", decision: "allowed" } });
      const standard = await done(s.b, "get_analytics");
      expect(standard).toMatchObject({ window: "14d", bucket: "day" });
      expect(Object.keys(standard.series)).toEqual(["intake", "hr_tasks_opened", "hr_tasks_closed"]);
      expect(standard.series.intake).toHaveLength(14);
      for (const points of Object.values(standard.series) as Row[][]) expect(points.at(-1)).toEqual({ t: new Date().toISOString().slice(0, 10), count: 1 });
      const hours = await done(s.b, "get_analytics", { window: "24h", bucket: "hour", series: ["governance_blocks", "tickets", "ai_replies"] });
      expect(Object.keys(hours.series)).toEqual(["governance_blocks", "tickets_opened", "tickets_resolved", "ai_replies"]);
      expect(hours.series.governance_blocks).toHaveLength(25);
      expect(hours.series.governance_blocks.at(-1).count).toBe(1);
      const weeks = await done(s.b, "get_analytics", { window: "30d", bucket: "week" });
      expect(new Date(weeks.series.intake[0].t).getUTCDay()).toBe(1);
      await refused(s.b, "get_analytics", { bucket: "minute" }, "unknown_bucket");
      await refused(s.b, "get_analytics", { window: "30d", bucket: "hour" }, "bucket_too_fine");
      await refused(s.b, "get_analytics", { series: ["intake", "secrets"] }, "unknown_series");
    });

    it("gives the screen what waits, what was decided and what failed", async () => {
      const s = await shop();
      await waiting(s.org, { conversation_id: s.c.id, message_id: s.first.id, criticality_score: 0.9, pending_reason: "criticality" });
      const other = await waiting(s.org, { subject: "Invoice #4 is late", link: "/finance", ai_suggested_actions: [{ type: "launch", parameters: {} }] });
      await done(s.b, "decide", { intake_id: other.id, decision: "approve", decision_token: "a" });
      const { body } = await s.b.get("/api/operations/hub").expect(200);
      expect(body).toMatchObject({
        approvals: [{ title: "Call back", customer: "Mona", said: "When do you open?", reason: "criticality", criticality: 0.9, actions: [{ type: "create_task", text: "Call back" }] }],
        failed: [{ id: other.id, results: [{ type: "launch", status: "failed", permanent: true }] }], stats: { in_queue: 1, approved: 1, rejected: 0, approval_rate: 100 },
        decisions: [{ decision: "approve", by: "User", title: "Invoice #4 is late", undo_until: expect.any(String) }], settings: { ops_mode: "balanced", enabled_channels: ["whatsapp", "messenger", "instagram"] },
      });
      const member = await h.signedIn("member@example.com", "USER", s.org);
      expect((await member.b.get("/api/operations/hub").expect(200)).body.settings).toEqual({ is_enabled: true, auto_reply_enabled: true, ops_mode: "balanced" });
      const stranger = await h.signedIn("stranger@example.com");
      expect((await stranger.b.get("/api/operations/hub").expect(200)).body).toMatchObject({ approvals: [], failed: [], decisions: [], stats: { in_queue: 0, approval_rate: 0 } });
    });
  });
});
