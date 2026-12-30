import type { FlowCondition, FlowGraph, FlowNode } from "../../shared/flows";
import type { Step } from "../automations.service";
import type { Condition } from "../events";

const words = (v: unknown): string[] => String(v ?? "").split(/[,،]/).map((w) => w.trim()).filter(Boolean);

/** An automation that was written as a list, drawn as one line. It only shows it: the list keeps running until the drawing is saved. */
export function drawn(steps: Step[], config: { contains?: string | null; conditions?: Condition[] | null }): FlowGraph {
  const nodes: FlowNode[] = [{ key: "trigger", type: "trigger" }];
  let text: string | null = null;
  const field = (name: string) => (name === "ai_text" && text ? `{{nodes.${text}.ai_text}}` : `{{vars.${name}}}`);
  const put = (value: string) => value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name: string) => field(name));
  const check = ({ field: name, op, value }: Condition): FlowCondition => {
    const rule = (operator: "contains" | "eq" | "gt" | "lt" | "is_empty" | "is_not_empty", v: unknown = null): FlowCondition => ({ field: field(name), operator, value: v });
    const some: FlowCondition = { op: "or", rules: words(value).map((w) => rule("contains", w)) };
    switch (op) {
      case "contains":
        return some;
      case "not_contains":
        return { op: "not", rules: [some] };
      case "equals":
        return rule("eq", value);
      case "more":
      case "less":
        return { op: "and", rules: [rule("is_not_empty"), rule(op === "more" ? "gt" : "lt", value)] };
      case "filled":
        return rule("is_not_empty");
      case "empty":
        return rule("is_empty");
    }
  };
  const add = (node: Omit<FlowNode, "key">) => nodes.push({ ...node, key: `s${nodes.length}` });

  const first = [...(words(config.contains).length ? [check({ field: "text", op: "contains", value: config.contains })] : []), ...(config.conditions ?? []).map(check)];
  if (first.length) add({ type: "filter", config: { condition: { op: "and", rules: first } } });
  for (const s of steps) {
    if (s.type === "only_if") {
      add({ type: "filter", config: { condition: check(s.condition as Condition) } });
      continue;
    }
    const { type, ...inputs } = s;
    add({ type: "action", tool: `step.${type}`, inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, typeof v === "string" ? put(v) : v])) });
    if (type === "ai_text") text = nodes.at(-1)!.key;
  }
  return { nodes: nodes.map((n, i) => ({ ...n, position: { x: 40 + i * 260, y: 60 } })), edges: nodes.slice(1).map((n, i) => ({ source: nodes[i].key, target: n.key })) };
}
