import { randomUUID } from "crypto";
import { Injectable } from "@nestjs/common";
import { Prisma, type support_sessions, type support_tickets } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { explain } from "../../messaging/failures";
import { canonical } from "../../messaging/messaging";
import { DONE_TICKETS, isDone, isOpenTicket, OPEN_TICKETS, PRIORITIES, REPLY_TONES, RESPONSE_MODES, SUPPORT_CHANNELS, TICKET_STATUSES } from "../../shared/support";
import { type ActionContext, refuse } from "../actions/registry";
import { PartyService } from "../crm/party.service";
import { Events } from "../events";
import { Governance } from "../hub/governance";
import { resource, reweighed, tellAssignee, unlink } from "../resources";
import { addDays, settingsOf } from "../support";
import { SupportService } from "../support.service";
import { SupportAssist } from "./assist.service";
import { CsatSurvey } from "./csat.service";
import { type DeskSettings, deskOf, LIVE_SESSION, policiesOf, SupportDesk } from "./desk.service";
import { priorityIn } from "./rules";
import { SupportSpine } from "./spine.service";
import { TicketTriage } from "./triage.service";

type Text = string | null | undefined;
type Values = Record<string, unknown>;
export interface Attached { url?: Text; name?: Text; mime?: Text; size?: number | null }
const MAX_FILES = 5;
const RANGES: Record<string, [min: number, max: number, whole: boolean]> = {
  max_auto_replies_per_conversation: [1, 20, true], kb_confidence_threshold: [0, 1, false], auto_close_resolved_hours: [1, 720, true], csat_threshold: [1, 5, true], confidence_auto: [0, 1, false], confidence_min: [0, 1, false], max_clarify_attempts: [0, 5, true],
};
const SWITCHES = ["is_enabled", "escalate_on_negative_sentiment", "escalate_on_critical_priority", "csat_enabled"];
const YEAR_MINUTES = 366 * 24 * 60;
/** Words other systems use for the same state. */
const STATUS_WORDS: Record<string, string> = { waiting_customer: "pending", resolved: "solved", ai_resolved: "ai_solved" };

/** What the team of support does with a ticket. */
@Injectable()
export class SupportWork {
  constructor(
    private readonly db: Db, private readonly cache: Cache, private readonly desk: SupportDesk, private readonly triage: TicketTriage, private readonly spine: SupportSpine, private readonly support: SupportService,
    private readonly csat: CsatSurvey, private readonly assist: SupportAssist, private readonly parties: PartyService, private readonly events: Events, private readonly governance: Governance,
  ) {}

  async ticket(org: string, id: Text): Promise<support_tickets> {
    const ticket = id ? await this.db.support_tickets.findFirst({ where: { id, organization_id: org } }) : null;
    if (!ticket) throw refuse("ticket_not_found", "This ticket no longer exists.");
    return ticket;
  }

  private async session(org: string, id: Text): Promise<support_sessions | null> {
    return id ? this.db.support_sessions.findFirst({ where: { id, organization_id: org } }) : null;
  }

  private async member(org: string, id: string): Promise<string> {
    if (!(await this.db.user_organizations.count({ where: { organization_id: org, user_id: id, disabled: false } }))) throw refuse("assignee_not_found", "Choose somebody of this workspace.");
    return id;
  }

  /* ── New tickets ────────────────────────────────────────────────────── */

