import { RemindersService } from "../src/business/reminders.service";
import { Harness, startApp } from "./harness";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

describe("Time, people, support and contracts in depth", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApp();
  });
  beforeEach(() => h.reset());
  afterAll(() => h.app.close());
  type Browser = Awaited<ReturnType<Harness["signedIn"]>>["b"];
  const add = async (b: Browser, resource: string, data: object) => (await b.post(`/api/records/${resource}`, data).expect(201)).body;
  const hours = (b: Browser, project: string, from: number, to: number, billable = true) => b.post("/api/time/entries", { description: "Work", project, billable, started_at: at(from), ended_at: at(to) });

  it("counts the hours of a project and invoices each hour once", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const contact = await add(b, "contacts", { name: "Nile Studio" });
    const project = await add(b, "projects", { name: "Website", contact_id: contact.id, budget_hours: 4 });
    await b.post("/api/records/projects", { name: "website" }).expect(422);
    await member.post("/api/records/projects", { name: "x" }).expect(403);
    await member.get("/api/time/projects").expect(403);
    await hours(member, "WEBSITE", -5, -3).expect(201);
    await hours(b, "Website", -8, -6.5).expect(201);
    await hours(b, "Website", -10, -9, false).expect(201);
    expect((await b.get("/api/time/projects").expect(200)).body.projects).toEqual([{ id: project.id, hours: 4.5, percent: 113, open_hours: 3.5, open_value: 0 }]);
    await b.post(`/api/time/projects/${project.id}/invoice`).expect(422);
    await b.patch(`/api/records/projects/${project.id}`, { rate: 200 }).expect(200);
    const answers = await Promise.all([1, 2, 3].map(() => b.post(`/api/time/projects/${project.id}/invoice`)));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 422, 422]);
    const invoice = (await b.get("/api/records/invoices").expect(200)).body.data[0];
    expect(invoice).toMatchObject({ status: "draft", customer_name: "Nile Studio", subtotal: 700 });
    await h.app.get(RemindersService).run();
    await h.app.get(RemindersService).run();
    expect(await h.db.notifications.count({ where: { type: "project_hours" } })).toBe(1);
    // A void invoice gives the hours back.
    for (const status of ["sent", "void"]) await b.post(`/api/finance/invoices/${invoice.id}/status`, { status }).expect(200);
    expect((await b.get("/api/time/projects").expect(200)).body.projects[0].open_hours).toBe(3.5);
  });

  it("opens the next turn of a task that repeats, once, and keeps its steps and comments", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const task = await add(b, "tasks", { title: "Clean the machine", repeat: "week", due_at: "2026-11-02T08:00:00Z", checklist: [{ title: "Empty it", done: true }, { title: "Rinse", done: false }] });
    await member.post("/api/records/comments", { task_id: task.id, body: "Which soap?" }).expect(201);
    expect((await b.get(`/api/records/comments?all=1&task_id=${task.id}`).expect(200)).body.data).toMatchObject([{ body: "Which soap?" }]);
    await Promise.all([1, 2].map(() => b.patch(`/api/records/tasks/${task.id}`, { status: "done" })));
    await b.patch(`/api/records/tasks/${task.id}`, { status: "todo" }).expect(200);
    await b.patch(`/api/records/tasks/${task.id}`, { status: "done" }).expect(200);
    const open = (await b.get("/api/records/tasks?status=todo").expect(200)).body;
    expect(open.total).toBe(1);
    expect(open.data[0]).toMatchObject({ title: "Clean the machine", repeat: "week", checklist: [{ title: "Empty it", done: false }, { title: "Rinse", done: false }] });
    expect(new Date(open.data[0].due_at).getTime()).toBeGreaterThan(Date.now());
    const stranger = (await h.signedIn("other@example.com")).b;
    await stranger.post("/api/records/comments", { task_id: task.id, body: "x" }).expect(422);
  });

  it("repeats a week of shifts without clashes", async () => {
    const { b } = await h.signedIn();
    const [ali, mona] = [await add(b, "employees", { name: "Ali" }), await add(b, "employees", { name: "Mona" })];
    const week = "2027-03-07T00:00:00Z";
    for (const [who, d] of [[ali, "01"], [ali, "02"], [mona, "02"]] as const) await add(b, "shifts", { employee_id: who.id, starts_at: `2027-03-${d}T08:00:00Z`, ends_at: `2027-03-${d}T16:00:00Z` });
    await b.post("/api/hr/leaves", { employee_id: mona.id, kind: "sick", from_date: "2027-03-09", to_date: "2027-03-09" }).expect(201);
    expect((await b.post("/api/time/shifts/copy", { from: week }).expect(200)).body).toEqual({ copied: 2, skipped: 1 });
    expect((await b.post("/api/time/shifts/copy", { from: week }).expect(200)).body).toEqual({ copied: 0, skipped: 3 });
  });

  it("records attendance and pays from payslips", async () => {
    const { b, org } = await h.signedIn();
    const { b: member, user } = await h.signedIn("member@example.com", "USER", org.id);
    await member.post("/api/hr/me/check-in").expect(404);
    const ali = await add(b, "employees", { name: "Ali", salary: 3000, user_id: user.id });
    await add(b, "employees", { name: "Mona", salary: 1000 });
    await add(b, "shifts", { employee_id: ali.id, starts_at: at(-0.5), ends_at: at(4) });
    await member.post("/api/hr/me/check-out").expect(404);
    const twice = await Promise.all([1, 2].map(() => member.post("/api/hr/me/check-in")));
    expect(twice.map((r) => r.status).sort()).toEqual([200, 422]);
    await member.post("/api/hr/me/check-out").expect(200);
    const mine = (await member.get("/api/hr/me").expect(200)).body;
    expect(mine.attendance).toHaveLength(1);
    expect(mine.attendance[0].late_minutes).toBeGreaterThanOrEqual(29);
    await member.get("/api/hr/attendance").expect(403);
    await b.post("/api/hr/attendance", { employee_id: ali.id, in_at: at(-30), out_at: at(-40) }).expect(422);
    await b.post("/api/hr/attendance", { employee_id: ali.id, in_at: at(5) }).expect(422);

    const month = "2026-11";
    await b.post("/api/hr/leaves", { employee_id: ali.id, kind: "unpaid", from_date: "2026-10-30", to_date: "2026-11-03" }).expect(201);
    expect((await b.post("/api/hr/payslips/prepare", { month }).expect(200)).body).toEqual({ payslips: 2 });
    const slips = (await b.get(`/api/hr/payslips?month=${month}`).expect(200)).body.payslips;
    expect(slips).toMatchObject([{ employee_name: "Ali", base: 3000, unpaid_days: 3, unpaid: 300, net: 2700 }, { employee_name: "Mona", net: 1000 }]);
    await b.patch(`/api/hr/payslips/${slips[0].id}`, { lines: [{ kind: "deduction", label: "x", amount: 9000 }] }).expect(422);
    expect((await b.patch(`/api/hr/payslips/${slips[0].id}`, { lines: [{ kind: "bonus", label: "Season", amount: 500 }, { kind: "advance", label: "Taken", amount: 200 }] }).expect(200)).body.net).toBe(3000);
    expect((await member.get("/api/hr/me").expect(200)).body.payslips).toEqual([]);
    expect((await b.post("/api/hr/payroll", { month }).expect(200)).body).toEqual({ amount: 4000, employees: 2, currency: "USD" });
    await b.patch(`/api/hr/payslips/${slips[0].id}`, { lines: [] }).expect(422);
    expect((await member.get("/api/hr/me").expect(200)).body.payslips).toMatchObject([{ month, net: 3000 }]);
    await member.get("/api/hr/payslips").expect(403);
  });

  it("starts new people with the standard steps and shows a review only when it is shared", async () => {
    const { b, org } = await h.signedIn();
    const { b: member, user } = await h.signedIn("member@example.com", "USER", org.id);
    await b.post("/api/hr/onboarding/standard", { steps: ["Sign the contract", "Meet the team"] }).expect(200);
    const ali = await add(b, "employees", { name: "Ali", user_id: user.id });
    expect(ali.onboarding).toEqual([{ title: "Sign the contract", done: false }, { title: "Meet the team", done: false }]);
    const review = await add(b, "appraisals", { employee_id: ali.id, period: "2026", scores: { quality: 5, speed: 3 }, good: "Careful" });
    expect((await member.get("/api/hr/me").expect(200)).body.appraisals).toEqual([]);
    await b.patch(`/api/records/appraisals/${review.id}`, { shared: true }).expect(200);
    expect((await member.get("/api/hr/me").expect(200)).body.appraisals).toMatchObject([{ period: "2026", good: "Careful" }]);
    for (const name of ["papers", "appraisals"]) await member.get(`/api/records/${name}`).expect(403);
    await add(b, "papers", { employee_id: ali.id, title: "Residence permit", expires_on: day(20) });
    await h.app.get(RemindersService).run();
    await h.app.get(RemindersService).run();
    expect(await h.db.notifications.count({ where: { type: "paper_ending" } })).toBe(1);
  });

  it("takes applications on the page of an open job only", async () => {
    const { b } = await h.signedIn();
    const visitor = await h.browser();
    const job = await add(b, "jobs", { title: "Barista", published: true });
    const person = { name: "Laila", email: "laila@example.com", resume: "Five years", link: "https://example.com/cv" };
    expect((await visitor.get(`/api/public/job/${job.slug}`).expect(200)).body).toMatchObject({ title: "Barista" });
    await visitor.post(`/api/public/job/${job.slug}/apply`, { ...person, link: "javascript:alert(1)" }).expect(422);
    await visitor.post(`/api/public/job/${job.slug}/apply`, person).expect(201);
    await visitor.post(`/api/public/job/${job.slug}/apply`, { ...person, email: "LAILA@example.com" }).expect(422);
    expect((await b.get(`/api/records/candidates?job_id=${job.id}`).expect(200)).body.data).toMatchObject([{ name: "Laila", source: "page", stage: "applied" }]);
    await b.patch(`/api/records/jobs/${job.id}`, { status: "closed" }).expect(200);
    await visitor.get(`/api/public/job/${job.slug}`).expect(404);
  });

  it("merges tickets, asks for a rating once, and measures the team", async () => {
    const { b, user } = await h.signedIn();
    const visitor = await h.browser();
    await b.put("/api/business-settings", { sla_hours: { urgent: 1, high: 2, normal: 3, low: 4 } }).expect(200);
    const open = async (subject: string) => (await b.post("/api/support/tickets", { subject, body: subject, contact_name: "Sara" }).expect(201)).body;
    const [first, second] = [await open("Late order"), await open("Still late")];
    expect(Math.round((Date.parse(first.due_at) - Date.parse(first.created_at)) / 3_600_000)).toBe(3);
    await b.post(`/api/support/tickets/${first.id}/merge`, { from: first.id }).expect(422);
    await b.post(`/api/support/tickets/${first.id}/merge`, { from: second.id }).expect(200);
    await b.post(`/api/support/tickets/${first.id}/merge`, { from: second.id }).expect(422);
    expect((await b.get(`/api/support/tickets/${first.id}`).expect(200)).body.messages.map((m: { body: string }) => m.body)).toEqual(expect.arrayContaining(["Late order", "Still late"]));
    await b.patch(`/api/records/tickets/${first.id}`, { tags: ["delivery", "delivery", "vip"], assignee_id: user.id }).expect(200);
    expect((await b.get("/api/records/tickets?tag=delivery").expect(200)).body.total).toBe(1);
    expect((await b.get("/api/support/summary").expect(200)).body.tags).toEqual(["delivery", "vip"]);
    await b.post(`/api/support/tickets/${first.id}/ask-rating`).expect(422);
    await b.post(`/api/support/tickets/${first.id}/reply`, { body: "It is on its way" }).expect(200);
    await b.patch(`/api/records/tickets/${first.id}`, { status: "solved" }).expect(200);
    const { rate_slug } = (await b.post(`/api/support/tickets/${first.id}/ask-rating`).expect(200)).body;
    await visitor.post(`/api/public/rate/${rate_slug}`, { rating: 9 }).expect(422);
    const answers = await Promise.all([1, 2].map(() => visitor.post(`/api/public/rate/${rate_slug}`, { rating: 2, note: "Slow" })));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 422]);
    expect((await b.get("/api/support/team").expect(200)).body).toMatchObject({ all: { tickets: 1, solved: 1, on_time: 100, rating: 2, rated: 1 }, people: [{ tickets: 1 }], comments: [{ note: "Slow" }] });
  });

  it("remembers what visitors did not find", async () => {
    const { b } = await h.signedIn();
    const visitor = await h.browser();
    const { slug } = (await b.put("/api/business-settings", { help_enabled: true }).expect(200)).body;
    await visitor.post(`/api/public/help/${slug}/missed`, { q: "Refund  policy" }).expect(200);
    await visitor.post(`/api/public/help/${slug}/missed`, { q: "refund policy" }).expect(200);
    const { gaps } = (await b.get("/api/support/gaps").expect(200)).body;
    expect(gaps).toMatchObject([{ query: "refund policy", count: 2 }]);
    await (await h.signedIn("other@example.com")).b.del(`/api/support/gaps/${gaps[0].id}`);
    expect((await b.get("/api/support/gaps").expect(200)).body.gaps).toHaveLength(1);
    await b.del(`/api/support/gaps/${gaps[0].id}`).expect(200);
    expect((await b.get("/api/support/gaps").expect(200)).body.gaps).toEqual([]);
  });

  it("locks a contract while it is signed, keeps earlier texts, and renews it once", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    const visitor = await h.browser();
    const url = `/api/legal/documents/${(await add(b, "documents", { title: "Supply", party: "Nile", content: "Price: [price]", ends_on: day(10) })).id}`;
    const record = url.replace("/api/legal", "/api/records");
    await b.post(`${url}/send`).expect(422);
    await b.patch(record, { content: "Price: 100" }).expect(200);
    await b.patch(record, { content: "Price: 200" }).expect(200);
    expect((await b.get(`${url}/more`).expect(200)).body.versions.map((v: { content: string }) => v.content)).toEqual(["Price: 100", "Price: [price]"]);
    await member.get(`${url}/more`).expect(403);
    const first = (await b.post(`${url}/send`).expect(200)).body.slug;
    const seen = (await visitor.get(`/api/public/contract/${first}`).expect(200)).body;
    expect(seen).toMatchObject({ title: "Supply", content: "Price: 200", signed_at: null });
    await b.patch(record, { content: "Price: 900" }).expect(422);
    // Taken back and changed: what was read before cannot be signed any more.
    await b.post(`${url}/withdraw`).expect(200);
    await visitor.get(`/api/public/contract/${first}`).expect(404);
    await b.patch(record, { content: "Price: 300" }).expect(200);
    const { slug } = (await b.post(`${url}/send`).expect(200)).body;
    await visitor.post(`/api/public/contract/${slug}/sign`, { name: "Omar", agree: true, mark: seen.mark }).expect(409);
    const { mark } = (await visitor.get(`/api/public/contract/${slug}`).expect(200)).body;
    await visitor.post(`/api/public/contract/${slug}/sign`, { name: "Omar", agree: false, mark }).expect(422);
    const answers = await Promise.all([1, 2, 3].map(() => visitor.post(`/api/public/contract/${slug}/sign`, { name: "Omar", agree: true, mark })));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 422, 422]);
    expect((await b.get(record).expect(200)).body).toMatchObject({ status: "active", signed_by: "Omar", signed_hash: mark });
    for (const refused of [b.patch(record, { content: "x" }), b.patch(record, { title: "x" }), b.del(record), b.post(`${url}/withdraw`)]) await refused.expect(422);
    await b.post(`${url}/renew`, { ends_on: day(400) }).expect(200);
    expect((await b.get("/api/records/documents?status=draft").expect(200)).body.data).toMatchObject([{ title: "Supply", content: "Price: 300", signed_at: null, slug: null }]);
    await b.post(`${url}/renew`, { ends_on: day(400) }).expect(422);
    const id = url.split("/").at(-1);
    await add(b, "obligations", { document_id: id, title: "First payment", due_on: day(3) });
    await h.app.get(RemindersService).run();
    expect(await h.db.notifications.count({ where: { type: "obligation_due" } })).toBe(1);
    expect((await b.get("/api/operations").expect(200)).body.attention).toMatchObject(expect.arrayContaining([expect.objectContaining({ key: "obligations_due" })]));
  });
});
