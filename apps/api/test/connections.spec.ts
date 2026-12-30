import { createHash, createHmac } from "crypto";
import { lookup } from "dns/promises";
import request from "supertest";
import type { Prisma } from "@prisma/client";
import { ActionRegistry } from "../src/business/actions/registry";
import { ZohoSync } from "../src/business/crm/zoho.service";
import { telegramSecret } from "../src/integrations/channel-calls";
import { ConnectionHealth } from "../src/integrations/health.service";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { subscribeApp } from "../src/integrations/meta/subscribe";
import { Registry } from "../src/integrations/registry";
import { judge } from "../src/integrations/verdict";
import { appUrl } from "../src/mail/mail.service";
import { PublishQueue } from "../src/posts/publish.queue";
import { APP_GROUPS, CONNECTORS, SERVICES } from "../src/shared/connectors";
import type { Browser, Row } from "./catalog-kit";
import { environment } from "./finance-kit";
import { type Call, fake, type Harness, startApp } from "./harness";

jest.mock("dns/promises", () => ({ lookup: jest.fn() }));

const APPS = ["GOOGLE", "ZOOM", "ZOHO", "SLACK", "DISCORD", "AIRTABLE", "NOTION", "GITHUB", "ASANA", "HUBSPOT", "PIPEDRIVE", "STRIPE_CONNECT", "MAILCHIMP", "MICROSOFT"];
const KEYS = Object.fromEntries([...APPS.flatMap((a) => [[`${a}_CLIENT_ID`, `${a}-id`], [`${a}_CLIENT_SECRET`, `${a}-secret`]]), ["FACEBOOK_APP_ID", "fb1"], ["FACEBOOK_APP_SECRET", "fb-secret"], ["META_WEBHOOK_VERIFY_TOKEN", "verify-me"]]) as Record<string, string>;
const MINUTE = 60_000;
const DAY = 86_400_000;
const inMinutes = (n: number) => new Date(Date.now() + n * MINUTE);