  /** Written down by hand. No AI. */
  async create(ctx: ActionContext, input: { customer_name?: Text; customer_phone?: Text; customer_email?: Text; subject?: Text; priority?: Text; category?: Text; channel?: Text; assigned_to?: Text; message?: Text }) {
    const org = ctx.organizationId;
    if (!input.customer_name) throw refuse("validation_failed", "Customer name is required.", { field: "customer_name" });
    const [contact, session] = [await this.parties.find(org, { email: input.customer_email, phone: input.customer_phone }), await this.db.support_sessions.create({ data: { organization_id: org } })];
    const ticket = await this.support.open({ id: org }, {
      subject: input.subject || (input.message && cut(input.message, 200)) || input.category || input.customer_name, body: input.message, priority: priorityIn(input.priority) ?? "normal", category: input.category || null, channel: input.channel ?? "web",
      contact_name: input.customer_name, contact_phone: input.customer_phone || null, contact_email: input.customer_email || null, contact_id: contact?.id, session_id: session.id, assignee_id: input.assigned_to ? await this.member(org, input.assigned_to) : null,
    }, ctx.me?.user.id ?? null);
    await this.desk.log(ticket, null, "ticket_created", { source: "manual", status: ticket.status });
    return { id: ticket.id, ticket_id: ticket.id, ticket_number: ticket.number, name: `#${ticket.number}` };
  }

  /** The words of a customer, read by the AI and turned into a ticket. */
  async intake(ctx: ActionContext, input: { message_content?: Text; channel?: Text; customer_name?: Text; customer_email?: Text; customer_phone?: Text }) {
    const org = ctx.organizationId;
    const message = input.message_content?.trim();
    if (!message) throw refuse("empty_message", "Write the message of the customer first.");
    const channel = input.channel ?? "web";
    const me = ctx.me?.user.id ?? null;
    const [reading, s, contact] = [await this.spine.classify(org, message, channel, null, me), await deskOf(this.db, org), await this.parties.find(org, { email: input.customer_email, phone: input.customer_phone })];
    const escalated = reading.requires_human || (reading.sentiment === "angry" && s.escalate_on_negative_sentiment) || (reading.priority === "urgent" && s.escalate_on_critical_priority);
    const ticket = await this.support.open({ id: org }, {
      subject: cut(message, 200), body: message, channel, contact_name: input.customer_name || null, contact_email: input.customer_email || null, contact_phone: input.customer_phone || null, contact_id: contact?.id, status: escalated ? "escalated" : "open", reading,
    }, me);
    if (escalated) await this.desk.alert(ticket, "ticket_escalated", `Ticket #${ticket.number} was escalated and needs a person`);
    await this.desk.log(ticket, null, "ticket_created", { source: "direct", status: ticket.status, escalated });
    return {
      success: true, ticket: { id: ticket.id, number: ticket.number, status: ticket.status, name: `#${ticket.number}` }, escalated, ai_response: reading.reply, ai_failure: Boolean(reading.ai_failure),
      analysis: { intent: reading.intent, category: reading.category, priority: reading.priority, sentiment: reading.sentiment, triage_score: ticket.triage_score, triage_band: ticket.triage_band, recommendation: ticket.triage_recommendation },
    };
  }

  /** From an automation or a job, in the name of a customer. */
  async receive(ctx: ActionContext, input: { conversation_id?: Text; ticket_id?: Text; message_content?: Text; channel?: Text; contact_name?: Text; contact_email?: Text; contact_phone?: Text; intake_id?: Text }) {
    const org = ctx.organizationId;
    const message = input.message_content?.trim();
    if (!message) throw refuse("empty_message", "Write the message of the customer first.");
    const ticket = input.ticket_id ? await this.ticket(org, input.ticket_id) : null;
    const id = ticket?.conversation_id ?? input.conversation_id;
    const conversation = id ? await this.db.conversations.findFirst({ where: { id, organization_id: org } }) : null;
    return this.handled(await this.spine.process({ organizationId: org, ticket, conversation, message, channel: input.channel, contact: { name: input.contact_name, email: input.contact_email, phone: input.contact_phone }, key: input.intake_id ?? randomUUID() }));
  }

  private handled<T extends { success: boolean; reason_code?: string }>(result: T): T {
    if (!result.success) throw refuse(result.reason_code!, "Support is paused in its settings. Switch it on to answer from here.");
    return result;
  }

