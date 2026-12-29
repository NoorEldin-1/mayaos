import { createHash } from "crypto";
import request from "supertest";
import { refuseLeaked } from "../src/auth/password";
import { deviceOf } from "../src/auth/device";
import { fromBase32, hotp, stepAt, stepOf, toBase32 } from "../src/auth/two-factor.service";
import { sha256 } from "../src/common/crypto";
import { MailService } from "../src/mail/mail.service";
import { Harness, startApp } from "./harness";

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const WRONG = "The provided two-factor code was invalid.";
type Browser = Awaited<ReturnType<Harness["browser"]>>;

describe("the numbers of RFC 6238", () => {
  const key = Buffer.from("12345678901234567890");

  it.each([[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]])("at %i seconds", (seconds, code) => {
    expect(hotp(key, stepAt(seconds * 1000), 8)).toBe(code);
  });

  it("writes and reads base32", () => {
    expect(toBase32(key)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(fromBase32("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")).toEqual(key);
  });

  it("takes a code one step early or late, and no older", () => {
    const secret = toBase32(key);
    const now = 1_700_000_010_000;
    const step = stepAt(now);
    for (const near of [-1, 0, 1]) expect(stepOf(secret, hotp(key, step + near), now)).toBe(step + near);
    for (const far of [-2, 2]) expect(stepOf(secret, hotp(key, step + far), now)).toBeNull();
    expect(stepOf(secret, "", now)).toBeNull();
  });
});

describe("devices and leaked passwords", () => {
  it("names a browser and a system", () => {
    expect(deviceOf(CHROME)).toBe("Chrome on macOS");
    expect(deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iOS");
    expect(deviceOf("Mozilla/5.0 (Windows NT 10.0) Chrome/126.0 Safari/537.36 Edg/126.0")).toBe("Edge on Windows");
    expect(deviceOf("curl/8")).toBe("Browser on Unknown OS");
    expect(deviceOf(null)).toBe("Unknown device");
  });

  it("sends five characters of a hash, refuses what leaked, and lets people in when the list is down", async () => {
    const before = process.env.NODE_ENV;
    const real = createHash("sha1").update("Leaked-pass-12").digest("hex").toUpperCase();
    const answer = jest.spyOn(global, "fetch").mockImplementation(async () => new Response(`${"0".repeat(35)}:9\r\n${real.slice(5)}:3\r\n`));
    try {
      process.env.NODE_ENV = "production";
      await expect(refuseLeaked("Leaked-pass-12")).rejects.toThrow("data leak");
      expect(String(answer.mock.calls[0][0])).toBe(`https://api.pwnedpasswords.com/range/${real.slice(0, 5)}`);
      await expect(refuseLeaked("Fresh-pass-123")).resolves.toBeUndefined();
      answer.mockRejectedValue(new Error("down"));
      await expect(refuseLeaked("Leaked-pass-12")).resolves.toBeUndefined();
    } finally {
      process.env.NODE_ENV = before;
      jest.restoreAllMocks();
    }
  });
});

describe("account security", () => {
  let h: Harness;
  beforeAll(async () => { h = await startApp(); });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  const login = (b: Browser, email = "user@example.com") => b.post("/api/auth/login", { email, password: "correct-horse" });
  const who = async (b: Browser) => (await b.get("/api/page-props").expect(200)).body;

  /** Turns the second step on. The code of the next half minute stays unused. */
  async function protectedAccount() {
    const { b, user, org } = await h.signedIn();
    const { key, qr } = (await b.post("/api/profile/two-factor").expect(200)).body;
    const step = stepAt(Date.now());
    const code = (add: number) => hotp(fromBase32(key), step + add);
    const codes: string[] = (await b.post("/api/profile/two-factor/confirm", { code: code(0) }).expect(200)).body.recovery_codes;
    return { b, user, org, key, qr, code, codes };
  }

  it("is turned on only after the phone gave a right code", async () => {
    const { b, user } = await h.signedIn();
    expect((await b.get("/api/profile/two-factor")).body).toEqual({ enabled: false, pending: false, has_password: true });
    await b.post("/api/profile/two-factor/confirm", { code: "123456" }).expect(422);
    const first = (await b.post("/api/profile/two-factor").expect(200)).body;
    expect(first.qr).toMatch(/^data:image\/png;base64,/);
    // The page can be opened again before the phone scanned it.
    expect((await b.post("/api/profile/two-factor").expect(200)).body.key).toBe(first.key);
    expect((await h.db.users.findUniqueOrThrow({ where: { id: user.id } })).two_factor_secret).not.toContain(first.key);
    expect((await b.get("/api/profile/two-factor")).body).toMatchObject({ enabled: false, pending: true });
    // Not finished, so it does not stand in the way yet.
    await login(await h.browser()).expect(200, { redirect: "/dashboard" });
    expect((await b.post("/api/profile/two-factor/confirm", { code: "000000x" }).expect(422)).body.errors.code).toEqual([WRONG]);
    const { recovery_codes } = (await b.post("/api/profile/two-factor/confirm", { code: hotp(fromBase32(first.key), stepAt(Date.now())) }).expect(200)).body;
    expect(new Set(recovery_codes).size).toBe(8);
    expect((await b.get("/api/profile/two-factor")).body.enabled).toBe(true);
    await b.post("/api/profile/two-factor").expect(422);
    // None of it is in what the API says about a person.
    const me = (await b.get("/api/auth/me").expect(200)).body;
    expect(Object.keys(me).filter((k) => /secret|recovery|last_step|password/.test(k))).toEqual([]);
  });

  it("asks for the code after the right password, and each code works once", async () => {
    const { user, code } = await protectedAccount();
    const other = await h.browser();
    await login(other).expect(200, { redirect: "/two-factor-challenge" });
    expect(await who(other)).toMatchObject({ auth: { user: null }, two_factor: true });
    await other.get("/api/profile").expect(401);
    expect((await other.post("/api/auth/two-factor", { code: "000000x" }).expect(422)).body.errors.code).toEqual([WRONG]);
    // The code that turned it on is used up.
    await other.post("/api/auth/two-factor", { code: code(0) }).expect(422);
    await other.post("/api/auth/two-factor", {}).expect(422);
    await other.post("/api/auth/two-factor", { code: code(1) }).expect(200, { redirect: "/dashboard" });
    expect(await who(other)).toMatchObject({ auth: { user: { id: user.id } }, two_factor: false });
    const third = await h.browser();
    await login(third).expect(200);
    await third.post("/api/auth/two-factor", { code: code(1) }).expect(422);
  });

  it("opens with a recovery code once, and gives a new one in its place", async () => {
    const { b, codes } = await protectedAccount();
    const other = await h.browser();
    await login(other).expect(200);
    await other.post("/api/auth/two-factor", { recovery_code: codes[2] }).expect(200, { redirect: "/dashboard" });
    const third = await h.browser();
    await login(third).expect(200);
    await third.post("/api/auth/two-factor", { recovery_code: codes[2] }).expect(422);
    await b.post("/api/profile/two-factor/recovery-codes", {}).expect(422);
    const now: string[] = (await b.post("/api/profile/two-factor/recovery-codes", { password: "correct-horse" }).expect(200)).body.recovery_codes;
    expect(now).toHaveLength(8);
    expect(now).not.toContain(codes[2]);
    expect(now.filter((c) => codes.includes(c))).toHaveLength(7);
    const fresh: string[] = (await b.post("/api/profile/two-factor/recovery-codes", { password: "correct-horse", renew: true }).expect(200)).body.recovery_codes;
    expect(fresh.filter((c) => now.includes(c))).toEqual([]);
  });

  it("stops guessing, and sends who has no right password back to the start", async () => {
    await protectedAccount();
    const other = await h.browser();
    await other.post("/api/auth/two-factor", { code: "123456" }).expect(200, { redirect: "/login" });
    await login(other).expect(200);
    for (let i = 0; i < 6; i++) await other.post("/api/auth/two-factor", { code: "000000x" }).expect(422);
    await other.post("/api/auth/two-factor", { code: "000000x" }).expect(429);
  });

  it("ends the waiting sign-in when the password changes meanwhile", async () => {
    const { b, code } = await protectedAccount();
    const other = await h.browser();
    await login(other).expect(200);
    await b.put("/api/profile/password", { current_password: "correct-horse", password: "New-password-1", password_confirmation: "New-password-1" }).expect(200);
    await other.post("/api/auth/two-factor", { code: code(1) }).expect(200, { redirect: "/login" });
  });

  it("is turned off with the password, or with a code by whoever has none", async () => {
    const { b, user, code } = await protectedAccount();
    await b.del("/api/profile/two-factor").expect(422);
    await b.del("/api/profile/two-factor", { password: "nope" }).expect(422);
    await h.db.users.update({ where: { id: user.id }, data: { password: null } });
    await b.del("/api/profile/two-factor", { password: "correct-horse" }).expect(422);
    await b.del("/api/profile/two-factor", { code: code(1) }).expect(200, { enabled: false });
    expect(await h.db.users.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ two_factor_secret: null, two_factor_recovery_codes: null, two_factor_confirmed_at: null });
  });

  it("keeps an access token and an admin who looks in away from the keys of the account", async () => {
    const { user } = await h.account("client@example.com");
    await h.db.personal_access_tokens.create({ data: { user_id: user.id, name: "t", token: sha256("plain"), abilities: ["*"] } });
    const http = request(h.app.getHttpServer());
    await http.post("/api/profile/two-factor").set("Authorization", "Bearer 1|plain").expect(403);
    await http.put("/api/profile/password").set("Authorization", "Bearer 1|plain").send({ password: "New-password-1", password_confirmation: "New-password-1", current_password: "correct-horse" }).expect(403);
    const admin = await h.signedIn("root@example.com");
    await h.db.users.update({ where: { id: admin.user.id }, data: { isSuperAdmin: true } });
    await admin.b.post(`/api/admin/users/${user.id}/impersonate`).expect(200);
    await admin.b.post("/api/profile/two-factor").expect(403);
    expect((await admin.b.get("/api/profile/sessions")).body.sessions).toEqual([expect.objectContaining({ current: true, support: true })]);
  });

  it("lists the devices, and ending one really signs it out", async () => {
    const { b, user } = await h.signedIn();
    const phone = await h.browser();
    await phone.agent.post("/api/auth/login").set("X-XSRF-TOKEN", phone.token).set("User-Agent", CHROME).send({ email: user.email, password: "correct-horse" }).expect(200);
    const list = (await b.get("/api/profile/sessions").expect(200)).body.sessions;
    expect(list).toHaveLength(2);
    const other = list.find((s: { current: boolean }) => !s.current);
    expect(other).toMatchObject({ device: "Chrome on macOS", support: false });
    expect(other.ip).toBeTruthy();
    const mine = list.find((s: { current: boolean }) => s.current);
    expect((await b.post(`/api/profile/sessions/${mine.id}/revoke`).expect(422)).body.reason_code).toBe("current_session");
    await phone.get("/api/profile").expect(200);
    await b.post(`/api/profile/sessions/${other.id}/revoke`).expect(200);
    await phone.get("/api/profile").expect(401);
    // Already gone answers the same.
    await b.post(`/api/profile/sessions/${other.id}/revoke`).expect(200, { status: "ok" });
  });

  it("ends the other devices and never those of somebody else", async () => {
    const { b, user } = await h.signedIn();
    const mate = await h.signedIn("mate@example.com");
    for (let i = 0; i < 2; i++) await login(await h.browser()).expect(200);
    const [theirs] = (await mate.b.get("/api/profile/sessions")).body.sessions;
    await b.post(`/api/profile/sessions/${theirs.id}/revoke`).expect(200);
    expect((await b.post("/api/profile/sessions/revoke-others").expect(200)).body).toEqual({ status: "ok", revoked: 2 });
    expect(await h.db.sessions.count({ where: { user_id: user.id } })).toBe(1);
    await mate.b.get("/api/profile").expect(200);
    await b.post("/api/auth/logout").expect(200);
    expect(await h.db.sessions.count({ where: { user_id: user.id } })).toBe(0);
  });

  it("writes when a device was last used at most every five minutes, and never for a visitor", async () => {
    const { b, user } = await h.signedIn();
    const at = async () => (await h.db.sessions.findFirstOrThrow({ where: { user_id: user.id } })).last_active_at!.getTime();
    const first = await at();
    await b.get("/api/profile").expect(200);
    expect(await at()).toBe(first);
    await h.db.sessions.updateMany({ where: { user_id: user.id }, data: { last_active_at: new Date(Date.now() - 600_000) } });
    await b.get("/api/profile").expect(200);
    expect(await at()).toBeGreaterThanOrEqual(first);
    await h.browser();
    expect(await h.db.sessions.count({ where: { user_id: null } })).toBe(0);
  });

  it("tells about a new device, not about a known one, and not to who does not want it", async () => {
    const { b, user } = await h.signedIn();
    const told = () => h.db.notifications.count({ where: { user_id: user.id, type: "signin" } });
    expect(await told()).toBe(0);
    await b.post("/api/auth/logout").expect(200);
    await login(b).expect(200);
    expect(await told()).toBe(0);
    await login(await h.browser()).expect(200);
    expect(await told()).toBe(1);
    await b.put("/api/settings/notifications", { notification_prefs: { account: { signin: false } } }).expect(200);
    await login(await h.browser()).expect(200);
    expect(await told()).toBe(1);
  });

  it("changes the email with the password, warns the old address, and waits for the new one", async () => {
    const mail = h.app.get(MailService);
    const warned = jest.spyOn(mail, "emailChanged").mockRejectedValue(new Error("mail is down"));
    const verify = jest.spyOn(mail, "verifyEmail").mockResolvedValue();
    const { b, user, org } = await h.signedIn();
    await h.account("taken@example.com");
    const change = (body: object) => b.put("/api/profile", { name: "Mona", ...body });
    expect((await change({ email: "USER@example.com" }).expect(200)).body.email_changed).toBe(false);
    expect((await change({ email: "new@example.com" }).expect(422)).body.errors).toHaveProperty("current_password");
    await change({ email: "new@example.com", current_password: "nope" }).expect(422);
    await change({ email: "taken@example.com", current_password: "correct-horse" }).expect(422);
    expect(warned).not.toHaveBeenCalled();
    // A mail server that is down does not undo the change.
    expect((await change({ email: "New@example.com", current_password: "correct-horse" }).expect(200)).body).toMatchObject({ email_changed: true, user: { email: "new@example.com" } });
    expect(warned).toHaveBeenCalledWith("user@example.com", "new@example.com");
    expect(await h.db.activity_log.count({ where: { organization_id: org.id, action: "account.email_changed", entity_id: user.id } })).toBe(1);

    // Without a mail server nobody could open the link, so nobody is kept out.
    await b.get("/api/settings").expect(200);
    process.env.SMTP_HOST = "mail.example.com";
    try {
      expect((await b.get("/api/settings").expect(403)).body.reason_code).toBe("email_unverified");
      expect((await who(b)).email_unverified).toBe(true);
      await b.get("/api/profile").expect(200);
      const [, id, hash, expires] = /verify\/([^/]+)\/([^?]+)\?expires=(\d+)/.exec(verify.mock.calls[0][1])!;
      await b.post(`/api/auth/email/verify/${id}/${hash}?expires=${expires}`).expect(200);
      await b.get("/api/settings").expect(200);
    } finally {
      delete process.env.SMTP_HOST;
    }
  });

  it("asks who came from another account to set a password before changing the email", async () => {
    const { b, user } = await h.signedIn();
    await h.db.users.update({ where: { id: user.id }, data: { password: null } });
    expect((await b.put("/api/profile", { name: "User", email: "new@example.com" }).expect(422)).body.errors).toHaveProperty("email");
  });

  it("confirms a password change in the bell and by email", async () => {
    const sent = jest.spyOn(h.app.get(MailService), "passwordChanged").mockResolvedValue();
    const { b, user } = await h.signedIn();
    const to = (password: string, current_password: string) => b.put("/api/profile/password", { password, password_confirmation: password, current_password });
    expect((await to("short", "correct-horse").expect(422)).body.errors.password).toEqual(["The password field must be at least 12 characters."]);
    await to("StrongPass1234!", "correct-horse").expect(200);
    expect(sent).toHaveBeenCalledWith(user.email);
    expect(await h.db.notifications.count({ where: { user_id: user.id, type: "password_changed" } })).toBe(1);
    await b.put("/api/settings/notifications", { notification_prefs: { account: { password: false } } }).expect(200);
    await to("StrongPass12345!", "StrongPass1234!").expect(200);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("saves the switches of the account page without touching the others", async () => {
    const { b } = await h.signedIn();
    const put = (notification_prefs: object) => b.put("/api/settings/notifications", { notification_prefs });
    expect((await b.get("/api/settings/notifications")).body.notification_prefs.account).toEqual({ product: true, digest: true, mentions: true, signin: true, password: true, invoices: true, trial: false, ai_usage: true });
    await put({ push: { post_published: true } }).expect(200);
    expect((await put({ account: { product: false, trial: true } }).expect(200)).body.notification_prefs).toMatchObject({ push: { post_published: true }, account: { product: false, trial: true, digest: true } });
    await put({ account: { product: "yes" } }).expect(422);
  });

  it("shows in the bell what belongs to this workspace and this person, and clears only that", async () => {
    const { b, user, org } = await h.signedIn();
    const mate = await h.account("mate@example.com", "ADMIN", org.id);
    const far = await h.account("far@example.com");
    await h.db.user_organizations.create({ data: { user_id: user.id, organization_id: far.org.id, role: "USER" } });
    const add = (user_id: string, organization_id: string | null, type: string) => h.db.notifications.create({ data: { user_id, organization_id, type, content: type } });
    const [post, ticket, own, theirs, elsewhere] = [await add(user.id, org.id, "post_published"), await add(user.id, org.id, "ticket_created"), await add(user.id, null, "signin"), await add(mate.user.id, org.id, "ticket_created"), await add(user.id, far.org.id, "ticket_created")];
    expect((await b.get("/api/notifications")).body.unread_count).toBe(3);
    expect((await b.get("/api/notifications?scope=marketing")).body.items.map((n: { id: string }) => n.id)).toEqual([post.id]);
    await b.post(`/api/notifications/${theirs.id}/read`).expect(404);
    await b.post("/api/notifications/read-all", { scope: "marketing" }).expect(200);
    const unread = async () => (await h.db.notifications.findMany({ where: { read_at: null } })).map((n) => n.id).sort();
    expect(await unread()).toEqual([ticket.id, own.id, theirs.id, elsewhere.id].sort());
    await b.post("/api/notifications/read-all").expect(200);
    expect(await unread()).toEqual([theirs.id, elsewhere.id].sort());
  });

  it("counts the conversations of this month, and says which workspace a token opens", async () => {
    const { b, user, org } = await h.signedIn();
    const card = await h.db.integrations.create({ data: { id: "cwa", identifier: "whatsapp", name: "WA", organization_id: org.id, provider_identifier: "wa-1" } });
    const talk = (contact_id: string, created_at?: Date) => h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel: "whatsapp", contact_id, created_at } });
    await talk("1");
    await talk("2");
    await talk("3", new Date(Date.now() - 62 * 86_400_000));
    expect((await b.get("/api/profile/subscription").expect(200)).body).toMatchObject({ workspace: org.name, status: "free", conversations_used: 2, price_monthly: null });
    await h.db.organizations.update({ where: { id: org.id }, data: { subscription_tier: "PRO" } });
    expect((await b.get("/api/profile/subscription")).body).toMatchObject({ plan: "PRO", status: "active", price_monthly: 49 });
    await h.db.personal_access_tokens.create({ data: { user_id: user.id, name: "robot", token: sha256("plain"), abilities: ["posts:read"] } });
    const me = (await request(h.app.getHttpServer()).get("/api/v1/me").set("Authorization", "Bearer 1|plain").expect(200)).body;
    expect(me).toMatchObject({ email: user.email, workspace: { id: org.id, plan: "PRO", status: "active", role: "ADMIN" }, token: { name: "robot", abilities: ["posts:read"] } });
  });

  it("takes a picture of this workspace and nothing else", async () => {
    const { b, org } = await h.signedIn();
    const file = (organization_id: string, path: string) => h.db.media.create({ data: { organization_id, name: path, path } as never });
    const [mine, document] = [await file(org.id, "media/me.jpg"), await file(org.id, "media/doc.pdf")];
    const far = await h.account("far@example.com");
    const theirs = await file(far.org.id, "media/x.jpg");
    await b.put("/api/profile/picture", { picture_id: document.id }).expect(422);
    await b.put("/api/profile/picture", { picture_id: theirs.id }).expect(404);
    expect((await b.put("/api/profile/picture", { picture_id: mine.id }).expect(200)).body.picture).toContain("/storage/media/me.jpg");
    expect((await who(b)).auth.picture).toContain("me.jpg");
    await b.put("/api/profile/picture", { picture_id: null }).expect(200);
    expect((await b.get("/api/profile")).body.user.picture).toBeNull();
  });
});