describe("connections", () => {
  let h: Harness;
  let store: IntegrationsService;
  let health: ConnectionHealth;
  const env = environment();
  const before = Object.fromEntries(Object.keys(KEYS).map((k) => [k, process.env[k]]));

  beforeAll(async () => {
    h = await startApp();
    store = h.app.get(IntegrationsService);
    health = h.app.get(ConnectionHealth);
  });
  beforeEach(async () => {
    env.start();
    Object.assign(process.env, KEYS);
    jest.mocked(lookup).mockImplementation((async () => [{ address: "93.184.216.34", family: 4 }]) as never);
    await h.reset();
    await h.app.get(PublishQueue).queue.obliterate({ force: true });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    await h.app.close();
  });

  const card = (org: string, identifier: string, extra: object = {}) =>
    store.create(org, identifier, { name: identifier, provider_identifier: `${identifier}-1`, username: "maya", access_token: "old", ...extra } as never);
  const row = (id: string) => h.db.integrations.findUniqueOrThrow({ where: { id } });
  const flash = async (b: Browser) => (await b.get("/api/page-props")).body.flash as { success?: string; error?: string };
  const jobs = async () => (await h.app.get(PublishQueue).queue.getJobs(["waiting", "delayed", "paused", "prioritized"])).map((j) => j.name);
  const signIn = async (b: Browser, app: string, more = "") => {
    const url = new URL((await b.get(`/integrations/connect/${app}`).expect(302)).headers.location);
    const back = await b.get(`/integrations/callback/${app}?code=c1&state=${url.searchParams.get("state")}${more}`).expect(302);
    return { url, to: back.headers.location as string, flash: await flash(b) };
  };

  describe("signing in to an app", () => {
    it("connects every app on its own site, and keeps what later requests need", async () => {
      const calls = fake(({ path }) => {
        if (/token|oauth\.v2\.access|access_token/.test(path)) return {
          access_token: `t-${path.split("/")[0]}`, refresh_token: "r1", expires_in: 3600, scope: "openid",
          team: { id: "T1", name: "Maya team" }, workspace_id: "W1", workspace_name: "Maya notes", stripe_user_id: "acct_1", webhook: { id: "H1", name: "news", url: "https://discord.com/api/webhooks/1/x" }, api_domain: path.includes("pipedrive") ? "https://maya.pipedrive.com" : undefined,
        };
        if (path.endsWith("/oauth2/metadata")) return { dc: "us21" };
        if (path.includes("api.github.com")) return { id: 7, login: "noor" };
        if (path.includes("asana")) return { data: { gid: "A1", name: "Noor" } };
        if (path.includes("hubapi")) return { portalId: 55, uiDomain: "app.hubspot.com" };
        if (path.includes("pipedrive")) return { data: { company_id: 9, company_name: "Maya" } };
        if (path.includes("mailchimp")) return { account_id: "M1", account_name: "Maya news" };
        if (path.includes("graph.microsoft")) return { id: "MS1", displayName: "Noor", mail: "noor@example.com" };
        if (path.includes("zoom.us")) return { account_id: "Z1", display_name: "Noor", email: "noor@example.com" };
        return { ok: true, id: "X1", email: "noor@example.com", sub: "G1" };
      });
      const { b, org } = await h.signedIn();
      for (const app of ["slack", "discord", "teams", "airtable", "notion", "github", "asana", "hubspot", "pipedrive", "stripe", "mailchimp", "outlook", "zoom"]) {
        const { url, to, flash: said } = await signIn(b, app);
        expect([app, url.searchParams.get("redirect_uri")]).toEqual([app, appUrl(`/integrations/callback/${app}`)]);
        expect([app, said.error ?? null, to]).toEqual([app, null, "/integrations#apps"]);
      }
      const saved = (await h.db.integrations.findMany({ where: { organization_id: org.id } })).map((r) => [r.identifier, r.provider_identifier]);
      expect(Object.fromEntries(saved)).toMatchObject({ slack: "T1", discord: "H1", teams: "MS1", airtable: "X1", notion: "W1", github: "7", asana: "A1", hubspot: "55", pipedrive: "9", stripe: "acct_1", mailchimp: "M1", outlook: "noor@example.com", zoom: "Z1" });
      const settings = async (identifier: string) => (await h.db.integrations.findFirstOrThrow({ where: { identifier } })).additional_settings;
      expect(await settings("mailchimp")).toMatchObject({ login: "oauth", dc: "us21" });
      expect(await settings("pipedrive")).toMatchObject({ api_domain: "https://maya.pipedrive.com" });
      expect(await settings("discord")).toMatchObject({ webhook_url: "https://discord.com/api/webhooks/1/x" });
      const token = (host: string) => calls.find((c) => c.path.startsWith(host) && c.body.grant_type)!;
      // Some want the keys of the app in the header, and Notion reads JSON.
      expect(token("api.notion.com")).toMatchObject({ auth: `Basic ${Buffer.from("NOTION-id:NOTION-secret").toString("base64")}`, type: "application/json", body: { code: "c1" } });
      expect(token("slack.com").body).toMatchObject({ client_id: "SLACK-id", client_secret: "SLACK-secret" });
      expect(await jobs()).toContain("mail-read");
      // The page never sees a token.
      expect(JSON.stringify((await b.get("/api/connectors").expect(200)).body)).not.toMatch(/"t-|webhooks\/1/);
    });

    it("proves to Airtable that whoever finishes the sign-in started it", async () => {
      const calls = fake(({ path }) => (path.endsWith("/token") ? { access_token: "t", expires_in: 3600, refresh_token: "r" } : { id: "U1" }));
      const { b } = await h.signedIn();
      const { url } = await signIn(b, "airtable");
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(createHash("sha256").update(calls[0].body.code_verifier).digest("base64url")).toBe(url.searchParams.get("code_challenge"));
    });

    it("opens the mailbox with the sign-in of Google, and closes both together", async () => {
      fake(({ path }) => (path.endsWith("/token") ? { access_token: "t", refresh_token: "r", expires_in: 3600, scope: "openid https://www.googleapis.com/auth/gmail.readonly" } : { email: "noor@example.com" }));
      const { b, org } = await h.signedIn();
      // The old address of the mailbox leads to the same sign-in.
      const start = await b.get("/integrations/connect/gmail").expect(302);
      expect(start.headers.location).toContain("google");
      await signIn(b, "google");
      expect((await h.db.integrations.findMany({ where: { organization_id: org.id }, orderBy: { identifier: "asc" } })).map((r) => [r.identifier, r.provider_identifier])).toEqual([["gmail", "noor@example.com"], ["google", "noor@example.com"]]);
      expect(await jobs()).toEqual(expect.arrayContaining(["mail-read", "google-meet"]));
      const google = await h.db.integrations.findFirstOrThrow({ where: { identifier: "google" } });
      await b.del(`/api/integrations/${google.id}`).expect(200);
      expect(await h.db.integrations.count({ where: { organization_id: org.id } })).toBe(0);
    });

    it("leaves the mailbox alone when the person did not allow it", async () => {
      fake(({ path }) => (path.endsWith("/token") ? { access_token: "t", expires_in: 3600, scope: "openid" } : { email: "noor@example.com" }));
      const { b } = await h.signedIn();
      await signIn(b, "google");
      expect(await h.db.integrations.count({ where: { identifier: "gmail" } })).toBe(0);
    });

    it("refuses a wrong, a missing and a used state", async () => {
      const calls = fake(() => ({ access_token: "t", team: { id: "T1" } }));
      const { b } = await h.signedIn();
      const start = async () => new URL((await b.get("/integrations/connect/slack").expect(302)).headers.location).searchParams.get("state");
      await start();
      await b.get("/integrations/callback/slack?code=c&state=forged").expect(302);
      expect((await flash(b)).error).toContain("expired");
      await start();
      await b.get("/integrations/callback/slack?code=c").expect(302);
      expect((await flash(b)).error).toContain("expired");
      // The state of one app is not good for another.
      const state = await start();
      await b.get(`/integrations/callback/github?code=c&state=${state}`).expect(302);
      expect((await flash(b)).error).toContain("expired");
      await b.get(`/integrations/callback/slack?code=c&state=${state}`).expect(302);
      expect((await flash(b)).error).toContain("expired");
      expect(calls).toHaveLength(0);
      expect(await h.db.integrations.count()).toBe(0);
    });

    it("says what went wrong when the person refuses or the app is not set up", async () => {
      fake(() => ({ ok: false, error: "invalid_code" }));
      const { b } = await h.signedIn();
      expect((await signIn(b, "slack")).flash.error).toContain("Connection failed");
      await b.get("/integrations/callback/slack?error=access_denied").expect(302);
      expect((await flash(b)).error).toContain("cancelled");
      delete process.env.SLACK_CLIENT_ID;
      expect((await b.get("/integrations/connect/slack").expect(302)).headers.location).toBe("/integrations");
      expect((await flash(b)).error).toContain("not configured");
      expect(((await b.get("/api/connectors")).body as Row[]).find((r) => r.app === "slack")!.login).toBe(false);
    });

    it("keeps one account of an app, and as many mailboxes as people want", async () => {
      let person = "one";
      fake(({ path }) => (path.includes("access") ? { access_token: "t", team: { id: person, name: person } } : path.endsWith("/token") ? { access_token: "t", expires_in: 3600, refresh_token: "r" } : { mail: `${person}@example.com` }));
      const { b, org } = await h.signedIn();
      for (person of ["one", "two"]) {
        await signIn(b, "slack");
        await signIn(b, "outlook");
      }
      const left = async (identifier: string) => (await h.db.integrations.findMany({ where: { organization_id: org.id, identifier }, orderBy: { provider_identifier: "asc" } })).map((r) => r.provider_identifier);
      expect(await left("slack")).toEqual(["two"]);
      expect(await left("outlook")).toEqual(["one@example.com", "two@example.com"]);
    });

    it("is for admins only", async () => {
      const { org } = await h.signedIn();
      const { b } = await h.signedIn("mina@example.com", "MANAGER", org.id);
      const { id } = await card(org.id, "slack");
      expect((await b.get("/integrations/connect/slack").expect(302)).headers.location).toBe("/integrations");
      expect((await flash(b)).error).toContain("Only admins");
      await b.get("/api/connectors").expect(403);
      await b.get("/api/integrations/health").expect(403);
      await b.post(`/api/integrations/${id}/test`).expect(403);
      await b.patch(`/api/integrations/${id}/disable`).expect(403);
      await b.del(`/api/integrations/${id}`).expect(403);
      await b.post("/api/integrations/connect/bluesky", { handle: "a", app_password: "b" }).expect(403);
      await b.get("/api/integrations/overview").expect(200);
    });
  });

  describe("renewing", () => {
    it("renews once when two requests come at the same moment", async () => {
      let turn = 0;
      const calls = fake(() => ({ access_token: `new${++turn}`, refresh_token: `r${turn + 1}`, expires_in: 3600 }));
      const { org } = await h.signedIn();
      const zoom = await card(org.id, "zoom", { refresh_token: "r1", token_expiration: inMinutes(1) });
      const provider = h.app.get(Registry).get("zoom");
      const both = await Promise.all([provider.refreshToken(zoom), provider.refreshToken(zoom)]);
      expect(calls).toHaveLength(1);
      expect(calls[0].body).toMatchObject({ grant_type: "refresh_token", refresh_token: "r1" });
      expect(both.map((c) => c.access_token)).toEqual(["new1", "new1"]);
      expect(store.open(await row(zoom.id))).toMatchObject({ access_token: "new1", refresh_token: "r2" });
    });

    it("renews what ends soon, and tells the admins once when the permission is over", async () => {
      const calls = fake(({ body }) => (body.refresh_token === "dead" ? { status: 400, error: "invalid_grant" } : body.refresh_token === "down" ? { status: 503 } : { access_token: "fresh", expires_in: 3600 }));
      const { org } = await h.signedIn();
      const soon = { token_expiration: inMinutes(20) };
      const good = await card(org.id, "zoho", { refresh_token: "good", ...soon });
      const dead = await card(org.id, "hubspot", { refresh_token: "dead", ...soon });
      const down = await card(org.id, "asana", { refresh_token: "down", ...soon });
      await card(org.id, "pipedrive", { refresh_token: "later", token_expiration: inMinutes(600) });
      const off = await card(org.id, "airtable", { refresh_token: "off", ...soon });
      await h.db.integrations.update({ where: { id: off.id }, data: { disabled: true } });
      await health.renew();
      await health.renew();
      expect(calls.map((c) => c.body.refresh_token ?? c.headers.get("authorization")).sort()).toEqual(["dead", "down", "down", "good"]);
      expect(store.open(await row(good.id)).access_token).toBe("fresh");
      expect(await row(dead.id)).toMatchObject({ status: "expired", error_code: "access_refused" });
      expect(await row(down.id)).toMatchObject({ status: "connected", error_code: "provider_unavailable" });
      const told = await h.db.notifications.findMany({ where: { type: "integration_expired" } });
      expect(told).toHaveLength(1);
      expect(JSON.stringify(told[0])).toContain("HubSpot (hubspot) has to be connected again.");
    });

    it("is healthy again after the person signs in once more", async () => {
      fake(({ path }) => (path.includes("access") ? { access_token: "t2", team: { id: "T1", name: "Team" } } : { ok: true }));
      const { b, org } = await h.signedIn();
      const old = await card(org.id, "slack", { provider_identifier: "T1" });
      await h.db.integrations.update({ where: { id: old.id }, data: { status: "expired", error_code: "token_invalid", last_error: "x" } });
      await signIn(b, "slack");
      expect(await row(old.id)).toMatchObject({ status: "connected", error_code: null, last_error: null });
    });
  });

  describe("disconnecting", () => {
    it("wipes the keys and takes the address back from Telegram, also when Telegram is down", async () => {
      const { b, org } = await h.signedIn();
      for (const status of [200, 503]) {
        const calls = fake(() => ({ status }));
        const bot = await card(org.id, "telegram", { provider_identifier: `b${status}`, access_token: "12:abc", refresh_token: "r", additional_settings: { login: "own", secret: "s" } });
        await b.del(`/api/integrations/${bot.id}`).expect(200);
        expect(calls.map((c) => c.path)).toEqual(["api.telegram.org/bot12:abc/deleteWebhook"]);
        expect(await h.db.integrations.findFirstOrThrow({ where: { id: bot.id, deleted_at: { not: null } } })).toMatchObject({ access_token: null, refresh_token: null, token_expiration: null, additional_settings: {} });
      }
    });

    it("never touches the connection of another workspace", async () => {
      const other = await h.signedIn("other@example.com");
      const { b } = await h.signedIn();
      const { id } = await card(other.org.id, "slack");
      await b.del(`/api/integrations/${id}`).expect(404);
      await b.post(`/api/integrations/${id}/test`).expect(404);
      expect((await row(id)).deleted_at).toBeNull();
    });
  });

  describe("channels with a key", () => {
    it("points a Telegram bot here, and refuses a wrong token", async () => {
      let good = true;
      const calls = fake(({ path }) => (path.endsWith("getMe") ? (good ? { ok: true, result: { id: 12, first_name: "Maya Bot", username: "maya_bot" } } : { status: 401, ok: false }) : { ok: true }));
      const { b, org } = await h.signedIn();
      expect((await b.post("/api/connectors/telegram", { bot_token: "12:abc" }).expect(200)).body).toEqual({ status: "ok", checked: true, account: "maya_bot", receives: true });
      const saved = await h.db.integrations.findFirstOrThrow({ where: { organization_id: org.id } });
      expect(calls[1]).toMatchObject({ path: "api.telegram.org/bot12:abc/setWebhook", body: { url: appUrl(`/webhooks/telegram/${saved.id}`), secret_token: telegramSecret(saved.id) } });
      good = false;
      expect((await b.post("/api/connectors/telegram", { bot_token: "12:bad" }).expect(422)).body).toMatchObject({ reason_code: "KEY_REJECTED", errors: { bot_token: [expect.any(String)] } });
      await b.post("/api/connectors/telegram", { bot_token: "../12" }).expect(422);
      expect(store.open(await row(saved.id)).access_token).toBe("12:abc");
    });

    it("sends the text messages of a Twilio number here, or says where to point them", async () => {
      let numbers: object[] = [{ sid: "PN1", phone_number: "+15005550006" }];
      const calls = fake(({ path }) => (path.includes("IncomingPhoneNumbers.json") ? { incoming_phone_numbers: numbers } : { friendly_name: "Maya" }));
      const { b } = await h.signedIn();
      const keys = { account_sid: "AC1", auth_token: "tw", from: "+1 500 555 0006" };
      const { body } = await b.post("/api/connectors/twilio_sms", keys).expect(200);
      const saved = await h.db.integrations.findFirstOrThrow({ where: { identifier: "twilio_sms" } });
      const address = appUrl(`/webhooks/sms/${saved.id}`);
      expect(body).toMatchObject({ checked: true, account: "+15005550006", receives: true, address });
      expect(calls.at(-1)).toMatchObject({ method: "POST", path: "api.twilio.com/2010-04-01/Accounts/AC1/IncomingPhoneNumbers/PN1.json", body: { SmsUrl: address, SmsMethod: "POST" } });
      numbers = [];
      expect((await b.post("/api/connectors/twilio_sms", keys).expect(200)).body).toMatchObject({ receives: false, address });
      expect((await b.post("/api/connectors/twilio_sms", { ...keys, from: "12" }).expect(422)).body.errors).toHaveProperty("from");
      expect((await b.post("/api/connectors/twilio_sms", { ...keys, account_sid: "SK1" }).expect(422)).body.errors).toHaveProperty("account_sid");
    });

    it("keeps a SendGrid key and the address, also when SendGrid is down for a moment", async () => {
      let status = 200;
      fake(() => ({ status, scopes: ["mail.send"] }));
      const { b } = await h.signedIn();
      expect((await b.post("/api/connectors/sendgrid", { api_key: "SG.1", from_address: "Hello@Example.com" }).expect(200)).body).toEqual({ status: "ok", checked: true, account: "hello@example.com" });
      status = 503;
      expect((await b.post("/api/connectors/sendgrid", { api_key: "SG.2", from_address: "hello@example.com" }).expect(200)).body.checked).toBeNull();
      expect(await h.db.integrations.count({ where: { identifier: "sendgrid" } })).toBe(1);
      status = 401;
      await b.post("/api/connectors/sendgrid", { api_key: "SG.3", from_address: "hello@example.com" }).expect(422);
      expect((await b.post("/api/connectors/sendgrid", { api_key: "SG.3", from_address: "hello" }).expect(422)).body.errors).toHaveProperty("from_address");
    });

    it("runs a WhatsApp number of the customer's own app", async () => {
      const calls = fake(({ path, method }) => {
        if (path.endsWith("/debug_token")) return { data: { granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["W1"] }] } };
        if (path.endsWith("/W1/phone_numbers")) return { data: [{ id: "100" }] };
        if (path.endsWith("/subscribed_apps") && method === "POST") return { success: true };
        if (path.endsWith("/100")) return { id: "100", display_phone_number: "+20 100", verified_name: "Maya" };
        return { data: [] };
      });
      const { b, org } = await h.signedIn();
      expect((await b.post("/api/connectors/whatsapp", { phone_number_id: "100", access_token: "perm" }).expect(200)).body).toMatchObject({ checked: true, receives: true });
      expect(await h.db.integrations.findFirstOrThrow({ where: { organization_id: org.id } })).toMatchObject({ identifier: "whatsapp", provider_identifier: "100", name: "Maya", additional_settings: { waba_id: "W1", login: "own" } });
      expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/W1/subscribed_apps"))).toBe(true);
    });

    it("has no form for an app that is only signed in to", async () => {
      const { b } = await h.signedIn();
      await b.post("/api/connectors/google", { api_token: "x" }).expect(404);
      await b.post("/api/connectors/constructor", {}).expect(404);
    });
  });

  describe("how a connection is doing", () => {
    it("reads the reason of a refusal", () => {
      const of = (status: number, error?: unknown) => { const v = judge({ status, json: { error } }); return [v.code, v.fatal, v.transient]; };
      const meta = (code: number, error_subcode?: number) => ({ type: "OAuthException", code, error_subcode });
      expect(of(400, meta(190, 463))).toEqual(["token_expired", true, false]);
      expect(of(400, meta(190, 460))).toEqual(["password_changed", true, false]);
      expect(of(400, meta(190, 458))).toEqual(["app_removed", true, false]);
      expect(of(400, meta(190))).toEqual(["token_invalid", true, false]);
      expect(of(400, meta(4))).toEqual(["rate_limited", false, true]);
      expect(of(500, meta(2))).toEqual(["provider_unavailable", false, true]);
      expect(of(403, meta(200))).toEqual(["missing_permission", false, false]);
      expect(of(400, "invalid_grant")).toEqual(["access_refused", true, false]);
      expect(of(401, "invalid_client")).toEqual(["invalid_client", false, false]);
      expect(of(401)).toEqual(["token_invalid", true, false]);
      expect(of(403)).toEqual(["missing_permission", false, false]);
      expect(of(429)).toEqual(["rate_limited", false, true]);
      expect(of(502)).toEqual(["provider_unavailable", false, true]);
    });

    it("answers the button Test, and marks a dead connection", async () => {
      let answer: object = { id: "1" };
      fake(() => answer);
      const { b, org } = await h.signedIn();
      const fb = await card(org.id, "facebook");
      const test = async (id: string) => (await b.post(`/api/integrations/${id}/test`).expect(200)).body;
      expect(await test(fb.id)).toEqual({ status: "ok", reason_code: "connected" });
      answer = { status: 400, error: { type: "OAuthException", code: 4 } };
      expect(await test(fb.id)).toMatchObject({ status: "error", reason_code: "rate_limited", transient: true });
      expect((await row(fb.id)).status).toBe("connected");
      answer = { status: 400, error: { type: "OAuthException", code: 190, error_subcode: 460 } };
      expect(await test(fb.id)).toMatchObject({ status: "error", reason_code: "password_changed", transient: false });
      expect((await b.get("/api/integrations")).body[0]).toMatchObject({ status: "expired", needs_reconnect: ["token"] });
      answer = { id: "1" };
      await test(fb.id);
      expect((await b.get("/api/integrations")).body[0]).toMatchObject({ status: "connected", needs_reconnect: null });
      await b.patch(`/api/integrations/${fb.id}/disable`).expect(200);
      expect(await test(fb.id)).toMatchObject({ reason_code: "not_connected" });
    });

    it("does not ask anybody about a connection without a sign-in", async () => {
      const calls = fake(() => ({}));
      const { b, org } = await h.signedIn();
      const { id } = await card(org.id, "facebook", { access_token: null });
      expect((await b.post(`/api/integrations/${id}/test`).expect(200)).body).toMatchObject({ status: "error", reason_code: "token_expired" });
      expect(calls).toHaveLength(0);
    });

    it("never spends the allowance of X on a check", async () => {
      const calls = fake(() => ({}));
      const { b, org } = await h.signedIn();
      const x = await card(org.id, "twitter", { refresh_token: "r", token_expiration: inMinutes(90) });
      expect((await b.post(`/api/integrations/${x.id}/test`).expect(200)).body).toEqual({ status: "ok", reason_code: "unchecked" });
      expect(calls).toHaveLength(0);
    });

    it("says when the messages of customers do not arrive", async () => {
      let apps: object[] = [];
      fake(({ path }) => (path.endsWith("subscribed_apps") ? { data: apps } : { id: "1", platform_type: "CLOUD_API" }));
      const { b, org } = await h.signedIn();
      const wa = await card(org.id, "whatsapp", { additional_settings: { waba_id: "W1" } });
      const all = async () => (await b.get("/api/integrations/health").expect(200)).body as Row;
      expect((await all())[wa.id]).toEqual({ level: "warning", checks: [{ what: "login", state: "ok", code: null }, { what: "delivery", state: "ok", code: null }, { what: "inbound", state: "warning", code: "webhook_missing" }] });
      apps = [{ id: "app" }];
      // The page may be opened often, so the answer is kept for two minutes. The button asks again.
      expect((await all())[wa.id].level).toBe("warning");
      expect((await b.post(`/api/integrations/${wa.id}/test`).expect(200)).body.status).toBe("ok");
      expect((await all())[wa.id].level).toBe("ok");
    });

    it("looks at the lasting sign-ins every six hours, and believes only a clear no", async () => {
      fake(({ auth }) => (auth === "Bearer gone" ? { status: 401 } : auth === "Bearer busy" ? { status: 429 } : { login: "noor", id: 7 }));
      const { org } = await h.signedIn();
      const oauth = { login: "oauth" };
      const gone = await card(org.id, "github", { access_token: "gone", additional_settings: oauth });
      const busy = await card(org.id, "asana", { access_token: "busy", additional_settings: oauth });
      const key = await card(org.id, "notion", { access_token: JSON.stringify({ api_token: "gone" }), additional_settings: { login: "key" } });
      const soon = await card(org.id, "hubspot", { access_token: "gone", token_expiration: inMinutes(60), additional_settings: oauth });
      const far = await card(org.id, "threads", { access_token: "ok", token_expiration: new Date(Date.now() + 30 * DAY) });
      await health.sweep();
      await health.sweep();
      expect(await row(gone.id)).toMatchObject({ status: "expired", error_code: "token_invalid" });
      expect(await row(busy.id)).toMatchObject({ status: "connected", error_code: "rate_limited" });
      expect(await row(key.id)).toMatchObject({ status: "expired", error_code: "key_rejected" });
      expect(await row(soon.id)).toMatchObject({ status: "connected", checked_at: null });
      expect((await row(far.id)).checked_at).not.toBeNull();
      expect(await h.db.notifications.count({ where: { type: "integration_expired" } })).toBe(2);
    });

    it("counts what the page shows", async () => {
      const { b, org } = await h.signedIn();
      const read = async () => (await b.get("/api/integrations/overview").expect(200)).body as Record<string, number>;
      const empty = await read();
      const networks = h.app.get(Registry).all().filter((p) => !p.service && !APP_GROUPS.some((g) => g.apps.includes(p.identifier))).length;
      expect(empty).toMatchObject({ connected: 0, catalogue: networks + Object.keys(SERVICES).length + Object.keys(CONNECTORS).length, categories: APP_GROUPS.length + 4 });
      await card(org.id, "slack");
      await card(org.id, "slack", { provider_identifier: "second" });
      const off = await card(org.id, "github");
      await h.db.integrations.update({ where: { id: off.id }, data: { disabled: true } });
      expect(await read()).toEqual({ ...empty, connected: 1, available: empty.available - 1 });
      // Without keys of the platform, only apps with a form of their own are left.
      delete process.env.ZOOM_CLIENT_ID;
      expect((await read()).available).toBe(empty.available - 2);
      // Every app of the list has a place on the page.
      expect(APP_GROUPS.flatMap((g) => g.apps).sort()).toEqual([...Object.keys(SERVICES), ...Object.keys(CONNECTORS)].sort());
    });

    it("says which networks the platform still has to set up", async () => {
      const { b } = await h.signedIn();
      const providers = (await b.get("/api/integrations/providers").expect(200)).body as Row[];
      const ready = (id: string) => providers.find((p) => p.identifier === id)?.ready;
      expect([ready("facebook"), ready("bluesky"), ready("pinterest")]).toEqual([true, true, false]);
      expect(providers.map((p) => p.identifier)).not.toContain("zoho");
    });
  });

  describe("Meta", () => {
    const signed = (payload: object, secret = "fb-secret") => {
      const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
      return `${createHmac("sha256", secret).update(body).digest("base64url")}.${body}`;
    };
    const ask = (signed_request?: string) => request(h.app.getHttpServer()).post("/api/webhooks/meta-data-deletion").type("form").send(signed_request ? { signed_request } : {});

    it("cuts off what a person connected when they ask Meta to delete their data", async () => {
      fake(() => ({ success: true }));
      const { org } = await h.signedIn();
      const mine = await card(org.id, "facebook", { provider_identifier: "P1" });
      const page = await card(org.id, "messenger", { provider_identifier: "page1", additional_settings: { meta_user_id: "P1" } });
      const other = await card(org.id, "facebook", { provider_identifier: "P2" });
      const { body } = await ask(signed({ algorithm: "HMAC-SHA256", user_id: "P1" })).expect(200);
      expect(body.url).toContain(body.confirmation_code);
      expect(await h.db.integrations.findMany({ where: { organization_id: org.id }, select: { id: true } })).toEqual([{ id: other.id }]);
      const removed = await h.db.integrations.findMany({ where: { id: { in: [mine.id, page.id] }, deleted_at: { not: null } } });
      expect(removed.map((r) => r.access_token)).toEqual([null, null]);
      const status = await request(h.app.getHttpServer()).get(`/api/webhooks/meta-data-deletion?id=${body.confirmation_code}`).expect(200);
      expect(status.text).toContain("completed");
      // The code is random and may hold any two letters.
      expect(status.text.replaceAll(body.confirmation_code, "")).not.toContain("P1");
      await request(h.app.getHttpServer()).get("/api/webhooks/meta-data-deletion?id=<b>x</b>").expect(404);
    });

    it("refuses a request that Meta did not sign", async () => {
      const { org } = await h.signedIn();
      await card(org.id, "facebook", { provider_identifier: "P1" });
      for (const bad of [undefined, "x", "a.b", signed({ user_id: "P1" }, "guess"), signed({})]) expect((await ask(bad).expect(400)).body).toEqual({ error: "invalid_signed_request" });
      expect(await h.db.integrations.count()).toBe(1);
      expect(await h.db.meta_deletion_requests.count({ where: { meta_user_id: "P1", detail: { path: ["count"], equals: 0 } } })).toBe(0);
    });

    it("subscribes the app from the command line", async () => {
      const calls = fake(({ body }) => (body.object === "page" ? { status: 400, error: { message: "no permission" } } : { success: true }));
      expect(await subscribeApp()).toEqual([{ object: "whatsapp_business_account", ok: true, error: null }, { object: "page", ok: false, error: "no permission" }, { object: "instagram", ok: true, error: null }]);
      expect(calls[0].body).toMatchObject({ callback_url: appUrl("/webhooks/meta"), verify_token: "verify-me", access_token: "fb1|fb-secret" });
      await expect(subscribeApp("constructor")).rejects.toThrow("Unknown kind");
      delete process.env.META_WEBHOOK_VERIFY_TOKEN;
      await expect(subscribeApp()).rejects.toThrow("must all be set");
    });
  });

  describe("Zoho", () => {
    let zoho: ZohoSync;
    beforeAll(() => { zoho = h.app.get(ZohoSync); });
    const connected = (org: string, settings: Prisma.InputJsonObject = {}) =>
      card(org, "zoho", { access_token: "zt", token_expiration: inMinutes(300), additional_settings: { login: "oauth", api_domain: "https://www.zohoapis.eu", sync_from: new Date(Date.now() - DAY).toISOString(), ...settings } });
    const person = (id: string, data: object = {}) => ({ id, Full_Name: `Person ${id}`, Last_Name: id, Email: `p${id}@example.com`, Phone: null, Modified_Time: new Date().toISOString(), ...data });
    /** What Zoho holds, and what it was sent. */
    const crm = (lists: { Contacts?: object[]; Leads?: object[] }) =>
      fake(({ path, method, body }: Call) => {
        if (method === "POST") return { data: (body.data as Row[]).map((r, i) => (r.Email === "bad@example.com" ? { code: "INVALID_DATA", message: "bad email" } : { code: "SUCCESS", details: { id: r.id ?? `z${i + 1}` } })) };
        return { data: path.endsWith("/Contacts") ? (lists.Contacts ?? []) : (lists.Leads ?? []), info: { more_records: false } };
      });
    const people = (org: string) => h.db.crm_contacts.findMany({ where: { organization_id: org }, orderBy: { name: "asc" } });

    it("brings customers and leads, and sends nothing of that back", async () => {
      const calls = crm({ Contacts: [person("1")], Leads: [person("2", { Company: "Acme", Lead_Source: "Web" })] });
      const { org } = await h.signedIn();
      await connected(org.id);
      await zoho.pullAll();
      expect(calls[0]).toMatchObject({ path: "www.zohoapis.eu/crm/v6/Contacts", auth: "Zoho-oauthtoken zt" });
      expect(await people(org.id)).toMatchObject([{ name: "Person 1", zoho_id: "1", zoho_module: "Contacts", lead_status: null }, { name: "Person 2", zoho_id: "2", zoho_module: "Leads", lead_status: "new", company: "Acme", source: "Web" }]);
      calls.length = 0;
      await zoho.pushAll();
      expect(calls).toHaveLength(0);
      // The second round only asks for what changed since.
      await zoho.pullAll();
      expect(calls.every((c) => Boolean(c.headers.get("if-modified-since")))).toBe(true);
      expect(await people(org.id)).toHaveLength(2);
    });

    it("sends what changed here once, and leaves older people alone", async () => {
      const calls = crm({});
      const { org } = await h.signedIn();
      await connected(org.id);
      const long = new Date(Date.now() - 30 * DAY);
      await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Old", updated_at: long } });
      const lead = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Lead", email: "lead@example.com", lead_status: "new" } });
      const bad = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Bad", email: "bad@example.com", lead_status: "new" } });
      const customer = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Customer", zoho_id: "77", zoho_module: "Contacts", lead_status: null } });
      await zoho.pushAll();
      const sent = calls.map((c) => [c.path.split("/v6/")[1], (c.body.data as Row[]).map((r) => r.Last_Name).sort()]);
      expect(sent).toEqual([["Contacts/upsert", ["Customer"]], ["Leads/upsert", ["Bad", "Lead"]]]);
      expect(calls[0].body.data[0].id).toBe("77");
      expect((await h.db.crm_contacts.findUniqueOrThrow({ where: { id: lead.id } })).zoho_module).toBe("Leads");
      expect((await h.db.crm_contacts.findUniqueOrThrow({ where: { id: bad.id } })).zoho_id).toBeNull();
      calls.length = 0;
      await zoho.pushAll();
      expect(calls).toHaveLength(0);
      await h.db.crm_contacts.update({ where: { id: customer.id }, data: { phone: "+201000000009", updated_at: new Date() } });
      await zoho.pushAll();
      expect(calls).toHaveLength(1);
      expect(calls[0].body.data).toMatchObject([{ id: "77", Phone: "+201000000009" }]);
    });

    it("lets the last change win, and an empty answer erases nothing", async () => {
      const { org } = await h.signedIn();
      await connected(org.id);
      const ours = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Ours", email: "p1@example.com", phone: "+201000000001", updated_at: new Date(Date.now() - 60 * MINUTE) } });
      const now = () => h.db.crm_contacts.findUniqueOrThrow({ where: { id: ours.id } });
      crm({ Contacts: [person("1", { Modified_Time: new Date(Date.now() - 120 * MINUTE).toISOString() })] });
      await zoho.pullAll(org.id);
      // Ours is newer: only the number of Zoho is kept, so it goes there as the same person.
      expect(await now()).toMatchObject({ name: "Ours", zoho_id: "1" });
      const sent = crm({});
      await zoho.pushAll();
      expect(sent[0].body.data).toMatchObject([{ id: "1", Last_Name: "Ours" }]);
      crm({ Contacts: [person("1", { Email: null, Modified_Time: inMinutes(5).toISOString() })] });
      await zoho.pullAll(org.id);
      expect(await now()).toMatchObject({ name: "Person 1", email: "p1@example.com", phone: "+201000000001" });
      expect(await people(org.id)).toHaveLength(1);
    });

    it("keeps going when one workspace fails", async () => {
      const first = await h.signedIn("a@example.com");
      const second = await h.signedIn("b@example.com");
      await connected(first.org.id, { api_domain: "https://www.zohoapis.in" });
      await connected(second.org.id);
      fake(({ path }) => (path.startsWith("www.zohoapis.in") ? { status: 500 } : { data: path.endsWith("/Contacts") ? [person("5")] : [] }));
      await zoho.pullAll();
      expect(await people(second.org.id)).toHaveLength(1);
      expect(await people(first.org.id)).toHaveLength(0);
    });

    it("finds and saves records for the automations and the assistant", async () => {
      const calls = fake(({ method }) => (method === "POST" ? { data: [{ code: "SUCCESS", action: "insert", details: { id: "900" } }] } : { data: [{ id: "5", Last_Name: "Noor" }] }));
      const { org } = await h.signedIn();
      const run = async (name: string, input: object) => (await h.app.get(ActionRegistry).run({ organizationId: org.id, me: null, via: "flow" }, "Zoho", name, input)) as Row;
      const code = async (name: string, input: object) => (await run(name, input).then(() => null, (e) => e))?.getResponse().reason_code;
      expect(await code("find_records", { module: "leads" })).toBe("MISSING_EXTERNAL_CREDS");
      await connected(org.id);
      expect(await run("find_records", { module: "leads", email: "a(b)@example.com" })).toMatchObject({ status: "ok", count: 1, first_id: "5" });
      expect(calls[0].path).toBe("www.zohoapis.eu/crm/v6/Leads/search");
      expect(calls[0].query.get("criteria")).toBe("(Email:equals:a\\(b\\)@example.com)");
      expect(await run("upsert_record", { module: "contacts", name: "Noor", email: "n@example.com" })).toMatchObject({ id: "900", action: "insert" });
      expect(calls[1]).toMatchObject({ path: "www.zohoapis.eu/crm/v6/Contacts/upsert", body: { data: [{ Last_Name: "Noor", Email: "n@example.com" }] } });
      expect(await code("upsert_record", { module: "Leads" })).toBe("VALIDATION");
    });

    it("only gives the token to servers of Zoho", async () => {
      const calls = crm({});
      const { org } = await h.signedIn();
      await connected(org.id, { api_domain: "https://zohoapis.com.evil.example" });
      await zoho.pullAll(org.id);
      expect(calls.map((c) => c.path.split("/")[0])).toEqual(["www.zohoapis.com", "www.zohoapis.com"]);
    });
  });
});