  /* ── Work on a ticket ───────────────────────────────────────────────── */

  /** What is not known is left as it is, and an empty subject changes nothing. */
  async update(ctx: ActionContext, input: { ticket_id?: Text; subject?: Text; priority?: Text; category?: Text; channel?: Text; ticket_status?: Text; assigned_to?: Text }) {
    const org = ctx.organizationId;
    const old = await this.ticket(org, input.ticket_id);
    const data: Prisma.support_ticketsUncheckedUpdateInput = {};
    if (input.subject) data.subject = input.subject;
    const priority = priorityIn(input.priority);
    if (priority) data.priority = priority;
    if (input.category !== undefined) data.category = input.category || null;
    // The screen sends the channel back with every change, in its general name.
    if (input.channel && [...SUPPORT_CHANNELS, "phone"].includes(input.channel) && canonical(input.channel) !== canonical(old.channel)) data.channel = input.channel;
    const status = STATUS_WORDS[input.ticket_status ?? ""] ?? input.ticket_status;
    if (status && TICKET_STATUSES.includes(status)) {
      data.status = status;
      data.solved_at = isDone(status) ? (old.solved_at ?? new Date()) : null;
    }
    if (input.assigned_to !== undefined) data.assignee_id = input.assigned_to ? await this.member(org, input.assigned_to) : null;
    const changed = Object.keys(data).filter((k) => k !== "solved_at");
    if (!changed.length) return { status: "ok", changed: [] };
    const row = await this.db.$transaction(async (tx) => tx.support_tickets.update({ where: { id: old.id }, data: { ...data, ...(priority && priority !== old.priority ? await reweighed(tx, priority, old) : {}) } }));
    if (row.assignee_id !== old.assignee_id) await tellAssignee(this.events, row, ctx.me?.user.id ?? null);
    await this.desk.log(row, null, "update", { changed, ...(data.status ? { old_status: old.status, new_status: row.status } : {}) });
    if (isDone(row.status) && !isDone(old.status)) await this.solved(row);
    return { status: "ok", changed, id: row.id, name: `#${row.number}` };
  }

  async remove(ctx: ActionContext, id: Text) {
    const ticket = await this.ticket(ctx.organizationId, id);
    const said = await this.db.support_messages.findMany({ where: { ticket_id: ticket.id }, select: { id: true } });
    await this.db.$transaction(async (tx) => {
      await tx.support_action_log.create({ data: { organization_id: ticket.organization_id, ticket_id: ticket.id, session_id: ticket.session_id, action: "delete", details: { ticket_number: ticket.number } } });
      await tx.support_vectors.deleteMany({ where: { id: { in: said.map((m) => m.id) } } });
      await unlink(tx, resource("tickets").links ?? [], ticket.organization_id, ticket.id);
      await tx.support_tickets.delete({ where: { id: ticket.id } });
    });
    return { status: "ok", id: ticket.id, name: `#${ticket.number}` };
  }

