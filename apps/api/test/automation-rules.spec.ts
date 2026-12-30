import type { Prisma } from "@prisma/client";
import { AutomationRules } from "../src/business/automations/rules.service";
import { ActionRegistry } from "../src/business/actions/registry";
import { Events } from "../src/business/events";
import type { Browser } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { type Harness, startApp } from "./harness";

const DAY = 86_400_000;

describe("the simple rules", () => {
  let h: Harness;
  const env = environment();
  const { runner, says, told, off, connect, customer, invoice } = books(() => h);
  const { act, done, refused } = runner("smart-automations");

  beforeAll(async () => {
    h = await startApp();
  });
  beforeEach(async () => {
    env.start();
    await h.reset();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    await h.app.close();
  });

  /** One that is live and answers to hand, unless told otherwise. */
  const rule = (organization_id: string, data: Partial<Prisma.automation_rulesUncheckedCreateInput> = {}) =>
    h.db.automation_rules.create({ data: { organization_id, name: "Rule", trigger_type: "manual", action_type: "notify", enabled: true, is_test_mode: false, ...data } });
  const fresh = (id: string) => h.db.automation_rules.findUniqueOrThrow({ where: { id } });
  const sweep = () => h.app.get(AutomationRules).sweep();
  const log = (status?: string) => h.db.automation_rule_runs.count({ where: status ? { status } : {} });
  const fire = (b: Browser, automation_id: string, input: object = {}) => done(b, "execute_automation", { automation_id, ...input });
  const late = async (org: string, days = 10) => invoice(org, 500, { contact_id: (await customer(org, { email: `late${days}@example.com`, phone: null })).id, due_on: new Date(Date.now() - days * DAY) });

  describe("keeping them", () => {
    it("lists and counts them", async () => {
      const { b, org } = await h.signedIn();
      await rule(org.id, { name: "A" });
      await rule(org.id, { name: "B", enabled: false, is_test_mode: true });
      expect(await done(b, "list_rules")).toMatchObject({ status: "ok", count: 2, rules: expect.arrayContaining([expect.objectContaining({ name: "A", automation_id: expect.any(String) })]) });
      expect(await done(b, "get_dashboard")).toMatchObject({ total_rules: 2, active_rules: 1, test_mode_rules: 1, total_runs: 0, fired_24h: 0, recent: [] });
    });

    it("starts switched off and in test mode, and takes only what it knows", async () => {
      const { b } = await h.signedIn();
      await refused(b, "create_rule", { name: "" }, "MISSING_NAME");
      await refused(b, "create_rule", { name: "X", trigger_type: "wat", action_type: "notify" }, "INVALID_TRIGGER_TYPE");
      await refused(b, "create_rule", { name: "X", trigger_type: "manual", action_type: "nuke" }, "INVALID_ACTION_TYPE");
      const { automation_id } = await done(b, "create_rule", { name: "New", trigger_type: "manual", action_type: "notify", conditions: [{ type: "keyword", value: " " }, { type: "made_up" }, { type: "amount_gte", value: 5 }] });
      expect(await fresh(automation_id)).toMatchObject({ enabled: false, is_test_mode: true, conditions: [{ type: "amount_gte", value: 5 }] });
      const bare = await done(b, "create_rule", { name: "K", trigger_type: "manual", action_type: "notify", conditions: [{ type: "keyword", value: "" }] });
      expect((await fresh(bare.automation_id)).conditions).toBeNull();
    });

    it("is switched on, changed and deleted with its log", async () => {
      const { b, org } = await h.signedIn();
      const { id: automation_id } = await rule(org.id, { enabled: false });
      expect((await done(b, "toggle_rule", { automation_id, enabled: true })).enabled).toBe(true);
      expect((await done(b, "toggle_rule", { automation_id })).enabled).toBe(false);
      await done(b, "update_rule", { automation_id, name: "Renamed", action_config: { content: "Hi" } });
      await refused(b, "update_rule", { automation_id, trigger_type: "bogus" }, "INVALID_TRIGGER_TYPE");
      expect((await done(b, "get_rule", { automation_id })).rule).toMatchObject({ name: "Renamed", trigger_type: "manual", action_config: { content: "Hi" } });
      await fire(b, automation_id);
      await done(b, "delete_rule", { automation_id });
      expect([await h.db.automation_rules.count(), await log()]).toEqual([0, 0]);
      await refused(b, "get_rule", { automation_id }, "RULE_NOT_FOUND");
    });

    it("adds the usual five once, also when asked twice at the same time", async () => {
      const { b } = await h.signedIn();
      const both = await Promise.all([done(b, "seed_default_rules"), done(b, "seed_default_rules")]);
      expect(both.map((r) => r.seeded).sort()).toEqual([false, true]);
      expect(await done(b, "seed_default_rules")).toEqual({ status: "ok", seeded: false, reason: "rules already exist" });
      expect(await h.db.automation_rules.count({ where: { enabled: false, is_test_mode: true } })).toBe(5);
    });

    it("belongs to its workspace and to the admins, and the clock is not for people", async () => {
      const { b, org } = await h.signedIn();
      const { id: automation_id } = await rule(org.id);
      const member = await h.signedIn("member@example.com", "USER", org.id);
      for (const [action, input] of [["create_rule", { name: "x", trigger_type: "manual", action_type: "notify" }], ["execute_automation", { automation_id }], ["test_run", { automation_id }], ["delete_rule", { automation_id }], ["seed_default_rules", {}]] as const) expect([action, (await act(member.b, action, input)).status]).toEqual([action, 403]);
      const other = await h.signedIn("other@example.com");
      expect((await done(other.b, "list_rules")).count).toBe(0);
      await refused(other.b, "execute_automation", { automation_id }, "RULE_NOT_FOUND");
      for (const action of ["run_scheduled_check", "launch"]) await refused(b, action, {}, "UNKNOWN_ACTION");
      await off(org.id, "automations");
      expect((await act(b, "list_rules")).status).toBe(403);
    });
  });

  describe("what one does", () => {
    it("makes a task when the word is there, and counts it", async () => {
      const { b, org } = await h.signedIn();
      const r = await rule(org.id, { action_type: "create_task", action_config: { title: "Look at the refund", priority: "high", content: "From {{contact_name}}: {{content}}" }, conditions: [{ type: "keyword", value: "refund" }] });
      expect(await fire(b, r.id, { content: "I need a refund now", contact_name: "Sam" })).toMatchObject({ matched: true, outcome: "dispatched" });
      expect(await h.db.work_tasks.findMany()).toMatchObject([{ title: "Look at the refund", priority: "high", notes: "From Sam: I need a refund now", source: "automation" }]);
      expect(await fire(b, r.id, { content: "just a question" })).toMatchObject({ matched: false, outcome: "skipped" });
      expect(await h.db.work_tasks.count()).toBe(1);
      expect(await fresh(r.id)).toMatchObject({ runs: 1, success_count: 1 });
      expect((await done(b, "get_activity_log", { status: "skipped" })).log).toMatchObject([{ rule_name: "Rule", status: "skipped", matched: false }]);
      expect((await done(b, "get_dashboard")).fired_24h).toBe(1);
    });

    it("does nothing in test mode, on a dry run and on a look", async () => {
      const { b, org } = await h.signedIn();
      const trial = await rule(org.id, { action_type: "create_task", is_test_mode: true });
      expect((await fire(b, trial.id, { content: "x" })).outcome).toBe("simulated");
      const live = await rule(org.id, { action_type: "create_task" });
      expect((await fire(b, live.id, { content: "x", dry_run: true })).outcome).toBe("simulated");
      expect([(await fresh(trial.id)).runs, await h.db.work_tasks.count(), await log("simulated")]).toEqual([0, 0, 2]);
      const reply = await rule(org.id, { action_type: "send_reply", conditions: [{ type: "keyword", value: "hi" }], action_config: { content: "Hello {{contact_name}}!" } });
      expect((await done(b, "test_run", { automation_id: reply.id, content: "hi there", contact_name: "Sam" })).preview).toMatchObject({ would_match: true, rendered_message: "Hello Sam!", action_type: "send_reply" });
      expect(await log()).toBe(2);
    });

    it("tells the managers, without a number that only we know", async () => {
      const { b, org } = await h.signedIn();
      const r = await rule(org.id, { action_config: { title: "Look here" } });
      const { result } = await fire(b, r.id, { content: "x" });
      expect(result.detail).not.toMatch(/#|\d/);
      expect(await h.db.notifications.findMany({ where: { type: "automation" } })).toMatchObject([{ content: "Look here", url: "/smart-automations#rules" }]);
    });

    it("says why it could not, and counts a try that did not arrive as no success", async () => {
      const { b, org } = await h.signedIn();
      await off(org.id, "support");
      const help = await rule(org.id, { action_type: "route_to_support" });
      const failed = await fire(b, help.id, { content: "help" });
      expect(failed).toMatchObject({ outcome: "failed", result: { detail: expect.stringContaining("not enabled") } });
      expect(await fresh(help.id)).toMatchObject({ runs: 1, success_count: 0 });
      const send = await rule(org.id, { action_type: "send_reminder", action_config: { channel: "email", content: "Hi {{contact_name}}" } });
      expect((await fire(b, send.id, {})).result.detail).toBe("no recipient resolved for send");
      process.env.SEND_ENABLED = "false";
      await connect(org.id, "sendgrid");
      const calls = says();
      expect(await fire(b, send.id, { recipient: "x@example.com", contact_name: "Sam" })).toMatchObject({ outcome: "dispatched", result: { detail: expect.stringContaining("blocked") } });
      expect(calls).toHaveLength(0);
      expect(await fresh(send.id)).toMatchObject({ success_count: 0 });
    });

    it("does not start on everything because its word is empty", async () => {
      const { b, org } = await h.signedIn();
      const r = await rule(org.id, { conditions: [{ type: "keyword", value: "" }] });
      expect((await fire(b, r.id, { content: "anything" })).matched).toBe(false);
    });
  });

  describe("by itself", () => {
    it("starts by the clock once a day, in test mode too", async () => {
      const { org } = await h.signedIn();
      const trial = await rule(org.id, { trigger_type: "scheduled", trigger_config: { frequency: "daily" }, is_test_mode: true });
      const live = await rule(org.id, { trigger_type: "scheduled", trigger_config: { frequency: "daily" } });
      await rule(org.id, { trigger_type: "scheduled", enabled: false });
      expect(await sweep()).toMatchObject({ evaluated: 2, fired: 2 });
      expect(await sweep()).toMatchObject({ evaluated: 2, fired: 0 });
      expect([await told("automation"), await log()]).toEqual([1, 2]);
      expect((await fresh(trial.id)).last_run_at).not.toBeNull();
      await h.db.automation_rules.update({ where: { id: live.id }, data: { last_run_at: new Date(Date.now() - 2 * DAY) } });
      expect(await sweep()).toMatchObject({ fired: 1 });
      // The same through the registry, for one workspace, the way a job asks.
      expect(await h.app.get(ActionRegistry).run({ organizationId: org.id, me: null, via: "job" }, "Automations", "run_scheduled_check", {})).toMatchObject({ evaluated: 2, fired: 0 });
      await off(org.id, "automations");
      expect(await sweep()).toMatchObject({ evaluated: 0 });
    });

    it("finds late invoices once each, and writes nothing about those that are not late enough", async () => {
      const { org } = await h.signedIn();
      await late(org.id, 1);
      await rule(org.id, { trigger_type: "invoice_overdue", conditions: [{ type: "days_overdue_gte", value: 3 }] });
      await sweep();
      await sweep();
      expect(await log()).toBe(0);
      await late(org.id);
      expect(await sweep()).toMatchObject({ fired: 1 });
      expect(await sweep()).toMatchObject({ fired: 0 });
      expect([await log("dispatched"), await log()]).toEqual([1, 1]);
    });

    it("does the real thing after a trial of the same invoice", async () => {
      const { org } = await h.signedIn();
      const bill = await late(org.id);
      const r = await rule(org.id, { trigger_type: "invoice_overdue", action_type: "send_reminder", action_config: { channel: "email", content: "Hi {{contact_name}}, please pay." }, is_test_mode: true });
      await connect(org.id, "sendgrid");
      const calls = says();
      await sweep();
      await sweep();
      expect([await log("simulated"), calls.length]).toEqual([1, 0]);
      await h.db.automation_rules.update({ where: { id: r.id }, data: { is_test_mode: false } });
      await sweep();
      await sweep();
      expect([await log("dispatched"), calls.length]).toEqual([1, 1]);
      expect(JSON.stringify(calls[0].body)).toContain("Hi Acme, please pay.");
      expect(await h.db.automation_rule_runs.findFirst({ where: { status: "dispatched" } })).toMatchObject({ dedup_key: `invoice_overdue:${bill.id}` });
    });

    it("finds a bad review of the last days once", async () => {
      const { org } = await h.signedIn();
      const review = (author: string, sentiment: string, days = 0) => h.db.reputation_items.create({ data: { organization_id: org.id, source: "google", author, content: "Cold food", sentiment, posted_at: new Date(), created_at: new Date(Date.now() - days * DAY) } });
      for (const [author, sentiment, days] of [["Bad", "negative", 0], ["Good", "positive", 0], ["Old", "negative", 9]] as const) await review(author, sentiment, days);
      await rule(org.id, { trigger_type: "negative_review", action_type: "create_task", action_config: { title: "Answer it", content: "{{contact_name}}: {{content}}" } });
      await sweep();
      await sweep();
      expect(await h.db.work_tasks.findMany()).toMatchObject([{ notes: "Bad: Cold food" }]);
    });

    it("answers a message that fits, and what it does starts no automation", async () => {
      const { b, org } = await h.signedIn();
      const r = await rule(org.id, { trigger_type: "message_received", action_type: "create_task", conditions: [{ type: "keyword", value: "pricing" }] });
      const { flow_id } = await done(b, "create_flow", { name: "On a task", trigger_type: "event", trigger_config: { event: "task.created" }, enabled: true });
      const rules = h.app.get(AutomationRules);
      for (const text of ["Your PRICING please", "Hello"]) await rules.message(org.id, { conversation_id: "c1", name: "Mona", text, channel: "whatsapp" });
      expect(await h.db.work_tasks.count()).toBe(1);
      expect([(await fresh(r.id)).runs, await log()]).toEqual([1, 1]);
      expect(await h.db.automation_runs.count({ where: { automation_id: flow_id } })).toBe(0);
      await expect(h.app.get(Events).emit(org.id, "message.received", { conversation_id: "c1", name: "Mona", text: "pricing", channel: "whatsapp" })).resolves.toBeUndefined();
    });
  });
});
