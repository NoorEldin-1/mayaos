import type { crm_contacts } from "@prisma/client";
import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { randomString } from "../common/crypto";
import { ApiError, cut, invalid, parse } from "../common/http";
import { Cache } from "../common/redis";
import { canonical, EMAIL, hasAddress } from "../messaging/messaging";
import { ActionRegistry } from "./actions/registry";
import { emailKey, phoneTail } from "./crm/contact-key";
import { CustomersService, leadCode } from "./crm/customers.service";
import { chanceOf, isClosed, PIPELINE, STAGES, stageChange } from "./crm/deal-rules";
import { ProposalsService } from "./crm/proposals.service";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, addDays, FACTS, hasRole, LANGUAGE, Me, monthOf, parseCsv, round2, settingsOf, todayAt, zonedDay } from "./support";

const lang = z.enum(["ar", "en"]).default("ar");

@Controller("api/sales")
export class SalesController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly ai: AiService, private readonly cache: Cache, private readonly events: Events, private readonly customers: CustomersService, private readonly proposals: ProposalsService, private readonly registry: ActionRegistry) {}

  @Get("summary")
  async summary(@Me() me: Actor) {
    const leads = { organization_id: me.org.id, lead_status: { not: null } };
    const [deals, contacts, statuses, sources, newLeads, hot, settings] = await Promise.all([
      this.db.crm_deals.findMany({ where: { organization_id: me.org.id, ...PIPELINE }, select: { id: true, title: true, stage: true, value: true, probability: true, expected_close: true, closed_at: true } }),
      this.db.crm_contacts.groupBy({ by: ["status"], where: { organization_id: me.org.id }, _count: { _all: true } }),
      this.db.crm_contacts.groupBy({ by: ["lead_status"], where: leads, _count: { _all: true } }),
      this.db.crm_contacts.groupBy({ by: ["source"], where: leads, _count: { _all: true } }),
      this.db.crm_contacts.count({ where: { ...leads, created_at: { gte: addDays(new Date(), -7) } } }),
      this.db.crm_contacts.count({ where: { ...leads, classification: "hot" } }),
      settingsOf(this.db, me.org.id),
    ]);
    const open = deals.filter((d) => !isClosed(d.stage));
    const won = deals.filter((d) => d.stage === "won");
    const lost = deals.length - open.length - won.length;
    const day = zonedDay(new Date(), settings.timezone);
    const thisMonth = monthOf(day);
    const forecast = new Map<string, number>();
    for (const d of open) {
      const month = d.expected_close ? monthOf(d.expected_close) : "none";
      // A date that has passed still counts now: the deal is late, not gone.
      const key = month !== "none" && month < thisMonth ? thisMonth : month;
      forecast.set(key, (forecast.get(key) ?? 0) + weighed(d));
    }
    const sum = (rows: typeof deals) => round2(rows.reduce((s, d) => s + Number(d.value), 0));
    const expected = (rows: typeof deals) => round2(rows.reduce((s, d) => s + weighed(d), 0));
    const closing = open.filter((d) => d.expected_close && monthOf(d.expected_close) === thisMonth);
    const biggest = closing.length ? closing.reduce((a, b) => (Number(b.value) > Number(a.value) ? b : a)) : null;
    const total = statuses.reduce((s, r) => s + r._count._all, 0);
    const qualified = statuses.find((r) => r.lead_status === "qualified")?._count._all ?? 0;
    return {
      currency: settings.currency,
      open: { count: open.length, value: sum(open), expected: expected(open), avg_win: open.length ? Math.round((open.reduce((s, d) => s + chanceOf(d), 0) / open.length) * 100) : null, closing_soon: open.filter((d) => d.expected_close && d.expected_close <= addDays(day, 14)).length },
      closing_this_month: { count: closing.length, value: sum(closing), expected: expected(closing), average: closing.length ? round2(sum(closing) / closing.length) : 0, biggest: biggest && { id: biggest.id, title: biggest.title, value: Number(biggest.value) } },
      stages: STAGES.map((stage) => ({ stage, count: deals.filter((d) => d.stage === stage).length, value: sum(deals.filter((d) => d.stage === stage)) })),
      leads: { total, this_week: newLeads, qualified, qualified_rate: total ? Math.round((qualified / total) * 100) : 0, hot, sources: sources.map((s) => ({ source: s.source, count: s._count._all })).sort((a, b) => b.count - a.count) },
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
      const known = await this.db.crm_contacts.findMany({ where: { organization_id: me.org.id, conversation_id: { not: null } }, select: { conversation_id: true, merged_conversations: true } });
      const rows = await this.db.conversations.findMany({ where: { organization_id: me.org.id, merged_into_id: null, id: { notIn: known.flatMap((k) => [k.conversation_id!, ...((k.merged_conversations ?? []) as string[])]) } }, take: 1000 });
      const { count } = await this.db.crm_contacts.createMany({
        data: rows.map((c) => ({
          organization_id: me.org.id, conversation_id: c.id, source: canonical(c.channel), name: c.contact_name || (c.channel === "whatsapp" ? c.contact_id : `${c.channel} ${c.contact_id.slice(-6)}`),
          phone: ["whatsapp", "sms"].includes(c.channel) && hasAddress(c.contact_id) ? c.contact_id : null, email: EMAIL.includes(c.channel) && hasAddress(c.contact_id) ? c.contact_id : null,
        })),
      });
      return count;
    });
    return { imported: result ?? 0 };
  }

  /** One customer in every section. Money is only for admins, as in Finance. */
  @Get("contacts/:id")
  async contact(@Param("id") id: string, @Me() me: Actor) {
    const contact = await this.records.get("contacts", id, me);
    const mine = { organization_id: me.org.id, contact_id: id };
    const latest = { where: mine, orderBy: { created_at: "desc" as const }, take: 50 };
    const [deals, quotes, orders, tickets, calls, activities, conversations, settings] = await Promise.all([
      this.db.crm_deals.findMany({ ...latest, select: { id: true, title: true, stage: true, value: true, origin: true, created_at: true } }),
      this.db.sales_quotes.findMany({ ...latest, select: { id: true, number: true, title: true, status: true, total: true, currency: true, valid_until: true, created_at: true } }),
      this.db.orders.findMany({ ...latest, select: { id: true, order_number: true, status: true, payment_status: true, total: true, currency: true, created_at: true } }),
      this.db.support_tickets.findMany({ ...latest, select: { id: true, number: true, subject: true, status: true, created_at: true } }),
      this.db.calls.findMany({ ...latest, select: { id: true, summary: true, outcome: true, created_at: true } }),
      this.db.crm_activities.findFirst({ where: mine, orderBy: { created_at: "desc" }, select: { created_at: true } }),
      this.customers.conversations(contact as crm_contacts),
      settingsOf(this.db, me.org.id),
    ]);
    let money: { paid: number; left: number; invoices: object[] } | null = null;
    if (hasRole(me.role, "ADMIN")) {
      const invoices = await this.db.finance_invoices.findMany({ where: { ...mine, status: { in: ["sent", "paid"] } }, orderBy: { issued_on: "desc" }, take: 500, select: { id: true, number: true, status: true, total: true, paid_amount: true, currency: true, due_on: true } });
      const counted = invoices.filter((i) => i.currency === settings.currency);
      money = { paid: round2(counted.reduce((s, i) => s + Number(i.paid_amount), 0)), left: round2(counted.reduce((s, i) => s + Number(i.total) - Number(i.paid_amount), 0)), invoices: invoices.slice(0, 50) };
    }
    const recent = (d: Date | null | undefined, days: number) => Boolean(d && d > addDays(new Date(), -days));
    // Points anyone can check: what is known about them, what they did, and how lately.
    const reasons = (
      [
        ["reachable", 15, Boolean(contact.phone || contact.email)],
        ["company", 5, Boolean(contact.company)],
        ["wrote_first", 15, !["manual", "import", "other"].includes(contact.source)],
        ["open_deal", 20, deals.some((d) => d.origin === "manual" && !isClosed(d.stage))],
        ["bought", 20, contact.status === "customer" || deals.some((d) => d.origin === "manual" && d.stage === "won") || orders.some((o) => o.status !== "cancelled")],
        ["quote_waiting", 10, quotes.some((q) => q.status === "sent")],
        ["active", 15, recent(activities?.created_at, 14) || recent(conversations[0]?.last_message_at, 14) || recent(calls[0]?.created_at, 14)],
      ] as const
    ).filter(([, , yes]) => yes).map(([key, points]) => ({ key, points }));
    return { contact: { ...contact, lead_code: leadCode(contact.lead_number) }, currency: settings.currency, score: { value: reasons.reduce((s, r) => s + r.points, 0), reasons }, deals, quotes, orders, tickets, calls, conversations, money };
  }

  /** Who waits for a call, which deals went quiet, and which passed their date. */
  @Get("follow-ups")
  async followUps(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const day = await todayAt(this.db, me.org.id);
    const [contacts, deals, quotes] = await Promise.all([
      this.db.crm_contacts.findMany({ where: { ...own, follow_up_on: { lte: day } }, orderBy: { follow_up_on: "asc" }, take: 100, select: { id: true, name: true, company: true, phone: true, follow_up_on: true } }),
      this.db.crm_deals.findMany({ where: { ...own, ...PIPELINE, stage: { notIn: ["won", "lost"] } }, orderBy: { updated_at: "asc" }, take: 500, select: { id: true, title: true, stage: true, value: true, expected_close: true, updated_at: true } }),
      this.db.sales_quotes.findMany({ where: { ...own, status: "sent" }, orderBy: { valid_until: "asc" }, take: 100, select: { id: true, number: true, title: true, customer_name: true, valid_until: true, viewed_at: true, total: true, currency: true } }),
    ]);
    const talked = new Map((await this.db.crm_activities.groupBy({ by: ["deal_id"], where: { ...own, deal_id: { in: deals.map((d) => d.id) } }, _max: { created_at: true } })).map((a) => [a.deal_id, a._max.created_at!]));
    const touched = deals.map((d) => ({ ...d, last: new Date(Math.max(d.updated_at.getTime(), talked.get(d.id)?.getTime() ?? 0)) }));
    const late = touched.filter((d) => d.expected_close && d.expected_close < day);
    return { contacts, late, quiet: touched.filter((d) => d.last < addDays(new Date(), -14) && !late.includes(d)), quotes };
  }

  @Get("performance")
  async performance(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [deals, contacts, settings] = await Promise.all([
      this.db.crm_deals.findMany({ where: { ...own, ...PIPELINE }, select: { stage: true, value: true, owner_id: true, contact_id: true, lost_reason: true, created_at: true, closed_at: true } }),
      this.db.crm_contacts.findMany({ where: own, select: { id: true, source: true } }),
      settingsOf(this.db, me.org.id),
    ]);
    const users = await this.db.users.findMany({ where: { id: { in: [...new Set(deals.flatMap((d) => d.owner_id ?? []))] }, deleted_at: undefined }, select: { id: true, name: true } });
    const source = new Map(contacts.map((c) => [c.id, c.source]));
    const people = new Map<string, number>();
    for (const c of contacts) people.set(c.source, (people.get(c.source) ?? 0) + 1);
    const group = (key: (d: (typeof deals)[number]) => string | null) => {
      const rows = new Map<string, { open: number; won: number; lost: number; value: number }>();
      for (const d of deals) {
        const k = key(d);
        if (!k) continue;
        const r = rows.get(k) ?? { open: 0, won: 0, lost: 0, value: 0 };
        if (d.stage === "won") rows.set(k, { ...r, won: r.won + 1, value: round2(r.value + Number(d.value)) });
        else rows.set(k, { ...r, [d.stage === "lost" ? "lost" : "open"]: r[d.stage === "lost" ? "lost" : "open"] + 1 });
      }
      return rows;
    };
    const bySource = group((d) => (d.contact_id ? (source.get(d.contact_id) ?? null) : null));
    const lost = new Map<string, number>();
    for (const d of deals) if (d.stage === "lost") lost.set(d.lost_reason ?? "unsaid", (lost.get(d.lost_reason ?? "unsaid") ?? 0) + 1);
    const won = deals.filter((d) => d.stage === "won" && d.closed_at);
    return {
      currency: settings.currency,
      days_to_win: won.length ? Math.round(won.reduce((s, d) => s + (d.closed_at!.getTime() - d.created_at.getTime()), 0) / won.length / 86_400_000) : null,
      sources: [...people].map(([name, count]) => ({ name, contacts: count, ...(bySource.get(name) ?? { open: 0, won: 0, lost: 0, value: 0 }) })).sort((a, b) => b.value - a.value || b.contacts - a.contacts),
      owners: [...group((d) => d.owner_id)].map(([id, r]) => ({ name: users.find((u) => u.id === id)?.name ?? "-", ...r })).sort((a, b) => b.value - a.value),
      lost: [...lost].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    };
  }

  /** Columns: name, company, email, phone, notes. People already here, by email or phone, are left alone. */
  @Post("import")
  @HttpCode(200)
  async import(@Body() body: unknown, @Me() me: Actor) {
    const { csv } = parse(z.object({ csv: z.string("The file is empty.").min(1).max(1_500_000, "This is too large. Send it in smaller parts.") }), body);
    const rows = parseCsv(csv);
    if (!rows.length) throw invalid({ csv: "The file is empty." });
    if (rows.length > 5001) throw invalid({ csv: "Import at most 5,000 lines at a time." });
    const column = (pattern: RegExp) => rows[0].findIndex((c) => pattern.test(c));
    const at = { company: column(/company|organi[sz]ation|شركة|جهة/i), email: column(/e-?mail|بريد|ايميل|إيميل/i), phone: column(/phone|mobile|tel|هاتف|موبايل|تليفون|جوال/i), notes: column(/note|comment|ملاحظ/i), name: -1 };
    at.name = rows[0].findIndex((c, i) => /name|اسم/i.test(c) && i !== at.company);
    if (at.name < 0) throw invalid({ csv: "The first line needs a column named name." });
    const result = await this.cache.withLock(`import-contacts:${me.org.id}`, 60, async () => {
      const known = await this.db.crm_contacts.findMany({ where: { organization_id: me.org.id }, select: { name: true, company: true, email: true, phone: true } });
      // Someone without a usable email or phone is known by name and company.
      const told = (c: { name: string; company: string | null; email: string | null; phone: string | null }) => {
        const own = marks(c);
        return own.length ? own : [`name:${c.name.trim().toLowerCase()}|${(c.company ?? "").trim().toLowerCase()}`];
      };
      const seen = new Set(known.flatMap(told));
      let skipped = 0;
      let repeated = 0;
      const data = rows.slice(1).flatMap((row) => {
        const name = cut(row[at.name] ?? "", 255);
        if (!name) {
          skipped++;
          return [];
        }
        const email = z.email().safeParse(row[at.email]).success ? cut(row[at.email], 255) : null;
        const person = { name, email, phone: cut(row[at.phone] ?? "", 50) || null, company: cut(row[at.company] ?? "", 255) || null };
        if (told(person).some((m) => seen.has(m))) {
          repeated++;
          return [];
        }
        for (const m of told(person)) seen.add(m);
        return [{ ...person, organization_id: me.org.id, source: "import", notes: cut(row[at.notes] ?? "", 5000) || null }];
      });
      const { count } = await this.db.crm_contacts.createMany({ data });
      return { imported: count, repeated, skipped };
    });
    if (!result) throw new ApiError(409, "Another import is running. Try again in a moment.");
    return result;
  }

  /** People who share an email or a phone number. */
  @Get("duplicates")
  async duplicates(@Me() me: Actor) {
    const rows = await this.db.crm_contacts.findMany({ where: { organization_id: me.org.id }, orderBy: { created_at: "asc" }, take: 10_000, select: { id: true, name: true, company: true, email: true, phone: true, source: true, created_at: true } });
    const groups = new Map<string, typeof rows>();
    for (const r of rows) for (const m of marks(r)) groups.set(m, [...(groups.get(m) ?? []), r]);
    const used = new Set<string>();
    const found = [...groups.values()].filter((g) => g.length > 1).map((g) => g.filter((r) => !used.has(r.id) && used.add(r.id))).filter((g) => g.length > 1);
    return { groups: found.slice(0, 50) };
  }

  /** Two records of one person become one. */
  @Post("contacts/:id/merge")
  @MinRole("ADMIN")
  @HttpCode(200)
  async merge(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { from } = parse(z.object({ from: z.string().max(64) }), body);
    const { contact } = await this.customers.merge(me.org.id, id, from);
    await this.events.record(me.org.id, me.user.id, "merged", "contacts", id, contact.name);
    return this.records.get("contacts", id, me);
  }

  /** Makes the address the customer answers at. From here on the quote no longer changes. */
  @Post("quotes/:id/send")
  @HttpCode(200)
  async send(@Param("id") id: string, @Me() me: Actor) {
    const quote = await this.records.own(resource("quotes"), id, me);
    if (quote.status === "draft" && quote.valid_until < (await todayAt(this.db, me.org.id))) throw new ApiError(422, "The quote ends before today. Change its date first.");
    const { count } = await this.db.sales_quotes.updateMany({ where: { id, status: "draft" }, data: { status: "sent", slug: quote.slug ?? randomString(24) } });
    if (count) {
      await this.events.record(me.org.id, me.user.id, "quote_sent", "quotes", id, `#${quote.number}`);
      const deal = quote.deal_id ? await this.db.crm_deals.findFirst({ where: { id: quote.deal_id, organization_id: me.org.id, stage: { in: ["new", "qualified"] } } }) : null;
      if (deal) await this.db.crm_deals.update({ where: { id: deal.id }, data: stageChange("proposal", deal, me.user.id) });
    }
    return this.records.get("quotes", id, me);
  }

  /** The same lines in a new draft, for an offer that changed or ended. */
  @Post("quotes/:id/copy")
  async copy(@Param("id") id: string, @Me() me: Actor) {
    const q = await this.records.own(resource("quotes"), id, me);
    return this.records.create("quotes", { title: q.title, contact_id: q.contact_id, deal_id: q.deal_id, customer_name: q.customer_name, items: q.items, tax_rate: Number(q.tax_rate), notes: q.notes }, me);
  }

  @Get("leads/:id")
  lead(@Param("id") id: string, @Me() me: Actor) {
    return this.registry.run({ organizationId: me.org.id, me, via: "http" }, "Sales", "get_lead_detail", { lead_id: id });
  }

  @Get("deals/:id")
  deal(@Param("id") id: string, @Me() me: Actor) {
    return this.registry.run({ organizationId: me.org.id, me, via: "http" }, "Sales", "get_deal_detail", { deal_id: id });
  }

  /** What the AI drafted, as a quote with a link of its own. */
  @Post("proposals/:id/quote")
  @HttpCode(200)
  async quoteOf(@Param("id") id: string, @Me() me: Actor) {
    const { quote_id } = await this.proposals.quote(me.org.id, id);
    return this.records.get("quotes", quote_id, me);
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

const weighed = (d: Parameters<typeof chanceOf>[0] & { value: unknown }): number => Number(d.value) * chanceOf(d);

/** What tells two rows may be the same person. Numbers are compared by their last nine digits: a guess for a person to confirm. */
const marks = ({ email, phone }: { email: string | null; phone: string | null }): string[] => {
  const [address, tail] = [emailKey(email), phoneTail(phone)];
  return [...(address ? [`@${address}`] : []), ...(tail ? [`#${tail}`] : [])];
};
