import { type FlowGraph, type FlowNode, LOOP_MAX, type NodeResult } from "../../../shared/flows";
import { judge } from "./conditions";
import { resolve, resolveValue } from "./template";
import { bag, type Bag, dig, isBag, numberOf, said } from "./values";

/** What came of one action. */
export interface Done {
  status: "executed" | "read" | "simulated" | "failed" | "refused" | "waiting";
  data?: Bag;
  summary?: string | null;
  reason?: string | null;
  detail?: string | null;
  /** When a wait is over, in milliseconds. */
  until?: number;
}
export interface Hands {
  timezone: string;
  /** Does the action. It answers with a failure and never throws one, except to stop the whole run. */
  perform(node: FlowNode, inputs: Bag, context: Bag): Promise<Done>;
}

/** Everything a run knows between two nodes. It is plain data, so it can be kept while the run waits. */
export type State = {
  context: Bag;
  results: Record<string, NodeResult>;
  /** Lines into a node that are not decided yet. */
  open: Record<string, number>;
  /** Lines into a node that brought something. */
  active: Record<string, number>;
  /** Whose output a node takes as what came in. */
  parent: Record<string, string>;
  queue: string[];
  waiting: Record<string, number>;
  /** The node that was at work when this was kept. */
  doing: string | null;
  success: number;
  failures: number;
  simulated: number;
  error: string | null;
};
export type Outcome = "success" | "partial" | "failed" | "simulated" | "waiting";

type Line = { target: string; condition: unknown; branch: string | null };
type Plan = { nodes: Map<string, FlowNode>; lines: Map<string, Line[]>; hasParents: Set<string>; bodies: Map<string, string[]>; open: Record<string, number> };

/**
 * The steps that follow a loop in one line are its body: the loop runs them itself, once for each item.
 * The run then goes on from the loop to what closes it.
 */
function plan(graph: FlowGraph): Plan {
  const nodes = new Map(graph.nodes.map((n) => [n.key, n]));
  const edges = graph.edges.filter((e) => nodes.has(e.source) && nodes.has(e.target));
  const into = (key: string) => edges.filter((e) => e.target === key).length;
  const after = (key: string) => edges.filter((e) => e.source === key).map((e) => e.target);
  const bodies = new Map<string, string[]>();
  const closes = new Map<string, string[]>();
  const owned = new Set<string>();
  for (const { key } of graph.nodes.filter((n) => n.type === "iterator")) {
    const body: string[] = [];
    let at = after(key);
    while (at.length === 1 && ["action", "transform"].includes(nodes.get(at[0])!.type) && nodes.get(at[0])!.tool !== WAIT && into(at[0]) === 1) {
      body.push(at[0]);
      owned.add(at[0]);
      at = after(at[0]);
    }
    bodies.set(key, body);
    closes.set(key, at);
  }
  const lines = new Map<string, Line[]>();
  const open: Record<string, number> = Object.fromEntries(graph.nodes.filter((n) => !owned.has(n.key)).map((n) => [n.key, 0]));
  const add = (source: string, line: Line) => {
    lines.set(source, [...(lines.get(source) ?? []), line]);
    open[line.target]++;
  };
  for (const e of edges) {
    // Several ways out of a loop without a body are kept as they are drawn.
    const looped = bodies.get(e.source)?.length;
    if (!owned.has(e.source) && !owned.has(e.target) && !looped) add(e.source, { target: e.target, condition: e.condition ?? null, branch: e.sourceHandle ?? null });
  }
  for (const [loop, close] of closes) if (bodies.get(loop)!.length) for (const target of close) if (!owned.has(target)) add(loop, { target, condition: null, branch: null });
  return { nodes, lines, hasParents: new Set([...lines.values()].flat().map((l) => l.target)), bodies, open };
}
export const WAIT = "step.wait";

export function begin(graph: FlowGraph, trigger: Bag): State {
  return {
    context: { trigger, vars: { ...trigger } }, results: {}, open: plan(graph).open, active: {}, parent: {}, queue: graph.nodes.filter((n) => n.type === "trigger").map((n) => n.key), waiting: {}, doing: null, success: 0, failures: 0, simulated: 0, error: null,
  };
}

