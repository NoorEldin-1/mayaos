import { Injectable } from "@nestjs/common";
import type { conversations, operations_intake, Prisma } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { OutboundService } from "../../messaging/outbound.service";
import { ActionRegistry } from "../actions/registry";
import { leadCode } from "../crm/customers.service";
import { LeadsService } from "../crm/leads.service";
import { Events } from "../events";
import { type Reading, priorityIn } from "../desk/rules";
import { SupportSpine } from "../desk/spine.service";
import { RimExecutor } from "../rim/executor.service";
import { RIM_ACTION } from "../rim/governance.service";
import { ChatOrders, ORDER_STEPS } from "../chat/chat-orders.service";
import { type Outcome, said, Unavailable } from "../chat/outcome";
import { ChatPhotos } from "../chat/photos.service";
import { blockedBy } from "./content-filter";
import { Governance } from "./governance";
import { hubOf } from "./settings";

type Values = Record<string, unknown>;
/** Something the AI, or a section, proposes to do. */
export interface Suggested {
  type: string;
  parameters?: Values;
}
export interface Done extends Suggested {
  status: "executed" | "failed" | "skipped" | "pending" | "running" | "reverted";
  detail?: string;
  last_error_class?: "permanent" | "transient";
  index?: number;
  retry_attempt?: number;
  retried_at?: string;
  reverted_at?: string;
  /** It was done, and the customer did not get to read it. */
  undelivered?: boolean;
}
type Delivery = { sent: boolean; detail: string; permanent?: boolean };
/** What one message may say to the customer beside the others. The same kind goes out once for one message of theirs. */
type Kind = "reply" | "holding" | "order" | "photo";

export const REPLIES = ["reply_message", "send_reply"];
const TICKETS = ["route_to_support", "create_ticket"];
export const TASKS = ["create_task", "assign_task"];
export const LEADS = ["create_lead", "route_to_sales"];
/** Tasks of the AI are joined for one conversation; the note that something waits for approval is not one of them. */
const TASK_SOURCE = "analyze_message";
export const APPROVAL_SOURCE = "ops_approval";
/** The hub has other words for how somebody feels. */
const MOOD: Record<string, Reading["sentiment"]> = { neutral: "neutral", frustrated: "negative", angry: "angry", happy: "positive", negative: "negative", positive: "positive" };
const RANK = ["low", "normal", "high", "urgent"];

export const PHOTO = "send_product_image";
/** What the network lets us write under a picture. */
const CAPTION = 1000;
export const typesOf = (actions: Done[], ...statuses: Done["status"][]): string[] => [...new Set(actions.filter((a) => statuses.includes(a.status)).map((a) => a.type))];
export const asJson = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export const suggestedOf = (intake: Pick<operations_intake, "ai_suggested_actions">): Suggested[] => (Array.isArray(intake.ai_suggested_actions) ? (intake.ai_suggested_actions as unknown[]).map(readAction).filter((a): a is Suggested => a !== null) : []);
export const executedOf = (intake: Pick<operations_intake, "executed_actions">): Done[] => (Array.isArray(intake.executed_actions) ? (intake.executed_actions as unknown as Done[]).filter((a) => a && typeof a === "object") : []);

/** A model does not always keep to the form: what it wrote beside "parameters" counts as well. */
export function readAction(raw: unknown): Suggested | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { type, parameters, ...rest } = raw as Values;
  const name = said(type);
  if (!name) return null;
  return { type: cut(name, 60), parameters: { ...rest, ...(parameters && typeof parameters === "object" && !Array.isArray(parameters) ? (parameters as Values) : {}) } };
}

/** Does what was suggested, once it may be done. One action that fails does not stop the others. */
@Injectable()
export class HubExecutor {
  constructor(
    private readonly db: Db, private readonly governance: Governance, private readonly registry: ActionRegistry, private readonly outbound: OutboundService, private readonly support: SupportSpine,
    private readonly leads: LeadsService, private readonly events: Events, private readonly orders: ChatOrders, private readonly photos: ChatPhotos, private readonly rim: RimExecutor,
  ) {}

