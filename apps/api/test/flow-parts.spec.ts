import { judge } from "../src/business/automations/graph/conditions";
import { preview } from "../src/business/automations/graph/executor";
import { evaluate } from "../src/business/automations/graph/expression";
import { cleanSchedule, isDue } from "../src/business/automations/graph/schedule";
import { checkGraph, MAX_NODES } from "../src/business/automations/graph/shape";
import { resolve, resolveValue } from "../src/business/automations/graph/template";
import { shaped } from "../src/business/automations/runs.service";
import { FLOW_TEMPLATES, type FlowGraph, laidOut } from "../src/shared/flows";
import { STEP_TOOLS, TOOLS } from "../src/shared/tools";

describe("the judge of conditions", () => {
  const pass = (list: unknown[], event = {}, context = {}) => judge(list, event, context).passed;
  const field = (name: string, operator: string, value: unknown = null) => [{ field: name, operator, value }];

  it("knows the simple checks, and refuses what it does not know", () => {
    expect(pass([{ type: "always" }])).toBe(true);
    expect(pass([])).toBe(true);
    expect(pass([{ type: "keyword", value: "urgent" }], { content: "This is URGENT" })).toBe(true);
    expect(pass([{ type: "keyword", value: "zzz" }], { content: "hello" })).toBe(false);
    expect(pass([{ type: "keyword", value: "" }], { content: "anything" })).toBe(false);
    expect(pass([{ type: "amount_gte", value: 100 }], { amount: 250 })).toBe(true);
    expect(pass([{ type: "amount_lte", value: 100 }], { amount: 250 })).toBe(false);
    expect(pass([{ type: "days_overdue_gte", value: 3 }], { days_overdue: 2 })).toBe(false);
    for (const odd of [{ type: "made_up" }, { field: "x", operator: "bogus", value: 1 }, { op: "xor", rules: [{ type: "always" }] }, "always", null]) expect(pass([odd], { x: 1 })).toBe(false);
  });

  it.each<[string, string, unknown, boolean]>([
    ["amount", "gt", 1000, true], ["amount", "lt", 1000, false], ["amount", "gte", 1500, true], ["amount", "lte", 1499, false], ["amount", "eq", "1500.0", true], ["status", "eq", "active", true], ["status", "neq", "closed", true], ["tags", "contains", "rohs", true], ["tags", "contains", "", false],
    ["tags", "not_contains", "lead", true], ["status", "starts_with", "Act", true], ["status", "ends_with", "VE", true], ["status", "regex", "^Act", true], ["status", "regex", "/^act/i", true], ["status", "regex", "([", false], ["empty", "exists", null, true], ["nothing", "exists", null, false], ["gone", "exists", null, false],
    ["empty", "is_empty", null, true], ["status", "is_not_empty", null, true], ["status", "in", "x, active, y", true], ["status", "in", ["Closed"], false], ["constructor", "exists", null, false],
  ])("%s %s %p is %p", (name, operator, value, expected) => {
    expect(pass(field(name, operator, value), { amount: 1500, status: "Active", tags: "ce|rohs", empty: "", nothing: null })).toBe(expected);
  });

  it("does not wait for a pattern that never ends", () => {
    const from = Date.now();
    expect(pass(field("text", "regex", "^(a+)+$"), { text: `${"a".repeat(60)}!` })).toBe(false);
    expect(Date.now() - from).toBeLessThan(3000);
  });

  it("reads a mark from the whole run, and groups inside groups", () => {
    const context = { trigger: { amount: 5000 }, n1: { vip: true } };
    expect(pass(field("{{trigger.amount}}", "gt", 1000), {}, context)).toBe(true);
    expect(pass(field("{{nodes.n1.vip}}", "eq", "true"), {}, context)).toBe(true);
    const group = [{ op: "or", rules: [{ op: "and", rules: [...field("status", "eq", "active"), ...field("amount", "gt", 1000)] }, ...field("vip", "eq", "true")] }];
    expect(pass(group, { status: "active", amount: 1500, vip: false })).toBe(true);
    expect(pass(group, { status: "closed", amount: 10, vip: false })).toBe(false);
    expect(pass([{ op: "not", rules: field("status", "eq", "closed") }], { status: "active" })).toBe(true);
    expect(pass([{ op: "and", rules: [] }])).toBe(true);
  });
});