/** Runs every node that can run, and changes `state` as it goes. A node starts when all the lines into it are decided; one that failed stops only what comes after it. */
export async function carryOn(graph: FlowGraph, state: State, hands: Hands): Promise<Outcome> {
  const p = plan(graph);
  const { context, results } = state;
  const put = (values: Bag) => resolve(values, context, hands.timezone);
  const incoming = (key: string): Bag => bag(context[state.parent[key] ?? ""]);

  const leave = (key: string, taken: boolean) => {
    const event = bag(context[key]);
    for (const line of p.lines.get(key) ?? []) {
      if (taken && (line.condition === null || judge([line.condition], event, context).passed)) {
        state.active[line.target] = (state.active[line.target] ?? 0) + 1;
        state.parent[line.target] ??= key;
        if (results[key].branches_taken && line.branch !== null) results[key].branches_taken.push(line.branch);
      }
      if (--state.open[line.target] === 0) state.queue.push(line.target);
    }
  };
  const count = (key: string, done: Done): boolean => {
    const bad = done.status === "failed" || done.status === "refused";
    if (bad) {
      state.failures++;
      state.error ??= `${key}: ${done.detail ?? done.reason ?? done.status}`;
    } else if (done.status === "simulated") state.simulated++;
    else state.success++;
    return !bad;
  };
  const report = (node: FlowNode, done: Done, inputs: Bag): NodeResult => ({ tool: node.tool, status: done.status, summary: done.summary ?? null, reason: done.reason ?? null, detail: done.detail ?? null, input: preview(inputs), output: preview(done.data ?? {}) });

  // Whatever was cut off is not done a second time: the message may have gone out.
  if (state.doing) {
    const key = state.doing;
    const node = p.nodes.get(key);
    state.doing = null;
    state.queue = state.queue.filter((k) => k !== key);
    if (node) {
      const done: Done = { status: "failed", reason: "interrupted", detail: "This step was cut off. It was not done again, so that nothing is sent twice." };
      count(key, done);
      context[key] = {};
      results[key] = report(node, done, {});
      leave(key, false);
    }
  }
  for (const [key, until] of Object.entries(state.waiting)) {
    if (until > Date.now() + 1000) continue;
    delete state.waiting[key];
    results[key].status = "executed";
    state.success++;
    leave(key, true);
  }

  while (state.queue.length) {
    const key = state.queue.shift()!;
    const node = p.nodes.get(key)!;
    const { type } = node;
    const config = bag(node.config);
    let taken = true;
    if (p.hasParents.has(key) && !state.active[key]) {
      results[key] = { type, status: "skipped" };
      leave(key, false);
      continue;
    }
    if (type === "trigger") {
      context[key] = bag(context.trigger);
      results[key] = { type, status: "executed", output: preview(context[key]) };
    } else if (type === "router") {
      context[key] = incoming(key);
      results[key] = { type, status: "executed", branches_taken: [], output: preview(context[key]) };
    } else if (type === "filter") {
      context[key] = incoming(key);
      const verdict = judge(config.condition ? [config.condition] : [], incoming(key), context);
      taken = verdict.passed;
      results[key] = { type, status: taken ? "passed" : "filtered", reason: verdict.reason, output: preview(context[key]) };
    } else if (type === "transform") {
      context[key] = put(bag(node.inputs));
      results[key] = { type, status: "executed", output: preview(context[key]) };
    } else if (type === "iterator") {
      const source = resolveValue(config.source ?? bag(node.inputs).source ?? null, context, hands.timezone);
      const most = Math.min(LOOP_MAX, Math.max(1, Math.trunc(numberOf(config.max)) || LOOP_MAX));
      const items = (Array.isArray(source) ? source : isBag(source) ? Object.values(source) : []).slice(0, most);
      const made: Bag[] = [];
      state.doing = key;
      for (const [index, item] of items.entries()) {
        const inner: Bag = { ...context, item, index };
        let last: Bag = {};
        for (const step of p.bodies.get(key) ?? []) {
          const body = p.nodes.get(step)!;
          const inputs = resolve(bag(body.inputs), inner, hands.timezone);
          if (body.type === "transform") {
            last = inputs;
            results[step] = { type: "transform", status: "executed", output: preview(last), iterations: items.length };
            state.success++;
          } else {
            const done = await hands.perform(body, inputs, inner);
            last = bag(done.data);
            // The last item is the one shown, unless an earlier one went wrong.
            const failedBefore = ["failed", "refused"].includes(results[step]?.status ?? "");
            if (!count(`${step} (${index + 1})`, done) || !failedBefore) results[step] = { ...report(body, done, inputs), iterations: items.length };
          }
          inner[step] = last;
        }
        made.push(last);
      }
      state.doing = null;
      context[key] = { count: items.length, items, results: made };
      results[key] = { type, status: "executed", output: preview({ count: items.length }) };
    } else if (type === "aggregator") {
      const rows = incoming(key).results;
      const all = Array.isArray(rows) ? rows : [];
      const name = said(config.field);
      context[key] = { value: gather(said(config.mode) || "array", name ? all.map((r) => dig(r, name)) : all, all, config), count: all.length };
      results[key] = { type, status: "executed", output: preview(context[key]) };
    } else {
      const inputs = put(bag(node.inputs));
      state.doing = key;
      const done = await hands.perform(node, inputs, context);
      state.doing = null;
      context[key] = bag(done.data);
      results[key] = report(node, done, inputs);
      if (done.status === "waiting") {
        state.waiting[key] = done.until ?? Date.now();
        continue;
      }
      taken = count(key, done);
    }
    leave(key, taken);
  }
  if (Object.keys(state.waiting).length) return "waiting";
  if (state.failures) return state.success + state.simulated ? "partial" : "failed";
  return state.simulated ? "simulated" : "success";
}

