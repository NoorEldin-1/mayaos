import { Injectable, Logger } from "@nestjs/common";
import { type automation_rules, Prisma } from "@prisma/client";
import { AiQuotaError } from "../../ai/failures";
import { Db } from "../../common/db";
import { eachOf } from "../../common/each";
import { cut } from "../../common/http";
import { ChannelSender } from "../../messaging/sender.service";
import { type ActionContext, ActionRegistry, refuse } from "../actions/registry";
import { AutomationsService } from "../automations.service";
import { type EventData, Events, flowScope } from "../events";
import { DAY, isoDay, todayAt } from "../support";
import { cleanCondition, judge } from "./graph/conditions";
import { bag, type Bag, isBag, numberOf, said } from "./graph/values";

export const RULE_TRIGGERS = ["scheduled", "invoice_overdue", "negative_review", "message_received", "manual"] as const;
export const RULE_ACTIONS = ["send_reply", "send_reminder", "notify", "create_task", "route_to_support"] as const;
const OUTCOMES = ["dispatched", "skipped", "failed", "simulated"];
const EVERY: Record<string, number> = { hourly: 60, daily: 1440, weekly: 10_080 };
const RUN_LOG = 25;

export interface RuleInput {
  name?: string | null;
  description?: string | null;
  trigger_type?: string | null;
  trigger_config?: unknown;
  conditions?: unknown;
  action_type?: string | null;
  action_config?: unknown;
  enabled?: boolean | null;
  is_test_mode?: boolean | null;
}
export type RuleEvent = { content?: string | null; contact_name?: string | null; recipient?: string | null; channel?: string | null; amount?: number | null; days_overdue?: number | null; conversation_id?: string | null };
/** An action that cannot be done as it is set up. */
class Unable extends Error {}

const json = (v: unknown) => (isBag(v) ? (v as Prisma.InputJsonObject) : Prisma.DbNull);
const isOne = (list: readonly string[], v: unknown): v is string => typeof v === "string" && list.includes(v);

/** The simple rules: one thing that happens, what must be true, and one answer to it. */
@Injectable()
export class AutomationRules {
  constructor(private readonly db: Db, private readonly sender: ChannelSender, private readonly events: Events, private readonly registry: ActionRegistry, private readonly steps: AutomationsService) {}

  async list(org: string) {
    const rules = (await this.db.automation_rules.findMany({ where: { organization_id: org }, orderBy: [{ created_at: "desc" }, { id: "desc" }] })).map(shown);
    return { status: "ok", rules, count: rules.length };
  }

  async get(org: string, id: string | null | undefined) {
    return { status: "ok", rule: shown(await this.one(org, id)) };
  }

  async create(ctx: ActionContext, input: RuleInput) {
    const name = input.name?.trim();
    if (!name) throw refuse("MISSING_NAME", "Give the rule a name.");
    const { trigger_type, action_type } = this.kinds({ trigger_type: input.trigger_type ?? "", action_type: input.action_type ?? "" });
    const rule = await this.db.automation_rules.create({
      data: {
        organization_id: ctx.organizationId, name: cut(name, 200), description: input.description ? cut(input.description, 500) : null, trigger_type: trigger_type!, trigger_config: json(input.trigger_config), conditions: conditionsOf(input.conditions), action_type: action_type!, action_config: json(input.action_config),
        enabled: input.enabled === true, is_test_mode: input.is_test_mode !== false, created_by: ctx.me?.user.id,
      },
    });
    return { status: "ok", automation_id: rule.id };
  }

  async update(ctx: ActionContext, id: string | null | undefined, input: RuleInput) {
    const rule = await this.one(ctx.organizationId, id);
    await this.db.automation_rules.update({
      where: { id: rule.id },
      data: {
        ...(input.name?.trim() ? { name: cut(input.name.trim(), 200) } : {}), ...(input.description !== undefined ? { description: input.description === null ? null : cut(input.description, 500) } : {}), ...this.kinds(input), ...(input.trigger_config !== undefined ? { trigger_config: json(input.trigger_config) } : {}),
        ...(input.conditions !== undefined ? { conditions: conditionsOf(input.conditions) } : {}), ...(input.action_config !== undefined ? { action_config: json(input.action_config) } : {}), ...(typeof input.is_test_mode === "boolean" ? { is_test_mode: input.is_test_mode } : {}),
      },
    });
    return { status: "ok", automation_id: rule.id };
  }

