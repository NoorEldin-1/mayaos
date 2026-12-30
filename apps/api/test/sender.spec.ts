import type { Prisma } from "@prisma/client";
import { createTransport } from "nodemailer";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { MailService } from "../src/mail/mail.service";
import { WorkspaceMail } from "../src/mail/workspace-mail.service";
import { explain, providerReason, scrub } from "../src/messaging/failures";
import type { Outgoing } from "../src/messaging/messaging";
import { ChannelSender, type SendOptions } from "../src/messaging/sender.service";
import { PlatformService } from "../src/platform/platform.service";
import { fake, Harness, startApp } from "./harness";

/** A mail server that keeps what it is given. Building an email without a server stays real. */
const mailbox: { options: Record<string, unknown>; mail: Record<string, unknown> }[] = [];
let refuses = false;
jest.mock("nodemailer", () => {
  const real = jest.requireActual("nodemailer");
  return {
    ...real,
    createTransport: jest.fn((options: Record<string, unknown>) =>
      options.host
        ? {
            sendMail: async (mail: Record<string, unknown>) => {
              if (refuses) throw new Error("connect ECONNREFUSED 203.0.113.5:587");
              mailbox.push({ options, mail });
              return { messageId: "<own-1@mail>" };
            },
            close: () => undefined,
          }
        : real.createTransport(options)),
  };
});

