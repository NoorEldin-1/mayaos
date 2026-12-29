import type { Role } from "../src/auth/context";
import { hasRole } from "../src/business/support";
import { MailService } from "../src/mail/mail.service";
import { SeatsService } from "../src/workspace/seats.service";
import { type Harness, startApp } from "./harness";

describe("Team, roles and seats", () => {
  let h: Harness;
  let seats: SeatsService;
  beforeAll(async () => {
    h = await startApp();
    seats = h.app.get(SeatsService);
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  const JOIN = { name: "Joiner", password: "Strong-pass-12", password_confirmation: "Strong-pass-12" };
  /** An owner, and room for `limit` people. */
  async function workspace(limit: number | null = null) {
    const owner = await h.signedIn("owner@example.com", "SUPERADMIN");
    await h.db.organizations.update({ where: { id: owner.org.id }, data: { seat_limit: limit } });
    return owner;
  }
  const seatOf = async (userId: string) => (await seats.assign(await h.db.user_organizations.findFirstOrThrow({ where: { user_id: userId } }))).id;
  const invite = async (b: Awaited<ReturnType<Harness["signedIn"]>>["b"], email: string, role = "USER") => {
    const { body } = await b.post("/api/team/invite", { email, role }).expect(201);
    return { ...body, token: body.link.split("/").pop() as string };
  };

  it("puts the four roles in one order", () => {
    const roles: Role[] = ["USER", "MANAGER", "ADMIN", "SUPERADMIN"];
    roles.forEach((have, i) => roles.forEach((need, j) => expect(hasRole(have, need)).toBe(i >= j)));
    expect(hasRole("viewer", "USER")).toBe(false);
    expect(hasRole("constructor", "USER")).toBe(false);
  });

  it("holds the role matrix on what changes the workspace", async () => {
    const { org } = await workspace();
    const as = async (role: string) => (await h.signedIn(`${role.toLowerCase()}@example.com`, role, org.id)).b;
    const may: [url: string, body: object, roles: string[]][] = [
      ["/api/team/invite", { email: "new@example.com", role: "USER" }, ["ADMIN"]],
      ["/api/settings", { name: "Renamed" }, ["ADMIN"]],
      ["/api/records/contacts", { name: "Sara" }, ["USER", "MANAGER", "ADMIN"]],
    ];
    for (const role of ["USER", "MANAGER", "ADMIN", "viewer"]) {
      const b = await as(role);
      for (const [url, body, roles] of may) expect([role, url, (await b.post(url, body)).status !== 403]).toEqual([role, url, roles.includes(role)]);
    }
  });

  it("gives an admin the link when no email can go out, and keeps it from everybody else", async () => {
    const { b, org } = await workspace();
    const sent = await invite(b, "Join@example.com", "MANAGER");
    expect(sent).toMatchObject({ sent: false, invitation: { email: "join@example.com", role: "MANAGER" } });
    expect((await b.get("/api/team").expect(200)).body.invitations[0].link).toBe(sent.link);
    const { b: agent } = await h.signedIn("agent@example.com", "USER", org.id);
    expect((await agent.get("/api/team").expect(200)).body.invitations[0]).toMatchObject({ link: null });
    expect(JSON.stringify((await agent.get("/api/team")).body)).not.toContain(sent.token);

    jest.spyOn(h.app.get(MailService), "ready", "get").mockReturnValue(true);
    jest.spyOn(h.app.get(MailService), "invitation").mockResolvedValue();
    expect((await b.post("/api/team/invite", { email: "mail@example.com", role: "USER" }).expect(201)).body).toMatchObject({ sent: true, link: null });
  });

  it("lets a new person join with a name and a password, once", async () => {
    const { b, org } = await workspace();
    const { token } = await invite(b, "join@example.com", "MANAGER");
    const visitor = await h.browser();
    expect((await visitor.get(`/api/public/invitations/${token}`).expect(200)).body).toMatchObject({ role: "MANAGER", existing_user: false });
    expect((await visitor.post(`/api/invitations/${token}/register`, { ...JOIN, password: "short", password_confirmation: "short" }).expect(422)).body.errors).toHaveProperty("password");
    await visitor.post(`/api/invitations/${token}/register`, { ...JOIN, password_confirmation: "other-pass-1" }).expect(422);
    await visitor.post(`/api/invitations/${token}/register`, JOIN).expect(200);
    expect((await visitor.get("/api/page-props")).body).toMatchObject({ organization: { id: org.id }, role: "MANAGER", auth: { user: { email: "join@example.com" } } });
    const user = await h.db.users.findFirstOrThrow({ where: { email: "join@example.com" } });
    expect(user.email_verified_at).not.toBeNull();
    // The held place became their seat, not a second one.
    expect(await h.db.workspace_seats.findMany({ where: { organization_id: org.id, member: { user_id: user.id } } })).toMatchObject([{ status: "active", invitation_id: null }]);
    await (await h.browser()).post(`/api/invitations/${token}/register`, JOIN).expect(410);
  });

  it("never signs somebody in to an account that exists because they hold the link", async () => {
    const { b, org } = await workspace();
    const victim = await h.signedIn("victim@example.com", "MANAGER");
    const { token } = await invite(b, "victim@example.com");
    const visitor = await h.browser();
    expect((await visitor.get(`/api/public/invitations/${token}`)).body.existing_user).toBe(true);
    await visitor.post(`/api/invitations/${token}/register`, JOIN).expect(403);
    await visitor.post(`/api/invitations/${token}/accept`).expect(401);
    expect((await visitor.get("/api/page-props")).body.auth.user).toBeNull();
    await victim.b.post(`/api/invitations/${token}/accept`).expect(200);
    expect((await victim.b.get("/api/page-props")).body).toMatchObject({ organization: { id: org.id }, role: "USER" });
  });

  it("changes and removes members but never the owner or oneself", async () => {
    const { b, user, org } = await workspace();
    const admin = await h.signedIn("admin@example.com", "ADMIN", org.id);
    const agent = await h.account("agent@example.com", "USER", org.id);
    for (const who of [b, admin.b]) {
      await who.patch(`/api/team/members/${user.id}/role`, { role: "USER" }).expect(403);
      await who.del(`/api/team/members/${user.id}`).expect(403);
    }
    await admin.b.patch(`/api/team/members/${admin.user.id}/role`, { role: "USER" }).expect(403);
    await admin.b.del(`/api/team/members/${admin.user.id}`).expect(403);
    await b.post("/api/team/invite", { email: "sneaky@example.com", role: "SUPERADMIN" }).expect(422);
    await b.patch(`/api/team/members/${agent.user.id}/role`, { role: "MANAGER" }).expect(200);
    expect(await h.db.user_organizations.findFirst({ where: { user_id: agent.user.id } })).toMatchObject({ role: "MANAGER" });
    const stranger = await h.signedIn("stranger@example.com");
    await stranger.b.patch(`/api/team/members/${agent.user.id}/role`, { role: "USER" }).expect(404);
    await stranger.b.del(`/api/team/members/${agent.user.id}`).expect(404);
    const seat = await seatOf(agent.user.id);
    await stranger.b.post(`/api/team/seats/${seat}/pause`).expect(404);
    await b.del(`/api/team/members/${agent.user.id}`).expect(200);
    expect(await h.db.workspace_seats.count({ where: { id: seat } })).toBe(0);
  });

  it("counts members and open invitations, and gives the place of a taken back one away again", async () => {
    const { b, org } = await workspace(2);
    for (let i = 0; i < 3; i++) {
      const { invitation } = await invite(b, "loop@example.com");
      expect((await b.get("/api/team")).body.seats).toEqual({ limit: 2, used: 2, paused: 0 });
      expect((await b.post("/api/team/invite", { email: "over@example.com", role: "USER" }).expect(422)).body.errors.email[0]).toContain("seat limit");
      await b.del(`/api/team/invitations/${invitation.id}`).expect(200);
    }
    expect(await seats.used(org.id)).toBe(1);
  });

  it("invites the same address again without a second place", async () => {
    const { b, org } = await workspace(5);
    for (let i = 0; i < 4; i++) await invite(b, "repeat@example.com");
    expect(await h.db.organization_invitations.count({ where: { organization_id: org.id } })).toBe(1);
    expect(await seats.used(org.id)).toBe(2);
  });

  it("asks the plan again when an invitation is accepted", async () => {
    const { b, org } = await workspace(3);
    const { token } = await invite(b, "late@example.com");
    await h.db.organizations.update({ where: { id: org.id }, data: { seat_limit: 1 } });
    await (await h.browser()).post(`/api/invitations/${token}/register`, JOIN).expect(422);
    expect(await h.db.users.count({ where: { email: "late@example.com" } })).toBe(0);
    // Nothing was used up: with room again the same link works.
    await h.db.organizations.update({ where: { id: org.id }, data: { seat_limit: 2 } });
    await (await h.browser()).post(`/api/invitations/${token}/register`, JOIN).expect(200);
  });

  it("hands the last place to one of two people", async () => {
    const { b } = await workspace(2);
    const answers = await Promise.all(["one@example.com", "two@example.com"].map((email) => b.post("/api/team/invite", { email, role: "USER" })));
    expect(answers.map((a) => a.status).sort()).toEqual([201, 422]);
  });

  it("frees the place of a paused seat, keeps the person out, and lets them back in", async () => {
    const { b, org } = await workspace(2);
    const agent = await h.signedIn("agent@example.com", "USER", org.id);
    const seat = await seatOf(agent.user.id);
    expect(await seats.canAdd(org.id)).toBe(false);
    await b.post(`/api/team/seats/${seat}/pause`, { reason: "Leave" }).expect(200);
    expect((await b.get("/api/team")).body.seats).toEqual({ limit: 2, used: 1, paused: 1 });
    expect(await seats.canAdd(org.id)).toBe(true);

    expect((await agent.b.get("/api/records/contacts").expect(403)).body.reason_code).toBe("seat_paused");
    await agent.b.post("/api/records/contacts", { name: "x" }).expect(403);
    expect((await agent.b.get("/api/page-props").expect(200)).body).toMatchObject({ seat_paused: true, auth: { user: { id: agent.user.id } } });
    await agent.b.get("/api/profile").expect(200);
    expect(await h.db.user_organizations.count({ where: { user_id: agent.user.id } })).toBe(1);

    // Somebody else took the place meanwhile.
    await h.account("other@example.com", "USER", org.id);
    expect((await b.post(`/api/team/seats/${seat}/resume`).expect(422)).body.errors.seat[0]).toContain("no free seat");
    await h.db.organizations.update({ where: { id: org.id }, data: { seat_limit: 3 } });
    await b.post(`/api/team/seats/${seat}/resume`).expect(200);
    await agent.b.get("/api/records/contacts").expect(200);
  });

  it("opens another workspace to somebody paused in one", async () => {
    const { b, org } = await workspace();
    const agent = await h.signedIn("agent@example.com", "USER", org.id);
    const home = await h.db.organizations.create({ data: { name: "Home", members: { create: { user_id: agent.user.id, role: "SUPERADMIN" } } } });
    const seat = (await seats.assign(await h.db.user_organizations.findFirstOrThrow({ where: { user_id: agent.user.id, organization_id: org.id } }))).id;
    await b.post(`/api/team/seats/${seat}/pause`).expect(200);
    expect((await agent.b.get("/api/page-props")).body).toMatchObject({ seat_paused: false, organization: { id: home.id } });
    await agent.b.agent.get("/api/records/contacts").set("X-Organization-Id", org.id).expect(403);
  });

  it("never pauses or takes back the seat of the owner or one's own", async () => {
    const { user, org } = await workspace();
    const admin = await h.signedIn("admin@example.com", "ADMIN", org.id);
    const [owner, own] = [await seatOf(user.id), await seatOf(admin.user.id)];
    for (const what of ["pause", "reclaim"]) for (const id of [owner, own]) await admin.b.post(`/api/team/seats/${id}/${what}`).expect(422);
    const manager = await h.signedIn("manager@example.com", "MANAGER", org.id);
    await manager.b.post(`/api/team/seats/${own}/pause`).expect(403);
    await admin.b.post(`/api/team/seats/${await seatOf(manager.user.id)}/reclaim`).expect(200);
    expect(await seats.used(org.id)).toBe(2);
    expect(await h.db.user_organizations.count({ where: { organization_id: org.id } })).toBe(3);
  });

  it("gives every member and open invitation one row, however often it is asked", async () => {
    const { b, org } = await workspace(10);
    const agent = await h.signedIn("agent@example.com", "USER", org.id);
    await invite(b, "x@example.com");
    await h.db.workspace_seats.deleteMany({ where: { organization_id: org.id } });
    // Before the rows exist everybody counts and nobody is locked out.
    expect(await seats.used(org.id)).toBe(3);
    await agent.b.get("/api/records/contacts").expect(200);
    expect(await seats.reconcile(org.id)).toBe(3);
    expect(await seats.reconcile(org.id)).toBe(0);
    expect(await seats.used(org.id)).toBe(3);
  });

  it("limits nobody by plan until billing is enforced", async () => {
    const { org } = await workspace();
    await h.db.organizations.update({ where: { id: org.id }, data: { subscription_tier: "PRO" } });
    expect(await seats.limit(org.id)).toBeNull();
    process.env.BILLING_ENFORCE = "true";
    try {
      expect(await seats.limit(org.id)).toBe(4);
    } finally {
      delete process.env.BILLING_ENFORCE;
    }
  });
});
