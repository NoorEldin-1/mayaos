import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { hash } from "bcryptjs";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { Db } from "../src/common/db";
import { Cache } from "../src/common/redis";
import type { Provider } from "../src/integrations/provider";
import { PROVIDERS } from "../src/integrations/registry";
import { setup } from "../src/setup";

export async function startApp(providers?: Provider[]) {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (providers) builder.overrideProvider(PROVIDERS).useValue(providers);
  const module = await builder.compile();
  const app = module.createNestApplication<NestExpressApplication>({ rawBody: true });
  setup(app);
  await app.init();
  const db = app.get(Db);

  async function reset(): Promise<void> {
    await db.$executeRawUnsafe("TRUNCATE users, organizations, sessions, registration_otps, password_reset_tokens, personal_access_tokens, media, notifications, webhooks, license_keys CASCADE");
    // Most sections keep the workspace's id without a foreign key. Emptying small tables is far quicker than truncating a hundred.
    await db.$executeRawUnsafe(`DO $$ DECLARE t text; BEGIN
      FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name) WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND b.table_type = 'BASE TABLE'
      LOOP EXECUTE format('DELETE FROM %I', t); END LOOP; END $$`);
    await app.get(Cache).redis.flushdb();
  }

  /** A browser with the CSRF cookie, like the real frontend. */
  async function browser() {
    const agent = request.agent(app.getHttpServer());
    const res = await agent.get("/api/page-props").expect(200);
    const token = /XSRF-TOKEN=([^;]+)/.exec((res.headers["set-cookie"] as unknown as string[]).join(";"))![1];
    const send = (method: "post" | "put" | "patch" | "delete") => (url: string, body: object = {}) =>
      agent[method](url).set("X-XSRF-TOKEN", token).send(body);
    return { agent, token, get: (url: string) => agent.get(url), post: send("post"), put: send("put"), patch: send("patch"), del: send("delete") };
  }

  async function account(email = "user@example.com", role = "ADMIN", organizationId?: string) {
    // Laravel writes bcrypt hashes with the $2y$ prefix.
    const password = (await hash("correct-horse", 4)).replace(/^\$2[ab]\$/, "$2y$");
    const user = await db.users.create({ data: { name: "User", email, password } });
    const org = organizationId
      ? await db.organizations.findUniqueOrThrow({ where: { id: organizationId } })
      : await db.organizations.create({ data: { name: `${email} org` } });
    await db.user_organizations.create({ data: { user_id: user.id, organization_id: org.id, role } });
    return { user, org };
  }

  async function signedIn(email = "user@example.com", role = "ADMIN", organizationId?: string) {
    const created = await account(email, role, organizationId);
    const b = await browser();
    await b.post("/api/auth/login", { email, password: "correct-horse" }).expect(200);
    return { ...created, b };
  }

  return { app, db, reset, browser, account, signedIn };
}

export type Harness = Awaited<ReturnType<typeof startApp>>;

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  auth: string | null;
  type: string | null;
  headers: Headers;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
type Handler = (call: Call) => object | undefined;

/** Stands in for the networks: `status` and `headers` in an answer set the HTTP ones. */
export function fake(handler: Handler): Call[] {
  const calls: Call[] = [];
  jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const raw = init?.body;
    const body = typeof raw === "string" ? JSON.parse(raw) : raw instanceof URLSearchParams || raw instanceof FormData ? Object.fromEntries(raw as unknown as Iterable<[string, string]>) : {};
    const call = { method: init?.method ?? "GET", path: url.host + url.pathname, query: url.searchParams, auth: new Headers(init?.headers).get("authorization"), type: new Request(url, init).headers.get("content-type"), headers: new Headers(init?.headers), body };
    calls.push(call);
    const { headers, ...answer } = (handler(call) ?? { data: {} }) as { status?: number; headers?: Record<string, string> };
    // Smaller numbers are a field of the network's own answer.
    const status = Number(answer.status) >= 200 ? Number(answer.status) : 200;
    return new Response(JSON.stringify(answer), { status, headers });
  });
  return calls;
}
