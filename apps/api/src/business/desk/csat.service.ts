import { Injectable, Logger } from "@nestjs/common";
import type { conversations, support_sessions, support_tickets } from "@prisma/client";
import { Db } from "../../common/db";
import { DAY } from "../support";
import { ActionRegistry } from "../actions/registry";
import { deskOf, nobody, type Said, SupportDesk } from "./desk.service";
import { ratedLine, scoreIn, surveyLine } from "./rules";

/** Later than this a "3" is only a message. */
const ANSWER_DAYS = 7;
export interface Rated { score: number; outcome: "escalated" | "review_requested"; session_id: string; ticket_id: string | null; sent: boolean; reason: string | null }

/** How it went, asked of the customer and answered from the chat. No AI. */
@Injectable()
export class CsatSurvey {
  private readonly logger = new Logger("support");

  constructor(private readonly db: Db, private readonly desk: SupportDesk, private readonly registry: ActionRegistry) {}

  /** One question for one solved session. The night and the window of the network hold it back like any message we start. */
  async request(session: support_sessions, ticket: support_tickets): Promise<Said> {
    const at = await this.desk.reach(ticket);
    const said = await this.desk.say(ticket, at, { body: surveyLine(ticket.number, await this.desk.arabic(ticket.conversation_id, ticket.subject)) }, { key: `support:survey:${session.id}`, asked: true });
    if (said.sent) await this.db.support_sessions.update({ where: { id: session.id }, data: { survey_sent_at: new Date() } });
    await this.desk.log(ticket, session, "csat_survey", { sent: said.sent, reason: said.reason });
    return said;
  }

  /** Null: this is not an answer to our question, so it goes on as an ordinary message. `mayAnswer`: the agent may write in this conversation. */
  async intercept(c: conversations, content: string | null, mayAnswer: boolean): Promise<Rated | null> {
    const score = scoreIn(content);
    if (score === null) return null;
    try {
      if (!(await this.registry.enabled(c.organization_id, "support")) || !(await deskOf(this.db, c.organization_id)).is_enabled) return null;
      const session = await this.db.support_sessions.findFirst({
        where: { conversation_id: c.id, survey_sent_at: { gte: new Date(Date.now() - ANSWER_DAYS * DAY) }, survey_answered_at: null }, orderBy: { survey_sent_at: "desc" },
      });
      if (!session) return null;
      // The first of two equal messages is the answer.
      const { count } = await this.db.support_sessions.updateMany({ where: { id: session.id, survey_answered_at: null }, data: { score, score_source: "customer", survey_answered_at: new Date() } });
      if (!count) return null;
      const ticket = await this.db.support_tickets.findFirst({ where: { session_id: session.id }, orderBy: { number: "desc" } });
      if (ticket) {
        await this.db.support_tickets.update({ where: { id: ticket.id }, data: { rating: score, rated_at: new Date() } });
        await this.db.support_messages.create({ data: { organization_id: ticket.organization_id, ticket_id: ticket.id, author: "customer", sender_name: ticket.contact_name, body: content!.trim() } });
      }
      const outcome = await this.followUp(ticket, session, score, (await deskOf(this.db, c.organization_id)).csat_threshold);
      const said = mayAnswer ? await this.thank(session, ticket, outcome === "escalated") : nobody("ai_agent_off");
      return { score, outcome, session_id: session.id, ticket_id: ticket?.id ?? null, sent: said.sent, reason: said.reason };
    } catch (e) {
      this.logger.warn(`The answer to a survey was not read: ${(e as Error).message}`);
      return null;
    }
  }

  /** An unhappy customer brings the ticket back to a person; a happy one may write a review. A closed ticket stays closed: a customer cannot open it with a digit. */
  async followUp(ticket: support_tickets | null, session: support_sessions | null, score: number, threshold: number): Promise<"escalated" | "review_requested"> {
    const low = score < threshold;
    if (low) {
      if (ticket && ticket.status !== "closed") {
        await this.db.support_tickets.update({ where: { id: ticket.id }, data: { status: "escalated", solved_at: null, triage_recommendation: `Low CSAT (${score}/5) — a senior agent should follow up with the customer` } });
      }
      if (session) await this.db.support_sessions.update({ where: { id: session.id }, data: { status: "escalated" } });
    }
    if (ticket) await this.desk.alert(ticket, "ticket_csat", low ? `Ticket #${ticket.number} was rated ${score} of 5 and needs a person` : `Ticket #${ticket.number} was rated ${score} of 5. Ask for a review`, low);
    const outcome = low ? "escalated" : "review_requested";
    await this.desk.log(ticket, session, "csat_followup", { outcome, score });
    return outcome;
  }

  private async thank(session: support_sessions, ticket: support_tickets | null, low: boolean): Promise<Said> {
    if (!ticket) return nobody("no_recipient");
    const body = ratedLine(low, await this.desk.arabic(ticket.conversation_id, ticket.subject));
    const said = await this.desk.say(ticket, await this.desk.reach(ticket), { body }, { key: `support:rated:${session.id}` });
    await this.db.support_messages.create({ data: { organization_id: ticket.organization_id, ticket_id: ticket.id, author: "ai", body, delivery_status: said.sent ? "sent" : "failed", delivery_error: said.reason_human } });
    return said;
  }
}