  async execute(actions: Suggested[], intake: operations_intake): Promise<Done[]> {
    const conversation = await this.conversationOf(intake);
    // The answer with the number of the ticket is the one message the customer gets.
    const toSupport = actions.some((a) => TICKETS.includes(a.type));
    const reply = said(actions.find((a) => REPLIES.includes(a.type))?.parameters?.content);
    const bridge = toSupport && reply && !(await this.withheld(reply, intake, "Follow-up reply withheld")) ? reply : "";
    const done: Done[] = [];
    // One message of the customer gets one answer, and what really happened with the order comes before what the AI wrote.
    const ordered = await this.order(actions, done, intake, conversation);
    const pictured = await this.photo(actions, done, reply, toSupport ? "the ticket acknowledgement goes out instead" : ordered ? "the message about the order goes out instead" : null, intake, conversation);
    const instead = toSupport ? "the ticket acknowledgement goes out instead" : ordered ? "the message about the order goes out instead" : pictured ? "it went out with the photo" : null;
    for (const [i, { type, parameters = {} }] of actions.entries()) {
      if (done[i]) continue;
      done[i] = instead && REPLIES.includes(type)
        ? { type, parameters, status: "skipped", detail: `reply suppressed — ${instead}` }
        : await this.attempt(type, parameters, () => this.one(type, TICKETS.includes(type) ? { ...parameters, bridge_reply: bridge } : parameters, intake, conversation));
    }
    return done;
  }

  private async attempt(type: string, parameters: Values, work: () => Promise<string>): Promise<Done> {
    try {
      return { type, parameters, status: "executed", detail: await work() };
    } catch (e) {
      const already = e instanceof AlreadySent;
      return { type, parameters, status: already ? "skipped" : "failed", detail: cut((e as Error).message, 500), ...(already ? {} : { last_error_class: e instanceof Unavailable ? "permanent" : "transient" }) };
    }
  }

  /** In one order, however the AI wrote them down. True when the customer was told something about their order. */
  private async order(actions: Suggested[], done: Done[], intake: operations_intake, conversation: conversations | null): Promise<boolean> {
    const steps = [...actions.entries()].filter(([, a]) => ORDER_STEPS.includes(a.type)).sort(([, a], [, b]) => ORDER_STEPS.indexOf(a.type) - ORDER_STEPS.indexOf(b.type));
    let told: { row: Done; message: string } | null = null;
    for (const [i, { type, parameters = {} }] of steps) {
      let message = undefined as string | undefined;
      done[i] = await this.attempt(type, parameters, async () => {
        const outcome = await this.orders.run(type, parameters, intake, conversation);
        message = outcome.message;
        return outcome.detail;
      });
      if (message && !told) told = { row: done[i], message };
    }
    if (!told || !conversation) return false;
    const { sent, detail } = await this.owned(told.message, intake, conversation, "order");
    told.row.detail += ` — ${detail}`;
    if (!sent && detail !== ALREADY) told.row.undelivered = true;
    return true;
  }

  /** One picture for one message. True when the customer has it, or was told that there is none; else the words of the AI still go out. */
  private async photo(actions: Suggested[], done: Done[], reply: string, instead: string | null, intake: operations_intake, conversation: conversations | null): Promise<boolean> {
    let stands = false;
    let taken = false;
    for (const [i, { type, parameters = {} }] of actions.entries()) {
      if (type !== PHOTO) continue;
      if (instead || taken) {
        done[i] = { type, parameters, status: "skipped", detail: `skipped — ${instead ?? "one photo at a time"}` };
        continue;
      }
      taken = true;
      // Tried again later it stands alone, so it remembers what was to be written under it.
      const caption = cut(reply || said(parameters.caption), CAPTION);
      let outcome = undefined as Outcome | undefined;
      done[i] = await this.attempt(type, { ...parameters, caption }, async () => (outcome = await this.photos.find(conversation, intake.organization_id, parameters)).detail);
      if (!conversation || !(outcome?.photo || outcome?.message)) continue;
      const { sent, detail } = await this.owned(outcome.message ?? caption, intake, conversation, "photo", outcome.photo);
      stands = sent;
      if (sent || detail === ALREADY) done[i].detail += ` — ${detail}`;
      else done[i] = { ...done[i], status: "failed", detail, last_error_class: detail.includes("content_filter") ? "permanent" : "transient" };
    }
    return stands;
  }

  /** A message that must not take the record of what was done with it when it fails. */
  private async owned(body: string, intake: operations_intake, conversation: conversations, kind: Kind, photo?: { url: string; name: string }): Promise<Delivery> {
    try {
      return await this.deliver(body, intake, conversation, kind, photo);
    } catch (e) {
      return { sent: false, detail: `reply blocked: ${cut((e as Error).message, 300)}` };
    }
  }

