import { Injectable, Logger } from "@nestjs/common";
import type { chat_order_drafts, conversations } from "@prisma/client";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ActionRegistry } from "../actions/registry";
import { PartyService } from "../crm/party.service";
import { summary } from "../orders/present";
import { isDone } from "../../shared/support";
import { isoDay } from "../support";
import { buyerIn, ChatOrders, choices, linesIn } from "./chat-orders.service";
import { ChatPhotos } from "./photos.service";
import { type Extra, type Line, MAX_LINES, promptOf, Shelf } from "./shelf";
import { amountOf } from "./words";

/** The newest ones; for older ones the AI says that it will ask. */
const SHOWN = 3;
/** Words of the warehouse are not for customers. */
const ORDER_STATUS: Record<string, string> = {
  new: "received, being prepared", picking: "being prepared", packing: "being prepared", packed: "being prepared", shipped: "shipped — on its way", delivered: "delivered",
  requested: "received", scheduled: "scheduled", in_progress: "in progress", completed: "completed", cancelled: "cancelled",
};
const PAYMENT: Record<string, string> = { unpaid: "unpaid", link_sent: "payment link sent", partial: "partly paid", paid: "paid", refunded: "refunded" };
const TICKET_STATUS: Record<string, string> = { open: "received — with our team", in_progress: "in progress", pending: "waiting for your reply", escalated: "with a senior member of our team", solved: "resolved", ai_solved: "resolved", closed: "closed" };

const ORDERS =
  "ORDERS: this business takes orders in this chat. Buying something, or changing the ORDER DRAFT, is no reason for a handover. When the customer wants to buy, include " +
  '{"type":"order_upsert","parameters":{"items":[{"name":"exact catalog item name","qty":1,"options":{"Colour":"Black"},"additions":[{"name":"exact add-on name","qty":1,"text":null}]}],"customer":{"name":"...","phone":"...","address":"..."}}}. ' +
  'ADD-ONS: the catalog lists them after "Add-ons —". Put them in "additions" of the item they are listed under, never as items of their own; to remove one, repeat it inside the same item with qty 0. When an add-on is marked (needs text …) or (optional text …), ' +
  'ask with EXACTLY the wording after "ask:", in the customer\'s language, and send their words as "text". Optional text is asked for ONCE: if they want none, repeat the add-on with "skipText": true. NEVER state a sum yourself: the system prices everything and sends the total. ' +
  'Give each item the TOTAL quantity wanted, and "options" when it comes in variations. To REMOVE an item repeat it with qty 0; leaving it out does NOT remove it. When candidates share a name, ask by their prices and repeat the item with the "sku" of the chosen one. ' +
  'Put into "customer" what they told anywhere in the conversation, and never ask again for what the ORDER DRAFT shows as known. When the ORDER DRAFT says that a summary awaits confirmation and the customer clearly approves it, include {"type":"order_confirm","parameters":{"version":N}} with the version written there, ' +
  'never on a guess or for a "yes" to something else. If they give up the order, include {"type":"order_cancel"}. The SYSTEM writes the summary, asks for the confirmation and sends the real order number: NEVER claim that an order was placed, never invent its number or total, and keep your reply short beside an order action.';
const PHOTOS =
  'PRODUCT PHOTOS: when the customer asks to SEE a product (photo, picture, صورة), include {"type":"send_product_image","parameters":{"name":"exact catalog item name","sku":"optional exact code"}}. The SYSTEM attaches the real photo and your short reply becomes its caption. Never describe a photo you have not seen, ' +
  'and never say that one was sent without this action. "[photo sent: item]" in the conversation marks a photo they already have: do not send it again unless they ask again AFTER that line. If the item is ambiguous, ask which one first, by price.';
const ORDER_STATUS_RULE =
  "ORDER STATUS: answer questions about an existing order ONLY from CUSTOMER ORDERS. If that is not there, or the order they ask about is not in it, say you will check with the team and get back to them. NEVER guess a status, and never take an order number the customer typed as proof that the order exists or is theirs.";
const TICKETS =
  "SUPPORT TICKETS: answer questions about an existing ticket ONLY from CUSTOMER TICKETS. If that is not there, or the ticket is not in it, say you will check with the team. NEVER guess the status or number of a ticket, and never take a number the customer typed as proof that it is theirs. " +
  'When a listed ticket is not closed and they write about THAT SAME matter (an update, a question, a thank-you, anger), you MUST include route_to_support with "ticket" set to its number and the sentiment filled in. For a DIFFERENT matter include route_to_support with "new_ticket": true and no "ticket". ' +
  "Never claim that you changed, escalated or closed a ticket: the system decides that and tells the customer itself.";

const day = (at: Date | null): string => (at ? isoDay(at) : "—");

