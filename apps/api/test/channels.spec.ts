import { createHmac } from "crypto";
import request from "supertest";
import type { integrations } from "@prisma/client";
import { hmac } from "../src/common/crypto";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { appUrl } from "../src/mail/mail.service";
import { keptFile } from "../src/messaging/files";
import { InboxRepair } from "../src/messaging/identity.service";
import { InboundService } from "../src/messaging/inbound.service";
import { gmailMail, outlookMail, person, plainText, postedMail } from "../src/messaging/mail-parser";
import { Mailboxes } from "../src/messaging/mailbox.service";
import { PublishQueue } from "../src/posts/publish.queue";
import { environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const SECRETS = { FACEBOOK_APP_SECRET: "meta-secret", X_CONSUMER_SECRET: "x-secret", TIKTOK_WEBHOOK_SECRET: "tt-secret", GOOGLE_PUBSUB_TOKEN: "push-secret", SENDGRID_INBOUND_SECRET: "mail-secret" };
const HOUR = 3_600_000;
const b64 = (text: string) => Buffer.from(text).toString("base64url");

describe("messages from every channel", () => {
  let h: Harness;
  let store: IntegrationsService;
  const env = environment();
  const before = Object.fromEntries(Object.keys(SECRETS).map((k) => [k, process.env[k]]));

  beforeAll(async () => {
    h = await startApp();
    store = h.app.get(IntegrationsService);
  });
  beforeEach(async () => {
    env.start();
    Object.assign(process.env, SECRETS);
    await h.reset();
    await h.app.get(PublishQueue).queue.obliterate({ force: true });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    await h.app.close();
  });

  const card = (org: string, identifier: string, id: string, extra: object = {}): Promise<integrations> =>
    store.create(org, identifier, { name: identifier, username: id, provider_identifier: id, access_token: "token", ...extra } as never) as unknown as Promise<integrations>;
  const stored = (id: string) => h.db.integrations.findUniqueOrThrow({ where: { id } });
  const server = () => request(h.app.getHttpServer());
  const post = (path: string, body: string, headers: Record<string, string> = {}, type = "application/json") => server().post(`/webhooks/${path}`).set("Content-Type", type).set(headers).send(body);
  const meta = (payload: object) => {
    const raw = JSON.stringify(payload);
    return post("meta", raw, { "X-Hub-Signature-256": `sha256=${createHmac("sha256", SECRETS.FACEBOOK_APP_SECRET).update(raw).digest("hex")}` }).expect(200);
  };
  const conversations = () => h.db.conversations.findMany({ where: { merged_into_id: null }, orderBy: { created_at: "asc" } });
  const messages = () => h.db.messages.findMany({ orderBy: { created_at: "asc" } });
  const news = async (type: string) => (await h.db.notifications.findMany({ where: { type } })).map((n) => JSON.stringify(n));
  const waiting = async (name: string) => (await h.app.get(PublishQueue).queue.getJobs(["waiting", "delayed", "paused", "prioritized"])).filter((j) => j.name === name);

  describe("signatures", () => {
    it("takes a Telegram message with files once, and refuses a wrong or missing secret", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await card(org.id, "telegram", "bot1");
      const update = JSON.stringify({ message: { message_id: 5, date: Math.floor(Date.now() / 1000), chat: { id: 77 }, from: { id: 77, first_name: "Mona", last_name: "Adel" }, caption: " a photo ", photo: [{ file_id: "small" }, { file_id: "large" }] } });
      const secret = { "X-Telegram-Bot-Api-Secret-Token": hmac(`inbound:${id}`) };
      await post(`telegram/${id}`, update).expect(401);
      await post(`telegram/${id}`, update, { "X-Telegram-Bot-Api-Secret-Token": "wrong" }).expect(401);
      expect(await messages()).toHaveLength(0);
      await post(`telegram/${id}`, update, secret).expect(200);
      await post(`telegram/${id}`, update, secret).expect(200);
      const [message, ...more] = await messages();
      expect(more).toHaveLength(0);
      expect(message).toMatchObject({ body: " a photo ", type: "image", provider_message_id: "77:5", attachments: [{ kind: "image", id: "large" }] });
      const [c] = (await b.get("/api/inbox/conversations").expect(200)).body.conversations;
      expect(c).toMatchObject({ channel: "telegram", contact_name: "Mona Adel", windowed: false, window_open: true, status: "open" });
      // Another bot, a bot that writes, and a broken body.
      await post(`telegram/${id}`, JSON.stringify({ message: { message_id: 6, from: { id: 78, is_bot: true }, text: "x" } }), secret).expect(200);
      await post(`telegram/${id}`, "{", secret).expect(400);
      expect(await messages()).toHaveLength(1);
    });

    it("takes an SMS that Twilio signed, with its pictures", async () => {
      const { org } = await h.signedIn();
      const { id } = await card(org.id, "twilio_sms", "AC1", { access_token: "twilio-token", additional_settings: { from: "+15550001" } });
      const params: Record<string, string> = { From: "+201055500099", Body: "Hi & bye", MessageSid: "SM1", NumMedia: "1", MediaUrl0: "https://api.twilio.com/m1", MediaContentType0: "image/jpeg" };
      const sign = (secret: string) => createHmac("sha1", secret).update(appUrl(`/webhooks/sms/${id}`) + Object.keys(params).sort().map((k) => k + params[k]).join("")).digest("base64");
      const send = (signature: string) => post(`sms/${id}`, new URLSearchParams(params).toString(), { "X-Twilio-Signature": signature }, "application/x-www-form-urlencoded");
      await send(sign("other")).expect(401);
      const res = await send(sign("twilio-token")).expect(200);
      expect(res.text).toBe("<Response/>");
      expect(res.headers["content-type"]).toContain("text/xml");
      expect(await messages()).toMatchObject([{ body: "Hi & bye", provider_message_id: "SM1", attachments: [{ kind: "image", url: "https://api.twilio.com/m1" }] }]);
      expect(await conversations()).toMatchObject([{ channel: "sms", contact_id: "201055500099" }]);
      // An address of a card that does not exist answers nobody.
      await post("sms/nothing", "From=1", { "X-Twilio-Signature": "x" }, "application/x-www-form-urlencoded").expect(401);
    });

    it("proves itself to X, takes its messages and skips our own", async () => {
      const { org } = await h.signedIn();
      await card(org.id, "x_dm", "900");
      const proof = createHmac("sha256", "x-secret").update("abc").digest("base64");
      expect((await server().get("/webhooks/x?crc_token=abc").expect(200)).body).toEqual({ response_token: `sha256=${proof}` });
      await server().get("/webhooks/x").expect(403);
      await server().get(`/webhooks/x?crc_token=${encodeURIComponent('{"for_user_id":"900"}')}`).expect(403);
      const event = (id: string, from: string, text: string) => ({ id, created_timestamp: String(Date.now()), message_create: { sender_id: from, message_data: { text } } });
      const raw = JSON.stringify({ for_user_id: "900", users: { "55": { name: "Sara" } }, direct_message_events: [event("d1", "55", "hello"), event("d2", "900", "our own")] });
      await post("x", raw, { "X-Twitter-Webhooks-Signature": "sha256=wrong" }).expect(401);
      await post("x", raw, { "X-Twitter-Webhooks-Signature": `sha256=${createHmac("sha256", "x-secret").update(raw).digest("base64")}` }).expect(200);
      expect(await messages()).toMatchObject([{ body: "hello", provider_message_id: "d1" }]);
      expect(await conversations()).toMatchObject([{ channel: "x", contact_name: "Sara" }]);
      delete process.env.X_CONSUMER_SECRET;
      await server().get("/webhooks/x?crc_token=abc").expect(403);
      await post("x", raw, { "X-Twitter-Webhooks-Signature": `sha256=${createHmac("sha256", "none").update(raw).digest("base64")}` }).expect(401);
    });

    it("shows comments on TikTok videos, which nobody can answer from outside", async () => {
      const { b, org } = await h.signedIn();
      await card(org.id, "tiktok", "tt-1");
      const raw = JSON.stringify({ event: "comment", user_openid: "tt-1", from_user_id: "u5", from_user_name: "Omar", content: "How much?", comment_id: "c5", video_id: "v1" });
      const time = "1700000000";
      const sign = (secret: string) => createHmac("sha256", secret).update(`${time}.${raw}`).digest("hex");
      await post("tiktok", raw, { "X-TT-Timestamp": time, "X-TikTok-Signature": sign("other") }).expect(401);
      await post("tiktok", raw, { "X-TT-Timestamp": time, "X-TikTok-Signature": sign("tt-secret") }).expect(200);
      const [c] = (await b.get("/api/inbox/conversations").expect(200)).body.conversations;
      expect(c).toMatchObject({ channel: "tiktok", contact_name: "Omar", contact_id_source: "comment" });
      const res = await b.post(`/api/inbox/conversations/${c.id}/messages`, { body: "Hi" }).expect(502);
      expect(res.body.message).toMatchObject({ error_code: "inbound_only", error: "This channel only receives messages. It cannot send." });
    });

    it("queues the reading of a mailbox when Google says it changed", async () => {
      const { org } = await h.signedIn();
      const { id } = await card(org.id, "gmail", "owner@acme.io");
      const raw = JSON.stringify({ message: { data: Buffer.from(JSON.stringify({ emailAddress: "Owner@acme.io", historyId: 5 })).toString("base64") } });
      await post("gmail", raw).expect(401);
      await post("gmail?token=wrong", raw).expect(401);
      await post("gmail?token=push-secret", raw).expect(200);
      await post("gmail", JSON.stringify({ message: { data: "bm90IGpzb24=" } }), { "X-Goog-Channel-Token": "push-secret" }).expect(200);
      expect((await waiting("mail-read")).map((j) => j.data)).toEqual([{ cardId: id }]);
      delete process.env.GOOGLE_PUBSUB_TOKEN;
      await post("gmail?token=", raw).expect(401);
    });

    it("takes an email that SendGrid posts, with its file, and joins the answer to its thread", async () => {
      const { b, org } = await h.signedIn();
      await card(org.id, "sendgrid", "sg", { additional_settings: { from_address: "help@acme.io" } });
      const mail = (path: string) => server().post(`/webhooks/email/${path}`)
        .field("from", '"Mona Adel" <Mona@example.com>').field("to", "Help <help@acme.io>").field("subject", "My order").field("text", "Where is it?").field("html", "<p>Where is <b>it</b>?</p>")
        .field("headers", "Received: x\nMessage-ID: <m1@example.com>\nReferences: <r1@example.com>\n <r2@example.com>\nDate: Mon, 1 Jan 2024 10:00:00 +0000")
        .attach("attachment1", Buffer.from("%PDF-1"), { filename: "bill.pdf", contentType: "application/pdf" });
      await mail("wrong").expect(401);
      await mail("mail-secret").expect(200);
      await mail("mail-secret").expect(200);
      const [message, ...more] = await messages();
      expect(more).toHaveLength(0);
      expect(message).toMatchObject({ body: "Where is it?", provider_message_id: "<m1@example.com>", meta: { subject: "My order", references: "<r1@example.com> <r2@example.com>", html: "<p>Where is <b>it</b>?</p>" } });

      const [c] = (await b.get("/api/inbox/conversations").expect(200)).body.conversations;
      expect(c).toMatchObject({ channel: "email", contact_name: "Mona Adel", contact_id: "mona@example.com", last_message_preview: "My order", windowed: false });
      const [shown] = (await b.get(`/api/inbox/conversations/${c.id}/messages`).expect(200)).body.messages;
      expect(shown).toMatchObject({ subject: "My order", has_html: true, attachments: [{ kind: "file", name: "bill.pdf", mime: "application/pdf" }] });
      // The large designed version comes only when it is opened, and the name of the kept file never.
      expect(JSON.stringify(shown)).not.toContain("<b>");
      expect(JSON.stringify(shown)).not.toContain(String((message.attachments as { file: string }[])[0].file));
      expect((await b.get(`/api/inbox/messages/${shown.id}/html`).expect(200)).body.html).toContain("<b>it</b>");
      const file = await b.get(new URL(shown.attachments[0].url).pathname).buffer(true).parse((res, done) => { const parts: Buffer[] = []; res.on("data", (d: Buffer) => parts.push(d)); res.on("end", () => done(null, Buffer.concat(parts))); }).expect(200);
      expect(file.body.toString()).toBe("%PDF-1");
      expect(file.headers["content-disposition"]).toBe("attachment");
      const stranger = await h.signedIn("other@example.com");
      await stranger.b.get(new URL(shown.attachments[0].url).pathname).expect(404);
      await stranger.b.get(`/api/inbox/messages/${shown.id}/html`).expect(404);

      const calls = fake(() => ({ status: 202, headers: { "X-Message-Id": "sg1" } }));
      await b.post(`/api/inbox/conversations/${c.id}/messages`, { body: "On its way" }).expect(201);
      expect(calls[0].body).toMatchObject({ subject: "Re: My order", personalizations: [{ to: [{ email: "mona@example.com" }] }] });
      // Mail for an address of nobody is thrown away, and nobody is told.
      await server().post("/webhooks/email/mail-secret").field("from", "a@b.co").field("to", "stranger@acme.io").field("text", "x").expect(200);
      expect(await h.db.conversations.count()).toBe(1);
      delete process.env.SENDGRID_INBOUND_SECRET;
      await mail("none").expect(401);
    });
  });

  describe("one person, one conversation", () => {
    const ig = (org: string) => card(org, "instagram_dm", "IG999");
    const comment = (id: string, from = "COMMENTER-1", username = "ada", at = Date.now()) => meta({ object: "instagram", entry: [{ id: "IG999", time: Math.floor(at / 1000), changes: [{ field: "comments", value: { id, text: "Do you ship?", from: { id: from, username }, media: { id: "post1" } } }] }] });
    const direct = (mid: string, text = "hello", from = "IGSID-9", at = Date.now()) => meta({ object: "instagram", entry: [{ id: "IG999", messaging: [{ sender: { id: from }, recipient: { id: "IG999" }, timestamp: at, message: { mid, text } }] }] });
    let sent = 0;
    const network = (username: string | null = "ada") => fake(({ path }) => {
      if (path.endsWith("/messages")) return { message_id: `mid.OUT.${++sent}`, recipient_id: "IGSID-9" };
      if (path.endsWith("/conversations")) return { data: [] };
      return username ? { username } : { status: 400, error: { message: "no" } };
    });

    it("joins a comment and a later message, once each", async () => {
      const { org } = await h.signedIn();
      await ig(org.id);
      network();
      for (const send of [() => comment("COMMENT-1"), () => comment("COMMENT-1"), () => direct("mid.1"), () => direct("mid.1")]) await send();
      expect(await conversations()).toMatchObject([{ contact_id: "IGSID-9", contact_id_source: "igsid", contact_username: "ada" }]);
      expect(await messages()).toHaveLength(2);
    });

    it("never goes back from the id of a message to the id of a comment", async () => {
      const { org } = await h.signedIn();
      await ig(org.id);
      network();
      await direct("mid.1");
      await comment("COMMENT-1");
      expect(await conversations()).toMatchObject([{ contact_id: "IGSID-9", contact_id_source: "igsid" }]);
      expect(await messages()).toHaveLength(2);
    });

    it("opens one conversation when both arrive at the same moment", async () => {
      const { org } = await h.signedIn();
      await ig(org.id);
      network();
      await Promise.all([comment("COMMENT-1"), direct("mid.1"), comment("COMMENT-2")]);
      expect(await conversations()).toMatchObject([{ contact_id: "IGSID-9", contact_id_source: "igsid" }]);
      expect(await messages()).toHaveLength(3);
    });

    it("keeps a message although nobody can say who wrote it", async () => {
      const { org } = await h.signedIn();
      await ig(org.id);
      network(null);
      await direct("mid.1");
      expect(await conversations()).toMatchObject([{ contact_id: "IGSID-9", contact_username: null }]);
      expect(await messages()).toHaveLength(1);
    });

    it("keeps the same person apart in two workspaces", async () => {
      const [first, second] = [await h.signedIn(), await h.signedIn("other@example.com")];
      const old = await ig(first.org.id);
      network();
      await comment("COMMENT-A");
      await h.db.integrations.update({ where: { id: old.id }, data: { provider_identifier: "IG-OLD" } });
      await ig(second.org.id);
      await direct("mid.B");
      expect((await conversations()).map((c) => c.organization_id).sort()).toEqual([first.org.id, second.org.id].sort());
    });

    it("answers a comment in private once, and writes to the person from then on", async () => {
      const { b, org } = await h.signedIn();
      await ig(org.id);
      const calls = network();
      await comment("COMMENT-1");
      const [c] = (await b.get("/api/inbox/conversations")).body.conversations;
      // A comment does not open the 24 hours.
      expect(c).toMatchObject({ contact_id_source: "comment", window_open: false });
      expect((await b.get(`/api/inbox/conversations/${c.id}/messages`)).body.messages[0].source).toBe("comment");
      await b.post(`/api/inbox/conversations/${c.id}/messages`, { body: "first" }).expect(201);
      expect(await conversations()).toMatchObject([{ id: c.id, contact_id: "IGSID-9", contact_id_source: "igsid" }]);
      await b.post(`/api/inbox/conversations/${c.id}/messages`, { body: "second" }).expect(201);
      expect(calls.filter((x) => x.path.endsWith("/messages")).map((x) => x.body.recipient)).toEqual([{ comment_id: "COMMENT-1" }, { id: "IGSID-9" }]);
    });

    it("says why a person can no longer be reached, without asking the network", async () => {
      const { b, org } = await h.signedIn();
      await ig(org.id);
      const calls = network();
      await comment("COMMENT-OLD", undefined, undefined, Date.now() - 8 * 24 * HOUR);
      const [c] = await conversations();
      calls.length = 0;
      const res = await b.post(`/api/inbox/conversations/${c.id}/messages`, { body: "hi" }).expect(502);
      expect(res.body.message).toMatchObject({ status: "failed", error_code: "ig_not_messageable" });
      expect(res.body.message.error).toContain("older than 7 days");
      expect(calls).toHaveLength(0);
    });

    it("folds the comments into the messages of a person who turns out to be known", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await ig(org.id);
      network();
      // The names were not known when they came in, so there are two conversations.
      const known = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: id, channel: "instagram", contact_id: "IGSID-9", contact_id_source: "igsid" } });
      await comment("COMMENT-1");
      const early = (await conversations()).find((c) => c.id !== known.id)!;
      const { message } = (await b.post(`/api/inbox/conversations/${early.id}/messages`, { body: "hi" }).expect(201)).body;
      expect(message.conversation_id).toBe(known.id);
      expect(await h.db.conversations.findUniqueOrThrow({ where: { id: early.id } })).toMatchObject({ status: "merged", merged_into_id: known.id });
      expect(await h.db.messages.count({ where: { conversation_id: known.id } })).toBe(2);
      // An old link goes on working, and the list shows the person once.
      expect((await b.get(`/api/inbox/conversations/${early.id}/messages`).expect(200)).body.conversation.id).toBe(known.id);
      expect((await b.get("/api/inbox/conversations")).body.conversations).toHaveLength(1);
      await comment("COMMENT-2");
      expect(await h.db.messages.count({ where: { conversation_id: known.id } })).toBe(3);
    });

    async function legacy(org: string, stamped = false) {
      const { id: integration_id } = await ig(org);
      const own = { organization_id: org, integration_id, channel: "instagram" };
      const says = (source: string) => ({ create: { organization_id: org, direction: "in", status: "received", body: source, meta: source === "comment" ? { source, comment_id: "C1" } : {} } });
      const comments = await h.db.conversations.create({ data: { ...own, contact_id: "COMMENTER-1", contact_username: "ada", contact_name: "ada", ...(stamped ? { contact_id_source: "comment" } : {}), messages: says("comment") } });
      const chat = await h.db.conversations.create({ data: { ...own, contact_id: "IGSID-9", ...(stamped ? { contact_id_source: "igsid", contact_username: "ada" } : {}), messages: says("dm") } });
      return { comments, chat };
    }

    it("repairs what older versions left, tells first, and finds nothing the second time", async () => {
      const { b, org } = await h.signedIn();
      const { comments, chat } = await legacy(org.id);
      network();
      const plan = (await b.post("/api/inbox/repair").expect(200)).body;
      expect(plan).toMatchObject({ dry_run: true, resolved: 1, stamped: 2, usernames: 1, merged: 1 });
      expect(await h.db.conversations.findUniqueOrThrow({ where: { id: chat.id } })).toMatchObject({ contact_id_source: null, contact_name: null });
      expect((await b.post("/api/inbox/repair", { dry_run: false }).expect(200)).body).toMatchObject({ dry_run: false, merged: 1 });
      expect(await h.db.conversations.findUniqueOrThrow({ where: { id: comments.id } })).toMatchObject({ contact_id_source: "comment", status: "merged", merged_into_id: chat.id });
      expect(await h.db.conversations.findUniqueOrThrow({ where: { id: chat.id } })).toMatchObject({ contact_id_source: "igsid", contact_username: "ada", contact_name: "ada" });
      expect(await h.db.messages.count({ where: { conversation_id: chat.id } })).toBe(2);
      expect(await h.app.get(InboxRepair).run(org.id, false)).toMatchObject({ checked: 0, stamped: 0, usernames: 0, merged: 0, skipped: 0 });
      const member = await h.signedIn("member@example.com", "USER", org.id);
      await member.b.post("/api/inbox/repair").expect(403);
    });

    it("does not move the history of somebody who has another name today", async () => {
      const { org } = await h.signedIn();
      const { comments } = await legacy(org.id, true);
      network("someone-else");
      expect(await h.app.get(InboxRepair).run(org.id, false)).toMatchObject({ merged: 0, skipped: 1 });
      expect(await h.db.conversations.findUniqueOrThrow({ where: { id: comments.id } })).toMatchObject({ status: "open", merged_into_id: null });
    });
  });

  describe("order and state", () => {
    it("shows messages in the order they were written, and opens a closed conversation again", async () => {
      const { b, org } = await h.signedIn();
      const own = await stored((await card(org.id, "telegram", "bot1")).id);
      const inbound = h.app.get(InboundService);
      const say = (id: string, text: string, ago: number) => inbound.receive(own, { contactId: "77", name: "Mona", id, at: Date.now() - ago, content: { type: "text", body: text, attachments: null } });
      await say("2", "second", 60_000);
      const [c] = await conversations();
      await b.post("/api/app/operations-hub/run", { action: "close_conversation", input: { conversation_id: c.id } }).expect(200);
      await say("1", "first", 120_000);
      const thread = (await b.get(`/api/inbox/conversations/${c.id}/messages`).expect(200)).body;
      expect(thread.messages.map((m: { body: string }) => m.body)).toEqual(["first", "second"]);
      expect(thread.conversation).toMatchObject({ status: "open", last_message_preview: "second" });
    });

    it("gives a message to the newest account when one is connected twice", async () => {
      const [first, second] = [await h.signedIn(), await h.signedIn("other@example.com")];
      const old = await card(first.org.id, "whatsapp", "111");
      await h.db.integrations.update({ where: { id: old.id }, data: { created_at: new Date(Date.now() - HOUR) } });
      await card(second.org.id, "whatsapp", "111");
      await meta({ object: "whatsapp_business_account", entry: [{ id: "222", changes: [{ field: "messages", value: { metadata: { phone_number_id: "111" }, messages: [{ id: "w1", from: "2010", type: "text", text: { body: "hi" } }] } }] }] });
      expect(await conversations()).toMatchObject([{ organization_id: second.org.id }]);
      // An account nobody connected is ignored.
      await meta({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "999" }, messages: [{ id: "w2", from: "2010", type: "text", text: { body: "hi" } }] } }] }] });
      expect(await messages()).toHaveLength(1);
    });

    it("follows a WhatsApp message until it is read, and says why one failed", async () => {
      const { org } = await h.signedIn();
      const { id } = await card(org.id, "whatsapp", "111");
      const c = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: id, channel: "whatsapp", contact_id: "2010" } });
      const out = (provider_message_id: string) => h.db.messages.create({ data: { conversation_id: c.id, organization_id: org.id, direction: "out", provider_message_id, status: "sent" } });
      const [good, bad] = [await out("w-1"), await out("w-2")];
      const status = (wid: string, state: string, extra = {}) => meta({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "111" }, statuses: [{ id: wid, status: state, ...extra }] } }] }] });
      const now = (mid: string) => h.db.messages.findUniqueOrThrow({ where: { id: mid } });
      await status("w-1", "delivered");
      expect((await now(good.id)).status).toBe("delivered");
      await status("w-1", "read");
      await status("w-1", "delivered");
      expect((await now(good.id)).status).toBe("read");
      await status("w-2", "failed", { errors: [{ code: 131026, title: "Undeliverable", error_data: { details: "Not a WhatsApp number" } }] });
      expect(await now(bad.id)).toMatchObject({ status: "failed", error_code: "send_error", error: "Meta (#131026): Not a WhatsApp number" });
    });

    it("keeps its own copy of a WhatsApp picture", async () => {
      const { b, org } = await h.signedIn();
      await card(org.id, "whatsapp", "111");
      await meta({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "111" }, messages: [{ id: "w1", from: "2010", type: "image", image: { id: "file9", mime_type: "image/png", caption: "look" } }] } }] }] });
      const [message] = await messages();
      expect((await waiting("inbox-files")).map((j) => j.data)).toEqual([{ messageId: message.id }]);
      const inbound = h.app.get(InboundService);
      fake(() => ({ status: 500 }));
      await expect(inbound.keepFiles(message.id)).rejects.toThrow("could not be read");
      fake(({ path }) => (path.endsWith("/file9") ? { url: "https://lookaside/media", mime_type: "image/png" } : { picture: true }));
      await inbound.keepFiles(message.id);
      const [file] = (await messages())[0].attachments as { file: string; mime: string }[];
      expect(file.mime).toBe("image/png");
      expect((await keptFile(file.file))!.toString()).toContain("picture");
      // From now on the network is not needed.
      const calls = fake(() => ({ status: 500 }));
      const shown = (await b.get(`/api/inbox/conversations/${message.conversation_id}/messages`)).body.messages[0];
      await b.get(new URL(shown.attachments[0].url).pathname).expect(200);
      expect(calls).toHaveLength(0);
    });

    it("starts automations and the agent for a message, never for a comment or old mail", async () => {
      const { b, org } = await h.signedIn();
      await b.put("/api/inbox/agent", { mode: "auto" }).expect(200);
      const [chat, public_] = [await stored((await card(org.id, "telegram", "bot1")).id), await stored((await card(org.id, "tiktok", "tt-1")).id)];
      const inbound = h.app.get(InboundService);
      const content = { type: "text", body: "hi", attachments: null };
      await inbound.receive(public_, { contactId: "1", id: "c1", source: "comment", content });
      await inbound.receive(chat, { contactId: "2", id: "q1", quiet: true, content });
      await inbound.receive(chat, { contactId: "3", id: "o1", at: Date.now() - 2 * HOUR, content });
      expect(await waiting("inbox-agent")).toHaveLength(0);
      expect((await conversations()).map((c) => c.unread_count)).toEqual([1, 0, 1]);
      await inbound.receive(chat, { contactId: "4", id: "n1", content });
      expect(await waiting("inbox-agent")).toHaveLength(1);
    });
  });

  describe("what people do in public", () => {
    const change = (platform: "page" | "instagram", field: string, value: object, account = "page1") => meta({ object: platform, entry: [{ id: account, changes: [{ field, value }] }] });

    it("tells the admins about a comment once and remembers who wrote it", async () => {
      const { org } = await h.signedIn();
      await h.signedIn("member@example.com", "USER", org.id);
      await card(org.id, "facebook", "page1");
      const value = { item: "comment", verb: "add", comment_id: "c1", post_id: "p1", from: { id: "u1", name: "Mona" }, message: "Lovely" };
      await change("page", "feed", value);
      await change("page", "feed", value);
      const told = await news("engagement_comment");
      expect(told).toHaveLength(1);
      expect(told[0]).toContain("New comment on Facebook from Mona: Lovely");
      expect(await h.db.comment_records.findMany()).toMatchObject([{ comment_id: "c1", post_id: "p1", author_name: "Mona", author_id: "u1" }]);
    });

    it("tells about a reaction once, and nothing about what was taken back or what we did", async () => {
      const { org } = await h.signedIn();
      await card(org.id, "facebook", "page1");
      const reaction = { item: "reaction", verb: "add", post_id: "p1", from: { id: "u1", name: "Mona" } };
      await change("page", "feed", reaction);
      await change("page", "feed", reaction);
      expect(await news("engagement_reaction")).toHaveLength(1);
      await change("page", "feed", { ...reaction, verb: "remove", from: { id: "u2", name: "Omar" } });
      await change("page", "feed", { item: "comment", verb: "add", comment_id: "c2", post_id: "p1", from: { id: "page1", name: "Us" }, message: "Thanks" });
      await change("page", "feed", { item: "comment", verb: "add", comment_id: "c3", post_id: "p1", message: "Nameless" });
      expect(await news("engagement_reaction")).toHaveLength(1);
      expect(await h.db.comment_records.count()).toBe(0);
    });

    it("tells about mentions and about the decision on a template", async () => {
      const { org } = await h.signedIn();
      await card(org.id, "instagram", "IG999");
      await card(org.id, "whatsapp", "111", { additional_settings: { waba_id: "222" } });
      await change("instagram", "mentions", { media_id: "m1" }, "IG999");
      expect((await news("engagement_mention"))[0]).toContain("Your Instagram account was mentioned.");
      const decision = { object: "whatsapp_business_account", entry: [{ id: "222", changes: [{ field: "message_template_status_update", value: { event: "REJECTED", message_template_name: "offer", message_template_id: 5, reason: "PROMOTIONAL" } }] }] };
      await meta(decision);
      await meta(decision);
      const told = await news("whatsapp_template");
      expect(told).toHaveLength(1);
      expect(told[0]).toContain("PROMOTIONAL");
    });
  });

  describe("mailboxes", () => {
    const full = (id: string, from = "Sender <sender@x.io>", more: object = {}) => ({
      id, threadId: "th1", snippet: "snip",
      payload: {
        mimeType: "multipart/mixed",
        headers: [{ name: "From", value: from }, { name: "To", value: "owner@acme.io" }, { name: "Subject", value: "Hello there" }, { name: "Message-ID", value: `<${id}@x.io>` }, { name: "References", value: "<ref1@x.io>" }, { name: "Date", value: new Date().toUTCString() }],
        parts: [
          { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: b64("Plain body") } }, { mimeType: "text/html", body: { data: b64("<p>HTML body</p>") } }] },
          { mimeType: "application/pdf", filename: "doc.pdf", body: { attachmentId: "att1", size: 2048 } },
        ],
      },
      ...more,
    });
    const google = (ids: string[], from?: string) => fake(({ path }) => {
      if (path.includes("/attachments/")) return { data: b64("%PDF") };
      if (path.endsWith("/messages/send")) return { id: "out1" };
      if (path.endsWith("/messages")) return { messages: ids.map((id) => ({ id })) };
      return full(path.split("/").at(-1)!, from);
    });

    it("starts with the latest emails quietly, then brings the new ones, each once", async () => {
      const { b, org } = await h.signedIn();
      await b.put("/api/inbox/agent", { mode: "auto", channels: ["email"] }).expect(200);
      const { id } = await card(org.id, "gmail", "owner@acme.io");
      const mailboxes = h.app.get(Mailboxes);
      const calls = google(["g1"]);
      expect(await mailboxes.read(id)).toBe(1);
      expect(calls[0].query.get("maxResults")).toBe("50");
      expect(calls[0].auth).toBe("Bearer token");
      expect(await mailboxes.read(id)).toBe(0);
      expect(await waiting("inbox-agent")).toHaveLength(0);
      const [message] = await messages();
      expect(message).toMatchObject({ body: "Plain body", provider_message_id: "g1", meta: { subject: "Hello there", thread_id: "th1", html: "<p>HTML body</p>" } });
      expect(await conversations()).toMatchObject([{ channel: "gmail", contact_id: "sender@x.io", contact_name: "Sender", unread_count: 0 }]);

      const later = google(["g2", "g1"]);
      await mailboxes.poll();
      expect(later[0].query.get("q")).toBe("newer_than:1d");
      expect((await messages()).map((m) => m.provider_message_id)).toEqual(["g1", "g2"]);
      expect(await waiting("inbox-agent")).toHaveLength(1);

      const [c] = (await b.get("/api/inbox/conversations")).body.conversations;
      expect(c).toMatchObject({ channel: "email", unread_count: 1 });
      const shown = (await b.get(`/api/inbox/conversations/${c.id}/messages`)).body.messages[0];
      expect(shown.attachments).toMatchObject([{ name: "doc.pdf", mime: "application/pdf", size: 2048 }]);
      const sends = google([]);
      await b.get(new URL(shown.attachments[0].url).pathname).expect(200);
      await b.post(`/api/inbox/conversations/${c.id}/messages`, { body: "Thanks" }).expect(201);
      const mail = sends.find((x) => x.path.endsWith("/messages/send"))!.body;
      expect(mail.threadId).toBe("th1");
      const raw = Buffer.from(mail.raw, "base64url").toString();
      expect(raw).toContain("Subject: Re: Hello there");
      expect(raw).toContain("In-Reply-To: <g2@x.io>");
    });

    it("does not take our own mail for a customer, and tries again after a refusal", async () => {
      const { org } = await h.signedIn();
      const { id } = await card(org.id, "gmail", "owner@acme.io");
      const mailboxes = h.app.get(Mailboxes);
      fake(() => ({ status: 403, error: { message: "Gmail API is off" } }));
      await expect(mailboxes.read(id)).rejects.toThrow("Gmail API is off");
      await mailboxes.poll();
      expect((await stored(id)).additional_settings ?? {}).not.toHaveProperty("backfilled_at");
      google(["g1"], "Us <Owner@Acme.io>");
      expect(await mailboxes.read(id)).toBe(0);
      expect(await messages()).toHaveLength(0);
    });

    it("reads Outlook", async () => {
      const { org } = await h.signedIn();
      const { id } = await card(org.id, "outlook", "owner@acme.io");
      const calls = fake(({ path }) => (path.endsWith("/mailFolders/inbox/messages") ? { value: [{ id: "o1" }] } : {
        id: "o1", conversationId: "t9", subject: "Price", from: { emailAddress: { address: "Ali@x.io", name: "Ali" } }, toRecipients: [{ emailAddress: { address: "owner@acme.io" } }], receivedDateTime: new Date().toISOString(),
        body: { contentType: "html", content: "<p>How much?</p>" }, internetMessageId: "<o1@x.io>", attachments: [{ id: "f1", name: "list.pdf", contentType: "application/pdf", size: 9 }, { id: "f2", isInline: true }],
      }));
      expect(await h.app.get(Mailboxes).read(id)).toBe(1);
      expect(calls[0].path).toContain("graph.microsoft.com");
      expect(await messages()).toMatchObject([{ body: "How much?", meta: { subject: "Price", message_id: "<o1@x.io>" }, attachments: [{ id: "f1", name: "list.pdf" }] }]);
      expect(await conversations()).toMatchObject([{ channel: "outlook", contact_id: "ali@x.io", contact_name: "Ali" }]);
    });
  });

  describe("reading an email", () => {
    it("reads every part of a Gmail message", () => {
      const mail = gmailMail({
        id: "m1", threadId: "t1", snippet: "Hi there",
        payload: {
          mimeType: "multipart/mixed", headers: [{ name: "From", value: "Bob <bob@x.io>" }, { name: "To", value: "me@x.io" }, { name: "Subject", value: "Hello" }, { name: "Message-ID", value: "<abc@x.io>" }, { name: "References", value: "<ref1@x.io>" }],
          parts: [{ mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: b64("Plain body") } }, { mimeType: "text/html", body: { data: b64("<p>HTML body</p>") } }] }, { mimeType: "application/pdf", filename: "doc.pdf", body: { attachmentId: "att1", size: 2048 } }],
        },
      });
      expect(mail).toMatchObject({ id: "m1", fromAddress: "bob@x.io", fromName: "Bob", text: "Plain body", files: [{ id: "att1", name: "doc.pdf", mime: "application/pdf", size: 2048 }] });
      expect(mail.meta).toMatchObject({ subject: "Hello", thread_id: "t1", to: "me@x.io", message_id: "<abc@x.io>", references: "<ref1@x.io>", html: "<p>HTML body</p>" });
    });

    it("prefers the plain text and takes the design away when there is none", () => {
      expect(gmailMail({ id: "a", payload: { mimeType: "text/plain", body: { data: b64("Just text") } } }).text).toBe("Just text");
      expect(gmailMail({ id: "b", snippet: "snip", payload: { mimeType: "text/html", body: { data: b64("<b>Bold</b> hi") } } }).text).toBe("Bold hi");
      expect(gmailMail({ id: "c", snippet: "a &amp; b", payload: {} })).toMatchObject({ text: "a & b", fromAddress: "", files: [], meta: { subject: "(no subject)" } });
      expect(plainText("<style>p{}</style><p>One &#1605;</p><script>x()</script><div>Two&nbsp;&lt;3</div>")).toBe("One م\nTwo <3");
    });

    it("reads the sender in every form", () => {
      expect(person('"Mona Adel" <Mona@X.io>')).toEqual({ address: "mona@x.io", name: "Mona Adel" });
      expect(person("mona@x.io")).toEqual({ address: "mona@x.io", name: null });
      expect(person("mona@x.io <mona@x.io>").name).toBeNull();
      expect(outlookMail({}).meta.subject).toBe("(no subject)");
      expect(postedMail({ from: "a@b.co", to: "c@d.co", html: "<p>Hi</p>" })).toMatchObject({ text: "Hi", to: "c@d.co", id: "" });
    });
  });
});