  /** The attempt always stays on the ticket, with what became of it. Only an answer that went out counts as the first one. */
  async reply(ctx: ActionContext, input: { ticket_id?: Text; message?: Text; approved?: boolean | null; attachments?: Attached[] | null }) {
    const ticket = await this.ticket(ctx.organizationId, input.ticket_id);
    if (ticket.status === "escalated" && !input.approved) throw refuse("requires_approval", "This ticket is escalated. Approve the reply before it is sent.", { requires_approval: true });
    const files = (input.attachments ?? []).slice(0, MAX_FILES).filter((a) => a.url?.trim()).map((a) => ({ url: a.url!.trim(), name: a.name?.trim() || "file", mime: a.mime ?? null, size: a.size ?? null }));
    const body = input.message?.trim() ?? "";
    if (!body && !files.length) throw refuse("empty_message", "Write a message or attach a file first.");
    const userId = ctx.me?.user.id;
    const row = await this.db.support_messages.create({ data: { organization_id: ticket.organization_id, ticket_id: ticket.id, author: "team", user_id: userId, sender_name: ctx.me?.user.name, body, attachments: files.length ? files : undefined } });
    const attachments = files.map((f) => ({ url: f.url, name: f.name, kind: f.mime?.startsWith("image/") ? "image" : "file" }));
    const said = await this.desk.say(ticket, await this.desk.reach(ticket), { body, ...(attachments.length ? { attachments } : {}) }, userId ? { userId } : { key: `support:reply:${row.id}` });
    await this.db.support_messages.update({ where: { id: row.id }, data: { delivery_status: said.sent ? "sent" : "failed", delivery_error: said.reason_human } });
    if (said.sent) await this.db.support_tickets.update({ where: { id: ticket.id }, data: { first_reply_at: ticket.first_reply_at ?? new Date(), ...(ticket.status === "open" ? { status: "in_progress" } : {}) } });
    await this.desk.log(ticket, null, "send_reply", { sent: said.sent, reason: said.reason, channel: said.channel });
    return { success: true, id: ticket.id, name: `#${ticket.number}`, ...said };
  }

  /** What the customer said on the phone, or somewhere else: it goes the same way as a message that came in. */
  async followUp(ctx: ActionContext, input: { ticket_id?: Text; message_content?: Text; sender_name?: Text }) {
    const org = ctx.organizationId;
    const ticket = await this.ticket(org, input.ticket_id);
    const message = input.message_content?.trim();
    if (!message) throw refuse("empty_message", "Write the message of the customer first.");
    const at = await this.desk.reach(ticket);
    const r = this.handled(await this.spine.process({
      organizationId: org, ticket, conversation: at?.conversation, message, channel: at?.channel ?? ticket.channel, contact: { name: input.sender_name || ticket.contact_name, email: ticket.contact_email, phone: ticket.contact_phone }, key: `desk-${randomUUID()}`, userId: ctx.me?.user.id,
    }));
    const now = await this.db.support_tickets.findUnique({ where: { id: ticket.id } });
    const session = await this.session(org, now?.session_id);
    const human = (reason: string | null | undefined) => (reason ? explain(reason, null, at?.channel) : null);
    return {
      success: true, classification: r.classification, reopened: Boolean(r.reopened), action: r.follow_up, reply: r.reply ?? "", sent: Boolean(r.sent), reason: r.reason ?? null, reason_human: human(r.reason), ack: r.ack ?? null, ack_sent: Boolean(r.ack_sent), ack_reason: r.ack_reason ?? null,
      ack_reason_human: human(r.ack_reason), priority_raised: Boolean(r.priority_raised), ticket: { ...r.ticket!, name: `#${ticket.number}` }, auto_reply_count: session?.auto_reply_count ?? 0,
    };
  }