describe("the words between the marks", () => {
  const context = { trigger: { first: "Ada", last: "Lovelace", amount: 1200, tags: ["ce", "rohs"], rows: [{ id: 7 }, { id: 8 }] }, n1: { name: "acme corp", count: 3 } };
  const say = (words: string, zone?: string) => evaluate(words, context, zone);

  it.each<[string, unknown]>([
    ["concat(trigger.first, ' ', trigger.last)", "Ada Lovelace"], ["upper(n1.name)", "ACME CORP"], ["lower(replace(n1.name, ' corp', ''))", "acme"], ["contains(n1.name, 'ACME')", true], ["length(n1.name)", 9], ["trim('  x ')", "x"], ["substring('abcdef', 1, 3)", "bcd"], ["split('a-b', '-')", ["a", "b"]],
    ["add(n1.count, 1)", 4], ["sub(10, n1.count)", 7], ["mul(n1.count, 2)", 6], ["div(9, n1.count)", 3], ["div(1, 0)", null], ["round(2.345, 2)", 2.35], ["floor(2.9)", 2], ["ceil(2.1)", 3], ["abs(-4)", 4], ["min(3, 1, 2)", 1], ["max(3, 1, 2)", 3],
    ["if(contains(n1.name, 'acme'), 'yes', 'no')", "yes"], ["if(eq(n1.count, 99), 'yes', 'no')", "no"], ["default(missing.here, 'fallback')", "fallback"], ["coalesce(missing.x, trigger.first)", "Ada"], ["not(false)", true],
    ["first(trigger.tags)", "ce"], ["last(trigger.tags)", "rohs"], ["join(trigger.tags, ', ')", "ce, rohs"], ["count(trigger.tags)", 2], ["upper(trigger.tags.0)", "CE"], ["add(trigger.rows.1.id, 1.5)", 9.5], ["get(trigger, 'rows.1.id')", 8], ["keys(n1)", ["name", "count"]], ["unique(split('a,b,a', ','))", ["a", "b"]],
    ["formatDate('2026-01-15 10:00', 'Y-m-d')", "2026-01-15"], ["formatDate('2026-01-15 10:05', 'l j F Y, H:i')", "Thursday 15 January 2026, 10:05"], ["diffDays('2026-01-01', '2026-01-04')", 3], ["formatDate(addDays('2026-01-30', 3), 'd/m')", "02/02"],
  ])("%s", (words, expected) => expect(say(words)).toEqual(expected));

  it("shows an hour of the workspace, also over the day the clocks change", () => {
    expect(say("formatDate('2026-01-15T22:30:00Z', 'Y-m-d H:i')", "Africa/Cairo")).toBe("2026-01-16 00:30");
    expect(say("formatDate(addDays('2026-04-23 09:00', 1), 'H:i')", "Africa/Cairo")).toBe("09:00");
  });

  it.each([
    "bogusFunction(1)", "upper(", "1 2 3", "constructor", "constructor.constructor('return process')()", "trigger.constructor.name", "trigger.__proto__", "__proto__.polluted", "toString()", "process.env.SESSION_SECRET", "trigger['first']", "`${1}`", "a=>a", "upper(upper('x')", "formatDate('never', 'Y')", "x".repeat(3000), `${"upper(".repeat(40)}'x'${")".repeat(40)}`,
  ])("finds nothing in %s", (words) => expect(say(words)).toBeNull());

  it("cannot be made to fill the memory", () => {
    expect(say(`replace(replace(replace('${"a".repeat(200)}', 'a', '${"a".repeat(200)}'), 'a', '${"a".repeat(200)}'), 'a', 'aaaaaaaaaa')`)).toBeNull();
  });

  it("puts values in their places", () => {
    expect(resolveValue("{{trigger.amount}}", context)).toBe(1200);
    expect(resolveValue("{{ concat(trigger.first, ' ', trigger.last) }}", context)).toBe("Ada Lovelace");
    expect(resolveValue("Hello {{ upper(trigger.first) }}", context)).toBe("Hello ADA");
    expect(resolveValue("x{{ nope() }}", context)).toBe("x");
    expect(resolveValue("{{nodes.n1.name}}/{{steps.n1.count}}", context)).toBe("acme corp/3");
    expect(resolve({ a: { b: ["{{trigger.tags}}", 5] }, c: "tags: {{trigger.tags}}" }, context)).toEqual({ a: { b: [["ce", "rohs"], 5] }, c: "tags: " });
    // What a customer wrote is never read as a formula.
    expect(resolveValue("{{trigger.said}}", { trigger: { said: "{{trigger.key}}", key: "hidden" } })).toBe("{{trigger.key}}");
  });
});

