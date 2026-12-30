import { Injectable, Logger } from "@nestjs/common";
import type { automation_runs, automations, Prisma } from "@prisma/client";
import { z } from "zod";
import { AiService } from "../ai/ai.service";
import { aiScope } from "../common/ai-scope";
import { cuid } from "../common/crypto";
import { Db } from "../common/db";
import { eachOf } from "../common/each";
import { Licenses } from "../licensing/licenses.service";
import { cut, found } from "../common/http";
import { safeFetch } from "../common/ssrf";
import { Cache } from "../common/redis";
import { MediaService } from "../media/media.service";
import { LABELS } from "../messaging/messaging";
import { OutboundService } from "../messaging/outbound.service";
import { PublishQueue } from "../posts/publish.queue";
import { Publisher } from "../posts/publisher.service";
import { stageChange } from "./crm/deal-rules";
import { LeadsService } from "./crm/leads.service";
import { Condition, EventData, Events, FIELDS, holds, matches, OPS, TRIGGERS } from "./events";
import { SupportService } from "./support.service";
import { addDays, FACTS, MAX_MONEY, round2 } from "./support";

const text = z.string().min(1).max(4000);
const condition = z.object({ field: z.enum(FIELDS), op: z.enum(OPS), value: z.string().max(500).nullish() }).refine((c) => {
  if (["filled", "empty"].includes(c.op)) return true;
  return ["more", "less"].includes(c.op) ? Boolean(c.value?.trim()) && Number.isFinite(Number(c.value)) : Boolean(c.value?.trim());
}, "Complete the condition.");
export const stepInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ai_text"), prompt: text }),
  z.object({ type: z.literal("ai_image"), prompt: text }),
  z.object({ type: z.literal("post"), integration_id: z.string().min(1, "Choose a channel."), content: text, publish: z.boolean(), use_image: z.boolean() }),
  z.object({ type: z.literal("reply"), text }),
  z.object({ type: z.literal("label"), label: z.enum(LABELS) }),
  z.object({ type: z.literal("task"), title: text, assignee_id: z.string().nullish(), due_days: z.coerce.number().int().min(0).max(365) }),
  z.object({ type: z.literal("contact") }),
  z.object({ type: z.literal("ticket"), title: text }),
  z.object({ type: z.literal("notify"), text }),
  z.object({ type: z.literal("deal"), title: text, value: z.string().max(100).nullish() }),
  z.object({ type: z.literal("wait"), minutes: z.coerce.number().int().min(1).max(43_200) }),
  z.object({ type: z.literal("only_if"), condition }),
  z.object({ type: z.literal("webhook"), url: z.url("The link is not valid.").max(2048).startsWith("http", "The link is not valid.") }),
]);
export type Step = z.infer<typeof stepInput>;

export const automationInput = z.object({
  name: z.string().min(1).max(255),
  trigger: z.enum(TRIGGERS),
  config: z.object({ contains: z.string().max(500).nullish(), hour: z.coerce.number().int().min(0).max(23).nullish(), weekday: z.coerce.number().int().min(0).max(6).nullish(), conditions: z.array(condition).max(5).nullish() }),
  steps: z.array(stepInput).min(1, "Add at least one step.").max(10),
  active: z.boolean().optional(),
});