  /** The matter is over. The manager gives a score, or leaves it to the customer. */
  async resolve(ctx: ActionContext, input: { ticket_id?: Text; session_id?: Text; satisfaction_score?: number | null; resolution_note?: Text }) {
    const org = ctx.organizationId;
    const score = input.satisfaction_score ?? 0;
    const bad = () => refuse("invalid_score", "Choose a score from 1 to 5. There is no way to ask this customer.");
    if (score < 0 || score > 5) throw bad();
    let session = await this.session(org, input.session_id);
    const ticket = input.ticket_id ? await this.ticket(org, input.ticket_id) : session && (await this.db.support_tickets.findFirst({ where: { organization_id: org, session_id: session.id }, orderBy: { number: "desc" } }));
    if (!session && ticket) session = (await this.session(org, ticket.session_id)) ?? null;
    if (!session && !ticket) throw refuse("session_not_found", "This session no longer exists.");
    const s = await deskOf(this.db, org);
    const ask = !score && s.csat_enabled && ticket !== null && (await this.desk.reach(ticket)) !== null;
    if (!score && !ask) throw bad();
    const over = refuse("already_resolved", "This was already solved.");
    if (ticket ? isDone(ticket.status) : !LIVE_SESSION.includes(session!.status)) throw over;
    // Opened by hand, or opened again after it was solved.
    if (!session || !LIVE_SESSION.includes(session.status)) session = await this.db.support_sessions.create({ data: { organization_id: org, conversation_id: ticket!.conversation_id, mode: s.response_mode } });

    // Of two people who press at once, one solves it, so nobody is asked twice.
    const won = await this.db.$transaction(async (tx) => {
      if (ticket && !(await tx.support_tickets.updateMany({ where: { id: ticket.id, status: { in: OPEN_TICKETS } }, data: { status: "solved", solved_at: new Date(), session_id: session.id } })).count) return 0;
      return (await tx.support_sessions.updateMany({
        where: { id: session.id, status: { in: LIVE_SESSION } }, data: { status: "resolved", score: score || null, score_source: score ? "agent" : null, resolution_note: input.resolution_note || null, resolved_at: new Date(), resolved_by: ctx.me?.user.id },
      })).count;
    });
    if (!won) throw over;
    const csat_triggered = score > 0 && s.csat_enabled && score < s.csat_threshold;
    if (csat_triggered && ticket) await this.desk.alert(ticket, "ticket_csat", `Ticket #${ticket.number} was rated ${score} of 5 and needs a person`, true);
    if (ticket) await this.solved({ ...ticket, status: "solved" });
    const survey = ask ? await this.csat.request(session, { ...ticket!, session_id: session.id }) : null;
    await this.desk.log(ticket, session, "resolve", { score: score || null, csat_triggered, survey_sent: survey?.sent ?? false });
    return { success: true, id: ticket?.id, name: ticket && `#${ticket.number}`, csat_triggered, survey_sent: survey?.sent ?? false, survey_reason: survey?.reason ?? null, survey_reason_human: survey?.reason_human ?? null };
  }

  private solved(t: support_tickets): Promise<unknown> {
    return this.events.emit(t.organization_id, "ticket.solved", { ticket_id: t.id, conversation_id: t.conversation_id, contact_id: t.contact_id, name: t.contact_name, title: t.subject, email: t.contact_email });
  }

  async rated(ctx: ActionContext, input: { ticket_id?: Text; session_id?: Text; satisfaction_score?: number | null; threshold?: number | null }) {
    const score = input.satisfaction_score ?? 0;
    if (score <= 0) return { action: "none" };
    if (score > 5) throw refuse("invalid_score", "Choose a score from 1 to 5.");
    const ticket = input.ticket_id ? await this.ticket(ctx.organizationId, input.ticket_id) : null;
    return { action: await this.csat.followUp(ticket, (await this.session(ctx.organizationId, input.session_id)) ?? (await this.session(ctx.organizationId, ticket?.session_id)), score, input.threshold ?? (await deskOf(this.db, ctx.organizationId)).csat_threshold) };
  }

  /** The next colleague hears about it at once; the summary stays with the ticket. */
  async handoff(ctx: ActionContext, input: { ticket_id?: Text; assignee_id?: Text }) {
    const org = ctx.organizationId;
    const ticket = await this.ticket(org, input.ticket_id);
    const assignee_id = input.assignee_id ? await this.member(org, input.assignee_id) : null;
    const { ai_failure, ai_error, ...told } = await this.assist.handoff(ticket, ctx.me?.user.id ?? null);
    const now = assignee_id ? await this.db.support_tickets.update({ where: { id: ticket.id }, data: { assignee_id } }) : ticket;
    await this.desk.alert(now, "ticket_handoff", `Ticket #${ticket.number} was handed over: ${told.summary}`);
    await this.desk.log(now, null, "handoff", { summary: told.summary, assignee_id });
    return { success: true, id: ticket.id, name: `#${ticket.number}`, ...told, ai_failure, ai_error };
  }