  async toggle(ctx: ActionContext, id: string | null | undefined, enabled?: boolean | null) {
    const rule = await this.one(ctx.organizationId, id);
    const now = enabled ?? !rule.enabled;
    await this.db.automation_rules.update({ where: { id: rule.id }, data: { enabled: now } });
    return { status: "ok", automation_id: rule.id, enabled: now };
  }

  async remove(ctx: ActionContext, id: string | null | undefined) {
    const rule = await this.one(ctx.organizationId, id);
    await this.db.$transaction([this.db.automation_rule_runs.deleteMany({ where: { rule_id: rule.id } }), this.db.automation_rules.delete({ where: { id: rule.id } })]);
    return { status: "ok", deleted: true };
  }

  /** Five usual rules, all switched off and in test mode. Once: a workspace that has rules keeps its own. */
  async seed(ctx: ActionContext) {
    const org = ctx.organizationId;
    const count = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rules:${org}`}))`;
      if (await tx.automation_rules.count({ where: { organization_id: org } })) return 0;
      return (await tx.automation_rules.createMany({ data: DEFAULTS.map((d) => ({ ...d, organization_id: org, created_by: ctx.me?.user.id })) })).count;
    });
    return count ? { status: "ok", seeded: true, count } : { status: "ok", seeded: false, reason: "rules already exist" };
  }

  async dashboard(org: string) {
    const rules = await this.db.automation_rules.findMany({ where: { organization_id: org } });
    const [fired_24h, recent] = await Promise.all([this.db.automation_rule_runs.count({ where: { organization_id: org, status: "dispatched", ran_at: { gte: new Date(Date.now() - DAY) } } }), this.activity(org, { limit: 10 })]);
    return { status: "ok", total_rules: rules.length, active_rules: rules.filter((r) => r.enabled).length, test_mode_rules: rules.filter((r) => r.is_test_mode).length, total_runs: rules.reduce((sum, r) => sum + r.runs, 0), fired_24h, recent };
  }

  async activity(org: string, { limit, status }: { limit?: number | null; status?: string | null }) {
    const rows = await this.db.automation_rule_runs.findMany({ where: { organization_id: org, ...(isOne(OUTCOMES, status) ? { status } : {}) }, orderBy: [{ ran_at: "desc" }, { id: "desc" }], take: Math.max(1, Math.min(100, limit ?? RUN_LOG)) });
    const names = new Map((await this.db.automation_rules.findMany({ where: { organization_id: org }, select: { id: true, name: true } })).map((r) => [r.id, r.name]));
    return rows.map((r) => ({ run_id: r.id, rule_id: r.rule_id, rule_name: names.get(r.rule_id) ?? null, trigger_type: r.trigger_type, status: r.status, matched: r.matched, reason: r.reason, ran_at: r.ran_at }));
  }

  /* ── Running ────────────────────────────────────────────────────────── */

  async execute(ctx: ActionContext, id: string | null | undefined, event: RuleEvent, dryRun: boolean) {
    const rule = await this.one(ctx.organizationId, id);
    return { status: "ok", automation_id: rule.id, ...(await this.judgeAndDo(rule, event, { dryRun, byPerson: ctx.via === "http" })) };
  }

  /** What would happen, without a trace. */
  async test(org: string, id: string | null | undefined, event: RuleEvent) {
    const rule = await this.one(org, id);
    const verdict = judge(rule.conditions as unknown[] | null, event as Bag);
    return { status: "ok", preview: { would_match: verdict.passed, reason: verdict.reason, rendered_message: render(rule, event), action_type: rule.action_type, is_test_mode: rule.is_test_mode } };
  }

  /** Every quarter of an hour: what is due, invoices that are late and bad reviews of the last week. */
  async sweep(organizationId?: string): Promise<{ status: string; evaluated: number; fired: number }> {
    const total = { evaluated: 0, fired: 0 };
    const rules = await this.db.automation_rules.findMany({ where: { enabled: true, trigger_type: { in: ["scheduled", "invoice_overdue", "negative_review"] }, ...(organizationId ? { organization_id: organizationId } : {}) }, orderBy: { created_at: "asc" } });
    await eachOf(new Set(rules.map((r) => r.organization_id)), new Logger("automation-rules"), (org) => org, async (org) => {
      if (!(await this.registry.enabled(org, "automations"))) return;
      const mine = rules.filter((r) => r.organization_id === org);
      const of = (type: string) => mine.filter((r) => r.trigger_type === type);
      for (const rule of of("scheduled")) {
        total.evaluated++;
        if (!isTime(rule)) continue;
        // The clock moves in test mode too, or a daily rule would be tried every quarter of an hour.
        const { count } = await this.db.automation_rules.updateMany({ where: { id: rule.id, last_run_at: rule.last_run_at }, data: { last_run_at: new Date() } });
        if (count) total.fired += Number((await this.judgeAndDo(rule, {})).matched);
      }
      const each = async (list: automation_rules[], key: string, event: RuleEvent) => {
        for (const rule of list) {
          total.evaluated++;
          // One that does not fit leaves no line, or every sweep would write one.
          if (!judge(rule.conditions as unknown[] | null, event as Bag).passed || (await this.handled(rule, key))) continue;
          total.fired += Number((await this.judgeAndDo(rule, event, { key })).matched);
        }
      };
      if (of("invoice_overdue").length) for (const { key, event } of await this.lateInvoices(org)) await each(of("invoice_overdue"), key, event);
      if (of("negative_review").length) for (const { key, event } of await this.badReviews(org)) await each(of("negative_review"), key, event);
    });
    return { status: "ok", ...total };
  }

  /** A customer wrote. */
  async message(org: string, data: EventData): Promise<void> {
    if (!(await this.registry.enabled(org, "automations"))) return;
    const event: RuleEvent = { content: said(data.text), contact_name: data.name ? String(data.name) : null, channel: data.channel ? String(data.channel) : null, conversation_id: data.conversation_id ? String(data.conversation_id) : null };
    for (const rule of await this.db.automation_rules.findMany({ where: { organization_id: org, enabled: true, trigger_type: "message_received" }, orderBy: { created_at: "asc" } })) {
      if (judge(rule.conditions as unknown[] | null, event as Bag).passed) await this.judgeAndDo(rule, event);
    }
  }

  private async judgeAndDo(rule: automation_rules, event: RuleEvent, { dryRun = false, key = null, byPerson = false }: { dryRun?: boolean; key?: string | null; byPerson?: boolean } = {}) {
    const verdict = judge(rule.conditions as unknown[] | null, event as Bag);
    const note = (status: string, matched: boolean, reason: string | null, result: object | null = null) =>
      this.db.automation_rule_runs.create({ data: { organization_id: rule.organization_id, rule_id: rule.id, trigger_type: rule.trigger_type, status, matched, reason: reason && cut(reason, 255), dedup_key: key, payload: event as Prisma.InputJsonObject, result: result ? (result as Prisma.InputJsonObject) : Prisma.DbNull } });
    if (!verdict.passed) {
      await note("skipped", false, verdict.reason);
      return { matched: false, outcome: "skipped", reason: verdict.reason };
    }
    if (dryRun || rule.is_test_mode) {
      const rendered = render(rule, event);
      await note("simulated", true, "simulated", { rendered });
      return { matched: true, outcome: "simulated", rendered, action_type: rule.action_type };
    }
    const result = await this.act(rule, event, key, byPerson);
    // A message the rules of sending held back was tried and did not arrive, so it is a run and not a success.
    await this.db.automation_rules.update({ where: { id: rule.id }, data: { runs: { increment: 1 }, last_run_at: new Date(), ...(result.success ? { success_count: { increment: 1 } } : {}) } });
    await note(result.status, true, result.detail, result);
    return { matched: true, outcome: result.status, result };
  }

  private async act(rule: automation_rules, event: RuleEvent, key: string | null, byPerson: boolean): Promise<{ status: "dispatched" | "failed"; success: boolean; action_type: string; detail: string }> {
    const done = (detail: string, success = true) => ({ status: "dispatched" as const, success, action_type: rule.action_type, detail });
    try {
      // What a rule makes starts no automation, or the two could go on for ever.
      return await flowScope.run(rule.id, async () => {
        switch (rule.action_type) {
          case "send_reply":
          case "send_reminder":
            return done(...(await this.send(rule, event, key, byPerson)));
          case "notify": {
            const body = render(rule, event) || rule.description;
            await this.events.tellAdmins(rule.organization_id, "automation", cut([title(rule), body].filter(Boolean).join(": "), 500), "/smart-automations#rules");
            return done("notification created");
          }
          case "create_task": {
            const { priority } = bag(rule.action_config);
            const task = await this.db.work_tasks.create({ data: { organization_id: rule.organization_id, title: title(rule), notes: render(rule, event) || null, priority: isOne(["low", "high", "urgent"], priority) ? priority : "normal", source: "automation" } });
            return done(`task ${task.id} created`);
          }
          case "route_to_support": {
            const answer = bag(await this.registry.run({ organizationId: rule.organization_id, me: null, via: "job" }, "SupportEngine", "process_message", { message_content: event.content || render(rule, event), channel: event.channel || "web", contact_name: event.contact_name, contact_phone: event.recipient, conversation_id: event.conversation_id }));
            return done(`routed to support: ${said(answer.routing ?? answer.status ?? "ok")}`);
          }
          default:
            throw new Unable(`unsupported action [${rule.action_type}]`);
        }
      });
    } catch (e) {
      if (e instanceof AiQuotaError) throw e;
      return { status: "failed", success: false, action_type: rule.action_type, detail: cut((e as Error).message, 255) };
    }
  }

  private async send(rule: automation_rules, event: RuleEvent, key: string | null, byPerson: boolean): Promise<[string, boolean]> {
    const body = render(rule, event);
    if (!body) throw new Unable("message_template is empty");
    // An answer to somebody who wrote goes into their conversation, at most a few in an hour.
    if (event.conversation_id && !event.recipient) {
      await this.steps.perform({ type: "reply", text: body }, { organization_id: rule.organization_id, name: rule.name }, { conversation_id: event.conversation_id }, true);
      return ["sent in the conversation", true];
    }
    if (!event.recipient) throw new Unable("no recipient resolved for send");
    const wanted = event.channel || said(bag(rule.action_config).channel) || "email";
    const channel = wanted === "email" ? await this.sender.emailChannel(rule.organization_id) : wanted;
    const sent = await this.sender.send(rule.organization_id, channel, event.recipient, { subject: title(rule), body }, { key: `automation:${rule.id}:${key ?? body}`, byPerson });
    return sent.sent ? [`sent via ${channel}`, true] : [`send blocked: ${sent.reason ?? sent.error}`, false];
  }

  /** A trial does not use up the real one: only what was really done counts for a rule that is live. */
  private async handled(rule: automation_rules, key: string): Promise<boolean> {
    return (await this.db.automation_rule_runs.count({ where: { rule_id: rule.id, dedup_key: key, status: { in: rule.is_test_mode ? ["dispatched", "simulated"] : ["dispatched"] } } })) > 0;
  }

  private async lateInvoices(org: string): Promise<{ key: string; event: RuleEvent }[]> {
    const day = await todayAt(this.db, org);
    const late = await this.db.finance_invoices.findMany({ where: { organization_id: org, status: "sent", due_on: { lt: day } }, orderBy: { due_on: "asc" }, take: 1000 });
    const people = new Map((await this.db.crm_contacts.findMany({ where: { organization_id: org, id: { in: late.flatMap((i) => i.contact_id ?? []) } }, select: { id: true, email: true } })).map((c) => [c.id, c.email]));
    return late.map((i) => ({ key: `invoice_overdue:${i.id}`, event: { amount: Number(i.total), days_overdue: Math.round((Date.parse(isoDay(day)) - i.due_on.getTime()) / DAY), recipient: (i.contact_id && people.get(i.contact_id)) || "", contact_name: i.customer_name, content: `Invoice #${i.number} is overdue`, channel: "email" } }));
  }

  private async badReviews(org: string): Promise<{ key: string; event: RuleEvent }[]> {
    const rows = await this.db.reputation_items.findMany({ where: { organization_id: org, sentiment: { in: ["negative", "angry"] }, created_at: { gte: new Date(Date.now() - 7 * DAY) } }, orderBy: { created_at: "asc" }, take: 500 });
    return rows.map((r) => ({ key: `negative_review:${r.id}`, event: { content: cut(r.content, 5000), contact_name: r.author } }));
  }

  private async one(org: string, id: string | null | undefined): Promise<automation_rules> {
    const rule = id ? await this.db.automation_rules.findFirst({ where: { id, organization_id: org } }) : null;
    if (!rule) throw refuse("RULE_NOT_FOUND", "This rule no longer exists.");
    return rule;
  }

  private kinds({ trigger_type, action_type }: Pick<RuleInput, "trigger_type" | "action_type">): { trigger_type?: string; action_type?: string } {
    if (trigger_type !== undefined && trigger_type !== null && !isOne(RULE_TRIGGERS, trigger_type)) throw refuse("INVALID_TRIGGER_TYPE", "Choose what starts the rule.");
    if (action_type !== undefined && action_type !== null && !isOne(RULE_ACTIONS, action_type)) throw refuse("INVALID_ACTION_TYPE", "Choose what the rule does.");
    return { ...(trigger_type ? { trigger_type } : {}), ...(action_type ? { action_type } : {}) };
  }
}

