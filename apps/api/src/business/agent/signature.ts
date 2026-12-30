import type { z } from "zod";
import { core } from "../tools/tools.service";

const NAMES: Record<string, string> = { number: "number", int: "number", boolean: "true|false", date: "date", record: "{…}" };
/** A long one is cut in the list of tools; the model asks for the rest. */
const SHOWN = 10;

function kind(schema: z.ZodType, depth: number): string {
  const def = core(schema);
  if (def.type === "enum") return Object.values(def.entries!).join("|");
  if (def.type === "literal") return (def.values ?? []).join("|");
  if (def.type === "array") return depth > 2 || !def.element ? "[…]" : `[${kind(def.element, depth + 1) || "text"}]`;
  if (def.type === "object") return depth > 2 ? "{…}" : `{${fields(def.shape ?? {}, {}, depth + 1).join(", ")}}`;
  return NAMES[def.type] ?? "";
}

function fields(shape: Record<string, z.ZodType>, { skip, needs }: { skip?: (name: string) => boolean; needs?: readonly string[] }, depth = 0): string[] {
  const all = Object.entries(shape).filter(([name]) => !skip?.(name)).map(([name, value]) => ({ name, needed: Boolean(needs?.includes(name)) || !value.safeParse(undefined).success, kind: kind(value, depth) }));
  return [...all.filter((f) => f.needed), ...all.filter((f) => !f.needed)].map((f) => `${f.name}${f.needed ? "*" : ""}${f.kind ? `:${f.kind}` : ""}`);
}

/** "task_title*, priority:low|high, items:[{name*, quantity:number}]". A star marks what is needed; plain text has no kind. */
export function signatureOf(input: z.ZodType, about: { skip?: (name: string) => boolean; needs?: readonly string[] }, whole = false): string {
  const list = fields(core(input).shape ?? {}, about);
  const needed = list.filter((f) => /^\w+\*/.test(f)).length;
  const most = Math.max(SHOWN, needed);
  return whole || list.length <= most ? list.join(", ") || "nothing" : `${list.slice(0, most).join(", ")}, …`;
}