const KEYS = ["SEND_ENABLED", "SEND_ALLOWLIST", "SEND_QUIET_START", "SEND_QUIET_END", "SEND_THROTTLE_PER_HOUR", "SEND_THROTTLE_PER_DAY", "SENDGRID_API_KEY", "MAIL_FROM", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
/** Reserved for examples: it is a public address where nobody listens. */
const HOST = "203.0.113.5";

describe("sending to customers", () => {
  let h: Harness;
  let sender: ChannelSender;
  let store: IntegrationsService;
  const before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

  beforeAll(async () => {
    h = await startApp();
    sender = h.app.get(ChannelSender);
    store = h.app.get(IntegrationsService);
  });
  beforeEach(async () => {
    await h.reset();
    mailbox.length = 0;
    refuses = false;
    for (const key of KEYS) delete process.env[key];
    // The same start and end means there is no night.
    Object.assign(process.env, { SEND_QUIET_START: "0", SEND_QUIET_END: "0" });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    for (const key of KEYS) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    await h.app.close();
  });

  const connect = (org: string, identifier: string, extra: Prisma.InputJsonObject = {}, more = {}) =>
    store.create(org, identifier, { name: identifier, provider_identifier: `id-${identifier}`, access_token: `token-${identifier}`, additional_settings: extra, ...more });
  const text = (body: string): Outgoing => ({ body });
  const reason = async (org: string, channel: string, to: string, options: SendOptions = {}, message = text("hi")) => (await sender.send(org, channel, to, message, options)).reason;

  it("checks in a fixed order: each rule only speaks when those before it are satisfied", async () => {
    const { org } = await h.account();
    const card = await connect(org.id, "whatsapp");
    const conversation = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel: "whatsapp", contact_id: "2010", window_expires_at: new Date(Date.now() - 1000) } });
    const calls = fake(() => ({ messages: [{ id: "w1" }] }));
    expect(await sender.send(org.id, "whatsapp", "2099", text("first"), { key: "k" })).toMatchObject({ sent: true, id: "w1", reason: null, error: null });

    const options = { key: "k", conversation };
    Object.assign(process.env, { SEND_ENABLED: "false", SEND_ALLOWLIST: "someone@example.com", SEND_QUIET_START: "0", SEND_QUIET_END: "24", SEND_THROTTLE_PER_HOUR: "0" });
    expect(await reason(org.id, "whatsapp", "2010", options)).toBe("send_disabled");
    delete process.env.SEND_ENABLED;
    expect(await reason(org.id, "whatsapp", "2010", options)).toBe("not_in_allowlist");
    process.env.SEND_ALLOWLIST = "someone@example.com, 2010";
    expect(await reason(org.id, "whatsapp", "2010", options)).toBe("quiet_hours");
    process.env.SEND_QUIET_END = "0";
    expect(await reason(org.id, "whatsapp", "2010", options)).toBe("throttled");
    delete process.env.SEND_THROTTLE_PER_HOUR;
    expect(await reason(org.id, "whatsapp", "2010", options)).toBe("duplicate");
    expect(await reason(org.id, "whatsapp", "2010", { conversation })).toBe("outside_24h_window");
    expect(calls).toHaveLength(1);
    // The switch of the platform stops everything, so it is not written down each time.
    expect((await h.db.send_log.findMany({ orderBy: { created_at: "asc" } })).map((r) => r.reason ?? r.status)).toEqual(["sent", "not_in_allowlist", "quiet_hours", "throttled", "duplicate", "outside_24h_window"]);

    await connect(org.id, "x_dm");
    process.env.SEND_ALLOWLIST = "";
    expect(await reason(org.id, "x", "55", { key: "k" })).toBe("duplicate");
    expect(await reason(org.id, "x", "55")).toBe("inbound_only");
    expect(await reason(org.id, "telegram", "55")).toBe("not_connected");
    expect(await reason(org.id, "pigeon", "55")).toBe("not_connected");
    expect(await reason(org.id, "whatsapp", " ")).toBe("no_recipient");
    expect(await reason(org.id, "whatsapp", "2010", {}, text("  "))).toBe("empty_reply");
  });

  it("stops for the switch of the platform", async () => {
    const { org } = await h.account();
    await h.app.get(PlatformService).save({ send_enabled: false });
    expect(await reason(org.id, "whatsapp", "2010", { reply: true, byPerson: true })).toBe("send_disabled");
    await h.app.get(PlatformService).save({ send_enabled: true });
    expect(await reason(org.id, "whatsapp", "2010", { reply: true })).toBe("not_connected");
  });

  it("keeps the night of the business, not of the server, and answers customers at any hour", async () => {
    const { org } = await h.account();
    await connect(org.id, "telegram");
    fake(() => ({ ok: true, result: { message_id: 7 } }));
    const tokyo = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Tokyo" }).format(new Date()));
    // Two hours that may pass midnight.
    Object.assign(process.env, { SEND_QUIET_START: String(tokyo), SEND_QUIET_END: String((tokyo + 2) % 24) });
    const zone = (timezone: string) => h.db.business_settings.upsert({ where: { organization_id: org.id }, create: { organization_id: org.id, timezone }, update: { timezone } });
    await zone("Asia/Tokyo");
    expect(await reason(org.id, "telegram", "1")).toBe("quiet_hours");
    expect(await reason(org.id, "telegram", "1", { reply: true })).toBeNull();
    expect(await reason(org.id, "telegram", "1", { ignoreQuiet: true })).toBeNull();
    await zone("UTC");
    expect(await reason(org.id, "telegram", "1")).toBeNull();
  });

  it("writes to one customer three times an hour and five times a day, in each workspace apart", async () => {
    const { org } = await h.account();
    const { org: other } = await h.account("other@example.com");
    await connect(org.id, "telegram");
    await connect(other.id, "telegram");
    fake(() => ({ ok: true, result: { message_id: 7 } }));
    // An answer does not count.
    for (let i = 0; i < 4; i++) expect(await reason(org.id, "telegram", "1", { reply: true })).toBeNull();
    for (let i = 0; i < 3; i++) expect(await reason(org.id, "telegram", "1")).toBeNull();
    expect(await reason(org.id, "telegram", "1")).toBe("throttled");
    expect(await reason(org.id, "telegram", "2")).toBeNull();
    expect(await reason(other.id, "telegram", "1")).toBeNull();
    process.env.SEND_THROTTLE_PER_HOUR = "100";
    for (let i = 0; i < 2; i++) expect(await reason(org.id, "telegram", "1")).toBeNull();
    expect(await reason(org.id, "telegram", "1")).toBe("throttled");
  });

  it("sends the same key once, even at the same moment, and lets a failed one try again", async () => {
    const { org } = await h.account();
    const { org: other } = await h.account("other@example.com");
    await connect(org.id, "telegram");
    await connect(other.id, "telegram");
    let works = false;
    const calls = fake(() => (works ? { ok: true, result: { message_id: 7 } } : { status: 400, ok: false, error_code: 400, description: "chat not found" }));
    expect(await sender.send(org.id, "telegram", "1", text("x"), { key: "k" })).toMatchObject({ sent: false, reason: "send_error", error: "chat not found" });
    works = true;
    const both = await Promise.all([1, 2].map(() => reason(org.id, "telegram", "1", { key: "k" })));
    expect(both.sort()).toEqual(["duplicate", null]);
    expect(calls).toHaveLength(2);
    expect(await reason(other.id, "telegram", "1", { key: "k" })).toBeNull();
  });

  it("lets a person of the team write on a trial system, but nothing automatic", async () => {
    const { org } = await h.account();
    await connect(org.id, "telegram");
    fake(() => ({ ok: true, result: { message_id: 7 } }));
    process.env.SEND_ALLOWLIST = "me@example.com";
    expect(await reason(org.id, "telegram", "1", { reply: true })).toBe("not_in_allowlist");
    expect(await reason(org.id, "telegram", "1", { reply: true, byPerson: true })).toBeNull();
  });

  it("opens a closed window only with a template, or once for a comment on Instagram", async () => {
    const { org } = await h.account();
    const calls = fake(({ path }) => (path.includes("id-whatsapp") ? { messages: [{ id: "w1" }] } : { message_id: "m1", recipient_id: "real-7" }));
    const chat = async (identifier: string, channel: string) => {
      const card = await connect(org.id, identifier);
      return h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel, contact_id: "9" } });
    };
    const [whatsapp, messenger, instagram] = [await chat("whatsapp", "whatsapp"), await chat("messenger", "messenger"), await chat("instagram_dm", "instagram")];
    for (const c of [whatsapp, messenger, instagram]) expect(await reason(org.id, c.channel, "9", { reply: true, conversation: c })).toBe("outside_24h_window");
    const template = { name: "hello", language: "ar", values: ["Mona"] };
    expect(await reason(org.id, "whatsapp", "9", { reply: true, conversation: whatsapp }, { template })).toBeNull();
    expect(calls.at(-1)!.body).toMatchObject({ type: "template", to: "9", template: { name: "hello", language: { code: "ar" }, components: [{ type: "body", parameters: [{ type: "text", text: "Mona" }] }] } });
    expect(await reason(org.id, "messenger", "9", { reply: true, conversation: messenger }, { template })).toBe("outside_24h_window");
    expect(await sender.send(org.id, "instagram", "", { body: "Thanks", comment_id: "c1" }, { reply: true, conversation: instagram })).toMatchObject({ sent: true, recipient: "real-7" });
    expect(calls.at(-1)!.body).toMatchObject({ recipient: { comment_id: "c1" }, message: { text: "Thanks" } });
    // Without a conversation the window is not known.
    expect(await reason(org.id, "messenger", "9")).toBeNull();
  });

  it("speaks to each service the way it wants", async () => {
    const { org } = await h.account();
    const soon = new Date(Date.now() + 3_600_000);
    await connect(org.id, "telegram");
    await connect(org.id, "twilio_sms", { from: "+1500" }, { provider_identifier: "AC1", access_token: "secret" });
    await connect(org.id, "twilio_voice", { from: "+1500" }, { provider_identifier: "AC1", access_token: "secret" });
    await connect(org.id, "sendgrid", { from_address: "shop@example.com" });
    await connect(org.id, "gmail", {}, { username: "shop@example.com", refresh_token: "r", token_expiration: soon });
    await connect(org.id, "outlook", {}, { refresh_token: "r", token_expiration: soon });
    await connect(org.id, "x_dm", { inbound_only: false });
    const calls = fake(({ path }) => {
      if (path.includes("telegram")) return { ok: true, result: { message_id: 7 } };
      if (path.includes("twilio")) return { sid: "SM1" };
      if (path.includes("sendgrid")) return { status: 202, headers: { "X-Message-Id": "sg1" } };
      if (path.includes("gmail")) return { id: "g1" };
      if (path.includes("api.x.com")) return { data: { dm_event_id: "x1" } };
      return { status: 202 };
    });
    const go = async (channel: string, to: string, message: Outgoing) => {
      const outcome = await sender.send(org.id, channel, to, message, { reply: true });
      expect(outcome).toMatchObject({ sent: true, error: null });
      return { id: outcome.id, call: calls.at(-1)! };
    };
    const photo = [{ url: "https://cdn/a.jpg", kind: "image" }];

    expect(await go("telegram", "5", text("Hi"))).toMatchObject({ id: "7", call: { path: "api.telegram.org/bottoken-telegram/sendMessage", body: { chat_id: "5", text: "Hi" } } });
    expect((await go("telegram", "5", { body: "Look", attachments: photo })).call).toMatchObject({ path: "api.telegram.org/bottoken-telegram/sendPhoto", body: { photo: "https://cdn/a.jpg", caption: "Look" } });
    expect((await go("telegram", "5", { attachments: [{ url: "https://cdn/a.pdf", kind: "file" }] })).call).toMatchObject({ path: "api.telegram.org/bottoken-telegram/sendDocument", body: { chat_id: "5", document: "https://cdn/a.pdf" } });

    const basic = `Basic ${Buffer.from("AC1:secret").toString("base64")}`;
    expect(await go("sms", "+2010", text("Hi"))).toMatchObject({ id: "SM1", call: { path: "api.twilio.com/2010-04-01/Accounts/AC1/Messages.json", auth: basic, body: { To: "+2010", From: "+1500", Body: "Hi" } } });
    const { call } = await go("voice", "+2010", text('Tom & "Jerry" <b>'));
    expect(call.path).toBe("api.twilio.com/2010-04-01/Accounts/AC1/Calls.json");
    expect(call.body.Twiml).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna">Tom &amp; &quot;Jerry&quot; &lt;b&gt;</Say></Response>');

    expect(await go("sendgrid", "a@example.com", { body: "Hi", subject: "Hello" })).toMatchObject({
      id: "sg1", call: { path: "api.sendgrid.com/v3/mail/send", auth: "Bearer token-sendgrid", body: { personalizations: [{ to: [{ email: "a@example.com" }] }], from: { email: "shop@example.com" }, subject: "Hello", content: [{ type: "text/plain", value: "Hi" }] } },
    });

    const gmail = await go("gmail", "a@example.com", { body: "أهلا", subject: "Re: طلب\r\nBcc: all@example.com", in_reply_to: "<m1@x>", references: "<m0@x> <m1@x>", thread_id: "t1", attachments: photo });
    expect(gmail).toMatchObject({ id: "g1", call: { path: "gmail.googleapis.com/gmail/v1/users/me/messages/send", auth: "Bearer token-gmail", body: { threadId: "t1" } } });
    const raw = Buffer.from(gmail.call.body.raw, "base64url").toString("utf8");
    expect(raw).toMatch(/^To: a@example\.com\r$/m);
    expect(raw).toMatch(/^In-Reply-To: <m1@x>\r$/m);
    expect(raw).toMatch(/^References: <m0@x> <m1@x>\r$/m);
    expect(raw).not.toMatch(/^Bcc:/m);

    expect((await go("outlook", "a@example.com", { body: "Hi", subject: "Hello" })).call).toMatchObject({
      path: "graph.microsoft.com/v1.0/me/sendMail", auth: "Bearer token-outlook", body: { message: { subject: "Hello", body: { contentType: "Text", content: "Hi" }, toRecipients: [{ emailAddress: { address: "a@example.com" } }] }, saveToSentItems: true },
    });
    expect(await go("x", "42", text("Hi"))).toMatchObject({ id: "x1", call: { path: "api.x.com/2/dm_conversations/with/42/messages", auth: "Bearer token-x_dm", body: { text: "Hi" } } });
  });

  it("renews an hour-long token first, and says so when that is refused", async () => {
    const { org } = await h.account();
    Object.assign(process.env, { GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret" });
    const card = await connect(org.id, "gmail", {}, { refresh_token: "r1", token_expiration: new Date(Date.now() - 1000) });
    let refused = true;
    const calls = fake(({ path }) => (path.includes("oauth2") ? (refused ? { status: 400, error: "invalid_grant" } : { access_token: "new", expires_in: 3600 }) : { id: "g1" }));
    expect(await sender.send(org.id, "gmail", "a@example.com", text("Hi"))).toMatchObject({ reason: "send_error", error: "The connection has expired. Reconnect the account to send again." });
    refused = false;
    expect(await reason(org.id, "gmail", "a@example.com")).toBeNull();
    expect(calls.at(-2)!.body).toEqual({ grant_type: "refresh_token", refresh_token: "r1", client_id: "gid", client_secret: "gsecret" });
    expect(calls.at(-1)!.auth).toBe("Bearer new");
    expect(await store.find(card.id)).toMatchObject({ access_token: "new", refresh_token: "r1" });
  });

  it("names what is missing, and never keeps a token in the log", async () => {
    const { org } = await h.account();
    await connect(org.id, "twilio_sms");
    const calls = fake(() => undefined);
    expect(await sender.send(org.id, "sms", "+20", text("Hi"))).toMatchObject({ reason: "send_error", error: "Twilio is missing its key or its sender. Connect it again." });
    expect(await sender.send(org.id, "sendgrid", "a@example.com", text("Hi"))).toMatchObject({ error: "SendGrid is missing its key or its sender. Connect it again." });
    expect(calls).toHaveLength(0);
    Object.assign(process.env, { SENDGRID_API_KEY: "platform-key", MAIL_FROM: "Maya <hello@example.com>" });
    expect(await reason(org.id, "sendgrid", "a@example.com")).toBeNull();
    expect(calls.at(-1)).toMatchObject({ auth: "Bearer platform-key", body: { from: { email: "hello@example.com" }, subject: "(no subject)" } });

    await connect(org.id, "messenger");
    const token = `EA${"x1".repeat(20)}`;
    fake(() => ({ status: 400, error: { code: 100, message: `Bad call access_token=abc&x=1 with ${token}` } }));
    expect((await sender.send(org.id, "messenger", "9", text("Hi"))).error).toBe("Meta (#100): Bad call access_token=[hidden]&x=1 with [hidden]");
    expect((await h.db.send_log.findFirstOrThrow({ where: { channel: "messenger" } })).detail).not.toContain(token);
  });

  it("explains each refusal of Meta in words that help", () => {
    const of = (channel: string, message: string, code = "200") => providerReason(channel, code, message);
    expect(of("messenger", "Requires pages_messaging permission")).toContain("Facebook has not allowed messaging");
    expect(of("instagram", "You do not have access")).not.toContain("Facebook");
    expect(of("instagram", "Object does Not Have Access to this")).toContain("Instagram has not allowed messaging");
    expect(of("whatsapp", "Error validating access token", "190")).toContain("expired");
    expect(of("instagram", "This person isn't available right now")).toContain("within 7 days");
    expect(of("messenger", "No matching user found")).toContain("cannot be reached");
    expect(of("messenger", "Odd thing", "5")).toBe("Meta (#5): Odd thing");
    expect(providerReason("messenger", "5", null)).toBe("Meta error 5");
    expect(providerReason("sms", "21211", "Invalid 'To' number")).toBe("Invalid 'To' number");
    expect(explain("send_error", null)).toBe("The channel did not accept the message.");
    expect(explain("outside_24h_window", null, "whatsapp")).toContain("template");
    expect(explain("something_new", "why")).toBe("something new (why)");
    expect(scrub(`https://api.telegram.org/bot123:abc-D/sendMessage?token=q`)).toBe("https://api.telegram.org/bot[hidden]/sendMessage?token=[hidden]");
  });

  it("sends an email from the workspace's own server once it was tested, else from the platform", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    expect(await sender.send(org.id, "email", "a@example.com", text("Hi"))).toMatchObject({ reason: "not_connected", error: "This channel is not connected yet." });
    await member.get("/api/settings/mail").expect(403);
    await member.put("/api/settings/mail", {}).expect(403);
    await member.post("/api/settings/mail/test").expect(403);
    expect((await b.get("/api/settings/mail").expect(200)).body).toEqual({ settings: null, platform_ready: false });
    expect((await b.post("/api/settings/mail/test").expect(422)).body.reason_code).toBe("NOT_CONFIGURED");

    const own = { host: HOST, port: 587, encryption: "tls", username: "user", password: "pass-word", from_address: "shop@example.com", from_name: "The Shop" };
    for (const bad of [{ host: "" }, { port: 0 }, { port: 70000 }, { encryption: "other" }, { from_address: "no" }]) await b.put("/api/settings/mail", { ...own, ...bad }).expect(422);
    for (const host of ["127.0.0.1", "10.0.0.5", "169.254.169.254", "localhost", "::1"]) expect((await b.put("/api/settings/mail", { ...own, host }).expect(422)).body.errors.host[0]).toContain("not allowed");
    const saved = await b.put("/api/settings/mail", own).expect(200);
    expect(saved.body.settings).toMatchObject({ host: HOST, has_password: true, is_active: false, verified_at: null });
    expect(JSON.stringify(saved.body)).not.toContain("pass-word");
    expect((await h.db.mail_settings.findFirstOrThrow()).password).not.toContain("pass-word");

    // A failed test says nothing about what listens where, and changes nothing.
    refuses = true;
    const failure = (await b.post("/api/settings/mail/test").expect(422)).body;
    expect(failure.reason_code).toBe("SMTP_FAILED");
    expect(JSON.stringify(failure)).not.toContain("ECONNREFUSED");
    expect(await reason(org.id, "email", "a@example.com")).toBe("not_connected");
    refuses = false;
    expect((await b.post("/api/settings/mail/test", { to: "me@example.com" }).expect(200)).body.settings).toMatchObject({ is_active: true, verified_at: expect.any(String) });
    expect(mailbox[0]).toMatchObject({ mail: { to: "me@example.com", from: { name: "The Shop", address: "shop@example.com" } }, options: { host: HOST, port: 587, secure: false, requireTLS: true, auth: { user: "user", pass: "pass-word" } } });

    const platform = jest.spyOn(MailService.prototype, "campaign").mockResolvedValue();
    expect(await sender.send(org.id, "email", "a@example.com", { body: "Hi <b>\nyou", subject: "One\r\nTwo", attachments: [{ url: "https://cdn/a.pdf" }] })).toMatchObject({ sent: true, id: "<own-1@mail>" });
    expect(mailbox[1].mail).toMatchObject({ to: "a@example.com", subject: "One Two", text: "Hi <b>\nyou\n\nhttps://cdn/a.pdf" });
    expect(mailbox[1].mail.html).toContain("Hi &lt;b&gt;<br>you");
    expect(await reason(org.id, "email", "a@example.com")).toBeNull();
    expect(mailbox[2].mail.subject).toBe(`Message from ${org.name}`);
    expect(platform).not.toHaveBeenCalled();

    // An empty password keeps the old one. Another server asks for it again and has to be tested again.
    const { password: _, ...rest } = own;
    expect((await b.put("/api/settings/mail", { ...rest, from_name: "Shop" }).expect(200)).body.settings).toMatchObject({ is_active: true, has_password: true });
    expect((await b.put("/api/settings/mail", { ...rest, host: "203.0.113.6" }).expect(422)).body.errors).toHaveProperty("password");
    expect((await b.put("/api/settings/mail", { ...own, host: "203.0.113.6", port: 465, encryption: "ssl" }).expect(200)).body.settings).toMatchObject({ is_active: false, verified_at: null });
    expect(await h.app.get(WorkspaceMail).ready(org.id)).toBe(false);
    await b.del("/api/settings/mail").expect(200);
    expect(await h.db.mail_settings.count()).toBe(0);
    expect(jest.mocked(createTransport)).toHaveBeenCalled();

    jest.spyOn(MailService.prototype, "ready", "get").mockReturnValue(true);
    expect(await reason(org.id, "email", "b@example.com")).toBeNull();
    expect(platform).toHaveBeenCalledWith("b@example.com", `Message from ${org.name}`, expect.stringContaining("hi"), expect.objectContaining({ from: org.name, text: "hi" }));
  });

  it("answers a ticket by email, and a refused one stays unanswered", async () => {
    const { b } = await h.signedIn();
    const ticket = (await b.post("/api/support/tickets", { subject: "Broken cup", contact_name: "Mona", contact_email: "mona@example.com" }).expect(201)).body;
    jest.spyOn(MailService.prototype, "ready", "get").mockReturnValue(true);
    const mail = jest.spyOn(MailService.prototype, "campaign").mockRejectedValueOnce(new Error("Mailbox full")).mockResolvedValue();
    // The night does not hold an answer back.
    Object.assign(process.env, { SEND_QUIET_START: "0", SEND_QUIET_END: "24" });
    expect((await b.post(`/api/support/tickets/${ticket.id}/reply`, { body: "Sorry" }).expect(502)).body.message).toBe("Mailbox full");
    expect(await h.db.support_messages.count({ where: { ticket_id: ticket.id, author: "team" } })).toBe(0);
    expect((await b.post(`/api/support/tickets/${ticket.id}/reply`, { body: "Sorry" }).expect(200)).body.delivered).toBe("email");
    expect(mail).toHaveBeenLastCalledWith("mona@example.com", `[#${ticket.number}] Broken cup`, expect.stringContaining(`Ticket #${ticket.number}`), expect.anything());
  });

  it("keeps an email answer in the customer's thread", async () => {
    const { org } = await h.account();
    const conversation = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: "mail", channel: "gmail", contact_id: "a@example.com" } });
    const wrote = (meta: Prisma.InputJsonObject, at: number) => h.db.messages.create({ data: { organization_id: org.id, conversation_id: conversation.id, direction: "in", meta, created_at: new Date(at) } });
    expect(await sender.threading(conversation)).toEqual({});
    await wrote({ subject: "Old", message_id: "<m1@x>" }, 1000);
    await wrote({ subject: "Order", message_id: "<m2@x>", references: "<m1@x>", thread_id: "t1" }, 2000);
    expect(await sender.threading(conversation)).toEqual({ subject: "Re: Order", in_reply_to: "<m2@x>", references: "<m1@x> <m2@x>", thread_id: "t1" });
    await wrote({ subject: "RE: Order" }, 3000);
    expect(await sender.threading(conversation)).toEqual({ subject: "RE: Order" });
    expect(await sender.threading({ ...conversation, channel: "whatsapp" })).toEqual({});
  });

  it("prefers the connected mailbox of the business for email", async () => {
    const { org } = await h.account();
    expect(await sender.emailReady(org.id)).toBe(false);
    const card = await connect(org.id, "gmail");
    expect([await sender.emailReady(org.id), await sender.emailChannel(org.id)]).toEqual([true, "gmail"]);
    await store.save(card.id, { disabled: true });
    expect(await sender.emailChannel(org.id)).toBe("email");
    // Without a mailbox, the SendGrid that it connected; its own mail server goes before that.
    await connect(org.id, "sendgrid");
    expect([await sender.emailReady(org.id), await sender.emailChannel(org.id)]).toEqual([true, "sendgrid"]);
    await h.db.mail_settings.create({ data: { organization_id: org.id, host: "mail.example.com", port: 587, from_address: "shop@example.com", is_active: true } });
    expect(await sender.emailChannel(org.id)).toBe("email");
  });
});
