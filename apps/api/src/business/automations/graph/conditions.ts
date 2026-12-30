import { CHECK_TYPES, type FlowCondition, GROUP_OPS, type Operator, OPERATORS } from "../../../shared/flows";
import { type Bag, dig, fits, isBag, isBlank, isNumeric, lookUp, numberOf, said } from "./values";

export interface Verdict { passed: boolean; reason: string }
const yes = (reason: string): Verdict => ({ passed: true, reason });
const no = (reason: string): Verdict => ({ passed: false, reason });
const lower = (v: unknown): string => said(v).trim().toLowerCase();

/** The one judge of every "only if": rules, branches and filters. All of the list must hold. What it does not know does not pass. */
export function judge(conditions: unknown[] | null | undefined, event: Bag, context: Bag = {}): Verdict {
  for (const c of conditions ?? []) {
    const verdict = isBag(c) ? one(c, event, context) : no("malformed condition");
    if (!verdict.passed) return verdict;
  }
  return yes("all conditions met");
}

function one(c: Bag, event: Bag, context: Bag): Verdict {
  if (c.op !== undefined && c.op !== null) return group(c, event, context);
  if (c.operator !== undefined && c.operator !== null) {
    const operator = said(c.operator);
    if (!(OPERATORS as readonly string[]).includes(operator)) return no(`unknown operator [${operator}]`);
    return compare(operator as Operator, field(c.field, event, context), c.value) ? yes(`matched [${operator}]`) : no(`failed [${operator}]`);
  }
  const type = said(c.type ?? "always");
  const at = (key: string) => numberOf(dig(event, key));
  switch (type) {
    case "always":
      return yes("always");
    case "keyword": {
      // Every text contains nothing: an emptied keyword must not start on everything.
      if (!lower(c.value)) return no("empty keyword (fail-closed)");
      return said(dig(event, "content")).toLowerCase().includes(lower(c.value)) ? yes("keyword matched") : no(`keyword [${said(c.value)}] not found`);
    }
    case "amount_gte":
      return at("amount") >= numberOf(c.value) ? yes("amount >= threshold") : no("amount below threshold");
    case "amount_lte":
      return at("amount") <= numberOf(c.value) ? yes("amount <= threshold") : no("amount above threshold");
    case "days_overdue_gte":
      return Math.trunc(at("days_overdue")) >= Math.trunc(numberOf(c.value)) ? yes("days overdue >= threshold") : no("not overdue enough");
    default:
      return no(`unknown condition [${type}]`);
  }
}

function group(c: Bag, event: Bag, context: Bag): Verdict {
  const op = said(c.op);
  if (!(GROUP_OPS as readonly string[]).includes(op)) return no(`unknown group op [${op}]`);
  const rules = (Array.isArray(c.rules) ? c.rules : []).filter(isBag);
  if (!rules.length) return yes("empty group");
  if (op === "and") return judge(rules, event, context);
  if (op === "or") return rules.some((r) => one(r, event, context).passed) ? yes("OR: a rule matched") : no("OR: no rule matched");
  return judge(rules, event, context).passed ? no("NOT group matched") : yes("NOT group did not match");
}

/** "{{nodes.a.total}}" anywhere in the run, or "total" in what came in. */
function field(name: unknown, event: Bag, context: Bag): unknown {
  if (typeof name !== "string") return name ?? null;
  const token = /^\{\{\s*([\w.]+)\s*\}\}$/.exec(name.trim());
  if (token) return lookUp(context, token[1]);
  return name.trim() ? dig(event, name.trim()) : null;
}

function compare(op: Operator, left: unknown, value: unknown): boolean {
  const has = said(value) !== "";
  switch (op) {
    case "eq":
    case "neq": {
      const same = isNumeric(left) && isNumeric(value) ? numberOf(left) === numberOf(value) : lower(left) === lower(value);
      return op === "eq" ? same : !same;
    }
    case "gt":
      return numberOf(left) > numberOf(value);
    case "gte":
      return numberOf(left) >= numberOf(value);
    case "lt":
      return numberOf(left) < numberOf(value);
    case "lte":
      return numberOf(left) <= numberOf(value);
    case "contains":
      return has && lower(left).includes(lower(value));
    case "not_contains":
      return !has || !lower(left).includes(lower(value));
    case "starts_with":
      return has && lower(left).startsWith(lower(value));
    case "ends_with":
      return has && lower(left).endsWith(lower(value));
    case "regex":
      return fits(said(value), said(left));
    case "exists":
      return left !== null && left !== undefined;
    case "is_empty":
      return isBlank(left);
    case "is_not_empty":
      return !isBlank(left);
    case "in":
      return (Array.isArray(value) ? value.map(lower) : lower(value).split(",").map((v) => v.trim())).includes(lower(left));
  }
}

/** Only what the judge understands is kept; null when nothing of it is. */
export function cleanCondition(c: unknown, depth = 0): FlowCondition | null {
  if (!isBag(c) || depth > 10) return null;
  if (c.op !== undefined && c.op !== null) {
    if (!(GROUP_OPS as readonly unknown[]).includes(c.op)) return null;
    const rules = (Array.isArray(c.rules) ? c.rules : []).map((r) => cleanCondition(r, depth + 1)).filter((r) => r !== null);
    return { op: c.op as (typeof GROUP_OPS)[number], rules };
  }
  if (c.operator !== undefined && c.operator !== null) return (OPERATORS as readonly unknown[]).includes(c.operator) ? { field: said(c.field), operator: c.operator as Operator, value: c.value ?? null } : null;
  return (CHECK_TYPES as readonly unknown[]).includes(c.type) ? { type: c.type as (typeof CHECK_TYPES)[number], value: c.value ?? null } : null;
}
