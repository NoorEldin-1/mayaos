import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { hash } from "bcryptjs";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { decryptString, encryptString, sha256 } from "../src/common/crypto";
import { Db } from "../src/common/db";
import { isPrivateAddress } from "../src/common/ssrf";
import { Cache } from "../src/common/redis";
import { MailService } from "../src/mail/mail.service";
import { setup } from "../src/setup";

describe("sign-in", () => {
  let app: NestExpressApplication;
  let db: Db;
  let mail: MailService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestExpressApplication>({ rawBody: true });
    setup(app);
    await app.init();
    db = app.get(Db);
    mail = app.get(MailService);
  });

  beforeEach(async () => {
    await db.$executeRawUnsafe("TRUNCATE users, organizations, sessions, registration_otps, password_reset_tokens, personal_access_tokens CASCADE");
    await app.get(Cache).redis.flushdb();
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(() => app.close());

  async function browser() {
    const agent = request.agent(app.getHttpServer());
    const res = await agent.get("/api/page-props").expect(200);
    const cookies = res.headers["set-cookie"] as unknown as string[];
    const token = /XSRF-TOKEN=([^;]+)/.exec(cookies.join(";"))![1];
    return { agent, post: (url: string, body: object = {}) => agent.post(url).set("X-XSRF-TOKEN", token).send(body) };
  }

  async function account(email = "user@example.com") {
    // Laravel writes bcrypt hashes with the $2y$ prefix.
    const password = (await hash("correct-horse", 4)).replace(/^\$2[ab]\$/, "$2y$");
    const user = await db.users.create({ data: { name: "User", email, password } });
    const org = await db.organizations.create({ data: { name: `${email} org`, members: { create: { user_id: user.id, role: "ADMIN" } } } });
    return { user, org };
  }

  it("signs in with an imported password, then signs out", async () => {
    const { user, org } = await account();
    const b = await browser();
    await b.post("/api/auth/login", { email: "USER@example.com", password: "wrong" }).expect(422);
    await b.post("/api/auth/login", { email: "USER@example.com", password: "correct-horse" }).expect(200, { redirect: "/dashboard" });
    const props = await b.agent.get("/api/page-props").expect(200);
    expect(props.body.auth.user.id).toBe(user.id);
    expect(props.body.auth.user.password).toBeUndefined();
    expect(props.body.organization.id).toBe(org.id);
    await b.post("/api/auth/logout").expect(200);
    expect((await b.agent.get("/api/page-props")).body.auth.user).toBeNull();
  });

  it("rejects a post without the CSRF token", async () => {
    await account();
    await request(app.getHttpServer()).post("/api/auth/login").send({ email: "user@example.com", password: "correct-horse" }).expect(419);
  });

  it("limits sign-in attempts", async () => {
    const b = await browser();
    for (let i = 0; i < 5; i++) await b.post("/api/auth/login", { email: "a@example.com", password: "x" }).expect(422);
    await b.post("/api/auth/login", { email: "a@example.com", password: "x" }).expect(429);
  });

  it("never opens a workspace the user does not belong to", async () => {
    const mine = await account();
    const other = await account("other@example.com");
    const b = await browser();
    await b.post("/api/auth/login", { email: "user@example.com", password: "correct-horse" }).expect(200);
    const byHeader = await b.agent.get("/api/page-props").set("X-Organization-Id", other.org.id);
    expect(byHeader.body.organization.id).toBe(mine.org.id);
    const byQuery = await b.agent.get(`/api/page-props?organization_id=${other.org.id}`);
    expect(byQuery.body.organization.id).toBe(mine.org.id);
  });

  it("registers with an emailed code that works once", async () => {
    const sent = jest.spyOn(mail, "registrationCode").mockResolvedValue();
    const b = await browser();
    await b.post("/api/auth/register/otp", { email: "new@example.com" }).expect(200);
    const code = sent.mock.calls[0][1];
    const wrong = code === "111111" ? "222222" : "111111";
    const bad = await b.post("/api/auth/register", { email: "new@example.com", code: wrong }).expect(422);
    expect(bad.body.errors.code).toEqual(["The code is incorrect."]);
    const ok = await b.post("/api/auth/register", { email: "new@example.com", code }).expect(200);
    expect(ok.body.flash.new_account_password).toHaveLength(10);
    expect((await b.agent.get("/api/page-props")).body.organization.name).toBe("New's Workspace");
    await b.post("/api/auth/register", { email: "new@example.com", code }).expect(422);
  });

  it("resets a password once and ends the old sessions", async () => {
    const { user } = await account();
    const sent = jest.spyOn(mail, "passwordReset").mockResolvedValue();
    const b = await browser();
    await b.post("/api/auth/login", { email: user.email, password: "correct-horse" }).expect(200);
    await b.post("/api/auth/forgot-password", { email: user.email }).expect(200);
    const token = /reset-password\/([^?]+)/.exec(sent.mock.calls[0][2])![1];
    const body = { token, email: user.email, password: "new-password", password_confirmation: "new-password" };
    await b.post("/api/auth/reset-password", body).expect(200);
    expect((await b.agent.get("/api/page-props")).body.auth.user).toBeNull();
    await b.post("/api/auth/reset-password", body).expect(422);
  });

  it("limits a personal access token to its abilities", async () => {
    const { user } = await account();
    await db.personal_access_tokens.create({ data: { user_id: user.id, name: "t", token: sha256("plain"), abilities: ["posts:read"] } });
    await request(app.getHttpServer()).post("/api/auth/logout").set("Authorization", "Bearer 1|plain").expect(403);
    await request(app.getHttpServer()).post("/api/auth/logout").set("Authorization", "Bearer 1|nope").expect(401);
  });

  it("hides soft-deleted accounts", async () => {
    const { user } = await account();
    await db.users.update({ where: { id: user.id }, data: { deleted_at: new Date() } });
    const b = await browser();
    await b.post("/api/auth/login", { email: user.email, password: "correct-horse" }).expect(422);
  });

  it("answers the health check", () => request(app.getHttpServer()).get("/api/health").expect(200, { status: "ok" }));
});

describe("helpers", () => {
  it("round-trips encrypted values and rejects tampering", () => {
    const payload = encryptString("سر token");
    expect(decryptString(payload)).toBe("سر token");
    const parts = JSON.parse(Buffer.from(payload, "base64").toString());
    parts.mac = "0".repeat(64);
    expect(() => decryptString(Buffer.from(JSON.stringify(parts)).toString("base64"))).toThrow("MAC");
  });

  it("recognises private addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "::ffff:10.0.0.1", "fd00::1"]) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
  });
});
