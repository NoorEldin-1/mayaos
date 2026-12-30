import { decryptString, encryptString } from "../../common/crypto";
import { HIDDEN, STEP_SECRETS } from "../../shared/connectors";
import type { FlowGraph } from "../../shared/flows";
import { TOOLS } from "../../shared/tools";

type Bag = Record<string, unknown>;
const MARK = "sealed:";

/** A key that somebody gave to one step only, instead of the connection of the workspace. */
export function isSecret(tool: string, name: string): boolean {
  if (!STEP_SECRETS.includes(name) || !Object.hasOwn(TOOLS, tool)) return false;
  const { action = "" } = TOOLS[tool];
  return action.startsWith("Connectors:") || action === "Core:chat_webhook";
}

const change = (tool: string | undefined, inputs: Bag, to: (value: string, name: string) => string | null): Bag => {
  if (!tool) return inputs;
  return Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, typeof v === "string" && v !== "" && isSecret(tool, k) ? to(v, k) : v]).filter(([, v]) => v !== null));
};
/** What is taken from an earlier step is no secret of its own. */
const taken = (v: string): boolean => /^\{\{[^{}]*\}\}$/.test(v.trim());

/** Before a drawing is stored. A key that came back hidden stays the one it was. */
export function sealed(graph: FlowGraph, before: FlowGraph | null): FlowGraph {
  const old = new Map((before?.nodes ?? []).map((n) => [n.key, n]));
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      const was = old.get(n.key);
      const kept = (name: string): string | null => (was?.tool === n.tool && typeof was?.inputs?.[name] === "string" ? (was.inputs[name] as string) : null);
      return n.inputs ? { ...n, inputs: change(n.tool, n.inputs, (v, name) => (v === HIDDEN ? kept(name) : taken(v) ? v : MARK + encryptString(v))) } : n;
    }),
  };
}

export const hidden = (tool: string | undefined, inputs: Bag): Bag => change(tool, inputs, (v) => (taken(v) ? v : HIDDEN));
export const hiddenIn = (graph: FlowGraph | null): FlowGraph | null => graph && { ...graph, nodes: graph.nodes.map((n) => (n.inputs ? { ...n, inputs: hidden(n.tool, n.inputs) } : n)) };
export const opened = (tool: string, inputs: Bag): Bag => change(tool, inputs, (v) => (v.startsWith(MARK) ? decryptString(v.slice(MARK.length)) : v));
