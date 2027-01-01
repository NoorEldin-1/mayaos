import { Logger } from "@nestjs/common";
import request from "supertest";
import { addDays, today } from "../src/business/support";
import { eachOf } from "../src/common/each";
import { Cache } from "../src/common/redis";
import { TIMETABLE, WORKER, workOf } from "../src/jobs";
import { PublishQueue } from "../src/posts/publish.queue";
import { fake, Harness, startApp } from "./harness";

describe("running the platform", () => {
  let h: Harness;
  const env = { ...process.env };
  beforeAll(async () => {
    h = await startApp();
  });
  beforeEach(async () => {
    process.env = { ...env, OPENAI_API_KEY: "test", AI_RETRY_SLEEP_MS: "1" };
    await h.reset();
    await h.db.system_events.deleteMany();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    process.env = env;
    await h.db.status_days.deleteMany();
    await h.app.close();
  });
  const http = () => request(h.app.getHttpServer());
  const round = async (name: string) => workOf(h.app).run({ name, data: {} });

  describe("the clock", () => {
    it("knows how to do everything on it, and keeps every round to itself", () => {
      const { jobs, givenUp } = workOf(h.app);
      for (const [name, [cron, lock]] of Object.entries(TIMETABLE)) {
        expect([name, typeof jobs[name]]).toEqual([name, "function"]);
        expect(cron.split(" ")).toHaveLength(5);
        expect(lock).toBeGreaterThanOrEqual(60);
      }
      expect(Object.keys(TIMETABLE)).toHaveLength(40);
      expect(Object.keys(givenUp).filter((name) => !jobs[name])).toEqual([]);
      // A job that still runs must never be taken for a lost one.
      expect(WORKER.lockDuration).toBeGreaterThanOrEqual(3 * WORKER.stalledInterval);
    });

    /** A workspace where something is due everywhere. */
    async function busy(email: string) {
      const { org, user } = await h.account(email);
      const organization_id = org.id;
      const soon = addDays(today(), 5);
      await h.db.business_settings.create({ data: { organization_id, report_every: "week" } });
      await h.db.work_tasks.create({ data: { organization_id, title: "Call back", assignee_id: user.id, due_at: new Date() } });
      const document = await h.db.legal_documents.create({ data: { organization_id, title: "Lease", content: "…", status: "active", ends_on: soon } });
      await h.db.legal_obligations.create({ data: { organization_id, document_id: document.id, title: "Pay rent", due_on: soon } });
      const person = await h.db.hr_employees.create({ data: { organization_id, name: "Mona" } });
      await h.db.hr_papers.create({ data: { organization_id, employee_id: person.id, title: "Permit", expires_on: soon } });
      await h.db.appointments.create({ data: { organization_id, name: "Sami", starts_at: new Date(Date.now() + 3_600_000), ends_at: new Date(Date.now() + 7_200_000) } });
      await h.db.finance_recurring.create({ data: { organization_id, title: "Care", kind: "expense", category: "Tools", amount: 20, every: "month", anchor_day: addDays(today(), -1).getUTCDate(), next_on: addDays(today(), -1) } });
      await h.db.finance_invoices.create({ data: { organization_id, number: 1, customer_name: "Nile", items: [], subtotal: 50, total: 50, currency: "USD", status: "sent", issued_on: addDays(today(), -30), due_on: addDays(today(), -3) } });
      await h.db.marketing_strategies.create({ data: { organization_id, channels: ["x"], status: "active" } });
      await h.db.automations.create({ data: { organization_id, name: "Morning", trigger: "schedule", config: { hour: new Date().getUTCHours() }, steps: [{ type: "notify", text: "Hello" }], active: true } });
      await h.db.support_tickets.create({ data: { organization_id, number: 1, subject: "Broken", priority: "urgent", due_at: new Date(Date.now() - 3_600_000), created_at: new Date(Date.now() - 20 * 3_600_000) } });
      await h.db.operations_intake.create({ data: { organization_id, created_at: addDays(new Date(), -30) } });
      return org;
    }
    /** How many rows each table holds, and how much work waits. */
    async function counted(): Promise<Record<string, number>> {
      const tables = await h.db.$queryRaw<{ table_name: string }[]>`SELECT table_name::text FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name NOT LIKE '\\_%' ORDER BY 1`;
      const out: Record<string, number> = {};
      for (const { table_name } of tables) out[table_name] = Number((await h.db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${table_name}"`))[0].n);
      const { queue, slow } = h.app.get(PublishQueue);
      return { ...out, "queue:waiting": await queue.getWaitingCount(), "queue:slow": await slow.getWaitingCount() };
    }

    it("does nothing a second time when every round is run twice in a row", async () => {
      fake(() => ({}));
      await busy("busy@example.com");
      await busy("other@example.com");
      const failed: string[] = [];
      const everything = async () => {
        for (const name of Object.keys(TIMETABLE)) await round(name).catch((e: Error) => failed.push(`${name}: ${e.message}`));
      };
      const before = await counted();
      await everything();
      const first = await counted();
      await everything();
      expect(await counted()).toEqual(first);
      expect(failed).toEqual([]);

      // The first round did do its work, in both workspaces.
      const grew = (table: string) => first[table] - before[table];
      expect({ runs: grew("automation_runs"), strategy: grew("strategy_runs"), expenses: grew("finance_expenses"), reports: grew("marketing_reports"), cases: grew("collection_cases") }).toEqual({ runs: 2, strategy: 4, expenses: 2, reports: 2, cases: 2 });
      for (const type of ["task_due", "contract_ending", "obligation_due", "paper_ending", "appointment_soon", "invoice_overdue", "report_ready"]) expect([type, await h.db.notifications.count({ where: { type } })]).toEqual([type, 2]);
      expect(await h.db.operations_intake.count({ where: { intake_status: "expired" } })).toBe(2);
      expect(await h.db.support_action_log.count({ where: { action: "sla_breach" } })).toBeGreaterThan(0);
    }, 60_000);

    it("does not start a round while the last one still runs", async () => {
      await busy("busy@example.com");
      await h.app.get(Cache).withLock("job:reminders:all", 60, () => round("reminders"));
      expect(await h.db.notifications.count()).toBe(0);
      await round("reminders");
      expect(await h.db.notifications.count()).toBeGreaterThan(0);
      expect(await workOf(h.app).run({ name: "toString", data: {} })).toBeNull();
    });

    it("leaves a closed section and a suspended workspace alone, and tells once they are open again", async () => {
      const org = await busy("busy@example.com");
      const other = await busy("other@example.com");
      for (const module of ["time", "marketing", "automations", "finance"]) await h.db.workspace_modules.create({ data: { organization_id: org.id, module, enabled: false } });
      await h.db.organizations.update({ where: { id: other.id }, data: { suspended_at: new Date() } });
      const all = async () => { for (const name of ["reminders", "automation-tick", "strategy-weekly"]) await round(name); };
      await all();
      expect(await h.db.notifications.count({ where: { organization_id: other.id } })).toBe(0);
      const types = (await h.db.notifications.findMany({ where: { organization_id: org.id } })).map((n) => n.type);
      expect(types).toEqual(expect.arrayContaining(["contract_ending", "paper_ending"]));
      expect(types).not.toEqual(expect.arrayContaining(["task_due"]));
      expect(await h.db.automation_runs.count()).toBe(0);
      expect(await h.db.strategy_runs.count()).toBe(0);
      expect(await h.db.finance_expenses.count()).toBe(0);
      await h.db.workspace_modules.deleteMany();
      await all();
      expect(await h.db.notifications.count({ where: { organization_id: org.id, type: "task_due" } })).toBe(1);
      expect(await h.db.strategy_runs.count()).toBe(2);
      expect(await h.db.finance_expenses.count()).toBe(1);
    });

    it("goes on after a workspace that fails", async () => {
      const broken = await busy("broken@example.com");
      const fine = await busy("fine@example.com");
      await h.db.business_settings.update({ where: { organization_id: broken.id }, data: { timezone: "Nowhere/Nope" } });
      await round("automation-tick");
      expect((await h.db.automation_runs.findMany()).map((r) => r.organization_id)).toEqual([fine.id]);

      const log = new Logger("test");
      const said = jest.spyOn(log, "error").mockImplementation(() => undefined);
      const done: number[] = [];
      await eachOf([1, 2, 3], log, (n) => `row ${n}`, async (n) => {
        if (n === 2) throw new Error("no");
        done.push(n);
      });
      expect(done).toEqual([1, 3]);
      expect(said).toHaveBeenCalledWith("row 2: no");
    });

    it("throws away old sessions and old events", async () => {
      const { user } = await h.signedIn();
      await h.db.sessions.create({ data: { id: "old", user_id: user.id, data: {}, expires_at: new Date(Date.now() - 1000) } });
      await h.db.system_events.create({ data: { type: "error", summary: "Long ago", created_at: addDays(new Date(), -400) } });
      for (const name of ["prune-sessions", "log-prune"]) await round(name);
      expect(await h.db.sessions.count({ where: { id: "old" } })).toBe(0);
      expect(await h.db.sessions.count({ where: { user_id: user.id } })).toBe(1);
      expect(await h.db.system_events.count({ where: { summary: "Long ago" } })).toBe(0);
    });
  });

  describe("health", () => {
    const parts = (database: string, cache: string, queue: string) => ({ database: { status: database }, cache: { status: cache }, queue: { status: queue } });

    it("looks at every part it stands on", async () => {
      const { body } = await http().get("/api/health").expect(200);
      expect(body).toEqual({ status: "ok", time: expect.any(String), checks: { ...parts("ok", "ok", "ok"), worker: { status: "unknown", last_beat: null } } });
      fake(() => ({}));
      await round("status-check");
      expect((await http().get("/api/health").expect(200)).body.checks.worker).toEqual({ status: "ok", last_beat: expect.any(String) });
    });

    it("answers 503 when one is down, without saying why to strangers", async () => {
      jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      jest.spyOn(h.app.get(PublishQueue).queue, "getJobCounts").mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.7"));
      const { body, text } = await http().get("/api/health").expect(503);
      expect(body).toMatchObject({ status: "degraded", checks: parts("ok", "ok", "fail") });
      expect(text).not.toContain("10.0.0.7");
    });

    it("tells of a worker that stands still, and the API is not restarted for it", async () => {
      await h.app.get(Cache).put("status:checked", Date.now() - 20 * 60_000, 3600);
      expect((await http().get("/api/health").expect(200)).body).toMatchObject({ status: "degraded", checks: { ...parts("ok", "ok", "ok"), worker: { status: "fail" } } });
    });
  });

  describe("headers", () => {
    it("names every request, and takes a name from outside only when it looks like one", async () => {
      expect((await http().get("/api/health")).headers["x-correlation-id"]).toMatch(/^[0-9a-f-]{36}$/);
      expect((await http().get("/api/health").set("X-Correlation-Id", "abc-123-DEF")).headers["x-correlation-id"]).toBe("abc-123-DEF");
      for (const bad of ["bad; Injected: header", "x".repeat(129), "<b>"]) expect((await http().get("/api/health").set("X-Correlation-Id", bad)).headers["x-correlation-id"]).toMatch(/^[0-9a-f-]{36}$/);
      await http().post("/api/auth/login").set("X-Correlation-Id", "from-the-proxy-1").send({}).expect(419);
      // It is written after the answer has gone.
      const seen = () => h.db.system_events.findFirst({ where: { correlation_id: "from-the-proxy-1" } });
      for (let i = 0; i < 40 && !(await seen()); i++) await new Promise((r) => setTimeout(r, 25));
      expect(await seen()).toMatchObject({ status: 419, path: "/api/auth/login" });
    });

    it("says HSTS only over https, and preload only when asked", async () => {
      const plain = await http().get("/api/health");
      expect(plain.headers).toMatchObject({ "x-content-type-options": "nosniff", "x-frame-options": "SAMEORIGIN", "referrer-policy": "strict-origin-when-cross-origin", "permissions-policy": expect.any(String), "x-xss-protection": "0" });
      expect(plain.headers["strict-transport-security"]).toBeUndefined();
      const secure = async () => (await http().get("/api/health").set("X-Forwarded-Proto", "https")).headers["strict-transport-security"];
      expect(await secure()).toBe("max-age=31536000; includeSubDomains");
      process.env.HSTS_PRELOAD = "true";
      expect(await secure()).toContain("preload");
    });
  });

  describe("how fast the pages were", () => {
    const lines = () => {
      const spy = jest.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
      return () => spy.mock.calls.map(([m]) => String(m)).filter((m) => m.startsWith('{"metric"')).map((m) => JSON.parse(m));
    };
    const send = (metrics: unknown, more: object = {}) => http().post("/api/rum").send({ metrics, ...more });

    it("writes down each measure, for visitors and for people signed in, without the query", async () => {
      const written = lines();
      const { b, user, org } = await h.signedIn();
      // The first page after signing in picks the workspace.
      await b.get("/api/page-props").expect(200);
      await b.agent.post("/api/rum").send({ nav: "navigate", conn: "4g", metrics: [{ name: "LCP", value: 2410.5, rating: "good", path: "/sales?email=leak@example.com" }, { name: "CLS", value: 0.04216, path: "/sales" }] }).expect(204);
      expect(written()).toMatchObject([{ metric: "LCP", value: 2410.5, rating: "good", path: "/sales", navigation: "navigate", connection: "4g", user_id: user.id, organization_id: org.id }, { metric: "CLS", value: 0.042 }]);
      await send([{ name: "FCP", value: 900, path: "/reset-password/abcdefghijklmnopqrstuvwxyz0123456789" }]).expect(204);
      expect(written()[2]).toMatchObject({ metric: "FCP", user_id: null, path: "/reset-password/…" });
    });

    it("refuses what no browser measures", async () => {
      const written = lines();
      const lcp = { name: "LCP", value: 1000 };
      for (const bad of [[{ name: "FID", value: 12 }], [{ name: "LCP", value: 99_999_999 }], [{ name: "LCP", value: "fast" }], [{ name: "LCP", value: -1 }], [], Array(11).fill(lcp)]) await send(bad).expect(422);
      expect(written()).toEqual([]);
      for (let i = 0; i < 54; i++) await send([lcp]).expect(204);
      expect((await send([lcp]).expect(429)).headers["retry-after"]).toBe("60");
    });

    it("is switched off for the browser and the address together", async () => {
      const told = async () => (await http().get("/api/page-props").expect(200)).body.rum;
      expect(await told()).toEqual({ enabled: true, sample_rate: 0.25 });
      process.env.RUM_SAMPLE_RATE = "7";
      expect(await told()).toEqual({ enabled: true, sample_rate: 1 });
      process.env.RUM_ENABLED = "false";
      expect(await told()).toMatchObject({ enabled: false });
      await send([{ name: "LCP", value: 1000 }]).expect(404);
    });
  });
});
