import { lookup } from "dns/promises";
import type { Prisma } from "@prisma/client";
import { FlowRuns } from "../src/business/automations/runs.service";
import { ActionRegistry } from "../src/business/actions/registry";
import { Cache } from "../src/common/redis";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { CONNECTORS, HIDDEN, SERVICES } from "../src/shared/connectors";
import type { Browser, Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

// The names of the apps lead to a public address without asking the internet.
jest.mock("dns/promises", () => ({ lookup: jest.fn() }));
const PRIVATE = ["localhost", "127.0.0.1", "10.0.0.5", "inside.example.com"];

describe("apps of other companies", () => {
  let h: Harness;
  let runs: FlowRuns;
  const env = environment();
  const { runner } = books(() => h);
  const { act, done } = runner("smart-automations");

  beforeAll(async () => {
    h = await startApp();
    runs = h.app.get(FlowRuns);
  });
  beforeEach(async () => {
    env.start();
    jest.mocked(lookup).mockImplementation((async (host: string) => [{ address: PRIVATE.includes(host) ? "10.0.0.5" : "93.184.216.34", family: 4 }]) as never);
    await h.reset();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    await h.app.close();
  });

  const stored = (org: string, app: string, values: Record<string, string>) =>
    h.app.get(IntegrationsService).create(org, app, { name: app, provider_identifier: app, access_token: JSON.stringify(values), additional_settings: { login: "key" } });
  const signedInto = (org: string, app: string, token: string, settings: Prisma.InputJsonObject = {}, ends?: Date) =>
    h.app.get(IntegrationsService).create(org, app, { name: app, provider_identifier: app, access_token: token, token_expiration: ends ?? null, additional_settings: settings });
  /** The way an automation and the agent do it. */
  const run = async (org: string, name: string, input: object, engine = "Connectors") => (await h.app.get(ActionRegistry).run({ organizationId: org, me: null, via: "flow" }, engine, name, input)) as Row;
  const code = async (org: string, name: string, input: object, engine = "Connectors") => {
    const error = await run(org, name, input, engine).then(() => null, (e) => e);
    if (!error) throw new Error(`${name} was not refused`);
    return error.getResponse() as Row;
  };
  const start = async () => (await h.signedIn()).org.id;

  describe("connecting", () => {
    it("keeps the key encrypted, and never gives it back", async () => {
      const calls = fake(() => ({ login: "noor" }));
      const { b, org } = await h.signedIn();
      expect((await b.post("/api/connectors/github", { api_token: " ghp_secret ", other: "x" }).expect(200)).body).toEqual({ status: "ok", checked: true, account: "noor" });
      expect(calls[0]).toMatchObject({ path: "api.github.com/user", auth: "Bearer ghp_secret" });
      const row = await h.db.integrations.findFirstOrThrow({ where: { organization_id: org.id } });
      expect(JSON.stringify(row)).not.toContain("ghp_secret");
      expect(JSON.parse(h.app.get(IntegrationsService).open(row).access_token!)).toEqual({ api_token: "ghp_secret" });
      const list = (await b.get("/api/connectors").expect(200)).body as Row[];
      expect(list.map((r) => r.app)).toEqual([...Object.keys(SERVICES), ...Object.keys(CONNECTORS)]);
      expect(list.find((r) => r.app === "github")!.connection).toMatchObject({ account: "noor", checked: true, disabled: false });
      expect(JSON.stringify(list)).not.toContain("ghp_secret");
      // It is not a channel to post on.
      expect((await b.get("/api/integrations").expect(200)).body).toEqual([]);
      expect((await b.get("/api/integrations?organic=1").expect(200)).body).toEqual([]);
    });

    it("says that a key is wrong, but keeps it, and changes the same card the next time", async () => {
      let status = 401;
      fake(() => ({ status, name: "Bot" }));
      const { b, org } = await h.signedIn();
      expect((await b.post("/api/connectors/notion", { api_token: "bad" }).expect(200)).body).toMatchObject({ checked: false });
      status = 200;
      expect((await b.post("/api/connectors/notion", { api_token: "good" }).expect(200)).body).toMatchObject({ checked: true, account: "Bot" });
      status = 503;
      expect((await b.post("/api/connectors/notion", { api_token: "good" }).expect(200)).body).toMatchObject({ checked: null });
      expect(await h.db.integrations.count({ where: { organization_id: org.id } })).toBe(1);
    });

    it("asks for every field, a safe address and an app that exists", async () => {
      const calls = fake(() => ({}));
      const { b, org } = await h.signedIn();
      expect((await b.post("/api/connectors/trello", { api_key: "k" }).expect(422)).body.errors).toHaveProperty("token");
      expect((await b.post("/api/connectors/slack", { webhook_url: "http://hooks.slack.com/x" }).expect(422)).body.errors).toHaveProperty("webhook_url");
      expect((await b.post("/api/connectors/discord", { webhook_url: "https://inside.example.com/x" }).expect(422)).body.reason_code).toBe("HOST_NOT_ALLOWED");
      expect((await b.post("/api/connectors/mailchimp", { api_key: "keywithoutdc" }).expect(422)).body.errors).toHaveProperty("api_key");
      await b.post("/api/connectors/constructor", { api_token: "x" }).expect(404);
      const { b: member } = await h.signedIn("m@example.com", "MANAGER", org.id);
      await member.get("/api/connectors").expect(403);
      await member.post("/api/connectors/github", { api_token: "x" }).expect(403);
      expect(calls).toEqual([]);
      expect(await h.db.integrations.count()).toBe(0);
    });

    it("stops working when it is switched off or disconnected, and deletes the key", async () => {
      fake(() => ({ id: "cus_1" }));
      const { b, org } = await h.signedIn();
      await b.post("/api/connectors/stripe", { secret_key: "rk_1" }).expect(200);
      const { id } = await h.db.integrations.findFirstOrThrow();
      const make = { email: "a@b.com" };
      expect(await run(org.id, "stripe_create_customer", make)).toMatchObject({ id: "cus_1" });
      await b.patch(`/api/integrations/${id}/disable`).expect(200);
      expect((await code(org.id, "stripe_create_customer", make)).reason_code).toBe("MISSING_EXTERNAL_CREDS");
      await b.patch(`/api/integrations/${id}/enable`).expect(200);
      await b.del(`/api/integrations/${id}`).expect(200);
      expect((await code(org.id, "stripe_create_customer", make)).reason_code).toBe("MISSING_EXTERNAL_CREDS");
      expect((await h.db.integrations.findFirstOrThrow({ where: { id, deleted_at: undefined } })).access_token).toBeNull();
      const other = await h.signedIn("o@example.com");
      await b.post("/api/connectors/stripe", { secret_key: "rk_1" }).expect(200);
      expect((await code(other.org.id, "stripe_create_customer", make)).reason_code).toBe("MISSING_EXTERNAL_CREDS");
    });
  });

  describe("where the key comes from", () => {
    it("prefers the one on the step, then the sign-in, then the stored one", async () => {
      const calls = fake(() => ({ results: [{ id: "9" }] }));
      const org = await start();
      const find = { email: "a@b.com" };
      expect((await code(org, "hubspot_find_contact", find)).message).toBe("Connect HubSpot in Integrations first.");
      await stored(org, "hubspot", { api_token: "key_tok" });
      await run(org, "hubspot_find_contact", find);
      await h.db.integrations.deleteMany();
      await signedInto(org, "hubspot", "oauth_tok");
      await run(org, "hubspot_find_contact", find);
      await run(org, "hubspot_find_contact", { ...find, token: "inline_tok" });
      expect(calls.map((c) => c.auth)).toEqual(["Bearer key_tok", "Bearer oauth_tok", "Bearer inline_tok"]);
    });

    it("does not use a sign-in that ended", async () => {
      const calls = fake(() => ({}));
      const org = await start();
      await signedInto(org, "asana", "old", {}, new Date(Date.now() - 1000));
      expect((await code(org, "asana_create_task", { project_id: "P", name: "n" })).reason_code).toBe("MISSING_EXTERNAL_CREDS");
      expect(calls).toEqual([]);
    });
  });

  describe("what is sent, and what comes back", () => {
    it("Airtable", async () => {
      const calls = fake((c) => (c.method === "POST" ? { id: "rec123", fields: { Name: "Acme" } } : { records: [{ id: "rec1" }, { id: "rec2" }] }));
      const org = await start();
      const to = { token: "pat", base_id: "appABC", table: "My leads" };
      expect(await run(org, "airtable_create", { ...to, fields: { Name: "Acme", Stage: "New" } })).toEqual({ status: "ok", id: "rec123", fields: { Name: "Acme" }, created: true });
      expect(calls[0]).toMatchObject({ path: "api.airtable.com/v0/appABC/My%20leads", auth: "Bearer pat", body: { fields: { Name: "Acme", Stage: "New" }, typecast: true } });
      expect(await run(org, "airtable_find", { ...to, filter: "{Stage}='New'", max: 5 })).toMatchObject({ count: 2, first_id: "rec1" });
      expect(Object.fromEntries(calls[1].query)).toEqual({ filterByFormula: "{Stage}='New'", maxRecords: "5" });
      await run(org, "airtable_find", { ...to, max: 5000 });
      expect(calls[2].query.get("maxRecords")).toBe("100");
      expect(await code(org, "airtable_create", { ...to, fields: {} })).toMatchObject({ reason_code: "VALIDATION", errors: { fields: expect.anything() } });
      expect(await code(org, "airtable_find", { token: "pat" })).toMatchObject({ reason_code: "VALIDATION", errors: { base_id: expect.anything(), table: expect.anything() } });
      expect(calls).toHaveLength(3);
    });

    it("Notion", async () => {
      const calls = fake(() => ({ id: "page-1", url: "https://notion.so/page-1" }));
      const org = await start();
      expect(await run(org, "notion_create_page", { token: "ntn", database_id: "db-1", title: "New lead: Acme", properties: { Stage: { select: { name: "New" } } } })).toEqual({ status: "ok", id: "page-1", url: "https://notion.so/page-1" });
      expect(calls[0]).toMatchObject({ path: "api.notion.com/v1/pages", auth: "Bearer ntn", body: { parent: { database_id: "db-1" }, properties: { Name: { title: [{ text: { content: "New lead: Acme" } }] }, Stage: { select: { name: "New" } } } } });
      expect(calls[0].headers.get("notion-version")).toBe("2022-06-28");
      await run(org, "notion_create_page", { token: "ntn", database_id: "db-1", title: "T", title_property: "Task" });
      expect(Object.keys(calls[1].body.properties)).toEqual(["Task"]);
      expect((await code(org, "notion_create_page", { token: "ntn" })).reason_code).toBe("VALIDATION");
    });

    it("HubSpot", async () => {
      const calls = fake((c) => ({ results: [{ id: c.path.endsWith("search") ? "77" : "501", properties: { email: "a@b.com" } }] }));
      const org = await start();
      expect(await run(org, "hubspot_upsert_contact", { token: "t", email: "a@b.com", first_name: "Ann", company: "Acme", properties: { stage: "x" } })).toMatchObject({ id: "501" });
      expect(calls[0]).toMatchObject({ path: "api.hubapi.com/crm/v3/objects/contacts/batch/upsert", body: { inputs: [{ idProperty: "email", id: "a@b.com", properties: { email: "a@b.com", firstname: "Ann", company: "Acme", stage: "x" } }] } });
      expect(await run(org, "hubspot_find_contact", { token: "t", email: "a@b.com" })).toMatchObject({ count: 1, first_id: "77" });
      expect(calls[1].body).toEqual({ filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: "a@b.com" }] }], limit: 10 });
      expect((await code(org, "hubspot_upsert_contact", { token: "t" })).reason_code).toBe("VALIDATION");
    });

    it("Pipedrive, with a key and signed in", async () => {
      let answer: Row = { success: true, data: { id: 42 } };
      const calls = fake(() => answer);
      const org = await start();
      const person = { name: "Ann Lee", email: "ann@acme.com" };
      expect(await run(org, "pipedrive_create_person", { token: "pd-tok", ...person })).toEqual({ status: "ok", id: "42" });
      expect(calls[0]).toMatchObject({ path: "api.pipedrive.com/v1/persons", auth: null, body: person });
      expect(calls[0].query.get("api_token")).toBe("pd-tok");
      await signedInto(org, "pipedrive", "pd_oauth", { api_domain: "https://acme.pipedrive.com" });
      await run(org, "pipedrive_create_person", person);
      expect(calls[1]).toMatchObject({ path: "acme.pipedrive.com/api/v1/persons", auth: "Bearer pd_oauth" });
      expect(calls[1].query.has("api_token")).toBe(false);
      answer = { success: true, data: { items: [{ item: { id: 9, name: "Ann" } }, { item: { id: 10, name: "Al" } }] } };
      expect(await run(org, "pipedrive_find_persons", { term: "Ann" })).toMatchObject({ count: 2, first_id: "9", records: [{ name: "Ann" }, { name: "Al" }] });
      answer = { success: false, error: "bad token" };
      expect(await code(org, "pipedrive_create_person", person)).toMatchObject({ reason_code: "HTTP_200", message: "Pipedrive answered with an error (200): bad token" });
      // The token goes to Pipedrive and nobody else.
      await h.db.integrations.deleteMany();
      await signedInto(org, "pipedrive", "pd_oauth", { api_domain: "https://pipedrive.com.evil.test" });
      const sent = calls.length;
      expect((await code(org, "pipedrive_create_person", person)).reason_code).toBe("HOST_NOT_ALLOWED");
      expect(calls).toHaveLength(sent);
    });

    it("Stripe: customers only", async () => {
      const calls = fake((c) => (c.method === "POST" ? { id: "cus_123", email: "a@b.com" } : { data: [{ id: "cus_9" }] }));
      const org = await start();
      expect(await run(org, "stripe_create_customer", { token: "sk", email: "a@b.com", name: "Ann" })).toEqual({ status: "ok", id: "cus_123", email: "a@b.com" });
      expect(calls[0]).toMatchObject({ path: "api.stripe.com/v1/customers", auth: "Bearer sk", type: expect.stringContaining("application/x-www-form-urlencoded"), body: { email: "a@b.com", name: "Ann" } });
      expect(await run(org, "stripe_find_customer", { token: "sk", email: "a@b.com" })).toMatchObject({ first_id: "cus_9", count: 1 });
      expect((await code(org, "stripe_create_customer", { token: "sk", phone: "1" })).reason_code).toBe("VALIDATION");
      expect(calls.every((c) => c.path === "api.stripe.com/v1/customers")).toBe(true);
    });

    it("Mailchimp goes to the data centre of the key", async () => {
      const calls = fake(() => ({ id: "abc", status: "subscribed" }));
      const org = await start();
      const who = { list_id: "list123", email: "A@B.com" };
      expect(await run(org, "mailchimp_upsert_member", { api_key: "realkey-us21", ...who, first_name: "Ann" })).toEqual({ id: "abc", status: "subscribed" });
      expect(calls[0]).toMatchObject({ method: "PUT", path: "us21.api.mailchimp.com/3.0/lists/list123/members/357a20e8c56e69d6f9734d23ef9517e8", auth: `Basic ${Buffer.from("key:realkey-us21").toString("base64")}`, body: { status: "subscribed", status_if_new: "subscribed", merge_fields: { FNAME: "Ann" } } });
      for (const api_key of ["keywithoutdc", "x-us1.evil.test/"]) expect((await code(org, "mailchimp_upsert_member", { api_key, ...who })).reason_code).toBe("MISSING_EXTERNAL_CREDS");
      await signedInto(org, "mailchimp", "mc", { dc: "us9" });
      await run(org, "mailchimp_upsert_member", { ...who, status: "pending" });
      expect(calls[1]).toMatchObject({ path: expect.stringMatching(/^us9\.api\.mailchimp\.com/), auth: "Bearer mc", body: { status: "pending" } });
    });

    it("GitHub, Trello and Asana", async () => {
      const calls = fake((c) => (c.path.includes("github") ? { id: 55, number: 7, html_url: "https://github.com/o/r/issues/7" } : c.path.includes("trello") ? { id: "card1", shortUrl: "https://trello.com/c/card1" } : { data: { gid: "9001", permalink_url: "https://app.asana.com/0/0/9001" } }));
      const org = await start();
      expect(await run(org, "github_create_issue", { token: "ghp", owner: "o", repo: "r", title: "Bug", body: "Broken", labels: ["bug"] })).toEqual({ status: "ok", id: "55", number: 7, url: "https://github.com/o/r/issues/7" });
      expect(calls[0]).toMatchObject({ path: "api.github.com/repos/o/r/issues", body: { title: "Bug", body: "Broken", labels: ["bug"] } });
      expect(calls[0].headers.get("user-agent")).toBe("MayaOS-Automations");
      expect((await code(org, "github_create_issue", { token: "ghp", owner: "o", title: "x" })).reason_code).toBe("VALIDATION");
      await stored(org, "trello", { api_key: "K1", token: "T1" });
      expect(await run(org, "trello_create_card", { list_id: "L1", name: "Do it" })).toEqual({ status: "ok", id: "card1", url: "https://trello.com/c/card1" });
      expect(calls[1].path).toBe("api.trello.com/1/cards");
      expect(Object.fromEntries(calls[1].query)).toEqual({ key: "K1", token: "T1", idList: "L1", name: "Do it" });
      expect(await run(org, "asana_create_task", { token: "asa", project_id: 12, name: "Ship it", notes: "today" })).toEqual({ status: "ok", id: "9001", url: "https://app.asana.com/0/0/9001" });
      expect(calls[2]).toMatchObject({ path: "app.asana.com/api/1.0/tasks", body: { data: { name: "Ship it", notes: "today", projects: ["12"] } } });
    });

    it("tells what the app answered when it says no", async () => {
      const org = await start();
      fake(() => ({ status: 404, error: { message: "Could not find table" } }));
      expect(await code(org, "airtable_create", { token: "t", base_id: "a", table: "Nope", fields: { A: 1 } })).toMatchObject({ reason_code: "HTTP_404", message: "Airtable answered with an error (404): Could not find table" });
      fake(() => ({ status: 403, errors: [{ message: "nope" }] }));
      expect((await code(org, "asana_create_task", { token: "t", project_id: "P", name: "n" })).reason_code).toBe("HTTP_403");
      jest.spyOn(global, "fetch").mockRejectedValue(new Error("connect failed: https://api.trello.com/1/cards?token=T1"));
      const lost = await code(org, "trello_create_card", { api_key: "K1", token: "T1", list_id: "L", name: "n" });
      expect(lost.reason_code).toBe("REQUEST_FAILED");
      expect(JSON.stringify(lost)).not.toContain("T1");
    });
  });

  describe("a message in a chat", () => {
    const say = (org: string, input: object) => run(org, "chat_webhook", input, "Core");

    it("has the shape each service wants", async () => {
      const calls = fake(() => ({}));
      const org = await start();
      expect(await say(org, { service: "slack", webhook_url: "https://hooks.slack.com/services/T/B/xyz", message: "Deploy finished", title: "CI" })).toEqual({ status: "ok", status_code: 200, ok: true });
      await say(org, { service: "discord", webhook_url: "https://discord.com/api/webhooks/1/abc", message: "x".repeat(2500) });
      await say(org, { service: "teams", webhook_url: "https://acme.webhook.office.com/webhookb2/abc", message: "Backup done", title: "Ops" });
      expect(calls.map((c) => c.body)).toEqual([{ text: "*CI*\nDeploy finished" }, { content: "x".repeat(2000) }, { "@type": "MessageCard", "@context": "http://schema.org/extensions", title: "Ops", text: "Backup done" }]);
    });

    it("uses the address of the connection, or the sign-in", async () => {
      const calls = fake(() => ({ ok: true, ts: "123.45", id: "msg1" }));
      const org = await start();
      expect((await code(org, "chat_webhook", { service: "slack", message: "hi" }, "Core")).reason_code).toBe("MISSING_EXTERNAL_CREDS");
      await stored(org, "slack", { webhook_url: "https://hooks.slack.com/services/A/B/C" });
      await say(org, { service: "slack", message: "hi" });
      expect(calls[0].path).toBe("hooks.slack.com/services/A/B/C");
      await h.db.integrations.deleteMany();
      await signedInto(org, "slack", "xoxb");
      await signedInto(org, "teams", "ms_tok");
      expect(await say(org, { service: "slack", message: "hi", channel: "#general" })).toMatchObject({ ok: true, ts: "123.45" });
      expect(calls[1]).toMatchObject({ path: "slack.com/api/chat.postMessage", auth: "Bearer xoxb", body: { channel: "#general", text: "hi" } });
      await say(org, { service: "teams", message: "a <b>\nc", team_id: "T1", channel_id: "19:abc" });
      expect(calls[2]).toMatchObject({ path: "graph.microsoft.com/v1.0/teams/T1/channels/19%3Aabc/messages", auth: "Bearer ms_tok", body: { body: { contentType: "html", content: "a &lt;b&gt;<br>c" } } });
      expect((await code(org, "chat_webhook", { service: "slack", message: "hi" }, "Core")).errors).toHaveProperty("channel");
      expect((await code(org, "chat_webhook", { service: "teams", message: "hi" }, "Core")).errors).toHaveProperty("team_id");
    });

    it("refuses an address inside, an empty message, an unknown service and Slack's quiet no", async () => {
      const calls = fake(() => ({ ok: false, error: "channel_not_found" }));
      const org = await start();
      const to = { service: "slack", webhook_url: "https://hooks.slack.com/x" };
      expect((await code(org, "chat_webhook", { ...to, webhook_url: "http://127.0.0.1/hook", message: "hi" }, "Core")).reason_code).toBe("HOST_NOT_ALLOWED");
      expect((await code(org, "chat_webhook", { ...to, message: "" }, "Core")).reason_code).toBe("VALIDATION");
      expect((await code(org, "chat_webhook", { ...to, service: "irc", message: "hi" }, "Core")).errors).toHaveProperty("service");
      expect(calls).toEqual([]);
      await signedInto(org, "slack", "xoxb");
      expect((await code(org, "chat_webhook", { service: "slack", message: "hi", channel: "#x" }, "Core")).message).toContain("channel_not_found");
    });
  });

  describe("a request to any address", () => {
    const ask = (org: string, input: object) => run(org, "http_request", input, "Core");

    it("goes out with its method, headers and content, and brings the answer back", async () => {
      const calls = fake(() => ({ ok: true, id: 7 }));
      const org = await start();
      const answer = await ask(org, { method: "POST", url: "https://api.example.com/hook?a=1", headers: { "X-Key": "k", Host: "evil", "Bad name": "x" }, body: { hello: "world" } });
      expect(answer).toMatchObject({ status_code: 200, ok: true, json: { ok: true, id: 7 }, body: '{"ok":true,"id":7}', truncated: false });
      expect(calls[0]).toMatchObject({ method: "POST", path: "api.example.com/hook", type: "application/json", body: { hello: "world" } });
      expect(calls[0].headers.get("x-key")).toBe("k");
      expect(calls[0].headers.has("host")).toBe(false);
      await ask(org, { url: "https://api.example.com/x", body: { ignored: true } });
      expect(calls[1]).toMatchObject({ method: "GET", body: {} });
    });

    it("refuses other methods and addresses, and anything inside", async () => {
      const calls = fake(() => ({}));
      const org = await start();
      expect((await code(org, "http_request", { method: "TRACE", url: "https://api.example.com/x" }, "Core")).errors).toHaveProperty("method");
      for (const url of ["ftp://example.com/x", "", "file:///etc/passwd"]) expect((await code(org, "http_request", { url }, "Core")).reason_code).toBe("VALIDATION");
      for (const url of ["http://127.0.0.1/hook", "http://localhost:3000", "http://inside.example.com/x"]) expect((await code(org, "http_request", { method: "POST", url }, "Core")).reason_code).toBe("HOST_NOT_ALLOWED");
      expect(calls).toEqual([]);
    });

    it("looks at every address it is sent on to, and leaves the key behind on another server", async () => {
      const org = await start();
      let calls = fake((c) => (c.path === "a.example.com/1" ? { status: 302, headers: { location: "http://inside.example.com/x" } } : {}));
      expect((await code(org, "http_request", { url: "https://a.example.com/1" }, "Core")).reason_code).toBe("HOST_NOT_ALLOWED");
      expect(calls).toHaveLength(1);
      jest.restoreAllMocks();
      jest.mocked(lookup).mockImplementation((async () => [{ address: "93.184.216.34", family: 4 }]) as never);
      calls = fake((c) => (c.path === "a.example.com/1" ? { status: 307, headers: { location: "/2" } } : c.path === "a.example.com/2" ? { status: 303, headers: { location: "https://b.example.com/3" } } : {}));
      await ask(org, { method: "POST", url: "https://a.example.com/1", headers: { Authorization: "Bearer k" }, body: { a: 1 } });
      expect(calls.map((c) => [c.path, c.method, c.auth, c.body])).toEqual([["a.example.com/1", "POST", "Bearer k", { a: 1 }], ["a.example.com/2", "POST", "Bearer k", { a: 1 }], ["b.example.com/3", "GET", null, {}]]);
    });

    it("reports an error of the other side, cuts a long answer and stops a flood", async () => {
      const org = await start();
      fake(() => ({ status: 500 }));
      expect(await code(org, "http_request", { url: "https://api.example.com/x" }, "Core")).toMatchObject({ reason_code: "HTTP_500", data: { status_code: 500 } });
      fake(() => ({ text: "x".repeat(30_000) }));
      const long = await ask(org, { url: "https://api.example.com/x" });
      expect(long).toMatchObject({ truncated: true, json: { text: expect.any(String) } });
      expect(long.body).toHaveLength(20_000);
      await h.app.get(Cache).redis.set(`maya:hit:outgoing:${org}`, 1000);
      expect((await code(org, "http_request", { url: "https://api.example.com/x" }, "Core")).reason_code).toBe("RATE_LIMITED");
    });
  });

  describe("a request to a connected app", () => {
    const ask = (org: string, input: object) => run(org, "connected_request", input, "Core");
    const no = async (org: string, input: object) => (await code(org, "connected_request", input, "Core")) as Row;

    it("adds the token itself and stays with that app", async () => {
      const calls = fake(() => ({ id: "u1", access_token: "page-key", echo: "TESTTOKEN" }));
      const org = await start();
      expect((await no(org, { provider: "zoom", path: "/users/me" })).reason_code).toBe("MISSING_EXTERNAL_CREDS");
      await signedInto(org, "zoom", "TESTTOKEN");
      const answer = await ask(org, { provider: "zoom", path: "/users/me", query: { page: 2 }, headers: { authorization: "Bearer mine", "X-A": "1" } });
      expect(calls[0]).toMatchObject({ path: "api.zoom.us/v2/users/me", auth: "Bearer TESTTOKEN" });
      expect(calls[0].query.get("page")).toBe("2");
      // Neither the token nor a key in the answer ends up in the log of a run.
      expect(answer.json).toEqual({ id: "u1", access_token: HIDDEN, echo: HIDDEN });
      expect(JSON.stringify(answer)).not.toMatch(/TESTTOKEN|page-key/);
      for (const path of ["//evil.com/steal", "\\\\evil.com/steal", "https://evil.com/steal", "../../x", "@evil.com/"]) await ask(org, { provider: "zoom", path });
      expect(calls.every((c) => c.path.startsWith("api.zoom.us/"))).toBe(true);
    });

    it("knows Zoho's own scheme and servers", async () => {
      const calls = fake(() => ({ data: [] }));
      const org = await start();
      await signedInto(org, "zoho", "Z", { api_domain: "https://www.zohoapis.eu" });
      await ask(org, { provider: "zoho", path: "/crm/v6/Leads" });
      expect(calls[0]).toMatchObject({ path: "www.zohoapis.eu/crm/v6/Leads", auth: "Zoho-oauthtoken Z" });
      for (const api_domain of ["http://10.0.0.5", "https://zohoapis.com.evil.test"]) {
        await h.db.integrations.deleteMany();
        await signedInto(org, "zoho", "Z", { api_domain });
        expect((await no(org, { provider: "zoho", path: "/crm/v6/Leads" })).reason_code).toBe("HOST_NOT_ALLOWED");
      }
      expect(calls).toHaveLength(1);
    });

    it("refuses an unknown app or method", async () => {
      const org = await start();
      await signedInto(org, "zoom", "T");
      expect((await no(org, { provider: "salesforce", path: "/x" })).errors).toHaveProperty("provider");
      expect((await no(org, { provider: "zoom", method: "TRACE", path: "/x" })).errors).toHaveProperty("method");
      expect((await no(org, { path: "/x" })).reason_code).toBe("VALIDATION");
    });
  });

  describe("on the canvas", () => {
    const step = (tool: string, inputs: object) => ({ nodes: [{ key: "trigger", type: "trigger" }, { key: "a", type: "action", tool, inputs }], edges: [{ source: "trigger", target: "a" }] });
    const go = async (b: Browser, id: string) => {
      const { run: started } = await done(b, "run_flow", { flow_id: id });
      await runs.execute(started.id);
      return (await done(b, "get_run", { run_id: started.id })).run as Row;
    };

    it("offers them with their fields and what they give", async () => {
      const { b } = await h.signedIn();
      const tools = Object.fromEntries((await done(b, "get_board")).tools.map((t: Row) => [t.id, t]));
      const gives: Record<string, string[]> = {
        "core.http_request": ["status_code", "body", "json"], "core.connected_request": ["status_code", "ok", "json", "body"], "slack.post_message": ["status_code", "ok"], "discord.post_message": ["status_code", "ok"], "teams.post_message": ["status_code", "ok"],
        "airtable.create_record": ["id", "created"], "airtable.find_records": ["records", "count", "first_id"], "notion.create_page": ["id", "url"], "hubspot.upsert_contact": ["id"], "hubspot.find_contact": ["records", "count", "first_id"], "pipedrive.create_person": ["id"], "pipedrive.find_persons": ["records", "count", "first_id"],
        "stripe.create_customer": ["id"], "stripe.find_customer": ["records", "count", "first_id"], "mailchimp.add_subscriber": ["id", "status"], "github.create_issue": ["id", "number", "url"], "trello.create_card": ["id", "url"], "asana.create_task": ["id", "url"],
      };
      for (const [id, outputs] of Object.entries(gives)) expect(tools[id]).toMatchObject({ module: "integrations", gives: outputs });
      const field = (tool: string, name: string) => tools[tool].fields.find((f: Row) => f.name === name);
      expect(field("slack.post_message", "service")).toBeUndefined();
      expect(field("slack.post_message", "webhook_url").type).toBe("secret");
      expect(field("airtable.create_record", "fields")).toMatchObject({ type: "object", needed: true });
      expect(field("core.http_request", "method").options).toEqual(["GET", "POST", "PUT", "PATCH", "DELETE"]);
    });

    it("keeps the key of one step encrypted, shows it to nobody and still uses it", async () => {
      const calls = fake(() => ({ id: "rec1", fields: {} }));
      const { b } = await h.signedIn();
      const inputs = { token: "pat_step", base_id: "app1", table: "T", fields: '{"Name":"Acme"}' };
      const { flow } = await done(b, "create_flow", { name: "F", graph: step("airtable.create_record", inputs) });
      expect(flow.graph.nodes[1].inputs).toMatchObject({ token: HIDDEN, base_id: "app1" });
      const db = async () => JSON.stringify(await h.db.automations.findFirstOrThrow({ where: { id: flow.id } }));
      expect(await db()).not.toContain("pat_step");
      // Saved again as the canvas has it.
      const again = await done(b, "update_flow", { flow_id: flow.id, graph: flow.graph });
      expect(JSON.stringify(again)).not.toMatch(/pat_step|sealed:/);
      const seen = await go(b, flow.id);
      expect(seen.step_results.a).toMatchObject({ status: "executed", input: { token: HIDDEN }, output: { id: "rec1" } });
      expect(calls[0]).toMatchObject({ auth: "Bearer pat_step", body: { fields: { Name: "Acme" } } });
      expect(JSON.stringify(seen)).not.toMatch(/pat_step|sealed:/);
      // Another step does not get it by sending the dots.
      const other = await done(b, "update_flow", { flow_id: flow.id, graph: step("notion.create_page", { token: HIDDEN, database_id: "d", title: "t" }) });
      expect(other.flow.graph.nodes[1].inputs).not.toHaveProperty("token");
      expect((await go(b, flow.id)).step_results.a).toMatchObject({ status: "failed", reason: "MISSING_EXTERNAL_CREDS" });
    });

    it("passes an answer on to the next step, and does nothing in test mode", async () => {
      const calls = fake(() => ({ name: "Mona" }));
      const { b } = await h.signedIn();
      const graph = step("core.http_request", { url: "https://api.example.com/who" });
      graph.nodes.push({ key: "t", type: "action", tool: "ops.create_task", inputs: { task_title: "Call {{nodes.a.json.name}}" } });
      graph.edges.push({ source: "a", target: "t" });
      const { flow } = await done(b, "create_flow", { name: "F", graph });
      expect((await go(b, flow.id)).status).toBe("success");
      expect((await h.db.work_tasks.findFirstOrThrow()).title).toBe("Call Mona");
      await done(b, "update_flow", { flow_id: flow.id, is_test_mode: true });
      expect((await go(b, flow.id)).status).toBe("simulated");
      expect(calls).toHaveLength(1);
    });

    it("is not reachable as an address of its own", async () => {
      const { b } = await h.signedIn();
      await b.post("/api/app/core/run", { action: "http_request", input: { url: "https://api.example.com" } }).expect((r) => expect([404, 422]).toContain(r.status));
      expect((await act(b, "get_board")).status).toBeLessThan(300);
    });
  });
});
