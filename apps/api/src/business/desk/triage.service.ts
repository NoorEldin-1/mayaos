import { Injectable, Logger } from "@nestjs/common";
import type { Prisma, support_tickets } from "@prisma/client";
import { Db } from "../../common/db";
import { bandFor, CLOSEABLE, isOpenTicket, OPEN_TICKETS } from "../../shared/support";
import { ChannelSender } from "../../messaging/sender.service";
import { ActionRegistry } from "../actions/registry";
import { Events } from "../events";
import { both } from "../hub/governance";
import { slaFrom } from "../resources";
import { DAY, settingsOf } from "../support";
import { deskOf, type Policies, policiesOf, SupportDesk } from "./desk.service";
import { advice, factorsOf, scoreOf } from "./rules";

const MINUTE = 60_000;
/** How the department is called in the pages of the employees. */
export const SUPPORT_TEAMS = ["support", "customer support", "customer service", "customer care", "الدعم", "الدعم الفني", "خدمة العملاء", "دعم العملاء"];
export type Window = "first_response" | "resolution";
export interface Breach { ticket_id: string; ticket_number: number; policy: string; type: Window; breached_at: string }
export interface AtRisk { ticket_id: string; ticket_number: number; sla_type: Window; deadline: string; minutes_left: number }

/** How soon a ticket needs somebody, who that is, and whether it is about to be too late. No AI. */
@Injectable()
export class TicketTriage {
  private readonly logger = new Logger("support");

  constructor(private readonly db: Db, private readonly desk: SupportDesk, private readonly events: Events, private readonly sender: ChannelSender, private readonly registry: ActionRegistry) {}

  /** What a new ticket gets before it is written. The deadlines stay what they were on this day, also when the rules change. */
  async start(org: string, t: { priority: string; sentiment?: string | null; contact_id?: string | null; assignee_id?: string | null }) {
    const [{ sla_hours }, policies, before] = await Promise.all([settingsOf(this.db, org), policiesOf(this.db, org), t.contact_id ? this.db.support_tickets.count({ where: { organization_id: org, contact_id: t.contact_id } }) : 0]);
    const score = scoreOf(factorsOf(t.sentiment ?? null, t.priority, before));
    const band = bandFor(score, t.priority);
    const policy = policies[t.priority];
    const now = Date.now();
    return {
      triage_score: score, triage_band: band, triage_recommendation: advice(band, t.sentiment ?? null, t.priority), assignee_id: t.assignee_id ?? (await this.freest(org)),
      due_at: policy ? new Date(now + policy.first_response_minutes * MINUTE) : slaFrom(t.priority, sla_hours), resolution_due_at: policy ? new Date(now + policy.resolution_minutes * MINUTE) : null,
    };
  }

  /** With the ticket as it stands, or as somebody says it is. */
  async score(org: string, ticket: support_tickets | null, said: { sentiment?: string | null; priority?: string; contact_id?: string | null } = {}) {
    const priority = said.priority ?? ticket?.priority ?? "normal";
    const contact_id = said.contact_id ?? ticket?.contact_id;
    const [tickets, policies] = await Promise.all([contact_id ? this.db.support_tickets.count({ where: { organization_id: org, contact_id } }) : 0, policiesOf(this.db, org)]);
    const factors = factorsOf(said.sentiment ?? ticket?.sentiment ?? null, priority, tickets, ticket && isOpenTicket(ticket.status) ? slaRisk(ticket, policies) : 0);
    const triage_score = scoreOf(factors);
    return { triage_score, band: bandFor(triage_score, priority), factors };
  }

  /** After something about it changed. */
  async refresh(ticket: support_tickets): Promise<support_tickets> {
    const { triage_score, band } = await this.score(ticket.organization_id, ticket);
    return this.db.support_tickets.update({ where: { id: ticket.id }, data: { triage_score, triage_band: band, triage_recommendation: advice(band, ticket.sentiment, ticket.priority) } });
  }