  /** A sentence to the customer that no action stands for. "holding" may go out beside the real answer, "reply" is the real answer. */
  async say(intake: operations_intake, body: string, kind: "reply" | "holding"): Promise<Delivery> {
    if (!body.trim()) return { sent: false, detail: "reply skipped: empty body" };
    const conversation = await this.conversationOf(intake);
    return conversation ? this.deliver(body, intake, conversation, kind) : { sent: false, detail: "reply skipped: no conversation" };
  }

  private async one(type: string, p: Values, intake: operations_intake, conversation: conversations | null): Promise<string> {
    if (REPLIES.includes(type)) {
      const body = said(p.content);
      if (!body) throw new Unavailable("reply blocked: empty_reply");
      if (!conversation) throw new Unavailable("reply blocked: no_recipient");
      const { sent, detail, permanent } = await this.deliver(body, intake, conversation, "reply");
      if (!sent) throw new (detail === ALREADY ? AlreadySent : permanent ? Unavailable : Error)(detail);
      return detail;
    }
    if (TASKS.includes(type)) return this.task(p, intake);
    if (LEADS.includes(type)) return this.lead(p, intake, conversation);
    if (TICKETS.includes(type)) return this.ticket(p, intake, conversation);
    if (type === RIM_ACTION) {
      const { overall_status, reason, detail } = await this.rim.run(intake);
      if (overall_status === "failed") throw new (reason === "in_progress" ? Error : Unavailable)(detail);
      return detail;
    }
    if (type === "notify" || type === "notify_team") {
      const title = said(p.message) || said(p.title) || said(p.content) || `Operations alert${intake.channel ? ` — ${intake.channel}` : ""}`;
      const reason = said(p.reason);
      await this.events.tellManagers(intake.organization_id, "ops_alert", cut(title, 200) + (reason ? `: ${cut(reason, 500)}` : ""), intake.link ?? (conversation ? "/inbox" : "/operations-hub"));
      return "team notified";
    }
    throw new Unavailable(`engine not enabled for action [${type}]`);
  }

  private async deliver(body: string, intake: operations_intake, conversation: conversations, kind: Kind, photo?: { url: string; name: string }): Promise<Delivery> {
    const match = await this.withheld(body, intake, "Reply withheld");
    if (match) return { sent: false, detail: `reply blocked: content_filter:${match}`, permanent: true };
    const message = await this.outbound.once(conversation, { body, ...(photo ? { attachments: [{ ...photo, kind: "image" }] } : {}) }, `intake:${intake.id}:${kind}`);
    if (!message) return { sent: false, detail: ALREADY };
    return message.status === "failed" ? { sent: false, detail: `reply blocked: ${message.error_code ?? "send_error"}` } : { sent: true, detail: "reply sent" };
  }

  private async withheld(body: string, intake: operations_intake, what: string): Promise<string | null> {
    const match = blockedBy(body, await hubOf(this.db, intake.organization_id));
    if (match) await this.governance.log({ organizationId: intake.organization_id, correlationId: intake.correlation_id ?? undefined, channel: intake.channel }, "blocked", "content_blocked", { code: "CONTENT_BLOCKED", human: `${what}: ${match}`, intakeId: intake.id });
    return match;
  }

  /** One open task for a conversation: what comes later is added to it. */
  private async task(p: Values, intake: operations_intake): Promise<string> {
    const title = cut(said(p.title) || "Follow up", 255);
    const notes = said(p.description);
    const priority = priorityOf(p.priority);
    const own = { organization_id: intake.organization_id };
    if (intake.conversation_id) {
      const siblings = await this.db.operations_intake.findMany({ where: { ...own, conversation_id: intake.conversation_id }, select: { id: true } });
      const open = await this.db.work_tasks.findFirst({ where: { ...own, source: TASK_SOURCE, status: { in: ["todo", "doing"] }, intake_id: { in: siblings.map((i) => i.id) } }, orderBy: { created_at: "desc" } });
      if (open) {
        const more = `${open.notes ? `${open.notes}\n` : ""}• ${title}${notes ? ` — ${notes}` : ""}`;
        await this.db.work_tasks.update({ where: { id: open.id }, data: { notes: cut(more, 5000), priority: RANK.indexOf(priority) > RANK.indexOf(open.priority) ? priority : open.priority } });
        return `task ${open.id} updated (same conversation)`;
      }
    }
    const task = await this.db.work_tasks.create({ data: { ...own, title, notes: notes ? cut(notes, 5000) : null, priority, source: TASK_SOURCE, intake_id: intake.id } });
    await this.events.taskAdded(task);
    return `task ${task.id} created`;
  }