  /* ── Numbers ────────────────────────────────────────────────────────── */

  async breaches(org: string, details: boolean) {
    const breaches = await this.triage.breaches(org);
    return { success: true, breaches_found: breaches.length, breaches: details ? breaches : null };
  }

  async risks(org: string, share?: number) {
    return { success: true, ...(await this.triage.risks(org, share)) };
  }

  /** Of a ticket as it is, or as it would be with another mood or priority. */
  async score(org: string, input: { ticket_id?: Text; contact_id?: Text; classification?: { sentiment?: Text; priority?: Text } | null }) {
    const ticket = input.ticket_id ? await this.ticket(org, input.ticket_id) : null;
    const contact = input.contact_id ? await this.db.crm_contacts.findFirst({ where: { id: input.contact_id, organization_id: org }, select: { id: true } }) : null;
    return { success: true, ...(await this.triage.score(org, ticket, { sentiment: input.classification?.sentiment ?? undefined, priority: priorityIn(input.classification?.priority) ?? undefined, contact_id: contact?.id })) };
  }

  dashboard(org: string, days: number) {
    return this.cache.remember(`support-dashboard:${org}:${days}`, 15, () => this.count(org, days));
  }

  private async count(org: string, days: number) {
    const from = addDays(new Date(), -days);
    const own = { organization_id: org, merged_into: null };
    const now = Date.now();
    const slim = { id: true, number: true, subject: true, status: true, priority: true, category: true, contact_name: true, created_at: true, assignee_id: true, first_reply_at: true, due_at: true, resolution_due_at: true } as const;
    const [open, resolved, sessions, answered, rated, period, newest, settings, policies] = await Promise.all([
      this.db.support_tickets.findMany({ where: { ...own, status: { in: OPEN_TICKETS } }, orderBy: { number: "desc" }, take: 5000, select: slim }), this.db.support_tickets.count({ where: { ...own, status: { in: DONE_TICKETS }, solved_at: { gte: from } } }),
      this.db.support_sessions.findMany({ where: { organization_id: org, score: { not: null }, resolved_at: { gte: from } }, select: { id: true, score: true } }), this.db.support_tickets.findMany({ where: { ...own, first_reply_at: { not: null }, created_at: { gte: from } }, take: 10_000, select: { created_at: true, first_reply_at: true } }),
      this.db.support_tickets.findMany({ where: { ...own, rating: { not: null }, rated_at: { gte: from } }, select: { rating: true, session_id: true } }), this.db.support_tickets.findMany({ where: { ...own, created_at: { gte: from } }, take: 10_000, select: { status: true, channel: true, intent: true } }),
      this.db.support_tickets.findMany({ where: own, orderBy: { number: "desc" }, take: 10, select: slim }), deskOf(this.db, org), policiesOf(this.db, org),
    ]);
    const average = (n: number[], digits: number) => (n.length ? Math.round((n.reduce((a, b) => a + b, 0) / n.length) * 10 ** digits) / 10 ** digits : null);
    // A score of the customer stands on the session and on the ticket: once is enough.
    const counted = new Set(sessions.map((s) => s.id));
    const scores = [...sessions.map((s) => s.score!), ...rated.filter((t) => !t.session_id || !counted.has(t.session_id)).map((t) => t.rating!)];
    const by = (key: "channel" | "intent") => Object.entries(period.reduce<Record<string, number>>((all, t) => {
      const name = key === "channel" ? canonical(t.channel) : (t.intent ?? "");
      return name ? { ...all, [name]: (all[name] ?? 0) + 1 } : all;
    }, {})).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 8);
    const is = (...status: string[]) => period.filter((t) => status.includes(t.status)).length;
    const left = open.map((t) => ({ ...t, due: (t.first_reply_at ? null : t.due_at) ?? t.resolution_due_at })).filter((t) => t.due).map((t) => ({ ...t, minutes_left: Math.round((t.due!.getTime() - now) / 60_000) })).sort((a, b) => a.minutes_left - b.minutes_left);
    const owners = open.reduce<Record<string, number>>((all, t) => (t.assignee_id ? { ...all, [t.assignee_id]: (all[t.assignee_id] ?? 0) + 1 } : all), {});
    const busiest = Object.entries(owners).sort(([, a], [, b]) => b - a).slice(0, 4);
    const people = await this.db.users.findMany({ where: { id: { in: [...busiest.map(([id]) => id), ...newest.flatMap((t) => t.assignee_id ?? [])] }, deleted_at: undefined }, select: { id: true, name: true } });
    const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name ?? null;
    const total = period.length;
    const auto = is("ai_solved");
    return {
      success: true, days,
      stats: {
        open: open.length, resolved_period: resolved, avg_first_response_min: average(answered.map((t) => (t.first_reply_at!.getTime() - t.created_at.getTime()) / 60_000), 1), csat_avg: average(scores, 2), sla_policies: Object.keys(policies).length,
        escalated: open.filter((t) => t.status === "escalated").length, auto_resolved: auto, deflection_rate: total ? Math.round((auto / total) * 100) : 0, sla_at_risk: left.filter((t) => t.minutes_left <= 30).length, total,
      },
      funnel: { incoming: total, auto, human: total - auto, escalated: is("escalated") },
      mix: { auto, agent: is("solved", "closed"), progress: is("open", "in_progress", "pending"), escalated: is("escalated") },
      by_channel: by("channel"), by_intent: by("intent"),
      recent_tickets: newest.map((t) => ({ ...t, assignee: nameOf(t.assignee_id) })), at_risk: left.filter((t) => t.minutes_left <= 90).slice(0, 5).map(({ id, number, subject, minutes_left }) => ({ id, number, subject, minutes_left })),
      workload: busiest.map(([id, value]) => ({ name: nameOf(id) ?? "—", value })), settings,
    };
  }

  /* ── Settings ───────────────────────────────────────────────────────── */

  async settings(org: string) {
    const [settings, policies, { sla_hours }] = await Promise.all([deskOf(this.db, org), policiesOf(this.db, org), settingsOf(this.db, org)]);
    const hours = { urgent: 4, high: 8, normal: 24, low: 72, ...((sla_hours ?? {}) as Record<string, number>) };
    return { settings, sla: PRIORITIES.map((priority) => ({ priority, own: Boolean(policies[priority]), first_response_minutes: policies[priority]?.first_response_minutes ?? Math.round(hours[priority] * 60), resolution_minutes: policies[priority]?.resolution_minutes ?? null })) };
  }

  async saveSettings(ctx: ActionContext, sent: Values, understood: boolean) {
    const org = ctx.organizationId;
    const range = (field: string, extra: Values = {}) => refuse("invalid_setting_range", "This value is outside the allowed range.", { field, ...extra });
    const data: Values = {};
    for (const [key, value] of Object.entries(sent)) {
      if (Object.hasOwn(RANGES, key)) {
        const [min, max, whole] = RANGES[key];
        const n = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
        if (!(n >= min && n <= max) || (whole && !Number.isInteger(n))) throw range(key, { min, max });
        data[key] = n;
      } else if (SWITCHES.includes(key)) {
        if (typeof value !== "boolean") throw range(key);
        data[key] = value;
      } else if (key === "response_mode") {
        if (!(RESPONSE_MODES as readonly unknown[]).includes(value)) throw range(key);
        data[key] = value;
      } else if (key === "enabled_channels") {
        if (value !== null && !(Array.isArray(value) && value.every((c) => typeof c === "string" && SUPPORT_CHANNELS.includes(canonical(c))))) throw range(key);
        data[key] = value === null ? null : [...new Set((value as string[]).map((c) => canonical(c)))];
      } else if (key === "ai_instructions") {
        const said = (value ?? {}) as Values;
        const tone = said.reply_tone ?? "professional";
        const addendum = said.system_addendum ?? "";
        if (typeof said !== "object" || !(REPLY_TONES as readonly unknown[]).includes(tone) || typeof addendum !== "string" || addendum.length > 4000) throw range(key);
        data[key] = { reply_tone: tone, system_addendum: addendum.trim() };
      } else throw refuse("unknown_setting_key", "There is no such setting.", { field: key });
    }
    if (data.is_enabled === false && !understood) throw refuse("confirmation_required", "Customers get no answers from support while it is off. Confirm that you want this.");
    const old = (await deskOf(this.db, org)) as unknown as Values;
    const changed_keys = Object.keys(data).filter((k) => steady(old[k]) !== steady(data[k]));
    if (!changed_keys.length) return { status: "saved", changed_keys };
    const values = Object.fromEntries(changed_keys.map((k) => [k, data[k] === null ? Prisma.DbNull : data[k]])) as Partial<DeskSettings> as Prisma.support_settingsUncheckedUpdateInput;
    await this.db.support_settings.upsert({ where: { organization_id: org }, create: { ...values, organization_id: org } as Prisma.support_settingsUncheckedCreateInput, update: values });
    await this.cache.forget(`support-dashboard:${org}:30`);
    const audit_log_id = await this.governance.log({ organizationId: org, channel: null }, "allowed", "save_settings", { engine: "support", payload: { changed_keys, actor: ctx.me?.user.id ?? null } });
    return { status: "saved", changed_keys, audit_log_id };
  }

  /** For the tickets of tomorrow: what was promised on a ticket stays. */
  async savePolicy(ctx: ActionContext, sent: Values) {
    const priority = priorityIn(sent.priority);
    if (!priority) throw refuse("invalid_priority", "Choose a priority.");
    const minutes = (v: unknown) => (typeof v === "number" || typeof v === "string" ? Math.trunc(Number(v)) : 0);
    const [first, solution] = [minutes(sent.first_response_target ?? sent.first_response_minutes), minutes(sent.resolution_target ?? sent.resolution_minutes)];
    if (![first, solution].every((m) => m >= 1 && m <= YEAR_MINUTES)) throw refuse("invalid_targets", "Write both times in minutes, at least 1.");
    const organization_id = ctx.organizationId;
    const data = { name: cut(String(sent.policy_name || `${priority[0].toUpperCase()}${priority.slice(1)} priority`), 100), first_response_minutes: first, resolution_minutes: solution };
    await this.db.support_sla_policies.upsert({ where: { organization_id_priority: { organization_id, priority } }, create: { organization_id, priority, ...data }, update: data });
    return { status: "saved", priority };
  }

  /** What the page of a ticket shows beside its messages. */
  async beside(ticket: support_tickets) {
    const [at, session, log, triage, s] = await Promise.all([
      this.desk.reach(ticket),
      this.session(ticket.organization_id, ticket.session_id), this.db.support_action_log.findMany({ where: { ticket_id: ticket.id }, orderBy: { created_at: "desc" }, take: 30, select: { id: true, action: true, details: true, created_at: true } }),
      this.triage.score(ticket.organization_id, ticket), deskOf(this.db, ticket.organization_id),
    ]);
    return { session: session && { id: session.id, status: session.status, mode: session.mode, score: session.score, score_source: session.score_source, auto_reply_count: session.auto_reply_count, survey_sent_at: session.survey_sent_at }, log: log.reverse(), triage, desk: { csat_enabled: s.csat_enabled, csat_threshold: s.csat_threshold }, reach: at && { channel: at.channel, conversation: at.conversation !== null }, open: isOpenTicket(ticket.status) };
  }
}

/** The database gives the keys of an object back in its own order. */
const steady = (value: unknown): string => JSON.stringify(value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)) : (value ?? null));