  /** The person of the support department with the fewest open tickets. Nobody when there is no such person: a name is never made up. */
  private async freest(org: string): Promise<string | null> {
    const team = await this.team(org);
    if (!team.length) return null;
    const load = await this.db.support_tickets.groupBy({ by: ["assignee_id"], where: { organization_id: org, assignee_id: { in: team }, status: { in: OPEN_TICKETS } }, _count: { _all: true } });
    const open = (id: string) => load.find((l) => l.assignee_id === id)?._count._all ?? 0;
    return [...team].sort((a, b) => open(a) - open(b))[0];
  }

  /** Employees of support who can sign in here. Others could not open the ticket. */
  async team(org: string): Promise<string[]> {
    const rows = await this.db.hr_employees.findMany({ where: { organization_id: org, status: "active", user_id: { not: null } }, orderBy: { created_at: "asc" }, select: { user_id: true, department: true } });
    const ids = rows.filter((r) => SUPPORT_TEAMS.includes((r.department ?? "").trim().toLowerCase())).map((r) => r.user_id!);
    const members = await this.db.user_organizations.findMany({ where: { organization_id: org, disabled: false, user_id: { in: ids } }, select: { user_id: true } });
    return ids.filter((id) => members.some((m) => m.user_id === id));
  }

  /** The bell already rang; the person may be away from the computer. Nothing here may stop a ticket. */
  async reachAssignee(ticketId: string): Promise<void> {
    const t = await this.db.support_tickets.findUnique({ where: { id: ticketId } });
    const employee = t?.assignee_id && (await this.db.hr_employees.findFirst({ where: { organization_id: t.organization_id, user_id: t.assignee_id, status: "active" }, select: { email: true, phone: true } }));
    if (!t || !employee) return;
    const org = t.organization_id;
    const who = t.contact_name?.trim();
    const about = t.category || t.subject;
    const body = both(`Ticket #${t.number} was assigned to you. ${who || "A customer"} is waiting: ${about}`, `التذكرة رقم #${t.number} أُسندت إليك. ${who || "عميل"} في الانتظار: ${about}`);
    const send = async (channel: string, to: string | null) => {
      if (!to?.trim()) return;
      const outcome = await this.sender.send(org, channel, to, { subject: `[#${t.number}] ${t.subject}`, body }, { ignoreQuiet: true, ignoreThrottle: true, key: `ticket-assigned:${channel}:${t.id}:${t.assignee_id}` }).catch((e: Error) => ({ sent: false, error: e.message }));
      if (!outcome.sent) this.logger.warn(`#${t.number}: the assignee was not reached by ${channel}: ${outcome.error}`);
    };
    if (await this.sender.emailReady(org)) await send(await this.sender.emailChannel(org), employee.email);
    if (await this.db.integrations.count({ where: { organization_id: org, identifier: "whatsapp", disabled: false } })) await send("whatsapp", employee.phone);
  }

  /* ── Too late, or nearly ────────────────────────────────────────────── */

  async breaches(org: string, now = Date.now()): Promise<Breach[]> {
    const policies = await policiesOf(this.db, org);
    return (await this.open(org)).flatMap((t) => windowsOf(t, policies).filter((w) => w.due < now).map((w) => ({ ticket_id: t.id, ticket_number: t.number, policy: t.priority, type: w.type, breached_at: new Date(w.due).toISOString() })));
  }

  /** Most of the time is used up and nothing was missed yet. The least time left comes first. */
  async risks(org: string, share = 0.8, now = Date.now()): Promise<{ at_risk: AtRisk[]; at_risk_count: number }> {
    const policies = await policiesOf(this.db, org);
    const at_risk = (await this.open(org)).flatMap((t) =>
      windowsOf(t, policies).filter((w) => w.whole > 0 && now < w.due && (now - t.created_at.getTime()) / w.whole >= share)
        .map((w) => ({ ticket_id: t.id, ticket_number: t.number, sla_type: w.type, deadline: new Date(w.due).toISOString(), minutes_left: Math.round((w.due - now) / MINUTE) })));
    return { at_risk: at_risk.sort((a, b) => a.minutes_left - b.minutes_left), at_risk_count: new Set(at_risk.map((r) => r.ticket_id)).size };
  }

  private open(org: string): Promise<support_tickets[]> {
    return this.db.support_tickets.findMany({ where: { organization_id: org, status: { in: OPEN_TICKETS }, merged_into: null } });
  }

