import { Injectable } from "@nestjs/common";
import type { automation_runs, automations, Prisma } from "@prisma/client";
import { z } from "zod";
import { AiService } from "../ai/ai.service";
import { aiScope } from "../common/ai-scope";
import { cuid } from "../common/crypto";
import { Db } from "../common/db";
import { found } from "../common/http";
import { Cache } from "../common/redis";
import { MediaService } from "../media/media.service";
import { LABELS } from "../messaging/messaging";
import { OutboundService } from "../messaging/outbound.service";
import { Publisher } from "../posts/publisher.service";
import { EventData, Events, TRIGGERS } from "./events";
import { SupportService } from "./support.service";
import { addDays, FACTS } from "./support";

const text = z.string().min(1).max(4000);
const step = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ai_text"), prompt: text }),
  z.object({ type: z.literal("ai_image"), prompt: text }),
  z.object({ type: z.literal("post"), integration_id: z.string().min(1, "Choose a channel."), content: text, publish: z.boolean(), use_image: z.boolean() }),
  z.object({ type: z.literal("reply"), text }),
  z.object({ type: z.literal("label"), label: z.enum(LABELS) }),
  z.object({ type: z.literal("task"), title: text, assignee_id: z.string().nullish(), due_days: z.coerce.number().int().min(0).max(365) }),
  z.object({ type: z.literal("contact") }),
  z.object({ type: z.literal("ticket"), title: text }),
  z.object({ type: z.literal("notify"), text }),
]);
export type Step = z.infer<typeof step>;

export const automationInput = z.object({
  name: z.string().min(1).max(255),
  trigger: z.enum(TRIGGERS),
  config: z.object({ contains: z.string().max(500).nullish(), hour: z.coerce.number().int().min(0).max(23).nullish(), weekday: z.coerce.number().int().min(0).max(6).nullish() }),
  steps: z.array(step).min(1, "Add at least one step.").max(10),
  active: z.boolean().optional(),
});

/** So that two robots writing to each other stop. */
const REPLIES_AN_HOUR = 5;

@Injectable()
export class AutomationsService {
  constructor(
    private readonly db: Db, private readonly ai: AiService, private readonly media: MediaService, private readonly publisher: Publisher,
    private readonly outbound: OutboundService, private readonly events: Events, private readonly support: SupportService, private readonly cache: Cache,
  ) {}

  /** Hourly: starts what is planned for this hour in the workspace's own time zone. */
  async tick(now = new Date()): Promise<void> {
    for (const row of await this.db.automations.findMany({ where: { trigger: "schedule", active: true } })) {
      const config = row.config as { hour?: number | null; weekday?: number | null };
      const settings = await this.db.business_settings.findUnique({ where: { organization_id: row.organization_id }, select: { timezone: true } });
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: settings?.timezone ?? "UTC", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(now);
      const part = (type: string) => parts.find((p) => p.type === type)!.value;
      if (Number(part("hour")) !== (config.hour ?? 9)) continue;
      if (typeof config.weekday === "number" && ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(part("weekday")) !== config.weekday) continue;
      if (await this.cache.add(`automation:${row.id}:${now.toISOString().slice(0, 13)}`, 1, 7200)) await this.events.start(row, {});
    }
  }

  async execute(runId: string): Promise<void> {
    // Taking the run and starting it are one step, so it never runs twice.
    const { count } = await this.db.automation_runs.updateMany({ where: { id: runId, status: "queued" }, data: { status: "running" } });
    if (!count) return;
    const run = await this.db.automation_runs.findUniqueOrThrow({ where: { id: runId } });
    const automation = await this.db.automations.findUnique({ where: { id: run.automation_id } });
    if (!automation) {
      await this.finish(run, [], "The automation was deleted.");
      return;
    }
    const log: { type: string; ok: boolean; detail: string }[] = [];
    const vars: EventData = { ...(run.data as EventData) };
    let failure: string | null = null;
    await aiScope.run({ organizationId: run.organization_id, userId: null, feature: "automations" }, async () => {
      for (const s of automation.steps as unknown as Step[]) {
        try {
          log.push({ type: s.type, ok: true, detail: (await this.perform(s, automation, vars)).slice(0, 1000) });
        } catch (e) {
          failure = (e as Error).message.slice(0, 500);
          log.push({ type: s.type, ok: false, detail: failure });
          // Later steps use what earlier ones made.
          break;
        }
      }
    });
    await this.finish(run, log, failure);
    if (failure) await this.events.tellAdmins(run.organization_id, "automation_failed", `The automation "${automation.name}" stopped: ${failure}`, "/smart-automations");
  }

  private async finish(run: automation_runs, log: object[], error: string | null): Promise<void> {
    const now = new Date();
    await this.db.automation_runs.update({ where: { id: run.id }, data: { status: error ? "failed" : "done", error, log: log as Prisma.InputJsonArray, finished_at: now } });
    await this.db.automations.updateMany({ where: { id: run.automation_id }, data: { last_run_at: now } });
  }

  /** Does one step and says what it did. What a step makes is kept in `vars` for the next ones. */
  private async perform(s: Step, { organization_id: org, name }: automations, vars: EventData): Promise<string> {
    const fill = (value: string) => value.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => String(vars[key] ?? ""));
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
        const message = await this.outbound.deliver(conversation, { body: body.slice(0, 2000) }, null);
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
        const title = fill(s.title).slice(0, 255);
        const task = await this.db.work_tasks.create({ data: { organization_id: org, title, assignee_id: s.assignee_id, due_at: addDays(new Date(), s.due_days), source: name } });
        if (s.assignee_id) await this.events.tell(org, s.assignee_id, "task_assigned", `New task: ${title}`, "/time#tasks");
        return task.title;
      }
      case "contact": {
        if (vars.contact_id) return "Already a contact";
        const conversation = vars.conversation_id ? await this.conversation(org, vars) : null;
        const known = conversation && (await this.db.crm_contacts.findFirst({ where: { organization_id: org, conversation_id: conversation.id } }));
        const contact = known ?? (await this.db.crm_contacts.create({
          data: {
            organization_id: org, name: String(vars.name || conversation?.contact_name || "New lead").slice(0, 255), source: conversation?.channel ?? "automation", conversation_id: conversation?.id,
            phone: conversation?.channel === "whatsapp" ? conversation.contact_id : null, notes: vars.text ? String(vars.text).slice(0, 2000) : null,
          },
        }));
        vars.contact_id = contact.id;
        return contact.name;
      }
      case "ticket": {
        const ticket = await this.support.open({ id: org }, { subject: fill(s.title), body: vars.text ? String(vars.text).slice(0, 5000) : null, channel: "automation", contact_name: vars.name ? String(vars.name) : null, contact_id: vars.contact_id ? String(vars.contact_id) : null, conversation_id: vars.conversation_id ? String(vars.conversation_id) : null }, null, { quiet: true });
        return `#${ticket.number}`;
      }
      case "notify": {
        const message = fill(s.text).slice(0, 500);
        await this.events.tellAdmins(org, "automation", message, "/smart-automations");
        return message;
      }
    }
  }

  private async conversation(org: string, vars: EventData) {
    const row = vars.conversation_id ? await this.db.conversations.findFirst({ where: { id: String(vars.conversation_id), organization_id: org } }) : null;
    if (!row) throw new Error("This step needs a customer conversation, and the trigger has none.");
    return row;
  }
}
