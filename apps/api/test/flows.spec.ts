import { createHmac } from "crypto";
import type { automation_runs } from "@prisma/client";
import { begin } from "../src/business/automations/graph/executor";
import { FlowRuns } from "../src/business/automations/runs.service";
import { Events } from "../src/business/events";
import { Cache } from "../src/common/redis";
import { FLOW_EVENTS, FLOW_TEMPLATES, type FlowGraph, type NodeResult } from "../src/shared/flows";
import type { Browser, Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const MINUTE = 60_000;
const trigger = { key: "trigger", type: "trigger" };
const task = (key: string, title: string, more: object = {}) => ({ key, type: "action", tool: "ops.create_task", inputs: { task_title: title, ...more } });
/** "a>b" is a line from a to b. */
const lines = (...pairs: string[]) => pairs.map((p) => ({ source: p.split(">")[0], target: p.split(">")[1] }));

describe("drawn automations", () => {
  let h: Harness;
  let runs: FlowRuns;
  const env = environment();
  const { runner, says, told, off, connect, invoice } = books(() => h);
  const { act, done, refused } = runner("smart-automations");

  beforeAll(async () => {
    h = await startApp();
    runs = h.app.get(FlowRuns);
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

  type Ran = Omit<automation_runs, "results"> & { results: Record<string, NodeResult & { output: Row; input: Row }> };
  const draw = async (b: Browser, nodes: object[], edges: object[], more: object = {}): Promise<string> => (await done(b, "create_flow", { name: "Flow", graph: { nodes: [trigger, ...nodes], edges }, ...more })).flow_id;
  const row = (id: string) => h.db.automations.findUniqueOrThrow({ where: { id } });
  const ran = async (id: string) => (await h.db.automation_runs.findUniqueOrThrow({ where: { id } })) as unknown as Ran;
  /** Starts it with this event and does the work of the worker. */
  const go = async (id: string, data: object = {}): Promise<Ran> => {
    const run = await runs.start(await row(id), "event", null, data);
    await runs.execute(run.id);
    return ran(run.id);
  };
  const waiting = async (id: string) => (await h.db.automation_runs.findMany({ where: { automation_id: id, status: "queued" } })).length;
  const titles = async () => (await h.db.work_tasks.findMany({ orderBy: { title: "asc" } })).map((t) => t.title);
  const states = (run: Ran) => Object.fromEntries(Object.entries(run.results).map(([k, r]) => [k, r.status]));

  describe("the way through a drawing", () => {
    it("goes down every branch of a router, and waits for all of them where they meet", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [{ key: "r", type: "router" }, { key: "lead", type: "action", tool: "sales.create_lead", inputs: { name: "Omar", phone: "+201055500011" } }, task("a", "Prepare the file"), task("join", "Call {{nodes.lead.lead_number}} after {{nodes.a.title}}")],
        [...lines("trigger>r"), { source: "r", target: "lead", sourceHandle: "b1" }, { source: "r", target: "a", sourceHandle: "b2" }, ...lines("lead>join", "a>join")]);
      const run = await go(id);
      expect(run).toMatchObject({ status: "success", error: null, results: { r: { branches_taken: ["b1", "b2"] }, join: { status: "executed", input: { task_title: "Call LEAD-000001 after Prepare the file" } } } });
      expect(await titles()).toEqual(["Call LEAD-000001 after Prepare the file", "Prepare the file"]);
      expect(await row(id)).toMatchObject({ runs: 1, success_count: 1, consecutive_failures: 0 });
      expect((await b.get("/api/automations/runs")).body.runs[0].log).toMatchObject([{ key: "lead", ok: true }, { key: "a", ok: true }, { key: "join", ok: true }]);
    });

    it("takes only the branch whose condition holds, and goes on where the two meet again", async () => {
      const { b } = await h.signedIn();
      const branch = (target: string, handle: string, operator: string) => ({ source: "r", target, sourceHandle: handle, condition: { field: "amount", operator, value: 1000 } });
      const id = await draw(b, [{ key: "r", type: "router" }, task("big", "Big"), task("small", "Small"), task("after", "After {{trigger.amount}}")], [...lines("trigger>r"), branch("big", "b1", "gte"), branch("small", "b2", "lt"), ...lines("big>after", "small>after")]);
      const run = await go(id, { amount: 1500 });
      expect(states(run)).toEqual({ trigger: "executed", r: "executed", big: "executed", small: "skipped", after: "executed" });
      expect(run.results.r.branches_taken).toEqual(["b1"]);
      expect(await titles()).toEqual(["After 1500", "Big"]);
      await go(id, { amount: 5 });
      expect(await titles()).toContain("Small");
    });

    it("lets a filter stop everything behind it", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [{ key: "f", type: "filter", config: { condition: { type: "keyword", value: "price" } } }, task("a", "Answer about the price"), task("b", "And after")], lines("trigger>f", "f>a", "a>b"));
      expect(states(await go(id, { content: "hello" }))).toMatchObject({ f: "filtered", a: "skipped", b: "skipped" });
      expect(await h.db.work_tasks.count()).toBe(0);
      const run = await go(id, { content: "What is the PRICE?" });
      expect([run.status, states(run)]).toEqual(["success", { trigger: "executed", f: "passed", a: "executed", b: "executed" }]);
    });

    it("counts values, repeats a line of steps for each item, and gathers what came of them", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [
        { key: "tf", type: "transform", inputs: { names: "{{ split('alpha,beta,gamma', ',') }}", shout: "{{ upper(trigger.word) }}" } }, { key: "it", type: "iterator", config: { source: "{{nodes.tf.names}}" } }, task("ct", "Item {{item}} #{{index}}"),
        { key: "ag", type: "aggregator", config: { mode: "join", field: "title", separator: " | " } }, task("end", "{{nodes.tf.shout}}: {{nodes.ag.value}} ({{nodes.ag.count}})"),
      ], lines("trigger>tf", "tf>it", "it>ct", "ct>ag", "ag>end"));
      const run = await go(id, { word: "done" });
      expect(run).toMatchObject({ status: "success", results: { it: { status: "executed", output: { count: 3 } }, ct: { iterations: 3 }, tf: { output: { shout: "DONE" } } } });
      expect(await titles()).toEqual(["DONE: Item alpha #0 | Item beta #1 | Item gamma #2 (3)", "Item alpha #0", "Item beta #1", "Item gamma #2"]);
    });

    it("keeps a loop inside its limit", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [{ key: "it", type: "iterator", config: { source: "{{trigger.items}}", max: 2 } }, task("ct", "{{item.name}}")], lines("trigger>it", "it>ct"));
      expect((await go(id, { items: ["a", "b", "c"].map((name) => ({ name })) })).results.it.output.count).toBe(2);
      expect(await titles()).toEqual(["a", "b"]);
      // Nothing to repeat is no mistake.
      expect(await go(id, {})).toMatchObject({ status: "success", results: { it: { output: { count: 0 } } } });
    });

    it("stops only the branch that went wrong", async () => {
      const { b, org } = await h.signedIn();
      const id = await draw(b, [task("bad", "{{trigger.nothing}}"), task("behind", "Never"), task("good", "Good"), { key: "off", type: "action", tool: "sales.create_lead", inputs: { name: "X", phone: "+201055500012" } }], lines("trigger>bad", "bad>behind", "trigger>good", "trigger>off"));
      await off(org.id, "sales");
      const run = await go(id);
      expect(run.status).toBe("partial");
      expect(states(run)).toMatchObject({ bad: "failed", behind: "skipped", good: "executed", off: "refused" });
      expect(run.results.off.reason).toBe("module_disabled");
      expect(run.error).toMatch(/^bad: /);
      expect(await titles()).toEqual(["Good"]);
      expect(await told("automation_flow_failed")).toBe(0);
    });

    it("finds nothing behind a formula that reaches for the server", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [task("a", "x{{constructor.constructor('return process.env')()}}{{trigger.__proto__.x}}{{process.env.OPENAI_API_KEY}}y")], lines("trigger>a"));
      expect((await go(id)).status).toBe("success");
      expect(await titles()).toEqual(["xy"]);
    });

    it("does not read what a customer wrote as a formula, in a step of either kind", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [task("a", "{{trigger.content}}"), { key: "n", type: "action", tool: "step.notify", inputs: { text: "Said: {{trigger.content}}" } }], lines("trigger>a", "a>n"));
      expect((await go(id, { content: "{{trigger.phone}} {{phone}}", phone: "0100" })).status).toBe("success");
      expect(await titles()).toEqual(["{{trigger.phone}} {{phone}}"]);
      expect((await h.db.notifications.findFirstOrThrow({ where: { type: "automation" } })).content).toContain("{{phone}}");
    });
  });

  describe("sending", () => {
    it("sends a WhatsApp template for real, and keeps what went in and what came out", async () => {
      const { b, org } = await h.signedIn();
      await connect(org.id, "whatsapp");
      const calls = fake(({ path }) => (path.endsWith("/message_templates") ? { data: [{ id: "1", name: "hello_world", status: "APPROVED", language: "en_US", category: "UTILITY", components: [{ type: "BODY", text: "Hello" }] }] } : { messages: [{ id: "wamid.1" }] }));
      const id = await draw(b, [{ key: "wa", type: "action", tool: "omni.send_whatsapp", inputs: { to: "{{trigger.phone}}", template: "hello_world", language: "en_US" } }], lines("trigger>wa"));
      const run = await go(id, { phone: "+201055500099" });
      expect(run).toMatchObject({ status: "success", results: { wa: { status: "executed", input: { to: "+201055500099", template: "hello_world" }, output: { conversation_id: expect.any(String) } } } });
      expect(calls.filter((c) => c.path.endsWith("/messages"))).toHaveLength(1);
    });

    it("does nothing in test mode but looking", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [{ key: "list", type: "action", tool: "ops.list_tasks" }, task("a", "Not really"), task("b", "After {{nodes.a.task_id}}")], lines("trigger>list", "list>a", "a>b"), { is_test_mode: true });
      const run = await go(id);
      expect([run.status, states(run)]).toEqual(["simulated", { trigger: "executed", list: "read", a: "simulated", b: "simulated" }]);
      expect(await h.db.work_tasks.count()).toBe(0);
    });
  });

  describe("keeping a drawing", () => {
    it("draws a plain list of steps, and leaves out those it does not know or that belong to the browser", async () => {
      const { b } = await h.signedIn();
      const { flow } = await done(b, "create_flow", { name: "Old", steps: [{ key: "a", tool: "ops.create_task", inputs: { task_title: "First" } }, { tool: "hack.the_planet" }, { tool: "client.navigate" }, { tool: "automations.run_flow" }, { key: "b", tool: "ops.create_task", inputs: { task_title: "Then {{steps.a.title}}" } }] });
      expect(flow).toMatchObject({ enabled: false, is_test_mode: false, steps: [{ key: "a" }, { key: "b" }], graph: { edges: [{ source: "trigger", target: "a" }, { source: "a", target: "b" }] } });
      expect((await go(flow.id)).status).toBe("success");
      expect(await titles()).toEqual(["First", "Then First"]);
    });

    it("refuses a circle, too many steps, no name and what is not there", async () => {
      const { b } = await h.signedIn();
      const pair = [trigger, task("a", "A"), task("b", "B")];
      await refused(b, "create_flow", { name: " " }, "MISSING_NAME");
      await refused(b, "create_flow", { name: "x", graph: { nodes: pair, edges: lines("a>b", "b>a") } }, "CYCLE_DETECTED");
      await refused(b, "create_flow", { name: "x", graph: { nodes: Array.from({ length: 51 }, (_, i) => task(`n${i}`, "x")), edges: [] } }, "GRAPH_TOO_LARGE");
      await refused(b, "create_flow", { name: "x", graph: "drawing" }, "INVALID_GRAPH");
      const id = await draw(b, [task("a", "A")], lines("trigger>a"));
      await refused(b, "update_flow", { flow_id: id, graph: { nodes: pair, edges: lines("a>b", "b>a") } }, "CYCLE_DETECTED");
      expect((await done(b, "get_flow", { flow_id: id })).flow.graph.nodes).toHaveLength(2);
      for (const action of ["get_flow", "update_flow", "toggle_flow", "delete_flow", "run_flow"]) await refused(b, action, { flow_id: "nope" }, "FLOW_NOT_FOUND");
      for (const action of ["get_run", "replay_run"]) await refused(b, action, { run_id: "nope" }, "RUN_NOT_FOUND");
      await refused(b, "run_flow", { id: (await done(b, "create_flow", { name: "Empty" })).flow_id }, "NO_STEPS");
    });

    it("belongs to its workspace and to the admins", async () => {
      const { b, org } = await h.signedIn();
      const id = await draw(b, [task("a", "A")], lines("trigger>a"));
      const run = await go(id);
      const member = await h.signedIn("member@example.com", "MANAGER", org.id);
      for (const [action, input] of [["create_flow", { name: "x" }], ["update_flow", { id }], ["toggle_flow", { id }], ["delete_flow", { id }], ["run_flow", { id }], ["get_flow", { id }], ["get_run", { run_id: run.id }], ["replay_run", { run_id: run.id }], ["ai_build_flow", { prompt: "x" }]] as const) expect([action, (await act(member.b, action, input)).status]).toEqual([action, 403]);
      expect((await done(member.b, "list_flows")).count).toBe(1);
      const other = await h.signedIn("other@example.com");
      expect((await done(other.b, "list_flows")).count).toBe(0);
      await refused(other.b, "get_flow", { id }, "FLOW_NOT_FOUND");
      await refused(other.b, "get_run", { run_id: run.id }, "RUN_NOT_FOUND");
      await off(org.id, "automations");
      expect((await act(b, "list_flows")).status).toBe(403);
      expect(await go(id)).toMatchObject({ status: "failed", error: "The automations section is switched off." });
    });

    it("offers what the person may do, and every event it promises", async () => {
      const { b, org } = await h.signedIn();
      await off(org.id, "sales");
      const board = await done(b, "get_board");
      const ids = board.tools.map((t: Row) => t.id);
      expect(ids).toEqual(expect.arrayContaining(["omni.send_whatsapp", "omni.send_email", "omni.send_channel", "ops.create_task", "step.reply", "step.wait"]));
      expect(ids.filter((id: string) => /^(client|sales)\.|^automations\.(run|toggle|delete|ai)/.test(id))).toEqual([]);
      expect(board.tools.find((t: Row) => t.id === "ops.create_task")).toMatchObject({ gives: ["task_id"], fields: expect.arrayContaining([expect.objectContaining({ name: "task_title", needed: true })]) });
      // Every ready drawing can be saved as it is, with all of its steps.
      await h.db.workspace_modules.deleteMany();
      for (const t of FLOW_TEMPLATES) {
        const { flow } = await done(b, "create_flow", { name: t.name[0], trigger_type: t.trigger_type, trigger_config: t.trigger_config, graph: t.graph });
        expect([t.key, flow.graph.nodes.length, flow.steps.length]).toEqual([t.key, t.graph.nodes.length, t.graph.nodes.filter((n) => n.type === "action").length]);
      }
      for (const { key } of FLOW_EVENTS) expect((await done(b, "create_flow", { name: key, trigger_type: "event", trigger_config: { event: key } })).flow).toMatchObject({ trigger_type: "event", trigger_config: { event: key } });
      expect((await done(b, "create_flow", { name: "odd", trigger_type: "event", trigger_config: { event: "moon.full" } })).flow.trigger_type).toBe("manual");
    });

    it("shows a list from before as a drawing, runs it as it was, and changes it only when the drawing is saved", async () => {
      const { b } = await h.signedIn();
      const steps = [{ type: "only_if", condition: { field: "amount", op: "more", value: "10" } }, { type: "task", title: "Call {{name}}", due_days: 0 }];
      const { id } = (await b.post("/api/automations", { name: "Before", trigger: "deal.won", config: { contains: "gold" }, steps, active: true }).expect(201)).body;
      const { flow } = await done(b, "get_flow", { flow_id: id });
      expect(flow).toMatchObject({ kind: "steps", trigger_type: "event", trigger_config: { event: "deal.won" } });
      expect(flow.graph.nodes.map((n: Row) => n.type)).toEqual(["trigger", "filter", "filter", "action"]);
      expect((await go(id, { name: "Mona", amount: 50 })).status).toBe("done");
      expect((await done(b, "toggle_flow", { id })).enabled).toBe(false);
      expect((await row(id)).kind).toBe("steps");

      await done(b, "update_flow", { flow_id: id, graph: flow.graph });
      expect(await row(id)).toMatchObject({ kind: "graph", trigger: "deal.won" });
      const run = await go(id, { name: "Sara", amount: 50, text: "The Gold card" });
      expect([run.status, run.error]).toEqual(["success", null]);
      expect((await go(id, { name: "Nour", amount: 5, text: "gold" })).results.s2.status).toBe("filtered");
      expect((await go(id, { name: "Nour", amount: 50, text: "silver" })).results.s1.status).toBe("filtered");
      expect(await titles()).toEqual(["Call Mona", "Call Sara"]);
      await b.put(`/api/automations/${id}`, { name: "Back", trigger: "manual", config: {}, steps, active: true }).expect(422);
      expect((await b.get("/api/automations")).body.automations[0]).toMatchObject({ kind: "graph", steps: [{ type: "step.task" }] });
    });

    it("is deleted with its runs", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [task("a", "A")], lines("trigger>a"));
      await go(id);
      expect(await done(b, "delete_flow", { flow_id: id })).toEqual({ status: "ok", deleted: true });
      expect([await h.db.automations.count(), await h.db.automation_runs.count()]).toEqual([0, 0]);
    });
  });

  describe("running", () => {
    it("answers at once, and the worker does it once", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [task("a", "Once")], lines("trigger>a"));
      const { run } = await done(b, "run_flow", { flow_id: id });
      expect(run).toMatchObject({ status: "queued", trigger: "manual", step_results: {} });
      expect(await h.db.work_tasks.count()).toBe(0);
      await Promise.all([runs.execute(run.id), runs.execute(run.id)]);
      expect((await done(b, "get_run", { run_id: run.id })).run).toMatchObject({ status: "success", step_results: { a: { status: "executed" } } });
      expect(await row(id)).toMatchObject({ runs: 1 });
      expect((await done(b, "get_flow", { flow_id: id })).flow.recent_runs).toMatchObject([{ id: run.id, status: "success" }]);
    });

    it("runs again with what came in the first time", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [task("ct", "{{trigger.msg}}")], lines("trigger>ct"), { trigger_type: "webhook" });
      const first = await go(id, { msg: "replay-me" });
      const again = (await done(b, "replay_run", { run_id: first.id })).run;
      expect(again).toMatchObject({ trigger: "replay", status: "queued" });
      expect(again.id).not.toBe(first.id);
      await runs.execute(again.id);
      expect((await ran(again.id)).results.ct.input.task_title).toBe("replay-me");
    });

    it("warns when it fails, and is switched off after the third time", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [task("bad", "{{trigger.nothing}}")], lines("trigger>bad"), { enabled: true });
      for (let i = 1; i <= 3; i++) {
        expect((await go(id)).status).toBe("failed");
        expect(await row(id)).toMatchObject({ consecutive_failures: i, active: i < 3 });
      }
      expect(await told("automation_flow_failed")).toBe(3);
      await done(b, "toggle_flow", { flow_id: id, enabled: true });
      expect(await row(id)).toMatchObject({ consecutive_failures: 0, active: true });
      expect((await go(id, { nothing: "Now there is" })).status).toBe("success");
    });

    it("works with the permissions of today, not of the day it was drawn", async () => {
      const { b, org } = await h.signedIn();
      const admin = await h.signedIn("second@example.com", "ADMIN", org.id);
      const id = await draw(admin.b, [{ key: "n", type: "action", tool: "step.notify", inputs: { text: "Hello" } }, task("a", "Allowed to all")], lines("trigger>n", "trigger>a"));
      const member = { user_id_organization_id: { user_id: admin.user.id, organization_id: org.id } };
      await h.db.user_organizations.updateMany({ where: member.user_id_organization_id, data: { role: "USER" } });
      const run = await go(id);
      expect(states(run)).toMatchObject({ n: "refused", a: "executed" });
      expect(run.results.n.reason).toBe("permission_denied");
      await h.db.user_organizations.updateMany({ where: member.user_id_organization_id, data: { disabled: true } });
      expect(await go(id)).toMatchObject({ status: "failed", error: expect.stringContaining("not in the workspace any more") });
      // Whoever saves it again answers for it.
      await done(b, "update_flow", { flow_id: id, graph: (await row(id)).graph as unknown as FlowGraph });
      expect((await go(id)).status).toBe("success");
    });

    it("waits and goes on with the drawing it started with, unless it is switched off", async () => {
      const { b } = await h.signedIn();
      const id = await draw(b, [task("a", "Before"), { key: "w", type: "action", tool: "step.wait", inputs: { minutes: 5 } }, task("b", "After {{nodes.a.title}}")], lines("trigger>a", "a>w", "w>b"), { enabled: true });
      const run = await go(id);
      expect(run).toMatchObject({ status: "waiting", results: { w: { status: "waiting" } } });
      expect(run.resume_at!.getTime()).toBeGreaterThan(Date.now() + 4 * MINUTE);
      const other = await go(id);
      await runs.execute(run.id);
      expect((await ran(run.id)).status).toBe("waiting");
      await done(b, "update_flow", { flow_id: id, graph: { nodes: [trigger, task("z", "Changed")], edges: lines("trigger>z") } });
      const later = Date.now() + 6 * MINUTE;
      const clock = jest.spyOn(Date, "now").mockReturnValue(later);
      await runs.execute(run.id);
      clock.mockRestore();
      expect(await ran(run.id)).toMatchObject({ status: "success", results: { w: { status: "executed" }, b: { status: "executed" } } });
      expect(await titles()).toEqual(["After Before", "Before"]);
      await done(b, "toggle_flow", { flow_id: id, enabled: false });
      expect((await ran(other.id)).status).toBe("cancelled");
    });

    it("does not do again what was cut off", async () => {
      const { b, org, user } = await h.signedIn();
      const id = await draw(b, [task("a", "Sent already"), task("b", "Behind it"), task("c", "Beside it")], lines("trigger>a", "a>b", "trigger>c"));
      const graph = (await row(id)).graph as unknown as FlowGraph;
      const state = { ...begin(graph, {}), queue: ["c"], doing: "a", open: { trigger: 0, a: 0, b: 1, c: 0 }, active: { a: 1, c: 1 }, parent: { a: "trigger", c: "trigger" }, results: { trigger: { type: "trigger", status: "executed" } } };
      const run = await h.db.automation_runs.create({ data: { organization_id: org.id, automation_id: id, user_id: user.id, status: "running", data: {}, graph: graph as never, state: state as never } });
      await runs.execute(run.id);
      // It may still be at work.
      expect((await ran(run.id)).status).toBe("running");
      await h.db.$executeRaw`UPDATE automation_runs SET updated_at = now() - interval '1 hour' WHERE id = ${run.id}`;
      await runs.execute(run.id);
      expect(await ran(run.id)).toMatchObject({ status: "partial", results: { a: { status: "failed", reason: "interrupted" }, b: { status: "skipped" }, c: { status: "executed" } } });
      expect(await titles()).toEqual(["Beside it"]);
    });

    it("starts by the clock only what is on and due, once", async () => {
      const { b } = await h.signedIn();
      const daily = { trigger_type: "scheduled", trigger_config: { frequency: "daily", time: "09:00", timezone: "UTC" } };
      const [due, idle, byHand] = [await draw(b, [task("a", "x")], lines("trigger>a"), { ...daily, enabled: true }), await draw(b, [task("a", "x")], lines("trigger>a"), daily), await draw(b, [task("a", "x")], lines("trigger>a"), { enabled: true })];
      expect(await runs.sweep(new Date("2027-01-05T08:00:00Z"))).toBe(0);
      const both = await Promise.all([runs.sweep(new Date("2027-01-05T09:05:00Z")), runs.sweep(new Date("2027-01-05T09:05:01Z"))]);
      expect(both.reduce((a, c) => a + c)).toBe(1);
      expect(await runs.sweep(new Date("2027-01-05T12:00:00Z"))).toBe(0);
      expect([await waiting(due), await waiting(idle), await waiting(byHand)]).toEqual([1, 0, 0]);
      expect(await runs.sweep(new Date("2027-01-06T09:05:00Z"))).toBe(1);
    });
  });

  describe("events", () => {
    const on = (b: Browser, event: string, nodes: object[] = [task("a", `${event} {{trigger.name}}`)]) => draw(b, nodes, lines("trigger>a"), { enabled: true, trigger_type: "event", trigger_config: { event } });
    const queued = async (id: string) => h.db.automation_runs.findMany({ where: { automation_id: id } });

    it("starts with a new lead and knows its number, and what it does starts nothing else", async () => {
      const { b } = await h.signedIn();
      const [lead, tasks, idle] = [await on(b, "lead.created", [task("a", "Call {{trigger.name}} {{trigger.lead_number}}")]), await on(b, "task.created"), await on(b, "deal.won")];
      await runner("sales").done(b, "create_lead", { name: "Huda", phone: "+201055500013" });
      const [run] = await queued(lead);
      expect(run).toMatchObject({ started_by: "event", data: { name: "Huda", lead_number: "LEAD-000001" } });
      await runs.execute(run.id);
      expect(await titles()).toEqual(["Call Huda LEAD-000001"]);
      expect([(await queued(tasks)).length, (await queued(idle)).length]).toEqual([0, 0]);
      // The same task made by a person does start it.
      await runner("operations-hub").done(b, "create_task", { task_title: "By hand" });
      expect(await queued(tasks)).toMatchObject([{ data: { task_title: "By hand" } }]);
      await done(b, "toggle_flow", { flow_id: tasks, enabled: false });
      await runner("operations-hub").done(b, "create_task", { task_title: "Another" });
      expect(await queued(tasks)).toHaveLength(1);
    });

    it("tells of a paid order once, and of the new customer behind it", async () => {
      const { b } = await h.signedIn();
      const [paid, customer, won] = [await on(b, "order.paid"), await on(b, "customer.converted"), await on(b, "deal.won")];
      const product = (await runner("catalog").done(b, "product.create", { input: { kind: "physical", name: "Oak Chair", sku: "CHR-001", price: 250, balance: 10 } })).product;
      const { done: orders } = runner("orders");
      const { order } = await orders(b, "order.create", { customer: { name: "Sara", phone: "+201055500014" }, lines: [{ refId: product.id }] });
      await orders(b, "order.setPayment", { id: order.id, paymentStatus: "partial", amount: 50 });
      expect(await queued(paid)).toHaveLength(0);
      for (let i = 0; i < 2; i++) await orders(b, "order.setPayment", { id: order.id, paymentStatus: "paid" });
      expect(await queued(paid)).toMatchObject([{ data: { order_number: order.orderNumber, total: expect.any(Number), currency: expect.any(String), customer: "Sara" } }]);
      expect(await queued(customer)).toMatchObject([{ data: { name: "Sara", phone: expect.any(String), total_spend: expect.any(Number) } }]);
      // An order that was paid is not a deal somebody worked for.
      expect(await queued(won)).toHaveLength(0);
    });

    it("tells of an invoice that is late and then paid, once each", async () => {
      const { b, org } = await h.signedIn();
      const [late, paid] = [await on(b, "invoice.overdue"), await on(b, "invoice.paid")];
      const bill = await invoice(org.id, 300, { due_on: new Date(Date.now() - 5 * 1440 * MINUTE) });
      await invoice(org.id, 50);
      const finance = runner("finance");
      for (let i = 0; i < 2; i++) await finance.done(b, "mark_overdue");
      expect(await queued(late)).toMatchObject([{ data: { invoice_number: String(bill.number), amount: 300, customer: "Acme", days_overdue: expect.any(Number) } }]);
      await finance.done(b, "record_payment", { invoice_id: bill.id, amount: 100 });
      expect(await queued(paid)).toHaveLength(0);
      await finance.done(b, "record_payment", { invoice_id: bill.id, amount: 200 });
      expect(await queued(paid)).toMatchObject([{ data: { total: 300, currency: "USD" } }]);
    });

    it("tells of an invoice that goes out, once", async () => {
      const { b, org } = await h.signedIn();
      const sent = await on(b, "invoice.sent");
      const bill = await invoice(org.id, 120, { status: "draft" });
      for (let i = 0; i < 2; i++) await runner("finance").done(b, "send_invoice", { invoice_id: bill.id });
      expect(await queued(sent)).toMatchObject([{ data: { invoice_number: String(bill.number), total: 120, customer: "Acme" } }]);
    });

    it("tells of a won deal and of a message, with the fields it promised", async () => {
      const { b, org } = await h.signedIn();
      const [won, message, talk] = [await on(b, "deal.won"), await on(b, "message.received"), await on(b, "conversation.created")];
      const deal = (await b.post("/api/records/deals", { title: "Kitchen", value: 900 }).expect(201)).body;
      for (const stage of ["won", "won"]) await b.patch(`/api/records/deals/${deal.id}`, { stage }).expect(200);
      expect(await queued(won)).toMatchObject([{ data: { id: deal.id, title: "Kitchen", amount: 900, stage: "won" } }]);
      await h.app.get(Events).emit(org.id, "message.received", { conversation_id: "c1", name: "Mona", text: "Is it open?", channel: "whatsapp" });
      expect(await queued(message)).toMatchObject([{ data: { conversation_id: "c1", content: "Is it open?", contact_name: "Mona", channel: "whatsapp" } }]);
      const { conversation_id } = await runner("operations-hub").done(b, "create_conversation", { contact_name: "Wael", channel: "whatsapp" });
      expect(await queued(talk)).toMatchObject([{ data: { id: conversation_id, contact_name: "Wael", channel: "whatsapp" } }]);
      // Written by hand, not by a customer.
      await runner("operations-hub").done(b, "send_message", { conversation_id, content: "Hi" });
      expect(await queued(message)).toHaveLength(1);
    });
  });

  describe("the address from outside", () => {
    const hook = async (b: Browser, more: object = {}) => {
      const { flow } = await done(b, "create_flow", { name: "Hook", trigger_type: "webhook", enabled: true, graph: { nodes: [trigger, task("a", "{{trigger.msg}}")], edges: lines("trigger>a") }, ...more });
      return { flow, path: new URL(flow.webhook_url).pathname };
    };
    const call = async (path: string, body: object, headers: Record<string, string> = {}) => {
      const { agent } = await h.browser();
      return agent.post(path).set(headers).send(body);
    };

    it("cannot be guessed, stays the same, and is shown to admins only", async () => {
      const { b, org } = await h.signedIn();
      const { flow, path } = await hook(b);
      expect(path).toMatch(/^\/api\/webhooks\/automation\/whk_\w{48}$/);
      expect(flow.webhook_secret).toMatch(/^whsec_/);
      expect((await row(flow.id)).webhook_secret).not.toContain("whsec_");
      expect((await done(b, "update_flow", { flow_id: flow.id, name: "Other" })).flow).toMatchObject({ webhook_url: flow.webhook_url, webhook_secret: flow.webhook_secret });
      const member = await h.signedIn("member@example.com", "USER", org.id);
      expect((await done(member.b, "list_flows")).flows[0]).toMatchObject({ webhook_url: null, webhook_secret: null });
      expect(JSON.stringify((await member.b.get("/api/automations")).body)).not.toContain("whk_");
    });

    it("runs with what was posted, without a login", async () => {
      const { b } = await h.signedIn();
      const { flow, path } = await hook(b);
      const res = await call(path, { msg: "from-webhook-xyz" });
      expect([res.status, res.body.status]).toEqual([200, "queued"]);
      await runs.execute(res.body.run_id);
      expect(await titles()).toEqual(["from-webhook-xyz"]);
      expect(await ran(res.body.run_id)).toMatchObject({ automation_id: flow.id, started_by: "webhook" });
      const big = await call(path, { msg: "x".repeat(60_000) });
      expect((await ran(big.body.run_id)).data).toMatchObject({ _note: "payload too large; truncated" });
    });

    it("answers nothing to a wrong address, and says when it is off", async () => {
      const { b, org } = await h.signedIn();
      const { flow, path } = await hook(b);
      for (const p of [`/api/webhooks/automation/whk_${"x".repeat(48)}`, "/api/webhooks/automation/abc"]) expect((await call(p, { msg: "x" })).status).toBe(404);
      await done(b, "toggle_flow", { flow_id: flow.id, enabled: false });
      expect(await call(path, { msg: "x" })).toMatchObject({ status: 409, body: { status: "disabled" } });
      await done(b, "toggle_flow", { flow_id: flow.id, enabled: true });
      await off(org.id, "automations");
      expect((await call(path, { msg: "x" })).status).toBe(404);
      expect(await h.db.automation_runs.count()).toBe(0);
    });

    it("asks for a signature when told to", async () => {
      const { b } = await h.signedIn();
      const { flow, path } = await hook(b, { webhook_require_signature: true });
      const body = { msg: "signed-ok" };
      const sign = (secret: string) => createHmac("sha256", secret).update(JSON.stringify(body)).digest("hex");
      expect((await call(path, body)).status).toBe(401);
      expect((await call(path, body, { "x-signature-256": "sha256=deadbeef" })).status).toBe(401);
      expect((await call(path, body, { "x-signature-256": `sha256=${sign("other")}` })).status).toBe(401);
      expect(await h.db.automation_runs.count()).toBe(0);
      for (const name of ["x-signature-256", "x-hub-signature-256", "x-signature"]) expect((await call(path, body, { [name]: `sha256=${sign(flow.webhook_secret)}` })).status).toBe(200);
    });

    it("takes no more than it can bear in an hour", async () => {
      const { b } = await h.signedIn();
      const { flow, path } = await hook(b);
      const { redis } = h.app.get(Cache);
      expect((await call(path, { msg: "x" })).status).toBe(200);
      const [key] = await redis.keys(`*flow-hook:${flow.id}*`);
      await redis.set(key, "600");
      expect((await call(path, { msg: "x" })).status).toBe(429);
    });
  });

  describe("with the AI", () => {
    it("draws from a sentence, leaves out invented steps and saves nothing", async () => {
      const { b, org } = await h.signedIn();
      const calls = says({ graph: { nodes: [{ key: "trigger", type: "trigger" }, { key: "t", type: "action", tool: "ops.create_task", inputs: { task_title: "Call {{trigger.name}}" } }, { key: "x", type: "action", tool: "bank.transfer", inputs: {} }], edges: lines("trigger>t", "t>x") } });
      const { graph } = await done(b, "ai_build_flow", { prompt: "when a lead comes in make a task" });
      expect(graph.nodes.map((n: Row) => [n.key, n.position.x])).toEqual([["trigger", 40], ["t", 300]]);
      expect(graph.edges).toEqual([{ source: "trigger", target: "t" }]);
      expect(await h.db.automations.count()).toBe(0);
      const [system, user] = calls[0].body.messages;
      expect(system.content).toContain("- ops.create_task: Create a task. params: task_title*");
      expect(system.content).not.toContain("client.navigate");
      expect(user.content).toContain("when a lead comes in make a task");
      expect(await h.db.ai_usage.count({ where: { organization_id: org.id } })).toBeGreaterThan(0);
    });

    it("says when there is nothing in the answer", async () => {
      const { b } = await h.signedIn();
      await refused(b, "ai_build_flow", { prompt: " " }, "MISSING_PROMPT");
      says({ graph: { nodes: [{ key: "x", type: "action", tool: "bank.transfer" }], edges: [] } });
      await refused(b, "ai_build_flow", { prompt: "rob a bank" }, "EMPTY_GRAPH");
      says({ graph: { nodes: [task("a", "A"), task("b", "B")], edges: lines("a>b", "b>a") } });
      await refused(b, "ai_build_flow", { prompt: "x" }, "CYCLE_DETECTED");
      says("I would rather not.");
      await refused(b, "ai_build_flow", { prompt: "x" }, "AI_FAILED");
    });

    it("fills one step with the names that it has", async () => {
      const { b } = await h.signedIn();
      const calls = says({ inputs: { task_title: "Call {{nodes.lead.name}}", task_priority: "high", secret: "x", task_description: { a: 1 } } });
      expect(await done(b, "ai_configure_node", { tool: "ops.create_task", hint: "call the lead today", upstream_outputs: [{ token: "{{nodes.lead.name}}" }, "{{trigger.phone}}"] })).toEqual({ status: "ok", inputs: { task_title: "Call {{nodes.lead.name}}", task_priority: "high" } });
      expect(calls[0].body.messages[0].content).toContain("{{nodes.lead.name}}, {{trigger.phone}}");
      await refused(b, "ai_configure_node", { tool: "client.navigate", hint: "x" }, "TOOL_NOT_FOUND");
      await refused(b, "ai_configure_node", { tool: "ops.create_task", hint: "" }, "MISSING_HINT");
    });
  });
});