const title = (rule: automation_rules): string => cut(said(bag(rule.action_config).title) || rule.name, 255);
/** Only these two marks, so a customer's words cannot bring in anything else. */
const render = (rule: automation_rules, event: RuleEvent): string =>
  said(bag(rule.action_config).content).replace(/\{\{(contact_name|content)\}\}/g, (_, mark: string) => (mark === "content" ? (event.content ?? "") : event.contact_name || "there")).trim();

/** Only checks that are known, and no empty keyword: it would start on everything. */
function conditionsOf(given: unknown): Prisma.InputJsonArray | typeof Prisma.DbNull {
  const kept = (Array.isArray(given) ? given : []).map((c) => cleanCondition(c)).filter((c) => c !== null && "type" in c && !(c.type === "keyword" && !said(c.value).trim()));
  return kept.length ? (kept as unknown as Prisma.InputJsonArray) : Prisma.DbNull;
}

function isTime(rule: automation_rules): boolean {
  if (!rule.last_run_at) return true;
  const frequency = said(bag(rule.trigger_config).frequency) || "daily";
  if (frequency === "once") return false;
  const minutes = Object.hasOwn(EVERY, frequency) ? EVERY[frequency] : EVERY.daily;
  return rule.last_run_at.getTime() + minutes * 60_000 <= Date.now();
}