describe("the clock of a schedule", () => {
  const at = (utc: string) => new Date(`${utc.replace(" ", "T")}:00Z`);
  const due = (config: object, last: string | null, now: string) => isDue({ time: "09:00", timezone: "UTC", ...config }, last === null ? null : at(last), at(now));

  it("is due once a day, after its hour", () => {
    const daily = { frequency: "daily" };
    expect(due(daily, null, "2026-01-05 08:00")).toBe(false);
    expect(due(daily, null, "2026-01-05 09:05")).toBe(true);
    expect(due(daily, "2026-01-05 09:05", "2026-01-05 12:00")).toBe(false);
    expect(due(daily, "2026-01-04 09:05", "2026-01-05 09:05")).toBe(true);
    // Tried by hand early in the morning.
    expect(due(daily, "2026-01-05 07:00", "2026-01-05 09:05")).toBe(true);
  });

  it("is due on its day of the week and of the month, and on the last day of a short one", () => {
    expect(due({ frequency: "weekly", day_of_week: 1 }, null, "2026-01-05 09:05")).toBe(true);
    expect(due({ frequency: "weekly", day_of_week: 1 }, null, "2026-01-06 09:05")).toBe(false);
    expect(due({ frequency: "monthly", day_of_month: 15 }, null, "2026-03-15 09:05")).toBe(true);
    expect(due({ frequency: "monthly", day_of_month: 15 }, null, "2026-03-14 09:05")).toBe(false);
    expect(due({ frequency: "monthly", day_of_month: 31 }, null, "2026-02-28 09:05")).toBe(true);
  });

  it("is due every hour, and by the clock of the workspace", () => {
    expect(due({ frequency: "hourly" }, null, "2026-01-05 10:00")).toBe(true);
    expect(due({ frequency: "hourly" }, "2026-01-05 09:40", "2026-01-05 10:00")).toBe(false);
    expect(due({ frequency: "hourly" }, "2026-01-05 09:00", "2026-01-05 10:00")).toBe(true);
    expect(due({ frequency: "daily", timezone: "Africa/Cairo" }, null, "2026-01-05 07:05")).toBe(true);
    expect(due({ frequency: "daily", timezone: "Africa/Cairo" }, null, "2026-01-05 06:00")).toBe(false);
  });

  it("keeps only what makes sense", () => {
    expect(cleanSchedule({ frequency: "yearly", time: "99:99", day_of_week: 12, day_of_month: 0, timezone: "Mars/Base" }, "Africa/Cairo")).toEqual({ frequency: "daily", time: "23:59", day_of_week: 6, day_of_month: 1, timezone: "Africa/Cairo" });
    expect(cleanSchedule(null, "UTC")).toEqual({ frequency: "daily", time: "09:00", day_of_week: 1, day_of_month: 1, timezone: "UTC" });
  });
});