  private async lead(p: Values, intake: operations_intake, conversation: conversations | null): Promise<string> {
    const org = intake.organization_id;
    if (!(await this.registry.enabled(org, "sales"))) throw new Unavailable("engine not enabled for action [create_lead]");
    const note = said(p.notes) || (conversation && (await this.lastWords(conversation.id, 1))[0]) || "";
    const found = await this.leads.ensure(org, null, conversation, {
      name: said(p.name) || undefined, company: said(p.company) || undefined, email: said(p.email) || undefined, phone: said(p.phone) || undefined, notes: note || undefined, channel: intake.channel ?? undefined,
      source: conversation ? undefined : `operations_hub:intake:${intake.id}`,
    });
    if (!found) throw new Unavailable("could not create a lead for action [create_lead]");
    const { lead, made } = found;
    if (!made) {
      if (conversation && note) await this.leads.log(org, lead.id, null, "note", `New request in the same conversation: ${cut(note, 400)}`);
      return `lead ${leadCode(lead.lead_number)} already exists${conversation ? " (same conversation)" : ""}`;
    }
    await this.leads.log(org, lead.id, null, "created", `Lead ${leadCode(lead.lead_number)} created from intake`);
    await this.leads.tell(lead);
    return `lead ${leadCode(lead.lead_number)} created`;
  }

  /** The customer gets the real number of the ticket from here, never from the model. */
  private async ticket(p: Values, intake: operations_intake, conversation: conversations | null): Promise<string> {
    const org = intake.organization_id;
    if (!(await this.registry.enabled(org, "support"))) throw new Unavailable("engine not enabled for action [route_to_support]");
    const recent = conversation ? await this.lastWords(conversation.id, 5) : [];
    // The words of the customer, in their own language. What the AI wrote stands in only where there is no conversation.
    const message = recent[0] || said(p.content) || said(p.summary);
    const summary = said(p.summary);
    const reading: Reading = {
      intent: said(p.intent) || "support_request", category: said(p.category) || "Support", priority: priorityIn(p.priority) ?? "normal", sentiment: MOOD[said(p.sentiment)] ?? "neutral",
      confidence: Math.max(0.8, Number(intake.confidence_score ?? 0.9)), requires_human: Number(intake.criticality_score ?? 0) >= 0.8, reply: summary, summary,
    };
    const r = await this.support.process({
      organizationId: org, conversation, message, recent, channel: intake.channel, key: intake.id, bridge: reading, bridgeReply: said(p.bridge_reply), named: said(p.ticket), newTicket: p.new_ticket === true || said(p.new_ticket) === "true",
    });
    if (!r.success) throw new Unavailable(`engine not enabled for action [route_to_support]: ${r.reason_code}`);
    const reached = r.sent || r.ack_sent;
    return `routed to support: ${r.routing} — ticket #${r.ticket?.number}${conversation ? ` — ${reached ? "reply sent" : `reply blocked: ${r.ack ? r.ack_reason : r.reason}`}` : ""}`;
  }

  private async lastWords(conversationId: string, take: number): Promise<string[]> {
    const rows = await this.db.messages.findMany({ where: { conversation_id: conversationId, direction: "in", body: { not: null } }, orderBy: [{ created_at: "desc" }, { id: "desc" }], take, select: { body: true } });
    return rows.map((r) => r.body!.trim()).filter(Boolean);
  }

  private async conversationOf(intake: operations_intake): Promise<conversations | null> {
    return intake.conversation_id ? this.db.conversations.findFirst({ where: { id: intake.conversation_id, organization_id: intake.organization_id } }) : null;
  }
}

const ALREADY = "reply already sent";
class AlreadySent extends Error {}

/** The model says medium and critical, our tasks say normal and urgent. */
export const priorityOf = (value: unknown): string => ({ low: "low", high: "high", urgent: "urgent", critical: "urgent" })[said(value)] ?? "normal";
