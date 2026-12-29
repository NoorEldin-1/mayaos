import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import request from "supertest";
import sharp from "sharp";
import { MailService } from "../src/mail/mail.service";
import { Harness, startApp } from "./harness";

describe("workspace", () => {
  let h: Harness;

  beforeAll(async () => {
    process.env.UPLOADS_DIR = mkdtempSync(join(tmpdir(), "maya-"));
    h = await startApp();
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  it("invites a member, who accepts with the same email only", async () => {
    const sent = jest.spyOn(h.app.get(MailService), "invitation").mockResolvedValue();
    const admin = await h.signedIn();
    await admin.b.post("/api/team/invite", { email: "Friend@example.com", role: "USER" }).expect(201);
    const token = sent.mock.calls[0][4];
    const stranger = await h.signedIn("stranger@example.com");
    await stranger.b.post(`/api/invitations/${token}/accept`).expect(403);
    const friend = await h.signedIn("friend@example.com");
    await friend.b.post(`/api/invitations/${token}/accept`).expect(200);
    expect((await friend.b.get("/api/page-props")).body.organization.id).toBe(admin.org.id);
    await friend.b.post(`/api/invitations/${token}/accept`).expect(410);
    expect((await admin.b.get("/api/team")).body.members).toHaveLength(2);
  });

  it("stops an admin from granting or touching the owner role", async () => {
    const admin = await h.signedIn();
    const owner = await h.account("owner@example.com", "SUPERADMIN", admin.org.id);
    const member = await h.account("member@example.com", "USER", admin.org.id);
    await admin.b.patch(`/api/team/members/${member.user.id}/role`, { role: "SUPERADMIN" }).expect(422);
    await admin.b.patch(`/api/team/members/${owner.user.id}/role`, { role: "USER" }).expect(403);
    await admin.b.del(`/api/team/members/${owner.user.id}`).expect(403);
    await admin.b.patch(`/api/team/members/${member.user.id}/role`, { role: "ADMIN" }).expect(200);
  });

  it("keeps members out of admin endpoints", async () => {
    const { b } = await h.signedIn("member@example.com", "USER");
    await b.post("/api/settings", { name: "New" }).expect(403);
    await b.get("/api/webhooks").expect(403);
    await b.get("/api/admin/stats").expect(403);
  });

  it("saves settings and notification preferences", async () => {
    const { b } = await h.signedIn();
    expect((await b.post("/api/settings", { name: "New name" }).expect(200)).body.name).toBe("New name");
    const prefs = await b.put("/api/settings/notifications", { notification_prefs: { email: { post_failed: false } } }).expect(200);
    expect(prefs.body.notification_prefs.email).toEqual({ post_published: true, post_failed: false, weekly_digest: false });
  });

  it("changes the password and signs out other devices", async () => {
    const { b, user } = await h.signedIn();
    const other = await h.browser();
    await other.post("/api/auth/login", { email: user.email, password: "correct-horse" }).expect(200);
    const change = { password: "New-password-1", password_confirmation: "New-password-1" };
    await b.put("/api/profile/password", { ...change, current_password: "nope" }).expect(422);
    await b.put("/api/profile/password", { ...change, current_password: "correct-horse" }).expect(200);
    await b.get("/api/profile").expect(200);
    await other.get("/api/profile").expect(401);
  });

  it("stores images as JPEG, serves them, and hides them from other workspaces", async () => {
    const { b } = await h.signedIn();
    const png = await sharp({ create: { width: 3000, height: 10, channels: 4, background: "#f000" } }).png().toBuffer();
    const upload = (name: string, file: Buffer) => b.agent.post("/api/media/upload").set("X-XSRF-TOKEN", b.token).attach("file", file, name);
    const res = await upload("photo.png", png).expect(201);
    expect(res.body).toMatchObject({ name: "photo.jpg", ext: "jpg" });
    const path = new URL(res.body.url).pathname;
    const file = await request(h.app.getHttpServer()).get(path).expect(200).expect("Content-Type", "image/jpeg");
    expect((await sharp(file.body).metadata()).width).toBe(2048);
    await upload("page.html", Buffer.from("<script>")).expect(422);
    await upload("fake.png", Buffer.from("not an image")).expect(422);
    await b.post("/api/media/upload-url", { url: "http://169.254.169.254/latest" }).expect(422);
    const other = await h.signedIn("other@example.com");
    await other.b.del(`/api/media/${res.body.id}`).expect(404);
    await b.del(`/api/media/${res.body.id}`).expect(200);
    await request(h.app.getHttpServer()).get(path).expect(404);
  });

  it("creates a working access token", async () => {
    const { b } = await h.signedIn();
    const { token } = (await b.post("/api/tokens", { name: "t", abilities: ["media:read"] }).expect(201)).body;
    const as = (url: string) => request(h.app.getHttpServer()).get(url).set("Authorization", `Bearer ${token}`);
    await as("/api/v1/media").expect(200);
    await as("/api/v1/notifications").expect(403);
    await as("/api/tokens").expect(403);
  });

  it("lets a platform admin act as a user and come back", async () => {
    const admin = await h.signedIn("root@example.com");
    await h.db.users.update({ where: { id: admin.user.id }, data: { isSuperAdmin: true } });
    const target = await h.account("target@example.com");
    await admin.b.post(`/api/admin/users/${target.user.id}/impersonate`).expect(200);
    const props = (await admin.b.get("/api/page-props")).body;
    expect([props.auth.user.id, props.impersonating]).toEqual([target.user.id, true]);
    await admin.b.get("/api/admin/stats").expect(403);
    await admin.b.post("/api/admin/stop-impersonation").expect(200);
    expect((await admin.b.get("/api/page-props")).body.auth.user.id).toBe(admin.user.id);
    await admin.b.post(`/api/admin/users/${target.user.id}/disable`).expect(200);
    expect((await admin.b.get("/api/admin/users")).body.total).toBe(2);
  });
});