describe("the shape of a drawing", () => {
  const known = (id: string) => ["a.x", "a.y"].includes(id);
  const good = (given: unknown): FlowGraph => {
    const checked = checkGraph(given, known);
    if ("reason_code" in checked) throw new Error(checked.reason_code);
    return checked.graph;
  };
  const trigger = { key: "trigger", type: "trigger" };

  it("puts a node to the right of what comes before it, and those beside each other in rows", () => {
    const keys = ["trigger", "a", "b", "c"];
    const graph = laidOut({ nodes: keys.map((key) => ({ key, type: key === "trigger" ? "trigger" : "action", tool: "a.x" }) as const), edges: [["trigger", "a"], ["trigger", "b"], ["a", "c"], ["b", "c"]].map(([source, target]) => ({ source, target })) });
    const [t, a, b, c] = keys.map((k) => graph.nodes.find((n) => n.key === k)!.position!);
    expect(t.x).toBeLessThan(a.x);
    expect(a.x).toBeLessThan(c.x);
    expect(a.x).toBe(b.x);
    expect(a.y).not.toBe(b.y);
  });

  it("refuses a circle, too many steps and what is no drawing", () => {
    const pair = [{ key: "a", type: "action", tool: "a.x" }, { key: "b", type: "action", tool: "a.x" }];
    expect(checkGraph({ nodes: [trigger, ...pair], edges: [{ source: "trigger", target: "a" }, { source: "a", target: "b" }, { source: "b", target: "a" }] }, known)).toEqual({ reason_code: "CYCLE_DETECTED" });
    expect(checkGraph({ nodes: Array.from({ length: MAX_NODES + 1 }, (_, i) => ({ key: `n${i}`, type: "action", tool: "a.x" })), edges: [] }, known)).toEqual({ reason_code: "GRAPH_TOO_LARGE" });
    expect(checkGraph({ nodes: [{ ...trigger, config: { note: "x".repeat(300_000) } }], edges: [] }, known)).toEqual({ reason_code: "GRAPH_TOO_LARGE" });
    for (const odd of ["x", null, [], 5]) expect(checkGraph(odd, known)).toEqual({ reason_code: "INVALID_GRAPH" });
  });

  it("leaves out unknown steps and lines to nowhere, and gives names that cannot be mistaken", () => {
    const graph = good({
      nodes: [trigger, { key: "trigger", type: "trigger" }, { key: "x", type: "action", tool: "hack.it" }, { key: "item", type: "action", tool: "a.x" }, { key: "same", type: "action", tool: "a.x" }, { key: "same", type: "action", tool: "a.y" }, { key: "__proto__", type: "transform" }, "junk"],
      edges: [{ source: "trigger", target: "x" }, { source: "trigger", target: "item" }, { source: "item", target: "nowhere" }, { source: "item", target: "item" }],
    });
    expect(graph.nodes.map((n) => n.key)).toEqual(["trigger", "item_2", "same", "same_2", "__proto___2"]);
    expect(graph.edges).toEqual([{ source: "trigger", target: "item_2" }]);
  });

  it("keeps the ends of a line, and only conditions it understands", () => {
    const { edges } = good({ nodes: [trigger, { key: "a", type: "action", tool: "a.x" }], edges: [{ source: "trigger", target: "a", sourceHandle: "b1", targetHandle: "in:title", condition: { op: "and", rules: [{ field: "x", operator: "eq", value: 1 }, { operator: "nope" }] } }, { source: "trigger", target: "a", condition: { type: "made_up" } }] });
    expect(edges).toEqual([{ source: "trigger", target: "a", sourceHandle: "b1", targetHandle: "in:title", condition: { op: "and", rules: [{ field: "x", operator: "eq", value: 1 }] } }, { source: "trigger", target: "a" }]);
  });

  it("has ready drawings that pass the same check, with steps that have a name", () => {
    const every = { ...TOOLS, ...STEP_TOOLS };
    for (const t of FLOW_TEMPLATES) {
      const checked = checkGraph(t.graph, (id) => Object.hasOwn(every, id));
      expect([t.key, "graph" in checked && checked.graph.nodes.length, "graph" in checked && checked.graph.edges.length]).toEqual([t.key, t.graph.nodes.length, t.graph.edges.length]);
    }
  });
});

describe("what goes into a step and what is kept of it", () => {
  it("gives a box the shape the action asks for, and leaves out an empty one", () => {
    const field = (name: string, type: "text" | "number" | "flag" | "list" | "object", options?: string[]) => ({ name, type, needed: false, ...(options ? { options } : {}) });
    const fields = [field("n", "number"), field("f", "flag"), field("l", "list"), field("o", "object"), field("t", "text"), field("p", "text", ["low", "high"])];
    expect(shaped(fields, { n: " 12.5 ", f: "Yes", l: "a, b، c", o: '{"x":1}', t: 5, p: "HIGH", other: "x", empty: " " })).toEqual({ n: 12.5, f: true, l: ["a", "b", "c"], o: { x: 1 }, t: "5", p: "high", other: "x" });
    expect(shaped(fields, { l: '[{"a":1}]', f: false, n: "many" })).toEqual({ l: [{ a: 1 }], f: false, n: "many" });
  });

  it("never keeps a password, nor a whole page", () => {
    const seen = preview({ api_key: "sk-1", headers: { Authorization: "Bearer x" }, body: "y".repeat(5000), deep: { a: { b: { c: { d: 1 } } } }, ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, i])) });
    expect(seen).toMatchObject({ api_key: "••••••", headers: { Authorization: "••••••" }, "…": "truncated" });
    expect(String(seen.body)).toHaveLength(601);
    expect(JSON.stringify(seen)).not.toContain('"d":1');
  });
});