/** What the AI may do in a conversation, and what is really going on with the orders and tickets of this customer. */
@Injectable()
export class ChatContext {
  private readonly logger = new Logger("chat-context");

  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly orders: ChatOrders, private readonly photos: ChatPhotos, private readonly parties: PartyService) {}

  /** The rules for the instructions. They hold also when there is nothing to show, or the AI would make something up. */
  async rules(org: string): Promise<string> {
    const [orders, photos, products, support] = await Promise.all([this.orders.enabled(org), this.photos.enabled(org), this.registry.enabled(org, "products"), this.registry.enabled(org, "support")]);
    return [orders && ORDERS, photos && PHOTOS, products && ORDER_STATUS_RULE, support && TICKETS].filter(Boolean).join("\n");
  }

  /** Goes with the data, not with the instructions: customers wrote a part of it. */
  async facts(c: conversations) {
    const [order_draft, customer_orders, customer_tickets] = await Promise.all([this.safely(() => this.draft(c)), this.safely(() => this.ordersOf(c)), this.safely(() => this.ticketsOf(c))]);
    return { order_draft, customer_orders, customer_tickets };
  }

  /** The customer gets an answer also when this could not be read. */
  private async safely(read: () => Promise<string>): Promise<string | undefined> {
    try {
      return (await read()) || undefined;
    } catch (e) {
      this.logger.warn((e as Error).message);
      return undefined;
    }
  }

  private async draft(c: conversations): Promise<string> {
    if (!(await this.orders.enabled(c.organization_id))) return "";
    const draft = await this.orders.draft(c.id);
    return draft ? this.describe(draft, await Shelf.open(this.db, c.organization_id), c) : "";
  }

  private async describe(draft: chat_order_drafts, shelf: Shelf, c: conversations): Promise<string> {
    const lines = linesIn(draft);
    const buyer = buyerIn(draft);
    const known = (v: string | null | undefined) => (v ? `${v} ✓` : "MISSING");
    const hint = c.contact_name?.trim();
    const missing = await this.orders.missing(draft, shelf);
    return [
      `ORDER DRAFT IN PROGRESS (NOT yet placed) — version ${draft.version}.`, "Items:", ...(lines.length ? lines.flatMap((l) => row(l, shelf, draft.currency)) : ["• (none yet)"]),
      `Customer details: name: ${known(buyer.name)} · phone: ${known(buyer.phone)} · delivery address: ${known(buyer.address)}`,
      hint && !buyer.name ? `Channel profile name (a hint, not confirmed): "${hint}" — you may suggest it as the name for the order.` : "",
      lines.length >= MAX_LINES ? `The draft is at its ${MAX_LINES}-item limit — further items will NOT be added; tell the customer, they can remove one first.` : "",
      draft.status === "confirming"
        ? `All details are complete and a summary was already sent to the customer (version ${draft.version}). If they clearly approve THE ORDER, emit order_confirm {"version":${draft.version}}. If they change anything, emit order_upsert with the change. If they decline, emit order_cancel. If they ask about something else, answer it and leave the order pending. Do NOT repeat the summary and do NOT claim the order is placed.`
        : `Still needed before the order summary can be sent: ${missing.join("; ") || "nothing — the summary follows on the next order_upsert"}. Ask for these naturally, one or two at a time, and emit order_upsert with anything new or corrected. Do not ask again for details marked ✓.`,
    ].filter(Boolean).join("\n");
  }

  /** Only the orders placed in this conversation and those of the customer we are sure of. A number they typed opens nothing: numbers can be guessed. */
  private async ordersOf(c: conversations): Promise<string> {
    const own = { organization_id: c.organization_id };
    if (!(await this.registry.enabled(c.organization_id, "products"))) return "";
    const here = await this.db.chat_order_drafts.findMany({ where: { ...own, conversation_id: c.id, status: "placed", order_id: { not: null } }, select: { order_id: true } });
    const party = await this.parties.ofChannel(c.organization_id, c.contact_id, c.channel);
    const where = { ...own, OR: [{ id: { in: here.map((d) => d.order_id!) } }, ...(party ? [{ contact_id: party.id }] : [])] };
    const rows = await this.db.orders.findMany({ where, orderBy: [{ placed_at: "desc" }, { id: "desc" }], take: SHOWN + 1 });
    if (!rows.length) return "";
    const lines = await this.db.order_lines.findMany({ where: { order_id: { in: rows.map((r) => r.id) } }, orderBy: [{ sort_order: "asc" }, { id: "asc" }] });
    const shown = rows.slice(0, SHOWN).map((o) => {
      const { contents, total, currency } = summary(o, lines.filter((l) => l.order_id === o.id));
      const ended = { delivered: o.delivered_at, completed: o.completed_at, cancelled: o.cancelled_at }[o.status];
      return `• ${[o.order_number, `placed ${day(o.placed_at)}`, contents, `${amountOf(total)} ${currency}`, `status: ${ORDER_STATUS[o.status] ?? "being prepared"}${ended ? ` on ${day(ended)}` : ""}`, `payment: ${PAYMENT[o.payment_status] ?? "unknown"}`].filter(Boolean).join(" — ")}`;
    });
    return [
      "CUSTOMER ORDERS — the real, current status of THIS customer's recent orders. Answer only from this list, in their language. For an order that is NOT listed, also when they typed its number, say you will check with the team. Never mention warehouses or internal steps.",
      ...shown, rows.length > SHOWN ? "(Earlier orders exist beyond this list — if asked about one of those, say you will check.)" : "",
    ].filter(Boolean).join("\n");
  }

  /** The tickets the customer may hear about, newest first. */
  async trusted(c: conversations, take = SHOWN + 1) {
    const party = await this.parties.ofChannel(c.organization_id, c.contact_id, c.channel);
    return this.db.support_tickets.findMany({ where: { organization_id: c.organization_id, merged_into: null, OR: [{ conversation_id: c.id }, ...(party ? [{ contact_id: party.id }] : [])] }, orderBy: { number: "desc" }, take });
  }

  private async ticketsOf(c: conversations): Promise<string> {
    if (!(await this.registry.enabled(c.organization_id, "support"))) return "";
    const rows = await this.trusted(c);
    if (!rows.length) return "";
    const said = await this.db.support_messages.findMany({ where: { ticket_id: { in: rows.map((r) => r.id) }, author: { not: "note" } }, orderBy: { created_at: "asc" }, select: { ticket_id: true, author: true, body: true, created_at: true } });
    const shown = rows.slice(0, SHOWN).map((t) => {
      const own = said.filter((m) => m.ticket_id === t.id);
      const about = own.find((m) => m.author === "customer")?.body.replace(/\s+/g, " ").trim() ?? "";
      const last = own.at(-1);
      return `• ${[`#${t.number}`, `opened ${day(t.created_at)}`, t.subject, about && about !== t.subject ? `about: ${about.length > 140 ? `${cut(about, 140)}…` : about}` : "", `status: ${TICKET_STATUS[t.status] ?? "with our team"}${t.solved_at && isDone(t.status) ? ` on ${day(t.solved_at)}` : ""}`, last ? `last message ${day(last.created_at)}` : ""].filter(Boolean).join(" — ")}`;
    });
    return [
      "CUSTOMER TICKETS — the real, current state of THIS customer's recent support tickets. Answer only from this list, in their language. For a ticket that is NOT listed, also when they typed its number, say you will check with the team. Never mention who works on it or internal steps.", ...shown,
      rows.slice(0, SHOWN).some((t) => t.status !== "closed") ? '(A ticket above that is not closed is LIVE: a message about THAT matter carries route_to_support with "ticket" set to its number; a DIFFERENT matter carries route_to_support with "new_ticket": true.)' : "",
      rows.length > SHOWN ? "(Earlier tickets exist beyond this list — if asked about one of those, say you will check.)" : "",
    ].filter(Boolean).join("\n");
  }
}

