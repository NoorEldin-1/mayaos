import { HttpException, Injectable, Logger } from "@nestjs/common";
import type { chat_order_drafts, conversations, operations_intake, orders, Prisma } from "@prisma/client";
import { isDeepStrictEqual } from "util";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { type ActionContext, ActionRegistry } from "../actions/registry";
import type { Tx } from "../catalog/core";
import { profileOf } from "../catalog/profile";
import { leadCode } from "../crm/customers.service";
import { LeadsService } from "../crm/leads.service";
import { OrderDealService } from "../crm/order-deal.service";
import { PartyService } from "../crm/party.service";
import { Events } from "../events";
import { hubOf } from "../hub/settings";
import { OrdersService } from "../orders/orders.service";
import { lockProducts } from "../orders/plan";
import { settingsOf } from "../support";
import { listOf, type Outcome, said, Unavailable, valuesOf } from "./outcome";
import { bill, type Line, MAX_LINES, readyExtras, resolved, Shelf } from "./shelf";
import { type Buyer, isArabic, OrderWords, type Totals } from "./words";

/** cancel, then change, then confirm: "yes, but make it five" must not place the order as it was. */
export const ORDER_STEPS = ["order_cancel", "order_upsert", "order_confirm"];
const EXPIRY = 24 * 3_600_000;
const DAY = 86_400_000;
const PHONE_CHANNELS = ["whatsapp", "sms", "twilio_sms"];

