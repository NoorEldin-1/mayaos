import { createHmac } from "crypto";
import request from "supertest";
import { Cache } from "../src/common/redis";
import { InboundService } from "../src/messaging/inbound.service";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { fake, Harness, startApp } from "./harness";

const SECRET = "meta-secret";
const DAY = 86_400_000;

describe("inbox", () => {
  let h: Harness;
  let store: IntegrationsService;

  beforeAll(async () => {
    Object.assign(process.env, {
      FACEBOOK_APP_ID: "fb", FACEBOOK_APP_SECRET: SECRET, META_WEBHOOK_VERIFY_TOKEN: "verify-me",
      INSTAGRAM_DM_CONFIG_ID: "dm-config", WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID: "wa-config",
    });
    h = await startApp();
    store = h.app.get(IntegrationsService);
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    for (const name of ["INSTAGRAM_DM_CONFIG_ID", "WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID", "META_WEBHOOK_VERIFY_TOKEN"]) delete process.env[name];
    await h.app.close();
  });

  const webhook = (payload: object, secret = SECRET) => {
    const raw = JSON.stringify(payload);
    return request(h.app.getHttpServer())
      .post("/webhooks/meta")
      .set("Content-Type", "application/json")
      .set("X-Hub-Signature-256", `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`)
      .send(raw);
  };
  const fromCustomer = (mid: string, text: string, object = "page", account = "page1") => ({
    object, entry: [{ id: account, messaging: [{ sender: { id: "cust" }, recipient: { id: account }, timestamp: Date.now(), message: { mid, text } }] }],
  });
  /** The row as stored, with its token still encrypted. */
  const stored = (id: string) => h.db.integrations.findUniqueOrThrow({ where: { id } });
  const messenger = (organizationId: string) => store.create(organizationId, "messenger", { name: "Shop", username: "page1", provider_identifier: "page1", access_token: "page-token" });

  it("answers Meta's verification and refuses unsigned calls", async () => {
    const server = h.app.getHttpServer();
    const ok = await request(server).get("/webhooks/meta?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42").expect(200);
    expect(ok.text).toBe("42");
    await request(server).get("/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42").expect(403);
    await webhook(fromCustomer("m1", "hi"), "other-secret").expect(403);
  });

  it("receives a Messenger message once, shows it and answers it", async () => {
    const { b, org } = await h.signedIn();
    await messenger(org.id);
    const calls = fake(({ path }) => {
      if (path.endsWith("/cust")) return { name: "Mona", profile_pic: "https://cdn/x.jpg" };
      if (path.endsWith("/page1/messages")) return { message_id: "out-1" };
    });
    await webhook(fromCustomer("m1", " hello ")).expect(200);
    await webhook(fromCustomer("m1", " hello ")).expect(200);

    expect((await b.get("/api/inbox/accounts").expect(200)).body.accounts).toMatchObject([{ channel: "messenger", total: 1, unread: 1 }]);
    const [conversation] = (await b.get("/api/inbox/conversations?search=MONA").expect(200)).body.conversations;
    expect(conversation).toMatchObject({ contact_name: "Mona", account_name: "Shop", unread_count: 1, window_open: true });
    expect((await b.get("/api/inbox/conversations?labels[]=vip")).body.conversations).toHaveLength(0);

    const thread = (await b.get(`/api/inbox/conversations/${conversation.id}/messages`).expect(200)).body;
    expect(thread.messages).toMatchObject([{ direction: "in", body: " hello ", status: "received" }]);
    const state = (await b.get(`/api/inbox/state?conversation_id=${conversation.id}`).expect(200)).body;
    expect(state).toMatchObject({ total: 1, unread: 0, conversation_last_message_id: thread.messages[0].id });

    await b.post(`/api/inbox/conversations/${conversation.id}/messages`, {}).expect(422);
    await b.post(`/api/inbox/conversations/${conversation.id}/messages`, { body: "Welcome", attachments: [{ url: "https://x/a.jpg", kind: "image" }] }).expect(201);
    const out = calls.filter((c) => c.path.endsWith("/page1/messages"));
    expect(out.map((c) => Object.keys(c.body.message)[0])).toEqual(["attachment", "text"]);
    expect(out[1].body).toMatchObject({ recipient: { id: "cust" }, messaging_type: "RESPONSE", access_token: "page-token" });

    await webhook({ object: "page", entry: [{ id: "page1", messaging: [{ delivery: { mids: ["out-1"] } }] }] }).expect(200);
    expect((await b.get(`/api/inbox/conversations/${conversation.id}/messages`)).body.messages[1].status).toBe("delivered");

    await b.patch(`/api/inbox/conversations/${conversation.id}/labels`, { labels: ["vip"] }).expect(200);
    await b.patch(`/api/inbox/conversations/${conversation.id}/labels`, { labels: ["nope"] }).expect(422);
    expect((await b.get("/api/inbox/conversations?labels[]=vip&labels[]=spam")).body.conversations).toHaveLength(1);

    const stranger = await h.signedIn("other@example.com");
    await stranger.b.get(`/api/inbox/conversations/${conversation.id}/messages`).expect(404);
    expect((await stranger.b.post("/api/inbox/compose", { conversation_ids: [conversation.id], body: "x" }).expect(200)).body.results[0].status).toBe("failed");
  });

  it("fetches messages whose webhook never came, once and only since the connection", async () => {
    const { b, org } = await h.signedIn();
    const card = await stored((await messenger(org.id)).id);
    const at = (ms: number) => new Date(Date.now() + ms).toISOString().replace(/\.\d+Z$/, "+0000");
    const customer = { id: "cust", name: "Mona" };
    const calls = fake(({ path }) => {
      if (path.endsWith("/cust")) return { name: "Mona" };
      if (path.endsWith("/page1/conversations")) return { data: [{ messages: { data: [
        { id: "late-m3", created_time: at(3000), from: customer, message: "", attachments: { data: [{ mime_type: "image/jpeg", image_data: { url: "https://cdn/a.jpg" } }] } },
        { id: "late-ours", created_time: at(2500), from: { id: "page1" }, message: "reply" },
        { id: "late-m2", created_time: at(2000), from: customer, message: "two" },
        { id: "late-m1", created_time: at(1000), from: customer, message: "one" },
        { id: "late-m0", created_time: at(-DAY), from: customer, message: "before connecting" },
      ] } }] };
    });
    await webhook(fromCustomer("late-m1", "one")).expect(200);
    const inbound = h.app.get(InboundService);
    await inbound.pull([card]);
    await inbound.pull([card]);
    expect(calls.filter((c) => c.path.endsWith("/page1/conversations"))).toHaveLength(1);

    const [conversation] = (await b.get("/api/inbox/conversations").expect(200)).body.conversations;
    expect(conversation).toMatchObject({ contact_name: "Mona", unread_count: 3, last_message_preview: "Image", window_open: true });
    const { messages } = (await b.get(`/api/inbox/conversations/${conversation.id}/messages`).expect(200)).body;
    expect(messages.map((m: { body: string | null }) => m.body)).toEqual(["one", "two", null]);
    // The time shown is when the customer wrote, not when it was fetched.
    expect(new Date(messages[1].created_at).getTime()).toBeGreaterThan(new Date(messages[0].created_at).getTime());
    expect(new Date(messages[2].created_at).getMilliseconds()).toBe(0);
    expect(messages[2]).toMatchObject({ type: "image", attachments: [{ url: "https://cdn/a.jpg", kind: "image" }] });
  });

  it("pauses the fetching when the network refuses", async () => {
    const { org } = await h.signedIn();
    const card = await stored((await messenger(org.id)).id);
    const calls = fake(() => ({ status: 400, error: { message: "Session expired" } }));
    await h.app.get(InboundService).pull([card]);
    expect(calls).toHaveLength(1);
    expect(await h.app.get(Cache).redis.ttl(`maya:inbox-pull:${card.id}`)).toBeGreaterThan(200);
  });

  it("stores a refused reply with the reason", async () => {
    const { b, org } = await h.signedIn();
    const card = await messenger(org.id);
    const conversation = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel: "messenger", contact_id: "cust" } });
    const calls = fake(() => ({ status: 400, error: { code: 10, message: "Outside the allowed window" } }));
    // Nobody wrote in the last 24 hours: the network is not even asked.
    const late = await b.post(`/api/inbox/conversations/${conversation.id}/messages`, { body: "late" }).expect(502);
    expect(late.body.message).toMatchObject({ status: "failed", error_code: "outside_24h_window", error: "The 24-hour reply window is closed. The customer has to write first." });
    expect(calls).toHaveLength(0);
    await h.db.conversations.update({ where: { id: conversation.id }, data: { window_expires_at: new Date(Date.now() + 60_000) } });
    const res = await b.post(`/api/inbox/conversations/${conversation.id}/messages`, { body: "late" }).expect(502);
    expect(res.body.message).toMatchObject({ status: "failed", error_code: "send_error", error: "It was sent outside the allowed time. The customer has to write first." });
    expect(await h.db.send_log.findMany({ orderBy: { created_at: "asc" }, select: { status: true, reason: true, error_code: true, message_id: true } })).toEqual([
      { status: "blocked", reason: "outside_24h_window", error_code: null, message_id: late.body.message.id }, { status: "failed", reason: "send_error", error_code: "10", message_id: res.body.message.id },
    ]);
    expect((await h.db.conversations.findUniqueOrThrow({ where: { id: conversation.id } })).last_message_preview).toBeNull();
  });

  it("connects WhatsApp from the signup popup and serves its files safely", async () => {
    const { b, org } = await h.signedIn();
    expect((await b.get("/api/integrations/whatsapp/signup-config").expect(200)).body).toMatchObject({ app_id: "fb", config_id: "wa-config" });
    const calls = fake(({ path }) => {
      if (path.endsWith("/oauth/access_token")) return { access_token: "wa-token" };
      if (path.endsWith("/111")) return { id: "111", display_phone_number: "+20 1", verified_name: "Maya" };
      if (path.endsWith("/file9")) return { url: "https://lookaside/file9", mime_type: "text/html" };
      if (path.endsWith("/message_templates")) return { id: "t1" };
      return {};
    });
    const card = (await b.post("/api/integrations/whatsapp/finalize", { code: "c", waba_id: "222", phone_number_id: "111" }).expect(201)).body;
    expect(card).toMatchObject({ identifier: "whatsapp", name: "Maya", provider_identifier: "111" });
    expect(JSON.stringify(card)).not.toContain("wa-token");
    expect(calls.some((c) => c.path.endsWith("/222/subscribed_apps"))).toBe(true);

    const at = Math.floor(Date.now() / 1000);
    await webhook({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: {
        metadata: { phone_number_id: "111" }, contacts: [{ wa_id: "2010", profile: { name: "Ali" } }],
        messages: [{ id: "w1", from: "2010", timestamp: String(at), type: "document", document: { id: "file9", filename: "a.html", mime_type: "text/html" } }],
      } }] }],
    }).expect(200);
    const [conversation] = (await b.get("/api/inbox/conversations")).body.conversations;
    expect(conversation).toMatchObject({ contact_name: "Ali", last_message_preview: "a.html", last_inbound_at: new Date(at * 1000).toISOString() });
    const [message] = (await b.get(`/api/inbox/conversations/${conversation.id}/messages`)).body.messages;
    const file = await b.get(new URL(message.attachments[0].url).pathname).expect(200);
    expect(file.headers["content-disposition"]).toBe("attachment");

    await b.post("/api/inbox/whatsapp/templates", { name: "Bad Name", language: "ar", category: "UTILITY", body: "x" }).expect(422);
    await b.post("/api/inbox/whatsapp/templates", { name: "order", language: "ar", category: "UTILITY", body: "Hi {{1}}, {{2}}" }).expect(201);
    expect(calls.at(-1)!.body.components[0].example).toEqual({ body_text: [["Sample 1", "Sample 2"]] });
    await h.db.integrations.findFirstOrThrow({ where: { organization_id: org.id, identifier: "whatsapp" } });
  });

  it("routes Instagram messages by the account's other id and keeps a shared Page subscribed", async () => {
    const { b, org } = await h.signedIn();
    await messenger(org.id);
    const calls = fake(({ path }) => {
      if (path.endsWith("/oauth/access_token")) return { access_token: "user-token", expires_in: 5_000_000 };
      if (path.endsWith("/me/accounts")) return { data: [{ id: "page1", name: "Shop", access_token: "page-token", instagram_business_account: { id: "ig1", username: "shop" } }] };
      if (path.endsWith("/ig1/conversations")) return { data: [{ participants: { data: [{ id: "ig-alt", username: "shop" }, { id: "cust", username: "mona" }] } }] };
      if (path.endsWith("/cust")) return { username: "mona" };
      return {};
    });
    const start = await b.get("/integrations/connect/instagram_dm").expect(302);
    const state = new URL(start.headers.location).searchParams.get("state");
    await b.get(`/integrations/callback/instagram_dm?code=abc&state=${state}`).expect(302);
    expect((await b.get("/api/page-props")).body.flash.success).toContain("Instagram DM connected for shop");
    expect(calls.some((c) => c.path.endsWith("/page1/subscribed_apps"))).toBe(true);

    await webhook(fromCustomer("ig-m1", "hey", "instagram", "ig-alt")).expect(200);
    expect((await b.get("/api/inbox/conversations")).body.conversations).toMatchObject([{ channel: "instagram", contact_name: "mona" }]);

    const card = await h.db.integrations.findFirstOrThrow({ where: { identifier: "instagram_dm" } });
    calls.length = 0;
    await b.del(`/api/integrations/${card.id}`).expect(200);
    expect(calls.some((c) => c.path.endsWith("/subscribed_apps"))).toBe(false);
    expect((await b.get("/api/inbox/conversations")).body.conversations).toHaveLength(0);
  });

  it("deletes a person's connections when Meta asks", async () => {
    const { org } = await h.signedIn();
    await store.create(org.id, "facebook", { name: "P", provider_identifier: "u1", access_token: "t" });
    const payload = Buffer.from(JSON.stringify({ user_id: "u1" })).toString("base64url");
    const sign = (secret: string) => `${createHmac("sha256", secret).update(payload).digest("base64url")}.${payload}`;
    const ask = (signed: string) => request(h.app.getHttpServer()).post("/data-deletion/facebook/callback").type("form").send({ signed_request: signed });
    fake(() => ({}));
    await ask(sign("wrong")).expect(400);
    const { confirmation_code } = (await ask(sign(SECRET)).expect(200)).body;
    expect((await request(h.app.getHttpServer()).get(`/api/data-deletion/status/${confirmation_code}`).expect(200)).body).toMatchObject({ found: true, deleted: 1 });
    expect(await h.db.integrations.findFirstOrThrow({ where: { deleted_at: undefined } })).toMatchObject({ access_token: null, additional_settings: {} });
  });

  it("moves receipts forward only and refreshes expired photos", async () => {
    const { org } = await h.signedIn();
    const card = await messenger(org.id);
    const old = `https://cdn/x.jpg?oe=${Math.floor((Date.now() - DAY) / 1000).toString(16)}`;
    const conversation = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel: "messenger", contact_id: "cust", contact_name: "Mona", contact_avatar: old } });
    await h.db.messages.create({ data: { conversation_id: conversation.id, organization_id: org.id, direction: "out", provider_message_id: "o1", status: "read" } });
    fake(({ path }) => (path.endsWith("/cust") ? { name: "Mona", profile_pic: "https://cdn/new.jpg" } : undefined));
    const inbound = h.app.get(InboundService);
    await inbound.process({ object: "page", entry: [{ id: "page1", messaging: [{ delivery: { mids: ["o1"] } }] }] });
    await inbound.process(fromCustomer("m9", "again"));
    expect((await h.db.messages.findFirstOrThrow({ where: { provider_message_id: "o1" } })).status).toBe("read");
    expect((await h.db.conversations.findUniqueOrThrow({ where: { id: conversation.id } })).contact_avatar).toBe("https://cdn/new.jpg");
  });
});