  /** Every some minutes, in each workspace with an open ticket. The team hears about each deadline once. */
  async watch(): Promise<void> {
    const orgs = await this.db.support_tickets.findMany({ where: { OR: [{ status: { in: OPEN_TICKETS } }, { sla_at_risk: true }] }, distinct: ["organization_id"], select: { organization_id: true } });
    for (const { organization_id } of orgs) await this.eachOrg(organization_id, () => this.watchOne(organization_id));
  }

  private async watchOne(org: string): Promise<void> {
    const now = Date.now();
    const { at_risk } = await this.risks(org);
    const ids = [...new Set(at_risk.map((r) => r.ticket_id))];
    await this.db.support_tickets.updateMany({ where: { organization_id: org, id: { in: ids }, sla_at_risk: false }, data: { sla_at_risk: true } });
    await this.db.support_tickets.updateMany({ where: { organization_id: org, id: { notIn: ids }, sla_at_risk: true }, data: { sla_at_risk: false } });
    // What was missed long ago is on the screen. Nobody needs a hundred bells about it on the first day.
    const missed = (await this.breaches(org, now)).filter((b) => Date.parse(b.breached_at) > now - DAY);
    const news = [...missed.map((b) => ({ id: b.ticket_id, action: "sla_breach", type: b.type })), ...at_risk.map((r) => ({ id: r.ticket_id, action: "sla_at_risk", type: r.sla_type }))];
    const told = news.length ? await this.db.support_action_log.findMany({ where: { organization_id: org, ticket_id: { in: news.map((n) => n.id) }, action: { in: ["sla_breach", "sla_at_risk"] } } }) : [];
    for (const { id, action, type } of news) {
      if (told.some((l) => l.ticket_id === id && l.action === action && (l.details as Prisma.JsonObject).type === type)) continue;
      const ticket = await this.db.support_tickets.findUniqueOrThrow({ where: { id } });
      await this.desk.log(ticket, null, action, { type });
      const what = type === "first_response" ? "first reply" : "solution";
      await this.desk.alert(ticket, `ticket_${action}`, action === "sla_breach" ? `Ticket #${ticket.number} missed its deadline: ${what}` : `Ticket #${ticket.number} is close to its deadline: ${what}`, action === "sla_breach");
    }
  }

  /** A solved ticket is closed once the time for "one more thing" is over. */
  async closeSolved(): Promise<void> {
    const orgs = await this.db.support_tickets.findMany({ where: { status: { in: CLOSEABLE } }, distinct: ["organization_id"], select: { organization_id: true } });
    for (const { organization_id } of orgs) {
      await this.eachOrg(organization_id, async () => {
        const hours = (await deskOf(this.db, organization_id)).auto_close_resolved_hours;
        await this.db.support_tickets.updateMany({ where: { organization_id, status: { in: CLOSEABLE }, solved_at: { lte: new Date(Date.now() - hours * 3_600_000) } }, data: { status: "closed" } });
      });
    }
  }

  /** One workspace in trouble does not stop the others. */
  private async eachOrg(org: string, work: () => Promise<void>): Promise<void> {
    try {
      if (await this.registry.enabled(org, "support")) await work();
    } catch (e) {
      this.logger.error(`${org}: ${(e as Error).message}`);
    }
  }
}

/** The deadlines that still count. The ones written on the ticket win; an old ticket without them follows the rule of today. */
function windowsOf(t: support_tickets, policies: Policies): { type: Window; due: number; whole: number }[] {
  const from = t.created_at.getTime();
  const policy = policies[t.priority];
  const window = (type: Window, stored: Date | null, minutes: number | undefined) => {
    const due = stored?.getTime() ?? (minutes ? from + minutes * MINUTE : null);
    return due === null ? [] : [{ type, due, whole: due - from }];
  };
  return [...(t.first_reply_at ? [] : window("first_response", t.due_at, policy?.first_response_minutes)), ...window("resolution", t.resolution_due_at, policy?.resolution_minutes)];
}

function slaRisk(t: support_tickets, policies: Policies): number {
  const gone = Date.now() - t.created_at.getTime();
  return Math.max(0, ...windowsOf(t, policies).filter((w) => w.whole > 0).map((w) => (gone >= w.whole ? 25 : gone >= 0.8 * w.whole ? 15 : 0)));
}
