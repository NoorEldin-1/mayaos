import request from "supertest";
import { ActionRegistry } from "../src/business/actions/registry";
import { SURFACE } from "../src/business/actions/surface";
import { sha256 } from "../src/common/crypto";
import { type Harness, startApp } from "./harness";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("the API for other programs", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApp();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.app.close());

  let made = 0;
  /** A key, written straight into the database unless the way of making it is what the test is about. */
  const key = async (user_id: string, organization_id: string | null, abilities: string[] = ["*"], more: Row = {}): Promise<string> => {
    const plain = `plain-${Date.now()}-${++made}`;
    await h.db.personal_access_tokens.create({ data: { user_id, organization_id, name: "test", token: sha256(plain), abilities, ...more } });
    return plain;
  };
  const get = (token: string, url: string) => request(h.app.getHttpServer()).get(url).set("Authorization", `Bearer ${token}`);
  const run = (token: string, engine: string, action: string, input?: Row) => request(h.app.getHttpServer()).post(`/api/v1/${engine}/run`).set("Authorization", `Bearer ${token}`).send({ action, input });
  const close = (organization_id: string, module: string) => h.db.workspace_modules.upsert({ where: { organization_id_module: { organization_id, module } }, create: { organization_id, module, enabled: false }, update: { enabled: false } });

  it("wants a key, and says who it belongs to", async () => {
    expect((await request(h.app.getHttpServer()).get("/api/v1/me").expect(401)).body).toMatchObject({ status: "error", reason_code: "UNAUTHENTICATED" });
    await get("wrong", "/api/v1/engines").expect(401);
    const { user, org } = await h.account("owner@example.com");
    const me = (await get(await key(user.id, org.id, ["read"]), "/api/v1/me").expect(200)).body;
    expect(me).toMatchObject({ email: user.email, workspace: { id: org.id, name: org.name, role: "ADMIN" }, token: { name: "test", abilities: ["read"] } });
    expect(me.password).toBeUndefined();
  });

  it("offers only actions that are here and open to programs", () => {
    const registry = h.app.get(ActionRegistry);
    const missing = Object.entries(SURFACE).flatMap(([slug, e]) => e.actions.filter((name) => !registry.get(e.engine, name)?.via.includes("api")).map((name) => `${slug}:${name}`));
    expect(missing).toEqual([]);
    for (const [slug, e] of Object.entries(SURFACE)) for (const name of e.actions) expect(`${name} ${registry.get(e.engine, name)!.module}`).toBe(`${name} ${slug}`);
  });

  it("lists the sections that are open, and refuses the closed one", async () => {
    const { user, org } = await h.account("owner@example.com");
    const token = await key(user.id, org.id);
    await close(org.id, "finance");
    const { engines } = (await get(token, "/api/v1/engines").expect(200)).body;
    const names = engines.map((e: Row) => e.engine);
    expect(names).toContain("warehouse");
    expect(names).not.toContain("finance");
    expect(engines.find((e: Row) => e.engine === "usage")).toMatchObject({ actions: ["summary", "by_function", "daily_trend"], run_url: expect.stringMatching(/\/api\/v1\/usage\/run$/) });
    expect((await run(token, "finance", "get_financial_kpis").expect(403)).body).toMatchObject({ status: "error", reason_code: "MODULE_DISABLED" });
  });

  it("tells an unknown section from an unknown action and a missing one", async () => {
    const { user, org } = await h.account("owner@example.com");
    const token = await key(user.id, org.id);
    expect((await run(token, "nope", "x").expect(404)).body.reason_code).toBe("UNKNOWN_ENGINE");
    expect((await run(token, "constructor", "x").expect(404)).body.reason_code).toBe("UNKNOWN_ENGINE");
    expect((await run(token, "warehouse", "drop_everything").expect(422)).body.reason_code).toBe("UNKNOWN_ACTION");
    // It exists, and is not for programs.
    expect((await run(token, "sales", "merge_customers").expect(422)).body.reason_code).toBe("UNKNOWN_ACTION");
    expect((await run(token, "warehouse", "").expect(422)).body.errors.action).toBeDefined();
  });

  it("runs an action as the owner of the key", async () => {
    const { user, org } = await h.account("owner@example.com");
    const token = await key(user.id, org.id, ["write"]);
    expect((await run(token, "usage", "summary").expect(200)).body.status).toBe("ok");
    await get(token, "/api/v1/usage").expect(200);
    await run(token, "warehouse", "warehouse_upsert", { name: "From the shop", code: "SHOP" }).expect(200);
    expect(await h.db.activity_log.findFirst({ where: { organization_id: org.id } })).toMatchObject({ user_id: user.id });
    // The role of the person still counts.
    const agent = await h.account("agent@example.com", "USER", org.id);
    const weak = await key(agent.user.id, org.id);
    expect((await run(weak, "usage", "summary").expect(403)).body.reason_code).toBe("PERMISSION_DENIED");
    await get(weak, "/api/v1/usage").expect(403);
  });

  it("lets a key that only reads look things up, and nothing else", async () => {
    const { user, org } = await h.account("owner@example.com");
    const token = await key(user.id, org.id, ["read"]);
    await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Api Party", email: "party@test.io" } });
    expect(JSON.stringify((await run(token, "sales", "list_customers").expect(200)).body)).toContain("Api Party");
    await run(token, "google-scoring", "get_dashboard").expect(200);
    // The names sound harmless, and both write and spend.
    for (const [engine, action] of [["finance", "create_invoice"], ["google-scoring", "run_audit"], ["google-scoring", "calculate_score"], ["warehouse", "ai_analysis"]]) {
      expect((await run(token, engine, action).expect(403)).body.reason_code).toBe("INSUFFICIENT_ABILITY");
    }
    // Another part of the API needs its own word.
    await get(token, "/api/v1/posts").expect(403);
    const posts = await key(user.id, org.id, ["posts:read"]);
    await get(posts, "/api/v1/posts").expect(200);
    await get(posts, "/api/v1/engines").expect(200);
    await run(posts, "usage", "summary").expect(403);
  });

  it("opens the workspace of the key and no other, whatever is asked", async () => {
    const { user, org: a } = await h.account("owner@example.com");
    const { org: b } = await h.account("second@example.com");
    await h.db.user_organizations.create({ data: { user_id: user.id, organization_id: b.id, role: "ADMIN" } });
    await close(b.id, "warehouse");
    const token = await key(user.id, b.id);
    const me = (await get(token, "/api/v1/me").set("X-Organization-Id", a.id).expect(200)).body;
    expect(me.workspace.id).toBe(b.id);
    expect(me.organizations.map((o: Row) => o.id)).toEqual([b.id]);
    expect((await get(token, `/api/v1/engines?organization_id=${a.id}`).expect(200)).body.engines.map((e: Row) => e.engine)).not.toContain("warehouse");
    // Who leaves the workspace takes the key along.
    await h.db.user_organizations.deleteMany({ where: { user_id: user.id, organization_id: b.id } });
    expect((await get(token, "/api/v1/me").expect(403)).body.reason_code).toBe("NO_TENANT_ACCESS");
  });

  it("stops with a suspended workspace and with its last day", async () => {
    const { user, org } = await h.account("owner@example.com");
    const token = await key(user.id, org.id);
    await h.db.organizations.update({ where: { id: org.id }, data: { suspended_at: new Date() } });
    expect((await get(token, "/api/v1/me").expect(403)).body.reason_code).toBe("ACCOUNT_SUSPENDED");
    await h.db.organizations.update({ where: { id: org.id }, data: { suspended_at: null } });
    await get(token, "/api/v1/me").expect(200);
    await get(await key(user.id, org.id, ["*"], { expires_at: new Date(Date.now() - 1000) }), "/api/v1/me").expect(401);
  });

  it("holds a key to its own limit, and all keys to the limit of the workspace", async () => {
    const { user, org } = await h.account("owner@example.com");
    const slow = await key(user.id, org.id, ["*"], { rate_limit: 2 });
    await get(slow, "/api/v1/me").expect(200);
    await get(slow, "/api/v1/me").expect(200);
    const refused = await get(slow, "/api/v1/me").expect(429);
    expect(refused.body.reason_code).toBe("RATE_LIMITED");
    expect(refused.headers["retry-after"]).toBe("60");
    const other = await key(user.id, org.id);
    for (let i = 0; i < 117; i += 39) await Promise.all(Array.from({ length: 39 }, () => get(other, "/api/v1/engines").expect(200)));
    await get(other, "/api/v1/engines").expect(429);
  });

  it("describes every action in a document anybody can read", async () => {
    const { body } = await request(h.app.getHttpServer()).get("/api/v1/openapi.json").expect(200);
    expect(body).toMatchObject({ openapi: "3.1.0", info: { title: "MayaOS API" }, components: { securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } } } });
    for (const [slug, e] of Object.entries(SURFACE)) {
      const { oneOf } = body.paths[`/api/v1/${slug}/run`].post.requestBody.content["application/json"].schema;
      expect(oneOf.map((o: Row) => o.properties.action.const)).toEqual(e.actions);
      for (const o of oneOf) expect(o.properties.input).toMatchObject({ type: "object" });
    }
    expect(body.paths["/api/v1/sales/run"].post.requestBody.content["application/json"].schema.oneOf.find((o: Row) => o.title === "get_customer_detail").properties.input).toMatchObject({ required: ["customer_id"], properties: { customer_id: { type: "string" } } });
    // Every pointer leads somewhere, and every part of an address is explained.
    for (const [, ref] of JSON.stringify(body).matchAll(/"\$ref":"([^"]+)"/g)) expect(ref.replace("#/", "").split("/").reduce((at: Row | undefined, part) => at?.[part], body)).toBeDefined();
    for (const [path, item] of Object.entries<Row>(body.paths)) expect([...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1])).toEqual((item.parameters ?? []).map((p: Row) => p.name));
  });

  describe("making keys", () => {
    it("binds a key to the open workspace, with a last day and a limit", async () => {
      const { b, org } = await h.signedIn("owner@example.com");
      const made = (await b.post("/api/tokens", { name: "Shop", abilities: ["read"], expires_in_days: 30, rate_limit: 10 }).expect(201)).body;
      expect(made).toMatchObject({ abilities: ["read"], rate_limit: 10 });
      expect(new Date(made.expires_at).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
      expect((await get(made.token, "/api/v1/me").expect(200)).body.workspace.id).toBe(org.id);
      const [row] = (await b.get("/api/tokens").expect(200)).body.tokens;
      expect(row).toMatchObject({ name: "Shop", workspace: org.name, expired: false });
      expect(JSON.stringify(row)).not.toContain(made.token.split("|")[1]);
      await b.post("/api/tokens", { name: "Shop", expires_in_days: 0 }).expect(422);
      await b.post("/api/tokens", { name: "Shop", rate_limit: 1000 }).expect(422);
      await b.post("/api/tokens", { name: "Shop", abilities: ["everything"] }).expect(422);
      await b.del(`/api/tokens/${made.id}`).expect(200);
      await get(made.token, "/api/v1/me").expect(401);
    });

    it("is for admins, a person never touches the key of another, and a key makes no keys", async () => {
      const { user, org, b: owner } = await h.signedIn("owner@example.com");
      const agent = await h.signedIn("agent@example.com", "USER", org.id);
      await agent.b.post("/api/tokens", { name: "x" }).expect(403);
      const admin = await h.signedIn("admin@example.com", "ADMIN", org.id);
      const made = (await owner.post("/api/tokens", { name: "Mine" }).expect(201)).body;
      await admin.b.del(`/api/tokens/${made.id}`).expect(404);
      await get(made.token, "/api/v1/me").expect(200);
      await request(h.app.getHttpServer()).post("/api/tokens").set("Authorization", `Bearer ${await key(user.id, org.id)}`).send({ name: "child" }).expect(403);
    });
  });
});