const shown = ({ id, organization_id: _o, created_by: _c, updated_at: _u, ...r }: automation_rules) => ({ automation_id: id, ...r });

const DEFAULTS = [
  { name: "Overdue invoice reminder", trigger_type: "invoice_overdue", conditions: [{ type: "days_overdue_gte", value: 3 }], action_type: "send_reminder", action_config: { channel: "email", content: "Hi {{contact_name}}, a friendly reminder that your invoice is overdue." } },
  { name: "Negative review alert", trigger_type: "negative_review", conditions: [{ type: "always", value: null }], action_type: "notify", action_config: { title: "New negative review needs attention" } },
  { name: "Daily team briefing", trigger_type: "scheduled", trigger_config: { frequency: "daily" }, action_type: "notify", action_config: { title: "Daily briefing ready" } },
  { name: "High-value lead follow-up task", trigger_type: "message_received", conditions: [{ type: "keyword", value: "pricing" }], action_type: "create_task", action_config: { title: "Follow up on pricing enquiry", priority: "high" } },
  { name: "Escalate urgent message to support", trigger_type: "message_received", conditions: [{ type: "keyword", value: "urgent" }], action_type: "route_to_support" },
];

/** The words of an event as they come from outside. */
export const eventOf = (input: Bag): RuleEvent => ({
  content: said(input.content), contact_name: said(input.contact_name) || null, recipient: said(input.recipient), channel: said(input.channel) || null, amount: input.amount === null || input.amount === undefined ? null : numberOf(input.amount), days_overdue: input.days_overdue === null || input.days_overdue === undefined ? null : Math.trunc(numberOf(input.days_overdue)),
});