export const linesIn = (draft: Pick<chat_order_drafts, "lines">): Line[] => (Array.isArray(draft.lines) ? (draft.lines as unknown as Line[]) : []);
export const buyerIn = (draft: Pick<chat_order_drafts, "customer">): Buyer => valuesOf(draft.customer) as Buyer;
const plain = <T>(value: T): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const digitsOf = (raw: string | null | undefined): string => (raw ?? "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/\D/g, "");

/** The order was refused. Everything written with it is taken back before anybody is told. */
class Refused extends Error {
  constructor(readonly code: string, readonly about: Record<string, unknown>) { super(code); }
}

/**
 * Ordering in a conversation. The AI only says what the customer wants; which product that is, what it costs, what is
 * missing, the summary and the order itself come from here. An order is placed only after a yes to the last version
 * the customer saw, and one draft becomes one order: the draft is locked, and it is closed in the same step.
 */
@Injectable()
export class ChatOrders {
  private readonly logger = new Logger("chat-orders");

  constructor(
    private readonly db: Db, private readonly registry: ActionRegistry, private readonly orders: OrdersService, private readonly parties: PartyService, private readonly leads: LeadsService, private readonly deals: OrderDealService, private readonly events: Events,
  ) {}

  /** The section is on, the business takes orders and sells something, and an admin allowed it in the chat. */
  async enabled(org: string): Promise<boolean> {
    if (!(await hubOf(this.db, org)).chat_orders_enabled || !(await this.registry.enabled(org, "products"))) return false;
    const { takesOrders, sellsProducts, sellsServices } = await profileOf(this.db, org);
    return takesOrders && (sellsProducts || sellsServices);
  }

  /** The order somebody is putting together there, unless it lay untouched for a day. */
  async draft(conversationId: string): Promise<chat_order_drafts | null> {
    const draft = await this.db.chat_order_drafts.findFirst({ where: { conversation_id: conversationId, live: 1 } });
    if (!draft || draft.expires_at > new Date()) return draft;
    // Asked again in the same step: somebody may be confirming it right now.
    await this.db.chat_order_drafts.updateMany({ where: { id: draft.id, live: 1, expires_at: { lt: new Date() } }, data: { status: "expired", live: null } });
    return null;
  }

  async run(type: string, params: Record<string, unknown>, intake: operations_intake, conversation: conversations | null): Promise<Outcome> {
    if (!(await this.enabled(intake.organization_id))) throw new Unavailable("chat ordering is not enabled for this workspace");
    if (!conversation) return { detail: "no conversation — nothing to order in" };
    if (type === "order_upsert") return this.upsert(conversation, params);
    return type === "order_confirm" ? this.confirm(conversation, params, intake) : this.cancel(conversation);
  }

  private async upsert(c: conversations, params: Record<string, unknown>): Promise<Outcome> {
    const words = await this.wordsFor(c);
    return this.db.$transaction(async (tx) => {
      const draft = (await this.locked(tx, c.id)) ?? (await this.opened(tx, c));
      const shelf = await Shelf.open(tx, c.organization_id);
      const asked = listOf(params.items);
      let lines = linesIn(draft);
      for (const item of asked.slice(0, MAX_LINES)) lines = await shelf.merge(lines, item);
      const fresh = await shelf.refresh(lines);
      const stock = await shelf.stocked(fresh.lines);
      lines = stock.lines;
      const buyer = merged(buyerIn(draft), valuesOf(params.customer));
      const changed = !isDeepStrictEqual(plain([lines, buyer]), plain([draft.lines, draft.customer]));
      const notes = [
        asked.length > MAX_LINES ? `${asked.length - MAX_LINES} item(s) ignored (${MAX_LINES}-line limit)` : "", fresh.gone.length ? `dropped (no longer available): ${fresh.gone.join(", ")}` : "", stock.dropped.length ? `dropped (out of stock): ${stock.dropped.join(", ")}` : "",
      ].filter(Boolean).map((n) => ` — ${n}`).join("");
      // Whatever leaves the order is said each time. That there is too little is said once, not with every message while they think.
      const notice = [fresh.gone.length ? words.changed(fresh.gone, []) : "", stock.dropped.length || (stock.short.length && changed) ? words.stock(stock.short, stock.dropped) : ""].filter(Boolean).join("\n");

      const totals = await this.totals(tx, c.organization_id, lines);
      const missing = missingIn(shelf, lines, buyer, totals.currency);
      const was = draft.status === "confirming";
      const data = { lines: plain(lines), customer: plain(buyer), currency: totals.currency, expires_at: new Date(Date.now() + EXPIRY) };
      if (missing.length) {
        await tx.chat_order_drafts.update({ where: { id: draft.id }, data: { ...data, status: "collecting", version: draft.version + (changed ? 1 : 0) } });
        return { detail: `draft updated — missing: ${missing.join("; ")}${notes}`, message: notice || undefined };
      }
      const anew = changed || !was || Number(draft.total) !== totals.total;
      const version = draft.version + (anew ? 1 : 0);
      await tx.chat_order_drafts.update({ where: { id: draft.id }, data: { ...data, status: "confirming", version, total: totals.total, summary_sent_at: new Date() } });
      // Said again, the same order needs no second summary.
      if (!anew && !notice) return { detail: `no changes — still awaiting confirmation (version ${version})` };
      return { detail: `summary sent — awaiting confirmation (version ${version})${notes}`, message: [notice, words.summary(shelf, lines, buyer, totals)].filter(Boolean).join("\n\n") };
    }, { timeout: 20_000 });
  }

  private async confirm(c: conversations, params: Record<string, unknown>, intake: operations_intake): Promise<Outcome> {
    const words = await this.wordsFor(c);
    const org = c.organization_id;
    try {
      const { order, ...outcome } = await this.db.$transaction(async (tx): Promise<Outcome & { order?: orders }> => {
        const draft = await this.locked(tx, c.id);
        if (!draft) return this.nothingLeft(tx, c, words);
        // They said yes before all was known; the AI goes on asking.
        if (draft.status !== "confirming") return { detail: "not ready — draft is still collecting" };

        const shelf = await Shelf.open(tx, org);
        const buyer = buyerIn(draft);
        const again = async (why: string): Promise<Outcome> => {
          const totals = await this.totals(tx, org, linesIn(draft));
          await tx.chat_order_drafts.update({ where: { id: draft.id }, data: { summary_sent_at: new Date(), total: totals.total, currency: totals.currency } });
          return { detail: `${why} — summary resent`, message: words.summary(shelf, linesIn(draft), buyer, totals, true) };
        };
        // An answer that waited for approval may be about an order before this one, whose versions began at one as well.
        if (intake.created_at < draft.created_at) return again("confirmation predates the current draft");
        const version = Number(params.version ?? NaN);
        if (version !== draft.version) return again(`stale confirmation (got ${Number.isNaN(version) ? "none" : version}, draft at ${draft.version})`);

        // Always the people first and the goods after them, as every other order does, so that two never wait for each other.
        if (!buyer.customerId) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`party:${org}`}))`;
        await lockProducts(tx, await goodsIn(tx, linesIn(draft)));
        const fresh = await shelf.refresh(linesIn(draft));
        const stock = await shelf.stocked(fresh.lines);
        const totals = await this.totals(tx, org, stock.lines);
        const touched = fresh.gone.length > 0 || fresh.repriced.length > 0;
        if (touched || stock.dropped.length || stock.short.length || totals.total !== Number(draft.total) || totals.currency !== draft.currency) {
          const missing = missingIn(shelf, stock.lines, buyer, totals.currency);
          await tx.chat_order_drafts.update({ where: { id: draft.id }, data: { lines: plain(stock.lines), status: missing.length ? "collecting" : "confirming", version: draft.version + 1, total: totals.total, currency: totals.currency, ...(missing.length ? {} : { summary_sent_at: new Date() }) } });
          const news = [touched ? words.changed(fresh.gone, fresh.repriced) : "", stock.dropped.length || stock.short.length ? words.stock(stock.short, stock.dropped) : ""].filter(Boolean).join("\n");
          return { detail: `${touched ? "catalog changed since the summary" : news ? "blocked on availability" : "the total changed since the summary"} — re-confirmation needed`, message: [news, missing.length ? "" : words.summary(shelf, stock.lines, buyer, totals, !news)].filter(Boolean).join("\n\n") };
        }

        const order = await this.place(tx, org, stock.lines, buyer);
        await tx.chat_order_drafts.update({ where: { id: draft.id }, data: { status: "placed", live: null, version: draft.version + 1, order_id: order.id } });
        return { order, detail: `order placed — ${order.order_number}`, message: words.placed(order.order_number, Number(order.total), order.currency) };
      }, { timeout: 20_000 });
      if (order) await this.after(c, order);
      return outcome;
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return this.refused(c, e, words);
    }
  }

  /** The answer of the AI is enough for it. */
  private cancel(c: conversations): Promise<Outcome> {
    return this.db.$transaction(async (tx) => {
      const draft = await this.locked(tx, c.id);
      if (!draft) return { detail: "nothing to cancel — no active draft" };
      await tx.chat_order_drafts.update({ where: { id: draft.id }, data: { status: "cancelled", live: null, version: draft.version + 1 } });
      return { detail: "draft cancelled" };
    });
  }

  /** What still has to be known before the customer can be asked for a yes. */
  async missing(draft: chat_order_drafts, shelf: Shelf): Promise<string[]> {
    return missingIn(shelf, linesIn(draft), buyerIn(draft), draft.currency);
  }

  /* ── The draft ──────────────────────────────────────────────────────── */

  private async locked(tx: Tx, conversationId: string): Promise<chat_order_drafts | null> {
    await tx.$queryRaw`SELECT id FROM chat_order_drafts WHERE conversation_id = ${conversationId} AND live = 1 FOR UPDATE`;
    const draft = await tx.chat_order_drafts.findFirst({ where: { conversation_id: conversationId, live: 1 } });
    if (!draft || draft.expires_at > new Date()) return draft;
    await tx.chat_order_drafts.update({ where: { id: draft.id }, data: { status: "expired", live: null } });
    return null;
  }

  /** Two messages at the same moment open one draft. */
  private async opened(tx: Tx, c: conversations): Promise<chat_order_drafts> {
    const { currency } = await settingsOf(tx as unknown as Db, c.organization_id);
    await tx.chat_order_drafts.createMany({ data: [{ organization_id: c.organization_id, conversation_id: c.id, currency, customer: plain(await this.known(tx, c)), live: 1, expires_at: new Date(Date.now() + EXPIRY) }], skipDuplicates: true });
    const draft = await this.locked(tx, c.id);
    if (!draft) throw new Error("The draft of this conversation was closed at the same moment.");
    return draft;
  }

  /** What nobody has to ask for: the number they write from, and who they are when we are sure of it. */
  private async known(tx: Tx, c: conversations): Promise<Buyer> {
    const own = PHONE_CHANNELS.includes(c.channel) ? digitsOf(c.contact_id) : "";
    const party = await this.parties.ofChannel(c.organization_id, c.contact_id, c.channel, tx);
    const phone = [own, digitsOf(party?.phone)].find((p) => p.length >= 8) ?? null;
    return { name: party?.name ?? null, phone, address: null, customerId: party?.id ?? null, crmName: party?.name ?? null };
  }

  private async totals(tx: Tx, org: string, lines: Line[]): Promise<Totals> {
    const { currency, tax_rate } = await settingsOf(tx as unknown as Db, org);
    const rate = Number(tax_rate);
    return { ...bill(lines, rate), rate, currency };
  }

  private async wordsFor(c: conversations): Promise<OrderWords> {
    const last = await this.db.messages.findFirst({ where: { conversation_id: c.id, direction: "in", body: { not: null } }, orderBy: [{ created_at: "desc" }, { id: "desc" }], select: { body: true } });
    return new OrderWords(isArabic(last?.body));
  }

  /* ── The order ──────────────────────────────────────────────────────── */

  /** A second yes is answered with the order that exists. */
  private async nothingLeft(tx: Tx, c: conversations, words: OrderWords): Promise<Outcome> {
    const placed = await tx.chat_order_drafts.findFirst({ where: { conversation_id: c.id, status: "placed", updated_at: { gte: new Date(Date.now() - DAY) } }, orderBy: { updated_at: "desc" } });
    const order = placed?.order_id ? await tx.orders.findFirst({ where: { id: placed.order_id, organization_id: c.organization_id } }) : null;
    return order ? { detail: `already placed — ${order.order_number}`, message: words.already(order.order_number) } : { detail: "nothing to confirm — no active draft" };
  }

  /** No price goes with it: the order reads its own, the ones the customer was just shown. */
  private async place(tx: Tx, org: string, lines: Line[], buyer: Buyer): Promise<orders> {
    const ctx: ActionContext = { organizationId: org, me: null, via: "agent" };
    const other = buyer.customerId && buyer.name && buyer.name.trim().toLowerCase() !== (buyer.crmName ?? "").trim().toLowerCase();
    try {
      return await this.orders.place(tx, ctx, {
        lines: lines.map((l) => ({ refType: l.refType, refId: l.refId, qty: l.qty, additions: readyExtras(l).map((e) => ({ additionId: e.additionId, qty: e.qty, text: e.text })) })),
        // Somebody we know keeps their file as it is; where this one goes is written on the order.
        customerId: buyer.customerId, customer: { name: buyer.name, email: null, phone: buyer.phone, address: buyer.address }, source: "chat", notes: other ? `Deliver to: ${buyer.name}` : null,
      });
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      const about = e.getResponse() as Record<string, unknown>;
      throw new Refused(String(about.reason_code ?? "unknown"), about);
    }
  }

  /** The order stands. Nothing that follows may undo it or keep its number from the customer. */
  private async after(c: conversations, order: orders): Promise<void> {
    const org = c.organization_id;
    try {
      await this.orders.placed(order);
      await this.events.record(org, null, "order.create", "products", order.id, order.order_number);
      const party = order.contact_id ? await this.db.crm_contacts.findFirst({ where: { id: order.contact_id, organization_id: org } }) : null;
      const found = await this.leads.ensure(org, party, c, { channel: c.channel, notes: `Placed order ${order.order_number}` });
      if (!found) return;
      const { lead, made } = found;
      await this.leads.log(org, lead.id, null, made ? "created" : "note", made ? `Lead ${leadCode(lead.lead_number)} created from chat order ${order.order_number}` : `Placed order ${order.order_number}`);
      if (!made) return;
      await this.leads.tell(lead);
      // The deal was written before there was a lead it could come from.
      await this.deals.project(org, order.id);
    } catch (e) {
      this.logger.error(`after order ${order.id}: ${(e as Error).message}`);
    }
  }

  private async refused(c: conversations, { code, about }: Refused, words: OrderWords): Promise<Outcome> {
    if (code === "insufficient_stock" || code === "digital_limit_exceeded") return { detail: `refused: ${code}`, message: words.stock([{ key: "", name: said(about.name), available: Number(about.available ?? 0), qty: Number(about.needed ?? 0) }]) };
    this.logger.warn(`order of conversation ${c.id} was refused: ${code}`);
    // The customer reads that the team knows, so the team has to know.
    await this.events.tellManagers(c.organization_id, "ops_alert", cut(`An order from the chat could not be placed (${code}): ${c.contact_name || c.contact_id}`, 200), `/inbox?conversation=${c.id}`);
    return { detail: `placement failed: ${code}`, message: words.failed() };
  }
}

/** Every product behind these lines, also the ones behind their add-ons: the same ones the order will take. */
async function goodsIn(tx: Tx, lines: Line[]): Promise<string[]> {
  const additions = await tx.catalog_additions.findMany({ where: { id: { in: lines.flatMap((l) => readyExtras(l).map((e) => e.additionId!)) }, link_id: { not: null } }, select: { link_type: true, link_id: true } });
  const variants = await tx.product_variants.findMany({ where: { id: { in: additions.filter((a) => a.link_type === "variant").map((a) => a.link_id!) } }, select: { product_id: true } });
  return [...lines.flatMap((l) => l.productId ?? []), ...additions.filter((a) => a.link_type !== "variant").map((a) => a.link_id!), ...variants.map((v) => v.product_id)];
}

/** Something that cannot be a name, a number or an address is not taken, so it goes on being asked for. */
function merged(old: Buyer, said_: Record<string, unknown>): Buyer {
  const [name, phone, address] = [said(said_.name), digitsOf(said(said_.phone)), said(said_.address)];
  return {
    name: null, phone: null, address: null, customerId: null, crmName: null, ...old, ...(name.length >= 2 ? { name: cut(name, 120) } : {}), ...(phone.length >= 8 && phone.length <= 15 ? { phone } : {}), ...(address.length >= 5 ? { address: cut(address, 500) } : {}),
  };
}

/** In words for the AI, because it is the one who asks. */
function missingIn(shelf: Shelf, lines: Line[], buyer: Buyer, currency: string): string[] {
  const out = lines.some(resolved) ? [] : ["items"];
  for (const l of lines) {
    const name = shelf.nameOf(l);
    if (l.status === "ambiguous") out.push(`which "${l.ask}" — candidates: ${choices(l.candidates, currency)}`);
    if (l.status === "needs_options") out.push(`option choice (${l.missing?.join(", ") || "variation"}) for ${l.name}`);
    if (l.status === "short") out.push(`availability: only ${l.available} × ${name} available (customer wants ${l.qty}) — the customer must reduce the quantity or remove it`);
    if (l.status === "unavailable") out.push(`"${l.name}" is not something we sell — tell the customer and offer an alternative, or re-emit it with qty 0`);
    for (const e of l.extras ?? []) {
      const offered = e.offered?.length ? ` — available add-ons there: ${choices(e.offered, currency)}; ask which they want, or re-emit it with qty 0` : " — that item has no add-ons; tell the customer and re-emit it with qty 0";
      if (e.status === "unavailable") out.push(`add-on "${e.name}" is not available on ${name}${offered}`);
      if (e.status === "ambiguous") out.push(`which add-on "${e.ask}" on ${name} — candidates: ${choices(e.candidates, currency)}`);
      if (e.status === "needs_text") out.push(`the text for "${e.name}" on ${name}`);
      if (e.status === "text_optional") out.push(`whether the customer wants any text on "${e.name}" on ${name} (OPTIONAL)`);
    }
  }
  if (!buyer.name) out.push("customer name");
  if (!buyer.phone) out.push("phone number");
  if (!buyer.address && lines.some((l) => resolved(l) && l.kind === "physical")) out.push("delivery address");
  return out;
}

export const choices = (list: { name: string; price: number; sku?: string | null }[] | undefined, currency: string): string => (list ?? []).map((c) => `${c.name} — ${c.price} ${currency}${c.sku ? ` (sku ${c.sku})` : ""}`).join(" / ");