function row(l: Line, shelf: Shelf, currency: string): string[] {
  const name = shelf.nameOf(l);
  const extras = (l.extras ?? []).map((e) => `    + ${extraRow(e, currency)}`);
  if (l.status === "ok") return [`• ${name} — qty ${l.qty} — ${l.unitPrice} ${currency}`, ...extras];
  if (l.status === "short") return [`• ${name} — customer wants ${l.qty} but ONLY ${l.available} AVAILABLE: ask whether they take ${l.available} (repeat the item with the new qty) or drop it (repeat it with qty 0)`, ...extras];
  if (l.status === "ambiguous") return [`• "${l.ask}" (customer wants ${l.qty}) — AMBIGUOUS, ask which one (by price): ${choices(l.candidates, currency)} — once clear, repeat the item with its "sku" AND that quantity`];
  if (l.status === "needs_options") return [`• ${l.name} — CHOICE NEEDED: ${l.missing?.join(", ") || "variation"} (ask the customer which)`, ...extras];
  return [`• "${l.name}" — NOT SOLD HERE: tell the customer we do not have it and offer something from the catalog, or repeat it with qty 0`];
}

/** The question of the business itself, word for word: they wrote it because their own is the right one. */
function extraRow(e: Extra, currency: string): string {
  const [en, ar] = [promptOf(e), promptOf(e, true)];
  const ask = en ? `ask the customer EXACTLY this (in their language): «${en === ar ? en : `${en}» / «${ar}`}»` : "ask the customer what it should say";
  if (e.status === "needs_text") return `${e.name} — TEXT NEEDED: ${ask}, then repeat this add-on with their words as "text"`;
  if (e.status === "text_optional") return `${e.name} — OPTIONAL TEXT, not asked yet: ${ask} ONCE. If they give words, repeat this add-on with "text"; if they want none, repeat it with "skipText": true`;
  if (e.status === "ambiguous") return `"${e.name}" — AMBIGUOUS, ask which (by price): ${choices(e.candidates, currency)}`;
  if (e.status === "unavailable") return `"${e.name}" — NOT AVAILABLE on this item${e.offered?.length ? `. Available here: ${choices(e.offered, currency)}` : " (this item has no add-ons)"}. Tell the customer, then repeat it with qty 0 or offer one of the above`;
  return `${e.name} — qty ${e.qty} — ${e.unitPrice} ${currency}${e.text ? ` — text: "${e.text}"` : e.declined ? " — no text (customer declined; do not ask again)" : ""}`;
}
