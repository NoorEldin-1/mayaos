import { TeamReporter } from "../src/business/people/reporter.service";
import { PublishQueue } from "../src/posts/publish.queue";
import type { Browser, Row } from "./catalog-kit";
import { books, day, environment } from "./finance-kit";
import { type Harness, startApp } from "./harness";

const YEAR = new Date().getUTCFullYear();
const at = (hours: number) => new Date(Date.now() + hours * 3_600_000);

describe("the team", () => {
  let h: Harness;
  const env = environment();
  const kit = books(() => h);
  const hub = kit.runner("operations-hub");
  const hr = kit.runner("hr");
  beforeAll(async () => { h = await startApp(); });
  beforeEach(async () => {
    env.start();
    await h.reset();
    jest.spyOn(h.app.get(PublishQueue).queue, "add").mockResolvedValue(undefined as never);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { env.end(); await h.app.close(); });

  const person = (organization_id: string, name: string, data: object = {}) => h.db.hr_employees.create({ data: { organization_id, name, ...data } });
  const team = async () => {
    const owner = await h.signedIn("owner@example.com", "SUPERADMIN");
    const org = owner.org.id;
    const [admin, manager, member] = [await h.signedIn("admin@example.com", "ADMIN", org), await h.signedIn("manager@example.com", "MANAGER", org), await h.signedIn("member@example.com", "USER", org)];
    return { org, owner, admin, manager, member };
  };
  const login = async (email: string, password: string) => {
    const b = await h.browser();
    return { b, res: await b.post("/api/auth/login", { email, password }) };
  };

  describe("a login", () => {
    it("is made with a password that is shown once, and lets them in with that role", async () => {
      const { org, admin } = await team();
      const { employee, access } = (await admin.b.post("/api/hr/employees", { name: "Sara", email: "Sara@Example.com", employee_role: "manager", grant_access: true }).expect(201)).body;
      expect(access).toMatchObject({ status: "ok", account_created: true, access_role: "manager", email: "sara@example.com" });
      expect(access.password.length).toBeGreaterThanOrEqual(14);
      expect(await h.db.user_organizations.findFirst({ where: { organization_id: org, user_id: access.user_id }, include: { seat: true } })).toMatchObject({ role: "MANAGER", seat: { status: "active" } });
      expect(await h.db.hr_employees.findUnique({ where: { id: employee.id } })).toMatchObject({ user_id: access.user_id });
      const stored = await h.db.users.findUniqueOrThrow({ where: { id: access.user_id } });
      expect(stored.password).not.toContain(access.password);
      expect((await login("sara@example.com", access.password)).res.status).toBeLessThan(300);
      expect(JSON.stringify(await h.db.activity_log.findMany())).not.toContain(access.password);
    });

    it("gives somebody who has an account no new password", async () => {
      const { org, admin } = await team();
      const other = await h.signedIn("known@example.com");
      const before = (await h.db.users.findUniqueOrThrow({ where: { id: other.user.id } })).password;
      const e = await person(org, "Known", { email: "KNOWN@example.com" });
      expect((await admin.b.post(`/api/hr/employees/${e.id}/access`, { access_role: "agent" }).expect(200)).body).toMatchObject({ account_created: false, password: null, user_id: other.user.id });
      expect((await h.db.users.findUniqueOrThrow({ where: { id: other.user.id } })).password).toBe(before);
      expect(await h.db.user_organizations.count({ where: { user_id: other.user.id } })).toBe(2);
      // Giving it again only changes the role.
      await admin.b.post(`/api/hr/employees/${e.id}/access`, { access_role: "manager" }).expect(200);
      expect(await h.db.user_organizations.findMany({ where: { user_id: other.user.id, organization_id: org } })).toMatchObject([{ role: "MANAGER" }]);
    });

    it("needs an email, a known role and a free seat", async () => {
      const { org, admin } = await team();
      const [silent, e] = [await person(org, "No mail"), await person(org, "Late", { email: "late@example.com" })];
      const refused = async (id: string, body: object, code: string) => expect((await admin.b.post(`/api/hr/employees/${id}/access`, body).expect(422)).body.reason_code).toBe(code);
      await refused(silent.id, { access_role: "agent" }, "EMPLOYEE_HAS_NO_EMAIL");
      for (const role of ["owner", "superadmin", "constructor"]) await refused(e.id, { access_role: role }, "INVALID_ROLE");
      await h.db.organizations.update({ where: { id: org }, data: { seat_limit: 4 } });
      await refused(e.id, { access_role: "agent" }, "SEAT_LIMIT_REACHED");
      expect(await h.db.users.count({ where: { email: "late@example.com" } })).toBe(0);
      // The file of a new person stays, and the answer says why there is no login.
      const { employee, access } = (await admin.b.post("/api/hr/employees", { name: "Fifth", email: "fifth@example.com", grant_access: true, access_role: "agent" }).expect(201)).body;
      expect(access).toMatchObject({ status: "error", reason_code: "SEAT_LIMIT_REACHED" });
      expect(await h.db.hr_employees.count({ where: { id: employee.id, user_id: null } })).toBe(1);
      // One seat for two at the same moment.
      await h.db.organizations.update({ where: { id: org }, data: { seat_limit: 5 } });
      const both = await Promise.all([e.id, employee.id].map((id) => admin.b.post(`/api/hr/employees/${id}/access`, { access_role: "agent" })));
      expect(both.map((r) => r.status).sort()).toEqual([200, 422]);
    });

    it("is only for admins to give and to take", async () => {
      const { org, manager, member } = await team();
      const e = await person(org, "Target", { email: "target@example.com" });
      for (const b of [manager.b, member.b]) {
        await b.post(`/api/hr/employees/${e.id}/access`, { access_role: "admin" }).expect(403);
        await b.del(`/api/hr/employees/${e.id}/access`).expect(403);
      }
      await manager.b.post("/api/hr/employees", { name: "Sneaky", email: "s@example.com", grant_access: true }).expect(403);
      expect(await h.db.hr_employees.count({ where: { name: "Sneaky" } })).toBe(0);
      await manager.b.post("/api/hr/employees", { name: "Plain" }).expect(201);
      for (const field of [{ salary: 5 }, { user_id: manager.user.id }, { leave_days: 90 }]) await manager.b.patch(`/api/records/employees/${e.id}`, field).expect(403);
      await h.db.hr_employees.update({ where: { id: e.id }, data: { salary: 777 } });
      expect((await manager.b.get(`/api/records/employees/${e.id}`).expect(200)).body.salary).toBeUndefined();
    });

    it("that was taken away opens nothing any more, and the work stays with the file", async () => {
      const { org, admin, member } = await team();
      const e = await person(org, "Member", { user_id: member.user.id, email: "member@example.com" });
      const task = await h.db.work_tasks.create({ data: { organization_id: org, title: "Count", assignee_id: member.user.id } });
      await member.b.get("/api/records/tasks").expect(200);
      await admin.b.del(`/api/hr/employees/${e.id}/access`).expect(200);
      expect((await member.b.get("/api/records/tasks")).status).toBeGreaterThanOrEqual(400);
      expect(await h.db.user_organizations.count({ where: { user_id: member.user.id, organization_id: org } })).toBe(0);
      expect(await h.db.users.count({ where: { id: member.user.id } })).toBe(1);
      expect(await h.db.work_tasks.findUnique({ where: { id: task.id } })).toMatchObject({ employee_id: e.id, assignee_id: null });
      await admin.b.del(`/api/hr/employees/${e.id}/access`).expect(200);
      // Given back, the open work is theirs again.
      await admin.b.post(`/api/hr/employees/${e.id}/access`, { access_role: "agent" }).expect(200);
      expect(await h.db.work_tasks.findUnique({ where: { id: task.id } })).toMatchObject({ assignee_id: member.user.id });
    });

    it("of the owner cannot be taken or lowered, and nobody takes their own", async () => {
      const { org, owner, admin } = await team();
      const boss = await person(org, "Boss", { user_id: owner.user.id, email: owner.user.email });
      const own = await person(org, "Me", { user_id: admin.user.id, email: "admin@example.com" });
      expect((await admin.b.del(`/api/hr/employees/${boss.id}/access`).expect(422)).body.reason_code).toBe("CANNOT_REVOKE_OWNER");
      expect((await admin.b.post(`/api/hr/employees/${boss.id}/access`, { access_role: "agent" }).expect(422)).body.reason_code).toBe("CANNOT_CHANGE_OWNER");
      await hub.refused(admin.b, "delete_employee", { employee_id: boss.id }, "CANNOT_REVOKE_OWNER");
      expect((await admin.b.del(`/api/records/employees/${boss.id}`).expect(422)).body.reason_code).toBe("CANNOT_REVOKE_OWNER");
      expect((await admin.b.del(`/api/hr/employees/${own.id}/access`).expect(422)).body.reason_code).toBe("CANNOT_REVOKE_SELF");
    });

    it("never reaches the people of another workspace", async () => {
      const { org } = await team();
      const e = await person(org, "Ours", { email: "ours@example.com" });
      const stranger = (await h.signedIn("stranger@example.com")).b;
      await stranger.post(`/api/hr/employees/${e.id}/access`, { access_role: "admin" }).expect(404);
      await stranger.del(`/api/hr/employees/${e.id}/access`).expect(404);
      expect((await hub.act(stranger, "delete_employee", { employee_id: e.id })).status).toBe(404);
      expect((await hub.done(stranger, "list_employees")).count).toBe(0);
    });
  });

  describe("the list of people", () => {
    it("is read by everybody without salaries, and written by managers", async () => {
      const { org, manager, member, admin } = await team();
      const { employee_id } = await hub.done(manager.b, "add_employee", { name: "Nour", employee_role: "lead", department: "Shop", status: "remote" });
      await hub.done(manager.b, "update_employee", { employee_id, status: "inactive", phone: "0100" });
      expect(await h.db.hr_employees.findUnique({ where: { id: employee_id } })).toMatchObject({ status: "left", employee_role: "lead", phone: "0100", organization_id: org });
      await h.db.hr_employees.update({ where: { id: employee_id }, data: { salary: 4321 } });
      const list = await hub.done(member.b, "list_employees");
      expect(list).toMatchObject({ count: 1, employees: [{ employee_id, name: "Nour", employee_role: "lead", department: "Shop" }] });
      expect(JSON.stringify(list)).not.toContain("4321");
      await hub.refused(member.b, "add_employee", { name: "x" }, "permission_denied");
      await hub.refused(manager.b, "delete_employee", { employee_id }, "permission_denied");
      expect((await hub.act(manager.b, "add_employee", { name: "x", employee_role: "king" })).status).toBe(422);
      expect(await hub.done(admin.b, "delete_employee", { employee_id })).toMatchObject({ status: "deleted" });
      expect((await hub.act(admin.b, "update_employee", { employee_id, name: "x" })).status).toBe(404);
    });

    it("does not lose open work with the person who had it", async () => {
      const { org, admin, member } = await team();
      const [gone, next] = [await person(org, "Gone", { user_id: member.user.id }), await person(org, "Next")];
      const task = (title: string, status: string, who: object) => h.db.work_tasks.create({ data: { organization_id: org, title, status, ...who } });
      await task("By file", "todo", { employee_id: gone.id });
      await task("By login", "doing", { assignee_id: member.user.id });
      const done = await task("Finished", "done", { employee_id: gone.id });
      const blocked = await hub.refused(admin.b, "delete_employee", { employee_id: gone.id }, "has_open_tasks");
      expect(blocked).toMatchObject({ status: "blocked", task_count: 2, reassign_options: [{ employee_id: next.id, name: "Next" }] });
      expect((await admin.b.del(`/api/records/employees/${gone.id}`).expect(422)).body).toMatchObject({ reason_code: "has_open_tasks", task_count: 2 });
      expect((await hub.act(admin.b, "delete_employee", { employee_id: gone.id, reassign_to: gone.id })).status).toBe(404);
      expect(await hub.done(admin.b, "delete_employee", { employee_id: gone.id, reassign_to: next.id })).toMatchObject({ status: "deleted", reassigned_to: next.id, tasks_moved: 2 });
      expect(await h.db.work_tasks.count({ where: { employee_id: next.id } })).toBe(2);
      expect(await h.db.work_tasks.findUnique({ where: { id: done.id } })).toMatchObject({ employee_id: null });
      // The login went with the file.
      expect(await h.db.user_organizations.count({ where: { user_id: member.user.id, organization_id: org } })).toBe(0);
    });

    it("pays people who are away or work remotely, and not those who left", async () => {
      const { org, owner } = await team();
      for (const [name, status] of [["A", "active"], ["B", "on_leave"], ["C", "remote"], ["D", "left"]]) await person(org, name, { status, salary: 100 });
      expect((await owner.b.post("/api/hr/payslips/prepare", { month: "2026-10" }).expect(200)).body.payslips).toBe(3);
    });
  });

  describe("a list added at once", () => {
    const add = (b: Browser, employees: unknown[], more: object = {}) => hub.act(b, "bulk_add_employees", { employees, idempotency_key: "k1", ...more });
    it("goes in whole or not at all, and names every wrong row", async () => {
      const { org, manager } = await team();
      await manager.b.post("/api/hr/onboarding/standard", { steps: ["x"] }).expect(403);
      await h.db.business_settings.upsert({ where: { organization_id: org }, create: { organization_id: org, onboarding: ["Meet the team"] }, update: { onboarding: ["Meet the team"] } });
      const rows = [{ name: "Ali", email: "ali@example.com", role: "manager" }, { name: "Twin", email: "ALI@example.com" }, { name: " " }, { name: "Bad", email: "nope" }, { name: "King", employee_role: "king" }, { name: "Odd", status: "asleep" }, "text", { name: "E1", external_id: "7" }, { name: "E2", external_id: 7 }, { name: "x".repeat(161) }];
      const { status, body } = await add(manager.b, rows);
      expect([status, body.reason_code]).toEqual([422, "batch_invalid"]);
      const wrong = [[1, "duplicate_email_in_batch"], [2, "name_required"], [3, "invalid_email"], [4, "invalid_role"], [5, "invalid_status"], [6, "not_an_object"], [8, "duplicate_external_id_in_batch"], [9, "too_long"]].map(([index, reason]) => ({ index, reason }));
      expect(body.rows).toEqual(wrong);
      expect(await h.db.hr_employees.count()).toBe(0);
      // A refused list keeps its key, so the corrected one can use it.
      const partial = (await add(manager.b, rows, { mode: "partial" })).body;
      expect(partial).toMatchObject({ status: "partial", inserted: 2, updated: 0, count: 2, errors: wrong });
      expect(await h.db.hr_employees.findMany({ orderBy: { name: "asc" } })).toMatchObject([{ name: "Ali", employee_role: "manager", onboarding: [{ title: "Meet the team", done: false }] }, { name: "E1", external_id: "7" }]);
    });

    it("is taken once for one key, and changes the people it already knows", async () => {
      const { manager, member } = await team();
      const first = await Promise.all([1, 2].map(() => add(manager.b, [{ name: "Ali", external_id: "A1", phone: "1" }, { name: "Mona" }])));
      expect(first.map((r) => r.body.status).sort()).toEqual(["already_imported", "created"]);
      expect(first[0].body.run_id).toBe(first[1].body.run_id);
      expect(await h.db.hr_employees.count()).toBe(2);
      expect((await add(manager.b, [{ name: "Ali Hassan", external_id: "A1", phone: "" }, { name: "New" }], { idempotency_key: "k2" })).body).toMatchObject({ status: "created", inserted: 1, updated: 1 });
      expect(await h.db.hr_employees.findFirst({ where: { external_id: "A1" } })).toMatchObject({ name: "Ali Hassan", phone: "1" });
      for (const [rows, more, code] of [[[], {}, "no_rows"], [Array(1001).fill({ name: "x" }), {}, "batch_too_large"], [[{ name: "x" }], { mode: "maybe" }, "invalid_mode"], [[{ name: "x" }], { idempotency_key: "" }, "missing_idempotency_key"]] as const) expect((await add(manager.b, [...rows], more)).body.reason_code).toBe(code);
      expect((await add(member.b, [{ name: "x" }])).status).toBe(403);
    });
  });

  describe("tasks", () => {
    it("are given to people with and without a login, once", async () => {
      const { org, manager, member } = await team();
      const [ali, mona] = [await person(org, "Ali", { user_id: member.user.id }), await person(org, "Mona")];
      await h.db.business_settings.upsert({ where: { organization_id: org }, create: { organization_id: org, timezone: "Africa/Cairo" }, update: { timezone: "Africa/Cairo" } });
      const both = await hub.done(manager.b, "add_hr_task", { task_title: "Count the stock", task_priority: "medium", task_due_date: "2027-01-10T09:00", assignee_ids: [ali.id, mona.id] });
      expect(both).toMatchObject({ status: "created", task_ids: [expect.any(String), expect.any(String)] });
      expect(await kit.told("task_assigned")).toBe(1);
      expect(await h.db.work_tasks.findFirst({ where: { employee_id: ali.id } })).toMatchObject({ assignee_id: member.user.id, priority: "normal", status: "todo", due_at: new Date("2027-01-10T07:00:00Z") });
      const again = await hub.done(manager.b, "add_hr_task", { task_title: "Count the stock", assignee_id: mona.id });
      expect(again).toMatchObject({ idempotent: true, task_id: both.task_ids[1] });
      expect(await h.db.work_tasks.count()).toBe(2);
      expect((await hub.done(member.b, "list_hr_tasks", { status: "open" })).tasks).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Count the stock", status: "open", priority: "medium", assignee: "Mona", assignee_id: mona.id })]));
      await hub.refused(manager.b, "add_hr_task", { task_title: "x", assignee_id: "nobody" }, "EMPLOYEE_NOT_FOUND");
      await hub.refused(member.b, "add_hr_task", { task_title: "x" }, "permission_denied");
      expect((await hub.act(manager.b, "add_hr_task", { task_title: " " })).status).toBe(422);
      expect((await hub.act(manager.b, "add_hr_task", { task_title: "x", task_due_date: "someday" })).status).toBe(422);
    });

    it("are changed, moved, cancelled and deleted", async () => {
      const { org, manager, member } = await team();
      const ali = await person(org, "Ali", { user_id: member.user.id });
      const { task_id } = await hub.done(member.b, "create_task", { task_title: "Call", task_priority: "someday" });
      expect((await hub.done(member.b, "get_task_assignments")).count).toBe(0);
      await hub.done(manager.b, "update_task_assignment", { task_id, assignee_id: ali.id, due_date: "2027-02-01" });
      expect((await hub.done(member.b, "get_task_assignments")).assignments).toMatchObject([{ task_id, assignee: "Ali", assignee_id: ali.id }]);
      await hub.done(manager.b, "update_hr_task", { task_id, task_title: "Call back", task_status: "in_progress" });
      expect(await h.db.work_tasks.findUnique({ where: { id: task_id } })).toMatchObject({ title: "Call back", status: "doing", employee_id: ali.id, priority: "normal" });
      // Saving the form of a task changes nothing about who does it.
      await hub.done(manager.b, "update_task_assignment", { task_id, assignee_id: (await person(org, "Mona")).id });
      await manager.b.patch(`/api/records/tasks/${task_id}`, { title: "Call them", assignee_id: null }).expect(200);
      expect((await hub.done(member.b, "get_task_assignments")).assignments).toMatchObject([{ assignee: "Mona", title: "Call them" }]);
      await hub.done(manager.b, "update_hr_task", { task_id, task_status: "cancelled" });
      expect((await manager.b.get("/api/records/tasks?status=cancelled").expect(200)).body.total).toBe(1);
      await hub.done(manager.b, "update_task_assignment", { task_id });
      expect(await h.db.work_tasks.findUnique({ where: { id: task_id } })).toMatchObject({ employee_id: null, assignee_id: null });
      expect(await hub.done(manager.b, "delete_hr_task", { task_id })).toMatchObject({ status: "deleted" });
      expect((await hub.act(manager.b, "update_hr_task", { task_id, task_title: "x" })).status).toBe(404);
      // Finishing one that repeats opens its next turn, whichever way it is finished.
      const weekly = await h.db.work_tasks.create({ data: { organization_id: org, title: "Clean", repeat: "week", employee_id: ali.id, assignee_id: member.user.id } });
      await hub.done(manager.b, "update_hr_task", { task_id: weekly.id, task_status: "done" });
      expect(await h.db.work_tasks.findFirst({ where: { title: "Clean", status: "todo" } })).toMatchObject({ employee_id: ali.id, repeat: "week" });
    });

    it("are written about in the usual words, and the email goes out only once", async () => {
      const { org, manager, member } = await team();
      const calls = kit.says({ subject: "Hello", body: "Dear Sara" });
      const ali = await person(org, "Ali", { email: "ali@example.com" });
      const { task_id } = await hub.done(manager.b, "add_hr_task", { task_title: "Count", task_description: "Every shelf", task_priority: "urgent", assignee_id: ali.id });
      const draft = await hub.done(member.b, "draft_task_email", { task_id, language: "en" });
      expect(draft).toMatchObject({ subject: expect.stringMatching(/\] New Task: Count$/), assignee_email: "ali@example.com", assignment_id: task_id });
      expect(draft.body).toMatch(/Hi Ali,[\s\S]*Description: Every shelf[\s\S]*Due date: Not set[\s\S]*Priority: Urgent/);
      expect((await hub.done(member.b, "draft_task_email", { assignment_id: task_id, language: "ar" })).body).toContain("الأولوية: عاجلة");
      expect(calls).toHaveLength(0);
      await hub.refused(member.b, "draft_task_email", { task_id: "gone" }, "assignment_not_found");
      expect(await hub.done(member.b, "draft_task_email", { context: "The meeting moved", recipient: "Sara" })).toEqual({ subject: "Hello", body: "Dear Sara" });
      expect(await hub.done(member.b, "reply_email", { original: "When?" })).toMatchObject({ body: "Dear Sara" });
      const mail = { recipient: "ali@example.com", subject: draft.subject, body: draft.body, idempotency_key: "once" };
      await hub.refused(member.b, "send_task_email", mail, "permission_denied");
      expect(await hub.done(manager.b, "send_task_email", mail)).toMatchObject({ status: "blocked", reason: "not_connected" });
      await kit.connect(org, "gmail");
      const sending = kit.says();
      expect(await hub.done(manager.b, "send_task_email", mail)).toMatchObject({ status: "sent" });
      expect(await hub.done(manager.b, "send_task_email", mail)).toMatchObject({ status: "blocked", reason: "duplicate" });
      expect(sending.filter((c) => JSON.stringify(c).includes("gmail"))).toHaveLength(1);
      kit.says(null);
      expect(await hub.done(member.b, "reply_email", { original: "When?" })).toMatchObject({ subject: "", body: "", ai_failure: true, ai_error: expect.any(String) });
    });
  });

  describe("leave", () => {
    const ask = (b: Browser, input: object = {}) => hr.done(b, "request_leave", { leave_type: "annual", start_date: `${YEAR}-06-01`, end_date: `${YEAR}-06-02`, ...input });
    it("is asked for, warned about, and decided once", async () => {
      const { org, manager, member } = await team();
      await hr.refused(member.b, "request_leave", { start_date: day(1) }, "EMPLOYEE_NOT_FOUND");
      const me = await person(org, "Mona", { user_id: member.user.id, leave_days: 3 });
      const first = await ask(member.b);
      expect(first).toMatchObject({ status: "ok", leave_status: "pending", leave_type: "annual", days: 2, balance_warning: false });
      expect(await kit.told("leave_requested")).toBe(3);
      await hr.refused(member.b, "decide_leave", { leave_id: first.leave_id, decision: "approve" }, "permission_denied");
      await hr.refused(manager.b, "decide_leave", { leave_id: first.leave_id, decision: "maybe" }, "INVALID_DECISION");
      expect((await hr.act(manager.b, "decide_leave", { leave_id: "gone", decision: "approve" })).body.reason_code).toBe("LEAVE_NOT_FOUND");
      const both = await Promise.all(["approve", "approve"].map((decision) => hr.act(manager.b, "decide_leave", { leave_id: first.leave_id, decision, note: "Enjoy" })));
      expect(both.map((r) => r.status).sort()).toEqual([200, 422]);
      expect(await hr.refused(manager.b, "decide_leave", { leave_id: first.leave_id, decision: "reject" }, "ALREADY_DECIDED")).toMatchObject({ leave_status: "approved" });
      expect(await h.db.hr_leaves.findUnique({ where: { id: first.leave_id } })).toMatchObject({ decided_by: manager.user.id, decision_note: "Enjoy", decided_at: expect.any(Date) });
      expect(await kit.told("leave_decided")).toBe(1);
      // One day is left of three: two more are said to be too many, and still asked for.
      expect(await ask(member.b, { start_date: `${YEAR}-07-01`, end_date: `${YEAR}-07-02` })).toMatchObject({ balance_warning: true });
      expect(await ask(member.b, { start_date: `${YEAR}-08-01`, end_date: `${YEAR}-08-20`, leave_type: "sick" })).toMatchObject({ balance_warning: false });
      expect((await hr.done(manager.b, "list_leaves")).balances).toEqual([{ employee_id: me.id, name: "Mona", entitlement: 3, annual_used: 2, annual_balance: 1 }]);
    });

    it("counts half days, other words, and only the days that make sense", async () => {
      const { org, admin, manager, member } = await team();
      const e = await person(org, "Mona", { user_id: member.user.id, salary: 3000 });
      expect(await hr.done(member.b, "request_leave", { type: "Unpaid", from: "2026-10-05", days: 0.5 })).toMatchObject({ leave_type: "unpaid", days: 0.5 });
      expect(await hr.done(member.b, "request_leave", { type: "holiday", from: "2026-10-12", to: "2026-10-16", days: 4 })).toMatchObject({ leave_type: "annual", days: 4 });
      expect((await hr.act(member.b, "request_leave", { from: "2026-10-20", to: "2026-10-21", days: 9 })).status).toBe(422);
      expect((await hr.act(member.b, "request_leave", { from: "2026-10-22", to: "2026-10-21" })).status).toBe(422);
      expect((await hr.act(member.b, "request_leave", { from: "2026-10-12" })).status).toBe(422);
      expect((await hr.act(member.b, "request_leave", {})).status).toBe(422);
      await h.db.hr_leaves.updateMany({ data: { status: "approved" } });
      await manager.b.post("/api/hr/payslips/prepare", { month: "2026-10" }).expect(403);
      await admin.b.post("/api/hr/payslips/prepare", { month: "2026-10" }).expect(200);
      expect((await admin.b.get("/api/hr/payslips?month=2026-10").expect(200)).body.payslips).toMatchObject([{ employee_id: e.id, unpaid_days: 0.5, unpaid: 50, net: 2950 }]);
    });

    it("of others is seen and asked for by managers only", async () => {
      const { org, manager, member } = await team();
      const [mine, other] = [await person(org, "Mine", { user_id: member.user.id }), await person(org, "Other")];
      await hr.refused(member.b, "request_leave", { employee_id: other.id, start_date: day(1) }, "permission_denied");
      await ask(manager.b, { employee_id: other.id });
      await ask(member.b, { employee_id: mine.id });
      const own = await hr.done(member.b, "list_leaves", { employee_id: other.id });
      expect(own.leaves.map((l: Row) => l.employee)).toEqual(["Mine"]);
      expect(own.balances.map((l: Row) => l.name)).toEqual(["Mine"]);
      expect((await hr.done(manager.b, "list_leaves")).leaves).toHaveLength(2);
      expect((await hr.done(manager.b, "list_leaves", { employee_id: other.id, status: "pending" })).leaves).toHaveLength(1);
      await member.b.get("/api/hr/leaves").expect(403);
      await member.b.get("/api/hr/overview").expect(403);
      const { leaves } = (await manager.b.get("/api/hr/leaves").expect(200)).body;
      await manager.b.post(`/api/hr/leaves/${leaves[0].id}/decide`, { status: "rejected", note: "Too busy" }).expect(200);
      expect(await h.db.hr_leaves.findUnique({ where: { id: leaves[0].id } })).toMatchObject({ status: "rejected", decision_note: "Too busy" });
    });
  });

  describe("the numbers and the AI", () => {
    it("count the team, the work and who came", async () => {
      const { org, manager, member } = await team();
      const [ali, mona] = [await person(org, "Ali", { user_id: member.user.id, department: "Shop" }), await person(org, "Mona", { status: "remote", department: "Shop", employee_role: "lead" })];
      await person(org, "Old", { status: "left" });
      const task = (data: object) => h.db.work_tasks.create({ data: { organization_id: org, title: "t", ...data } });
      await task({ employee_id: ali.id, assignee_id: member.user.id });
      await task({ assignee_id: member.user.id, status: "doing", due_at: at(-5) });
      await task({ status: "todo" });
      for (const status of ["done", "cancelled"]) await task({ status, employee_id: mona.id });
      // Planned twice, came once. Nobody planned Mona.
      for (const ago of [2, 4]) await h.db.time_shifts.create({ data: { organization_id: org, employee_id: ali.id, starts_at: new Date(`${day(-ago)}T09:00:00Z`), ends_at: new Date(`${day(-ago)}T17:00:00Z`) } });
      await h.db.hr_attendance.create({ data: { organization_id: org, employee_id: ali.id, day: new Date(day(-2)), in_at: new Date(`${day(-2)}T09:00:00Z`) } });
      await h.db.hr_leaves.create({ data: { organization_id: org, employee_id: ali.id, kind: "sick", from_date: new Date(day()), to_date: new Date(day(1)), status: "approved" } });
      await h.db.hr_leaves.create({ data: { organization_id: org, employee_id: mona.id, kind: "remote", from_date: new Date(day()), to_date: new Date(day(1)), status: "approved" } });
      const reporter = h.app.get(TeamReporter);
      expect(await reporter.snapshot(org)).toEqual({ headcount: 2, by_status: { on_leave: 1, remote: 1 }, by_department: { Shop: 2 }, by_role: { agent: 1, lead: 1 }, on_leave: 1, attendance_avg: 50, tasks_open: 2, tasks_in_progress: 1, tasks_done: 1, tasks_overdue: 1, pending_leaves: 0 });
      expect(await reporter.workload(org)).toMatchObject({ unassigned_open_tasks: 1, avg_active_load: 1, max_active_load: 2, employees: [{ name: "Ali", open: 1, in_progress: 1, overdue: 1, active_load: 2 }, { name: "Mona", active_load: 0 }] });
      const { people } = (await manager.b.get("/api/hr/overview").expect(200)).body;
      expect(people).toMatchObject([{ name: "Ali", access: "USER", away: true, attendance_rate: 50, active_load: 2 }, { name: "Mona", access: null, away: false, attendance_rate: null }]);
    });

    it("stay when the AI is down, and its advice can be followed when it names a real task", async () => {
      const { org, manager, member } = await team();
      const mona = await person(org, "Mona");
      const task = await h.db.work_tasks.create({ data: { organization_id: org, title: "Count" } });
      kit.says({ suggestions: [{ task: "count", from: "", to: "MONA", reason: "She is free" }, { task: "Invented", to: "Nobody" }, "noise"] });
      expect(await hr.done(manager.b, "optimize_tasks")).toMatchObject({ unassigned_count: 1, ai_failure: false, suggestions: [{ task_id: task.id, to_employee_id: mona.id, reason: "She is free" }, { task_id: null, to_employee_id: null }] });
      kit.says({ assessment: "Fine", overloaded: "Ali", underloaded: ["Mona", 5], recommendations: ["Hire"] });
      expect(await hr.done(manager.b, "analyze_workload")).toMatchObject({ assessment: "Fine", overloaded: [], underloaded: ["Mona"], recommendations: ["Hire"], workload: { max_active_load: 0 } });
      const calls = kit.says({ summary: "Small team", insights: ["One person"], recommendations: [] });
      expect(await hr.done(manager.b, "generate_insights", { language: "ar" })).toMatchObject({ summary: "Small team", insights: ["One person"], snapshot: { headcount: 1 } });
      expect(JSON.stringify(calls[0].body)).toContain("Write in Arabic");
      kit.says({ summary: "They agreed", key_points: ["a"], action_items: ["b"], sentiment: "furious" });
      expect(await hr.done(member.b, "summarize_discussion", { discussion: "x".repeat(9000) })).toMatchObject({ summary: "They agreed", key_points: ["a"], action_items: ["b"], sentiment: "neutral" });
      await hr.refused(member.b, "summarize_discussion", { text: "  " }, "MISSING_TEXT");
      for (const action of ["analyze_workload", "generate_insights", "optimize_tasks"]) await hr.refused(member.b, action, {}, "permission_denied");
      kit.says(null);
      expect(await hr.done(manager.b, "generate_insights")).toMatchObject({ ai_failure: true, summary: "", snapshot: { headcount: 1 } });
      expect(await hr.done(manager.b, "optimize_tasks")).toMatchObject({ ai_failure: true, suggestions: [], unassigned_count: 1 });
    });
  });

  it("keeps the companies people recommend", async () => {
    const { member } = await team();
    await hr.refused(member.b, "create_referral", { company: "  " }, "missing_company");
    const { referral_id } = await hr.done(member.b, "create_referral", { company: "Acme", type: "Partner", status: "In Review", referred_by: "Mona", reward: -5 });
    const row = () => h.db.company_referrals.findUnique({ where: { id: referral_id } });
    expect(await row()).toMatchObject({ company: "Acme", type: "partner", status: "in_review", reward: 0 });
    expect(await hr.done(member.b, "create_referral", { company: "Beta", type: "spaceship" })).toMatchObject({ status: "ok" });
    expect(await h.db.company_referrals.findFirst({ where: { company: "Beta" } })).toMatchObject({ type: "customer", status: "new" });
    await hr.done(member.b, "update_referral", { referral_id, status: "won", type: "spaceship", reward: 250.9, company: "" });
    expect(await row()).toMatchObject({ company: "Acme", type: "partner", status: "won", reward: 250, referred_by: "Mona" });
    expect((await member.b.get("/api/records/referrals?status=won").expect(200)).body.total).toBe(1);
    const stranger = (await h.signedIn("stranger@example.com")).b;
    for (const action of ["update_referral", "delete_referral"]) expect((await hr.act(stranger, action, { referral_id })).body.reason_code).toBe("not_found");
    await hr.done(member.b, "delete_referral", { referral_id });
    expect(await row()).toBeNull();
  });

  it("is closed with its section", async () => {
    const { org, manager } = await team();
    await kit.off(org, "hr");
    await hub.refused(manager.b, "list_employees", {}, "module_disabled");
    await hr.refused(manager.b, "list_leaves", {}, "module_disabled");
  });
});