/** Makes one value of what the loop brought. */
function gather(mode: string, picked: unknown[], rows: unknown[], config: Bag): unknown {
  switch (mode) {
    case "join":
      return picked.map(said).join(config.separator === undefined || config.separator === null ? ", " : said(config.separator));
    case "csv":
      return csv(picked);
    case "merge":
      return Object.fromEntries(rows.filter(isBag).flatMap((r) => Object.entries(r)));
    case "count":
      return picked.length;
    case "sum":
      return picked.reduce<number>((sum, v) => sum + numberOf(v), 0);
    case "group_by": {
      const groups = new Map<string, unknown[]>();
      for (const r of rows) {
        const name = said(dig(r, said(config.key)));
        groups.set(name, [...(groups.get(name) ?? []), r]);
      }
      return Object.fromEntries(groups);
    }
    default:
      return picked;
  }
}

function csv(rows: unknown[]): string {
  const line = (cells: string[]) => cells.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",");
  const [first] = rows;
  if (!isBag(first)) return rows.map((r) => line([said(r)])).join("\n");
  const names = Object.keys(first);
  return [line(names), ...rows.map((r) => line(names.map((name) => said(dig(r, name)))))].join("\n");
}

const SECRET = /authorization|token|secret|password|passwd|api[_-]?key|access[_-]?key|webhook[_-]?url|bearer/i;
const MOST_KEYS = 40;
const MOST_LETTERS = 600;
const DEEPEST = 3;

/** A small copy for the screen: never a password, and never a whole page of somebody else's website. */
export function preview(value: unknown, depth = 0): Bag {
  const entries = value && typeof value === "object" ? Object.entries(value) : [];
  const out = entries.slice(0, MOST_KEYS).map(([k, v]): [string, unknown] => [k, SECRET.test(k) && v !== null && typeof v !== "object" ? "••••••" : small(v, depth)]);
  if (entries.length > MOST_KEYS) out.push(["…", "truncated"]);
  return Object.fromEntries(out);
}
function small(v: unknown, depth: number): unknown {
  if (typeof v === "string") return v.length > MOST_LETTERS ? `${v.slice(0, MOST_LETTERS)}…` : v;
  if (v === null || v === undefined || typeof v !== "object") return v ?? null;
  return depth >= DEEPEST ? "[…]" : preview(v, depth + 1);
}
