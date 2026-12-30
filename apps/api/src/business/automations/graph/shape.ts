import { type FlowEdge, type FlowGraph, type FlowNode, inOrder, NODE_TYPES, type NodeType } from "../../../shared/flows";
import { cleanCondition } from "./conditions";
import { bag, isBag, numberOf, said } from "./values";

export const MAX_NODES = 50;
export const MAX_EDGES = 100;
const MAX_SIZE = 200_000;

export type Snapshot = { key: string; tool: string; inputs: Record<string, unknown> }[];
export type Checked = { reason_code: "INVALID_GRAPH" | "GRAPH_TOO_LARGE" | "CYCLE_DETECTED" } | { graph: FlowGraph; steps: Snapshot };
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : isBag(v) ? Object.values(v) : []);

/** The same check for a drawing made by hand and one made by the AI. What cannot run is left out; a circle or too much of it is refused. */
export function checkGraph(given: unknown, isTool: (id: string) => boolean): Checked {
  if (!isBag(given)) return { reason_code: "INVALID_GRAPH" };
  const [rawNodes, rawEdges] = [list(given.nodes), list(given.edges)];
  if (rawNodes.length > MAX_NODES || rawEdges.length > MAX_EDGES || JSON.stringify(given).length > MAX_SIZE) return { reason_code: "GRAPH_TOO_LARGE" };

  const nodes: FlowNode[] = [];
  const used = new Set<string>();
  const renamed = new Map<string, string>();
  for (const [i, n] of rawNodes.entries()) {
    if (!isBag(n)) continue;
    const type: NodeType = (NODE_TYPES as readonly unknown[]).includes(n.type) ? (n.type as NodeType) : "action";
    if (type === "trigger" && nodes.some((x) => x.type === "trigger")) continue;
    if (type === "action" && !isTool(said(n.tool))) continue;
    const base = said(n.key).replace(/\W/g, "") || `n${i + 1}`;
    let key = base;
    // These names already mean something in {{…}}.
    for (let c = 2; used.has(key) || RESERVED.has(key) || key in {}; c++) key = `${base}_${c}`;
    if (type === "trigger" && base === "trigger" && !used.has("trigger")) key = "trigger";
    used.add(key);
    if (said(n.key)) renamed.set(said(n.key), key);
    const node: FlowNode = { key, type };
    if (type === "action") node.tool = said(n.tool);
    if (isBag(n.inputs)) node.inputs = n.inputs;
    if (isBag(n.config)) node.config = type === "filter" && n.config.condition ? { ...n.config, condition: cleanCondition(n.config.condition) } : n.config;
    if (isBag(n.position)) node.position = { x: numberOf(n.position.x), y: numberOf(n.position.y) };
    nodes.push(node);
  }

  const edges: FlowEdge[] = [];
  for (const e of rawEdges) {
    if (!isBag(e)) continue;
    const at = (v: unknown) => renamed.get(said(v)) ?? said(v);
    const [source, target] = [at(e.source), at(e.target)];
    if (!used.has(source) || !used.has(target) || source === target) continue;
    const edge: FlowEdge = { source, target };
    if (e.sourceHandle !== undefined && e.sourceHandle !== null) edge.sourceHandle = said(e.sourceHandle);
    if (e.targetHandle !== undefined && e.targetHandle !== null) edge.targetHandle = said(e.targetHandle);
    const condition = cleanCondition(e.condition);
    if (condition) edge.condition = condition;
    edges.push(edge);
  }
  const graph = { nodes, edges };
  return inOrder(graph).length < nodes.length ? { reason_code: "CYCLE_DETECTED" } : { graph, steps: snapshot(graph) };
}
const RESERVED = new Set(["trigger", "item", "index", "vars", "nodes", "steps"]);

/** The actions of a drawing, in the order they run. */
export function snapshot(graph: FlowGraph): Snapshot {
  const nodes = new Map(graph.nodes.map((n) => [n.key, n]));
  return inOrder(graph).map((k) => nodes.get(k)!).filter((n) => n.type === "action").map((n) => ({ key: n.key, tool: n.tool ?? "", inputs: bag(n.inputs) }));
}

/** A plain list of steps, drawn as one line. */
export function fromSteps(steps: { key?: string; tool: string; inputs?: Record<string, unknown> }[]): FlowGraph {
  const nodes: FlowNode[] = [{ key: "trigger", type: "trigger", position: { x: 0, y: 0 } }];
  const edges: FlowEdge[] = [];
  for (const [i, s] of steps.entries()) {
    const key = s.key || `s${i + 1}`;
    edges.push({ source: nodes.at(-1)!.key, target: key });
    nodes.push({ key, type: "action", tool: s.tool, inputs: s.inputs ?? {}, position: { x: (i + 1) * 220, y: 0 } });
  }
  return { nodes, edges };
}
