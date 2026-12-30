import { IntegrationsService } from "../src/integrations/integrations.service";
import { OmniService } from "../src/business/hub/omni.service";
import { InboundService } from "../src/messaging/inbound.service";
import { keepFile, keptFile } from "../src/messaging/files";
import type { Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const DAY = 86_400_000;
const template = (name: string, status = "APPROVED", body = "Hello {{1}}, order {{2}} is ready") => ({ id: name, name, status, language: "ar", category: "UTILITY", components: [{ type: "BODY", text: body }] });

describe("the inbox at work", () => {
  let h: Harness;
  let store: IntegrationsService;
  const env = environment();
  const { runner, says, told } = books(() => h);
  const { act, done, refused } = runner("operations-hub");

  beforeAll(async () => {
    h = await startApp();
    store = h.app.get(IntegrationsService);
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

  const card = (org: string, identifier: string, id = identifier, extra: object = {}) => store.create(org, identifier, { name: `Our ${identifier}`, username: id, provider_identifier: id, access_token: "token", ...extra } as never);
  const talk = (org: string, integration_id: string, channel: string, contact_id: string, extra: object = {}) =>
    h.db.conversations.create({ data: { organization_id: org, integration_id, channel, contact_id, contact_name: "Mona", last_message_at: new Date(), window_expires_at: new Date(Date.now() + DAY), ...extra } });
  const one = (id: string) => h.db.conversations.findUniqueOrThrow({ where: { id } });
  const list = async (b: Awaited<ReturnType<Harness["signedIn"]>>["b"], query = ""): Promise<Row[]> => (await b.get(`/api/inbox/conversations${query}`).expect(200)).body.conversations;

  describe("starting a conversation", () => {
    it("writes somebody down by hand, who cannot be written to", async () => {
      const { b } = await h.signedIn("user@example.com", "USER");
      await refused(b, "create_conversation", { contact_name: " " }, "VALIDATION");
      const made = await done(b, "create_conversation", { contact_name: "Walk-in Wael", channel: "whatsapp", content: "Asked about cups" });
      expect(made).toMatchObject({ contact: "Walk-in Wael", channel: "whatsapp", conversation_status: "open" });
      // A channel nobody knows becomes the website.
      expect(await done(b, "create_conversation", { contact_name: "Someone", channel: "fax" })).toMatchObject({ channel: "web" });
      expect((await list(b, "?search=wael"))[0]).toMatchObject({ contact_id: null, contact_name: "Walk-in Wael", last_message_preview: "Asked about cups" });
      const { accounts } = (await b.get("/api/inbox/accounts")).body;
      expect(accounts.map((a: Row) => [a.channel, a.name, a.total]).sort()).toEqual([["web", null, 1], ["whatsapp", null, 1]]);
      const calls = says();
      expect(await done(b, "send_message", { conversation_id: made.conversation_id, content: "Hi" })).toMatchObject({ delivery: "blocked:no_recipient", reason: "There is no address to reach the customer on." });
      expect(calls).toHaveLength(0);
      const stranger = await h.signedIn("other@example.com");
      await refused(stranger.b, "send_message", { conversation_id: made.conversation_id, content: "Hi" }, "NOT_FOUND");
      expect(await list(stranger.b)).toHaveLength(0);
    });

    it("sends a new email from the mailbox of the business, and the answer lands in the same conversation", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      await refused(b, "send_email", { to: "nobody", body: "x" }, "VALIDATION");
      await refused(b, "send_email", { to: "a@b.co", body: " " }, "VALIDATION");
      // Without any mailbox it is kept, with the reason.
      expect(await done(b, "send_email", { to: "Ali@Example.com", subject: "Offer", body: "Dear Ali" })).toMatchObject({ delivery: "blocked:not_connected" });
      const { id } = await card(org.id, "gmail", "owner@acme.io");
      const calls = fake(() => ({ id: "out1" }));
      const sent = await done(b, "send_email", { to: "ali@example.com", subject: "Offer", body: "Dear Ali" });
      expect(sent).toMatchObject({ delivery: "sent", direction: "outbound", content: "Dear Ali" });
      expect(Buffer.from(calls[0].body.raw, "base64url").toString()).toContain("Subject: Offer");
      // What began without a mailbox belongs to it now.
      expect(await h.db.conversations.count()).toBe(1);
      const inbound = h.app.get(InboundService);
      await inbound.receive(await h.db.integrations.findUniqueOrThrow({ where: { id } }), { contactId: "ali@example.com", id: "g1", content: { type: "text", body: "Yes please", attachments: null }, meta: { subject: "Re: Offer", thread_id: "t1", message_id: "<a1@x>" } });
      expect(await h.db.messages.count({ where: { conversation_id: sent.conversation_id } })).toBe(3);
      // A second new email is not an answer in the old thread.
      await done(b, "send_email", { to: "ali@example.com", subject: "Another matter", body: "Hello again" });
      expect(calls.at(-1)!.body).not.toHaveProperty("threadId");
      expect(Buffer.from(calls.at(-1)!.body.raw, "base64url").toString()).toContain("Subject: Another matter");
    });

    it("writes first on WhatsApp with a template, filled in", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      await refused(b, "send_whatsapp", { to: "12" }, "VALIDATION");
      await card(org.id, "whatsapp", "111", { additional_settings: { waba_id: "222" } });
      const calls = fake(({ path }) => (path.endsWith("/message_templates") ? { data: [template("ready")] } : { messages: [{ id: `wa${Math.random()}` }] }));
      const sent = await done(b, "send_whatsapp", { to: "+20 105 550 0099", contact_name: "Mona", template: "ready", language: "ar", values: ["Mona\nAdel", "7"] });
      expect(sent).toMatchObject({ delivery: "sent", content: "Hello Mona Adel, order 7 is ready" });
      expect(calls.at(-1)!.body).toMatchObject({ to: "201055500099", type: "template", template: { name: "ready", language: { code: "ar" }, components: [{ type: "body", parameters: [{ type: "text", text: "Mona Adel" }, { type: "text", text: "7" }] }] } });
      expect((await list(b))[0]).toMatchObject({ contact_name: "Mona", channel: "whatsapp", window_open: false });
      // Free text needs the customer to have written.
      expect(await done(b, "send_message", { conversation_id: sent.conversation_id, content: "Hi" })).toMatchObject({ delivery: "blocked:outside_24h_window" });
      expect(await done(b, "send_message", { conversation_id: sent.conversation_id, content: "Hi", template: "hello_world" })).toMatchObject({ delivery: "sent" });
      await h.db.conversations.updateMany({ data: { window_expires_at: new Date(Date.now() + DAY) } });
      expect(await done(b, "send_message", { conversation_id: sent.conversation_id, content: "Look", attachments: [{ url: "https://cdn/a.jpg", type: "image", filename: "a.jpg" }] })).toMatchObject({ delivery: "sent" });
      expect(calls.at(-1)!.body).toMatchObject({ type: "image", image: { link: "https://cdn/a.jpg", caption: "Look" } });
      expect(await h.db.conversations.count()).toBe(1);
      await refused(b, "send_message", { conversation_id: sent.conversation_id, content: " " }, "VALIDATION");
    });

    it("writes to a number or an account directly", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      await refused(b, "send_channel", { channel: "email", to: "a@b.co", body: "x" }, "VALIDATION");
      await refused(b, "send_channel", { channel: "sms", to: " ", body: "x" }, "VALIDATION");
      await refused(b, "send_channel", { channel: "sms", to: "+201055500099", body: "" }, "VALIDATION");
      expect(await done(b, "send_channel", { channel: "sms", to: "+201055500099", body: "Hi" })).toMatchObject({ delivery: "blocked:not_connected", reason: "This channel is not connected yet." });
      await card(org.id, "twilio_sms", "AC1", { additional_settings: { from: "+15550001" } });
      const calls = fake(() => ({ sid: "SM1" }));
      expect(await done(b, "send_channel", { channel: "sms", to: "+201055500099", body: "Hi" })).toMatchObject({ delivery: "sent" });
      expect(calls[0].body).toMatchObject({ To: "+201055500099", From: "+15550001", Body: "Hi" });
      expect(await h.db.conversations.count()).toBe(1);
    });
  });

  describe("templates and accounts", () => {
    it("lists what Meta approved, and says how much there is to fill in", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      expect(await done(b, "list_whatsapp_templates")).toEqual(expect.objectContaining({ templates: [], reason: "not_connected" }));
      await card(org.id, "whatsapp", "111", { additional_settings: { waba_id: "222" } });
      fake(() => ({ data: [template("ready"), template("waits", "PENDING")] }));
      const { templates } = await done(b, "list_whatsapp_templates");
      expect(templates).toEqual([{ name: "ready", language: "ar", category: "UTILITY", body: "Hello {{1}}, order {{2}} is ready", body_variables: 2, sendable: true }]);
    });

    it("finds the right business account when the signup named the one above it", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      const { id } = await card(org.id, "whatsapp", "111", { additional_settings: { waba_id: "PORTFOLIO", pin: "123456" } });
      fake(({ path }) => {
        if (path.endsWith("/debug_token")) return { data: { granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["PORTFOLIO", "REAL"] }] } };
        if (path.endsWith("/REAL/phone_numbers")) return { data: [{ id: "111" }] };
        if (path.endsWith("/REAL/message_templates")) return { data: [template("ready")] };
        return { status: 400, error: { message: "Unsupported get request" } };
      });
      expect((await done(b, "list_whatsapp_templates")).templates).toHaveLength(1);
      expect((await h.db.integrations.findUniqueOrThrow({ where: { id } })).additional_settings).toMatchObject({ waba_id: "REAL", pin: "123456" });
    });

    it("warns about accounts that look connected and are not", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      const [test, real, silent, dead] = [await card(org.id, "whatsapp", "111"), await card(org.id, "whatsapp", "112"), await card(org.id, "messenger", "page1"), await card(org.id, "messenger", "page2")];
      const clean = await card(org.id, "messenger", "page3");
      const down = await card(org.id, "messenger", "page4");
      const mail = await card(org.id, "gmail", "owner@acme.io", { refresh_token: "old", token_expiration: new Date(Date.now() - DAY) });
      const calls = fake(({ path }) => {
        if (path.endsWith("/111")) return { platform_type: "NOT_APPLICABLE" };
        if (path.endsWith("/112")) return { platform_type: "CLOUD_API" };
        if (path.endsWith("/page1/subscribed_apps")) return { data: [] };
        if (path.endsWith("/page3/subscribed_apps")) return { data: [{ id: "app" }] };
        if (path.endsWith("/page2")) return { status: 400, error: { code: 190, message: "expired" } };
        if (path.endsWith("/page4")) return { status: 500 };
        if (path.endsWith("/token")) return { status: 400, error: "invalid_grant" };
        return { id: "x" };
      });
      const { channels } = await done(b, "channel_readiness");
      const warning = (id: string) => channels.find((c: Row) => c.account_id === id).warning;
      expect([test, real, silent, dead, clean, down, mail].map((c) => warning(c.id))).toEqual(["test_number", null, "webhook_missing", "token_invalid", null, null, "token_expired"]);
      const asked = calls.length;
      await done(b, "channel_readiness");
      expect(calls).toHaveLength(asked);
    });
  });

  describe("a conversation", () => {
    async function chat(role = "USER") {
      const signed = await h.signedIn("user@example.com", role);
      const { id } = await card(signed.org.id, "messenger", "page1");
      const c = await talk(signed.org.id, id, "messenger", "cust");
      await h.db.messages.create({ data: { organization_id: signed.org.id, conversation_id: c.id, direction: "in", body: "How much is a cup?", status: "received" } });
      return { ...signed, c };
    }

    it("is closed, found by its state, and opened by an answer", async () => {
      const { b, c } = await chat();
      const input = { conversation_id: c.id };
      expect(await done(b, "close_conversation", input)).toMatchObject({ conversation_id: c.id, conversation_status: "resolved" });
      expect(await list(b, "?status=open")).toHaveLength(0);
      expect(await list(b, "?status=resolved")).toHaveLength(1);
      expect((await b.get(`/api/inbox/state?conversation_id=${c.id}`)).body.conversation_ai).toContain("resolved");
      await done(b, "reopen_conversation", input);
      expect((await one(c.id)).status).toBe("open");
      await done(b, "close_conversation", input);
      fake(() => ({ message_id: "m1" }));
      expect(await done(b, "send_message", { ...input, content: "Five pounds" })).toMatchObject({ delivery: "sent" });
      expect((await one(c.id)).status).toBe("open");
      await refused(b, "close_conversation", {}, "NOT_FOUND");
      await refused(b, "reopen_conversation", { conversation_id: "00000000-0000-0000-0000-000000000000" }, "NOT_FOUND");
    });

    it("has its own switch for the agent, and the workspace has one for all", async () => {
      const { b, org, c } = await chat("ADMIN");
      const input = { conversation_id: c.id };
      await h.db.conversations.update({ where: { id: c.id }, data: { ai_draft: "old draft" } });
      expect(await done(b, "toggle_conversation_ai", { ...input, ai_enabled: false })).toMatchObject({ ai_enabled: false });
      expect(await one(c.id)).toMatchObject({ ai_paused: true, ai_draft: null });
      await h.db.conversations.update({ where: { id: c.id }, data: { ai_handover: "asked for a person", ai_quiet_until: new Date(Date.now() + DAY) } });
      await done(b, "toggle_conversation_ai", { ...input, ai_enabled: true });
      expect(await one(c.id)).toMatchObject({ ai_paused: false, ai_handover: null, ai_quiet_until: null });

      expect(await done(b, "set_ai_autoreply", { enabled: true })).toMatchObject({ auto_reply_enabled: true, mode: "auto" });
      await b.put("/api/inbox/agent", { mode: "draft" }).expect(200);
      expect(await done(b, "set_ai_autoreply", { enabled: false })).toMatchObject({ auto_reply_enabled: false, mode: "off" });
      // It comes back the way it was set.
      expect(await done(b, "set_ai_autoreply", { enabled: true })).toMatchObject({ mode: "draft" });
      const member = await h.signedIn("member@example.com", "USER", org.id);
      await refused(member.b, "set_ai_autoreply", { enabled: false }, "permission_denied");
      expect(await h.db.operations_hub_settings.findFirstOrThrow()).toMatchObject({ is_enabled: true, auto_reply_enabled: false });
    });

    it("drafts an answer from what is known, without sending", async () => {
      const { b, org, c } = await chat();
      await h.db.support_articles.create({ data: { organization_id: org.id, title: "Prices", body: "A cup costs 5", published: true } });
      const calls = says("A cup is 5 pounds.");
      expect(await done(b, "draft_reply", { conversation_id: c.id })).toMatchObject({ draft: "A cup is 5 pounds.", ai_failure: false });
      expect(JSON.stringify(calls[0].body)).toContain("A cup costs 5");
      expect(await h.db.messages.count({ where: { direction: "out" } })).toBe(0);
      says(null);
      const failed = await done(b, "draft_reply", { conversation_id: c.id });
      expect(failed).toMatchObject({ draft: "", ai_failure: true });
      expect(failed.ai_error).toBeTruthy();
    });

    it("is given to somebody of the team, who is told", async () => {
      const { b, org, user, c } = await chat();
      const mate = await h.signedIn("mate@example.com", "USER", org.id);
      const stranger = await h.signedIn("other@example.com");
      const give = (user_id: string | null) => b.patch(`/api/inbox/conversations/${c.id}/assign`, { user_id });
      await give(stranger.user.id).expect(422);
      expect((await give(mate.user.id).expect(200)).body.conversation.assigned_to).toBe(mate.user.id);
      expect(await told("inbox_assigned")).toBe(1);
      expect(await list(mate.b, "?assignee=me")).toHaveLength(1);
      expect(await list(b, "?assignee=me")).toHaveLength(0);
      expect(await list(b, "?assignee=none")).toHaveLength(0);
      await give(user.id).expect(200);
      await give(null).expect(200);
      expect(await told("inbox_assigned")).toBe(1);
      expect(await list(b, "?assignee=none")).toHaveLength(1);
      await stranger.b.patch(`/api/inbox/conversations/${c.id}/assign`, { user_id: null }).expect(404);
    });

    it("shows who the customer is, and amounts to admins only", async () => {
      const { b, org, c } = await chat("ADMIN");
      const url = `/api/inbox/conversations/${c.id}/person`;
      const ticket = await h.db.support_tickets.create({ data: { organization_id: org.id, number: 1, subject: "Broken cup", conversation_id: c.id } });
      expect((await b.get(url).expect(200)).body).toMatchObject({ customer: null, tickets: [{ id: ticket.id }] });
      await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Mona Adel", conversation_id: c.id } });
      const known = (await b.get(url).expect(200)).body;
      expect(known).toMatchObject({ customer: { name: "Mona Adel" }, tickets: [{ id: ticket.id }] });
      expect(known.invoices).not.toBeNull();
      const member = await h.signedIn("member@example.com", "USER", org.id);
      expect((await member.b.get(url).expect(200)).body.invoices).toBeNull();
      const stranger = await h.signedIn("other@example.com");
      await stranger.b.get(url).expect(404);
    });

    it("is found by channel and by mood", async () => {
      const { b, c } = await chat();
      await h.db.conversations.update({ where: { id: c.id }, data: { insights: { sentiment: "negative" } } });
      expect(await list(b, "?sentiment=negative&channel=messenger")).toHaveLength(1);
      expect(await list(b, "?sentiment=positive")).toHaveLength(0);
      expect(await list(b, "?channel=sms")).toHaveLength(0);
    });
  });

  describe("emptying the inbox", () => {
    async function full() {
      const signed = await h.signedIn();
      const { id } = await card(signed.org.id, "telegram", "bot1");
      const file = await keepFile(Buffer.from("kept"));
      const c = await talk(signed.org.id, id, "telegram", "77");
      await h.db.messages.create({ data: { organization_id: signed.org.id, conversation_id: c.id, direction: "in", provider_message_id: "old", body: "hi", status: "received", attachments: [{ kind: "file", file }] } });
      await h.db.operations_intake.create({ data: { organization_id: signed.org.id, conversation_id: c.id } });
      const inbound = h.app.get(InboundService);
      const own = await h.db.integrations.findUniqueOrThrow({ where: { id } });
      const writes = (mid: string) => inbound.receive(own, { contactId: "77", name: "Mona", id: mid, content: { type: "text", body: "again", attachments: null } });
      return { ...signed, c, file, writes };
    }

    it("counts first, then needs the key it gave, once and from the same person", async () => {
      const { b, org } = await full();
      const other = await h.signedIn("other@example.com");
      await done(other.b, "create_conversation", { contact_name: "Not theirs", content: "x" });
      const first = await done(b, "reset_omni_conversations");
      expect(first).toMatchObject({ status: "confirmation_required", scope: { conversations: 1, messages: 1, intake: 1 }, mode: "soft" });
      expect(await h.db.conversations.count()).toBe(2);
      const input = { confirm: true, confirmation_token: first.confirmation_token };
      await refused(b, "reset_omni_conversations", { confirm: true }, "confirmation_invalid");
      await refused(b, "reset_omni_conversations", { confirm: true, confirmation_token: "guess" }, "confirmation_invalid");
      await refused(other.b, "reset_omni_conversations", input, "confirmation_invalid");
      const mate = await h.signedIn("mate@example.com", "ADMIN", org.id);
      await refused(mate.b, "reset_omni_conversations", input, "confirmation_invalid");
      const second = await done(b, "reset_omni_conversations");
      const again = { confirm: true, confirmation_token: second.confirmation_token };
      expect(await done(b, "reset_omni_conversations", again)).toMatchObject({ status: "reset_complete", deleted: { conversations: 1, messages: 1, intake: 1 } });
      await refused(b, "reset_omni_conversations", again, "confirmation_invalid");
      expect(await list(b)).toHaveLength(0);
      expect(await list(other.b)).toHaveLength(1);
      const member = await h.signedIn("member@example.com", "USER", org.id);
      expect((await act(member.b, "reset_omni_conversations")).status).toBe(403);
    });

    it("lets the customer start again, and never brings back what was cleared", async () => {
      const { b, c, writes } = await full();
      const { confirmation_token } = await done(b, "reset_omni_conversations");
      await done(b, "reset_omni_conversations", { confirm: true, confirmation_token });
      expect(await writes("old")).toBeNull();
      expect(await list(b)).toHaveLength(0);
      await writes("new");
      const [now] = await list(b);
      expect(now.id).not.toBe(c.id);
      expect(now).toMatchObject({ contact_id: "77", last_message_preview: "again" });
    });

    it("removes it for good after 30 days, with the files", async () => {
      const { b, file, writes } = await full();
      const { confirmation_token } = await done(b, "reset_omni_conversations");
      await done(b, "reset_omni_conversations", { confirm: true, confirmation_token });
      await writes("new");
      const omni = h.app.get(OmniService);
      const all = async () => [await h.db.conversations.count({ where: { deleted_at: undefined } }), await h.db.messages.count({ where: { deleted_at: undefined } }), await h.db.operations_intake.count({ where: { deleted_at: undefined } })];
      await omni.prune();
      expect(await all()).toEqual([2, 2, 1]);
      expect(await keptFile(file)).not.toBeNull();
      const old = new Date(Date.now() - 31 * DAY);
      for (const table of ["conversations", "messages", "operations_intake"]) await h.db.$executeRawUnsafe(`UPDATE ${table} SET deleted_at = $1 WHERE deleted_at IS NOT NULL`, old);
      await omni.prune();
      expect(await all()).toEqual([1, 1, 0]);
      expect(await keptFile(file)).toBeNull();
    });
  });
});