type Log = { type: string; ok: boolean; detail: string; stopped?: boolean };
/** Puts what happened in the places marked {{name}}. */
const filled = (value: string, vars: EventData): string => value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => String(vars[key] ?? ""));
const amountOf = (value: string): number => {
  const n = Number(value.replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? round2(Math.min(Math.max(n, 0), MAX_MONEY)) : 0;
};

/** So that two robots writing to each other stop. */
const REPLIES_AN_HOUR = 5;

@Injectable()
export class AutomationsService {
  constructor(
    private readonly db: Db, private readonly ai: AiService, private readonly media: MediaService, private readonly publisher: Publisher,
    private readonly outbound: OutboundService, private readonly events: Events, private readonly support: SupportService, private readonly cache: Cache, private readonly queue: PublishQueue, private readonly leads: LeadsService,
    private readonly licenses: Licenses,
  ) {}

  /** Hourly: starts what is planned for this hour in the workspace's own time zone. */
  async tick(now = new Date()): Promise<void> {
    // A wait is kept by the queue; what the queue lost is taken up here.
    for (const { id } of await this.db.automation_runs.findMany({ where: { status: "waiting", resume_at: { lt: new Date(now.getTime() - 300_000) } }, select: { id: true }, take: 500 })) await this.queue.queue.add("automation-run", { id }, { attempts: 1 });
    const rows = await this.db.automations.findMany({ where: { trigger: "schedule", active: true, kind: "steps" } });
    const open = new Set(await this.licenses.opened(rows, "automations"));
    await eachOf(rows.filter((r) => open.has(r.organization_id)), new Logger("automations"), (r) => r.id, async (row) => {
      const config = row.config as { hour?: number | null; weekday?: number | null };
      const settings = await this.db.business_settings.findUnique({ where: { organization_id: row.organization_id }, select: { timezone: true } });
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: settings?.timezone ?? "UTC", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(now);
      const part = (type: string) => parts.find((p) => p.type === type)!.value;
      if (Number(part("hour")) !== (config.hour ?? 9)) return;
      if (typeof config.weekday === "number" && ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(part("weekday")) !== config.weekday) return;
      if (await this.cache.add(`automation:${row.id}:${now.toISOString().slice(0, 13)}`, 1, 7200)) await this.events.start(row, {}, { by: "schedule" });
    });
  }

  async execute(runId: string): Promise<void> {
    // Taking the run and starting it are one step, so it never runs twice.
    const { count } = await this.db.automation_runs.updateMany({ where: { id: runId, OR: [{ status: "queued" }, { status: "waiting", resume_at: { lte: new Date(Date.now() + 1000) } }] }, data: { status: "running" } });
    if (!count) return;
    const run = await this.db.automation_runs.findUniqueOrThrow({ where: { id: runId } });
    const automation = await this.db.automations.findUnique({ where: { id: run.automation_id } });
    if (!automation) {
      await this.finish(run, [], "The automation was deleted.");
      return;
    }
    // A run that waited goes on with the steps it started with, even if the automation was changed since.
    const steps = (run.steps ?? automation.steps) as unknown as Step[];
    const log = [...(run.log as unknown as Log[])];
    const vars: EventData = { ...((run.vars ?? run.data) as EventData) };
    let failure: string | null = null;
    let waiting = false;
    await aiScope.run({ organizationId: run.organization_id, userId: null, feature: "automations" }, async () => {
      for (const [i, s] of steps.entries()) {
        if (i < run.next_step) continue;
        if (s.type === "only_if") {
          const yes = holds(s.condition as Condition, vars);
          log.push({ type: s.type, ok: true, detail: "", ...(yes ? {} : { stopped: true }) });
          if (yes) continue;
          break;
        }
        if (s.type === "wait") {
          log.push({ type: s.type, ok: true, detail: String(s.minutes) });
          if (i === steps.length - 1) break;
          const delay = s.minutes * 60_000;
          await this.db.automation_runs.update({ where: { id: run.id }, data: { status: "waiting", steps: steps as unknown as Prisma.InputJsonArray, vars: vars as Prisma.InputJsonObject, log: log as unknown as Prisma.InputJsonArray, next_step: i + 1, resume_at: new Date(Date.now() + delay) } });
          await this.queue.queue.add("automation-run", { id: run.id }, { attempts: 1, delay });
          waiting = true;
          return;
        }
        try {
          log.push({ type: s.type, ok: true, detail: cut(await this.perform(s, automation, vars), 1000) });
        } catch (e) {
          failure = cut((e as Error).message, 500);
          log.push({ type: s.type, ok: false, detail: failure });
          // Later steps use what earlier ones made.
          break;
        }
      }
    });
    if (waiting) return;
    await this.finish(run, log, failure);
    if (failure) await this.events.tellAdmins(run.organization_id, "automation_failed", `The automation "${automation.name}" stopped: ${failure}`, "/smart-automations");
  }

  private async finish(run: automation_runs, log: object[], error: string | null): Promise<void> {
    const now = new Date();
    await this.db.automation_runs.update({ where: { id: run.id }, data: { status: error ? "failed" : "done", error, resume_at: null, log: log as Prisma.InputJsonArray, finished_at: now } });
    await this.db.automations.updateMany({ where: { id: run.automation_id }, data: { last_run_at: now } });
  }

  /** What would happen for this event, without doing or paying for any of it. */
  preview({ config, steps }: Pick<z.infer<typeof automationInput>, "config" | "steps">, sample: EventData): { starts: boolean; steps: { type: string; text: string; skipped: boolean }[] } {
    const vars: EventData = { ...sample };
    let skipped = false;
    const out = steps.map((s) => {
      const before = skipped;
      let text = "";
      if (s.type === "only_if") skipped ||= !holds(s.condition as Condition, vars);
      else if (s.type === "ai_text") [text, vars.ai_text] = [filled(s.prompt, vars), "…"];
      else if (s.type === "ai_image") text = filled(s.prompt, vars);
      else if (s.type === "post") text = filled(s.content, vars);
      else if (s.type === "reply" || s.type === "notify") text = filled(s.text, vars);
      else if (s.type === "task" || s.type === "ticket") text = filled(s.title, vars);
      else if (s.type === "deal") text = `${filled(s.title, vars)} · ${amountOf(filled(s.value ?? "", vars))}`;
      else if (s.type === "contact") text = String(vars.name ?? "");
      else if (s.type === "wait") text = String(s.minutes);
      else if (s.type === "webhook") text = new URL(s.url).host;
      return { type: s.type, text: cut(text, 1000), skipped: before };
    });
    return { starts: matches(config, vars), steps: out };
  }

  /** Does one step and says what it did. What a step makes is kept in `vars` for the next ones. `ready` texts are not filled again: what a customer wrote may hold a {{mark}} too. */
  async perform(s: Step, { organization_id: org, name }: Pick<automations, "organization_id" | "name">, vars: EventData, ready = false): Promise<string> {
    const fill = (value: string) => (ready ? value : filled(value, vars));
    switch (s.type) {
      case "ai_text": {
        const settings = await this.db.business_settings.findUnique({ where: { organization_id: org }, select: { about: true } });
        const result = await this.ai.text(`You write short texts for a business. Do what the task says and return only the text. ${FACTS}`, JSON.stringify({ task: fill(s.prompt), about_the_business: settings?.about, event: { name: vars.name, text: vars.text, title: vars.title } }));
        if (!result) throw new Error("The AI returned no text.");
        vars.ai_text = result;
        return result;
      }
      case "ai_image": {
        const item = await this.media.store(org, "ai-image.png", await this.ai.image(fill(s.prompt)));
        vars.image_id = item.id;
        vars.image = this.media.url(item);
        return vars.image;
      }
      case "post": {
        const channel = await this.db.integrations.findFirst({ where: { id: s.integration_id, organization_id: org, disabled: false } });
        if (!channel) throw new Error("The channel is no longer connected.");
        const content = fill(s.content).trim();
        if (!content) throw new Error("The post is empty.");
        const id = cuid();
        await this.db.posts.create({
          data: {
            id, organization_id: org, integration_id: channel.id, content, source: "automation", published_at: new Date(), state: s.publish ? "QUEUE" : "DRAFT",
            ...(s.use_image && vars.image ? { image: [{ id: String(vars.image_id), url: String(vars.image) }] } : {}),
          },
        });
        if (!s.publish) return `Draft for ${channel.name}`;
        await this.publisher.publish(id);
        const post = found(await this.db.posts.findFirst({ where: { id } }));
        if (post.state === "ERROR") throw new Error(post.error ?? "Publishing failed.");
        return post.release_url ?? `Published on ${channel.name}`;
      }
      case "reply": {
        const conversation = await this.conversation(org, vars);
        const body = fill(s.text).trim();
        if (!body) throw new Error("The reply is empty.");
        if ((await this.cache.hit(`auto-reply:${conversation.id}`, 3600)) > REPLIES_AN_HOUR) throw new Error("Too many automatic replies in one conversation this hour.");
        const message = await this.outbound.deliver(conversation, { body: cut(body, 2000) }, null);
        if (message.status === "failed") throw new Error(message.error ?? "Send failed.");
        return body;
      }
      case "label": {
        const conversation = await this.conversation(org, vars);
        const labels = [...new Set([...((conversation.labels ?? []) as string[]), s.label])];
        await this.db.conversations.update({ where: { id: conversation.id }, data: { labels } });
        return s.label;
      }
      case "task": {
        const title = cut(fill(s.title), 255);
        const task = await this.db.work_tasks.create({ data: { organization_id: org, title, assignee_id: s.assignee_id, due_at: addDays(new Date(), s.due_days), source: name } });
        if (s.assignee_id) await this.events.tell(org, s.assignee_id, "task_assigned", `New task: ${title}`, "/time#tasks");
        return task.title;
      }
      case "contact": {
        if (vars.contact_id) return "Already a contact";
        const conversation = vars.conversation_id ? await this.conversation(org, vars) : null;
        const text = vars.text ? cut(String(vars.text), 2000) : null;
        const answer = await this.leads.ensure(org, null, conversation, { name: vars.name ? String(vars.name) : conversation ? null : "New lead", email: vars.email ? String(vars.email) : null, phone: vars.phone ? String(vars.phone) : null, notes: text, source: conversation ? null : "automation", oneEach: true });
        if (!answer) throw new Error("The sales section is switched off, or could not add this lead.");
        // They asked again in the same conversation: the lead is one, and what they said is added to it.
        if (!answer.made && text) await this.leads.log(org, answer.lead.id, null, "note", text);
        vars.contact_id = answer.lead.id;
        return answer.lead.name;
      }
      case "ticket": {
        const ticket = await this.support.open({ id: org }, { subject: fill(s.title), body: vars.text ? cut(String(vars.text), 5000) : null, channel: "automation", contact_name: vars.name ? String(vars.name) : null, contact_id: vars.contact_id ? String(vars.contact_id) : null, conversation_id: vars.conversation_id ? String(vars.conversation_id) : null }, null, { quiet: true });
        return `#${ticket.number}`;
      }
      case "notify": {
        const message = cut(fill(s.text), 500);
        await this.events.tellAdmins(org, "automation", message, "/smart-automations");
        return message;
      }
      case "deal": {
        const contact = vars.contact_id ? await this.db.crm_contacts.findFirst({ where: { id: String(vars.contact_id), organization_id: org } }) : null;
        const deal = await this.db.crm_deals.create({ data: { organization_id: org, title: cut(fill(s.title).trim() || "New deal", 255), value: amountOf(fill(s.value ?? "")), contact_id: contact?.id, ...stageChange("new", null, null) } });
        vars.deal_id = deal.id;
        return `${deal.title} · ${Number(deal.value)}`;
      }
      case "webhook": {
        const { status } = await safeFetch(s.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ automation: name, event: vars }) }, 1024 * 1024, 0);
        const { host } = new URL(s.url);
        if (status >= 300) throw new Error(`${host} answered ${status}.`);
        return host;
      }
      default:
        throw new Error("Unknown step.");
    }
  }

  private async conversation(org: string, vars: EventData) {
    const row = vars.conversation_id ? await this.db.conversations.findFirst({ where: { id: String(vars.conversation_id), organization_id: org } }) : null;
    if (!row) throw new Error("This step needs a customer conversation, and the trigger has none.");
    return row;
  }
}
