import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { Db } from "../common/db";
import { parse } from "../common/http";
import { Cache } from "../common/redis";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, FACTS, LANGUAGE, Me, monthOf, round2, settingsOf } from "./support";

/** Chance of winning at each stage; the forecast multiplies by it. */
export const CHANCE: Record<string, number> = { new: 0.1, qualified: 0.3, proposal: 0.5, negotiation: 0.7, won: 1, lost: 0 };
const lang = z.enum(["ar", "en"]).default("ar");

@Controller("api/sales")
export class SalesController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly ai: AiService, private readonly cache: Cache) {}

  @Get("summary")
  async summary(@Me() me: Actor) {
    const [deals, contacts, settings] = await Promise.all([
      this.db.crm_deals.findMany({ where: { organization_id: me.org.id }, select: { stage: true, value: true, expected_close: true, closed_at: true } }),
      this.db.crm_contacts.groupBy({ by: ["status"], where: { organization_id: me.org.id }, _count: { _all: true } }),
      settingsOf(this.db, me.org.id),
    ]);
    const open = deals.filter((d) => !["won", "lost"].includes(d.stage));
    const won = deals.filter((d) => d.stage === "won");
    const lost = deals.length - open.length - won.length;
    const thisMonth = monthOf(new Date());
    const forecast = new Map<string, number>();
    for (const d of open) {
      const month = d.expected_close ? monthOf(d.expected_close) : "none";
      // A date that has passed still counts now: the deal is late, not gone.
      const key = month !== "none" && month < thisMonth ? thisMonth : month;
      forecast.set(key, (forecast.get(key) ?? 0) + Number(d.value) * CHANCE[d.stage]);
    }
    const sum = (rows: typeof deals) => round2(rows.reduce((s, d) => s + Number(d.value), 0));
    return {
      currency: settings.currency,
      open: { count: open.length, value: sum(open) },
      won_this_month: sum(won.filter((d) => d.closed_at && monthOf(d.closed_at) === thisMonth)),
      win_rate: won.length + lost ? Math.round((won.length / (won.length + lost)) * 100) : null,
      forecast: [...forecast].map(([month, value]) => ({ month, value: round2(value) })).sort((a, b) => a.month.localeCompare(b.month)),
      contacts: Object.fromEntries(contacts.map((c) => [c.status, c._count._all])),
    };
  }

  /** Everyone who wrote in the inbox and is not a contact yet. */
  @Post("import-inbox")
  @HttpCode(200)
  async importInbox(@Me() me: Actor) {
    const result = await this.cache.withLock(`import-inbox:${me.org.id}`, 60, async () => {
      const known = await this.db.crm_contacts.findMany({ where: { organization_id: me.org.id, conversation_id: { not: null } }, select: { conversation_id: true } });
      const rows = await this.db.conversations.findMany({ where: { organization_id: me.org.id, id: { notIn: known.map((k) => k.conversation_id!) } }, take: 1000 });
      const { count } = await this.db.crm_contacts.createMany({
        data: rows.map((c) => ({
          organization_id: me.org.id, conversation_id: c.id, source: c.channel, name: c.contact_name || (c.channel === "whatsapp" ? c.contact_id : `${c.channel} ${c.contact_id.slice(-6)}`),
          phone: c.channel === "whatsapp" ? c.contact_id : null,
        })),
      });
      return count;
    });
    return { imported: result ?? 0 };
  }

  @Post("deals/:id/advice")
  @HttpCode(200)
  async advice(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { language } = parse(z.object({ language: lang }), body);
    const deal = await this.records.own(resource("deals"), id, me);
    await limitAi(this.cache, me.user.id);
    const [contact, activities] = await Promise.all([
      deal.contact_id ? this.db.crm_contacts.findFirst({ where: { id: deal.contact_id, organization_id: me.org.id }, select: { name: true, company: true, status: true, notes: true, conversation_id: true } }) : null,
      this.db.crm_activities.findMany({ where: { organization_id: me.org.id, OR: [{ deal_id: id }, ...(deal.contact_id ? [{ contact_id: deal.contact_id }] : [])] }, orderBy: { created_at: "desc" }, take: 15, select: { kind: true, content: true, created_at: true } }),
    ]);
    const messages = contact?.conversation_id
      ? await this.db.messages.findMany({ where: { conversation_id: contact.conversation_id, organization_id: me.org.id }, orderBy: { created_at: "desc" }, take: 10, select: { direction: true, body: true } })
      : [];
    const data = await this.ai.json(
      `You coach a salesperson. Read the deal and say the single best next step, why, and a short message to send to the customer. ${FACTS} Answer in ${LANGUAGE[language]}. Respond ONLY as JSON: {"next_step":"","why":"","message":""}`,
      JSON.stringify({ deal: { title: deal.title, value: deal.value, stage: deal.stage, expected_close: deal.expected_close, notes: deal.notes }, contact: contact && { ...contact, conversation_id: undefined }, activities, recent_messages: messages.reverse() }),
    );
    return { next_step: String(data.next_step ?? ""), why: String(data.why ?? ""), message: String(data.message ?? "") };
  }
}
