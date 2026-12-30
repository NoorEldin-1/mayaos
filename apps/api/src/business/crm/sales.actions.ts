import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { Db } from "../../common/db";
import { cut, literal } from "../../common/http";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { Events } from "../events";
import { RESOURCES, unlink } from "../resources";
import { hasRole, MAX_MONEY, round2 } from "../support";
import { leadCode } from "./customers.service";
import { chanceOf, eventsOf, STAGES, stageChange, tellDeal } from "./deal-rules";
import { forget, mappings } from "../file-import";
import { importLeads, LEADS } from "./lead-import";
import { LEAD_STATUSES, LeadsService } from "./leads.service";
import { ProposalsService } from "./proposals.service";
import { SalesAiService } from "./sales-ai.service";

const id = z.string().min(1).max(64);
const maybe = (max: number) => z.string().trim().max(max).nullish();
/** Left out: stays as it is. Sent empty: cleared. */
const cleared = (max: number) => z.string().max(max).nullish().transform((v) => (v === undefined ? undefined : v?.trim() || null));
const email = cleared(255).refine((v) => !v || z.email().safeParse(v).success, "The email field must be a valid email address.");
const flag = z.boolean().nullish().transform(Boolean);
const language = z.enum(["ar", "en"]).nullish();
/** Below zero counts as zero, as when a discount is larger than the price. */
const money = z.coerce.number().max(MAX_MONEY).transform((n) => round2(Math.max(0, n)));
/** "Qualified" and "lead" are how the reference calls them. */
const stageOf = (value: string | null | undefined) => { const s = value?.trim().toLowerCase(); return STAGES.find((x) => x === (s === "lead" ? "new" : s)); };
const term = z.object({ q: maybe(255), query: maybe(255), name: maybe(255) });

@Injectable()
export class SalesActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly db: Db, private readonly events: Events, private readonly leads: LeadsService, private readonly ai: SalesAiService, private readonly proposals: ProposalsService) {}

  onModuleInit(): void {
    const base = { engine: "Sales", module: "sales", role: "USER" } as const;
    const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api"], reads: true } as const;
    const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
    const who = (ctx: ActionContext, spoken?: string | null) => ({ organizationId: ctx.organizationId, userId: ctx.me?.user.id ?? null, language: spoken });
    const is = (ctx: ActionContext, role: "MANAGER" | "ADMIN"): boolean => ctx.me !== null && hasRole(ctx.me.role, role);
    /** Sending at night is a decision of a manager: refused, and never quietly ignored. */
    const forced = (ctx: ActionContext, force: boolean): boolean => {
      if (force && !is(ctx, "MANAGER")) throw refuse("permission_denied", "Only a manager can send during the quiet hours.");
      return force;
    };
    const searched = (input: z.output<typeof term>): { contains: string; mode: "insensitive" } => {
      const q = input.q || input.query || input.name;
      if (!q) throw refuse("VALIDATION", "A search term is required.");
      return { contains: literal(cut(q, 100)), mode: "insensitive" };
    };

    this.registry.register([
      /* ── Leads ── */
      defineAction({
        ...write, name: "create_lead",
        input: z.object({ name: maybe(255), email, phone: cleared(50), company: maybe(255), source: maybe(50), industry: maybe(255), notes: maybe(5000) }),
        run: async (ctx, input) => {
          if (!input.name) throw refuse("VALIDATION", "Lead name is required.");
          if (!input.email && !input.phone) throw refuse("VALIDATION", "Provide at least an email or a phone number.");
          const { lead, matched } = await this.leads.create(ctx.organizationId, ctx.me?.user.id ?? null, { ...input, name: input.name });
          return { id: lead.id, lead_id: lead.id, lead_number: leadCode(lead.lead_number), name: lead.name, matched };
        },
      }),
      defineAction({
        ...write, name: "update_lead",
        input: z.object({ lead_id: id, name: maybe(255), email, phone: cleared(50), company: cleared(255), source: cleared(50), industry: cleared(255), notes: cleared(5000), status: maybe(30) }),
        run: async (ctx, { lead_id, name, status, source, ...data }) => {
          const before = await this.leads.one(ctx.organizationId, lead_id);
          if (name !== undefined && !name) throw refuse("VALIDATION", "Lead name is required.");
          const next = status === undefined ? undefined : LEAD_STATUSES.find((s) => s === status);
          if (status !== undefined && !next) throw refuse("invalid_status", "Unknown lead status.");
          const lead = await this.db.crm_contacts.update({ where: { id: lead_id }, data: { ...data, ...(name ? { name } : {}), ...(source === undefined ? {} : { source: source ?? "manual" }), ...(next ? { lead_status: next } : {}) } });
          const moved = next && next !== before.lead_status;
          await this.leads.log(ctx.organizationId, lead_id, ctx.me?.user.id ?? null, moved ? "status_changed" : "edited", moved ? `Status: ${before.lead_status} → ${next}` : "Lead details updated");
          return { id: lead.id, lead_id: lead.id, name: lead.name, lead_status: lead.lead_status };
        },
      }),
      defineAction({
        ...write, name: "delete_lead", input: z.object({ lead_id: id }),
        run: async (ctx, input) => {
          await this.leads.remove(ctx.organizationId, input.lead_id);
          return { id: input.lead_id, lead_id: input.lead_id };
        },
      }),
      defineAction({
        ...write, name: "convert_lead", input: z.object({ lead_id: id, product: maybe(255), value: money.nullish() }),
        run: (ctx, input) => this.leads.convert(ctx.organizationId, ctx.me?.user.id ?? null, input.lead_id, input),
      }),
      defineAction({ ...read, name: "get_lead_detail", input: z.object({ lead_id: id }), run: (ctx, input) => this.leads.detail(ctx.organizationId, input.lead_id) }),
      defineAction({
        ...write, name: "add_lead_note", input: z.object({ lead_id: id, content: maybe(5000) }),
        run: async (ctx, input) => {
          await this.leads.one(ctx.organizationId, input.lead_id);
          if (!input.content) throw refuse("VALIDATION", "Note content is required.");
          const note = await this.leads.log(ctx.organizationId, input.lead_id, ctx.me?.user.id ?? null, "note", input.content);
          await this.leads.log(ctx.organizationId, input.lead_id, ctx.me?.user.id ?? null, "note_added", "Note added");
          return { id: note, note_id: note };
        },
      }),
      defineAction({
        ...write, name: "update_lead_note", input: z.object({ note_id: id, content: maybe(5000) }),
        run: async (ctx, input) => {
          await this.leads.note(ctx.organizationId, input.note_id);
          if (!input.content) throw refuse("VALIDATION", "Note content is required.");
          await this.db.crm_activities.update({ where: { id: input.note_id }, data: { content: input.content } });
          return { id: input.note_id, note_id: input.note_id };
        },
      }),
      defineAction({
        ...write, name: "delete_lead_note", input: z.object({ note_id: id }),
        run: async (ctx, input) => {
          await this.leads.note(ctx.organizationId, input.note_id);
          await this.db.crm_activities.delete({ where: { id: input.note_id } });
          return { id: input.note_id, note_id: input.note_id };
        },
      }),
      defineAction({
        ...read, name: "search_leads", input: term,
        run: async (ctx, input) => {
          const like = searched(input);
          const rows = await this.db.crm_contacts.findMany({ where: { organization_id: ctx.organizationId, lead_status: { not: null }, OR: [{ name: like }, { company: like }, { email: like }, { phone: like }] }, orderBy: [{ created_at: "desc" }, { id: "desc" }], take: 10 });
          return { count: rows.length, leads: rows.map((l) => ({ lead_id: l.id, lead_number: leadCode(l.lead_number), name: l.name, company: l.company, email: l.email, phone: l.phone, status: l.lead_status })) };
        },
      }),

      defineAction({ ...write, name: "import_leads", via: ["http", "agent", "api"], reads: (input) => Boolean(input.dryRun), input: LEADS, run: (ctx, input) => importLeads(this.db, ctx, input) }),
      defineAction({ ...read, name: "import.mappings", via: ["http"], input: z.object({}), run: (ctx) => mappings(this.db, ctx.organizationId, "lead") }),
      defineAction({ ...write, name: "import.forgetMapping", via: ["http"], input: z.object({ key: z.string().min(1).max(190) }), run: (ctx, input) => forget(this.db, ctx.organizationId, "lead", input.key) }),

      /* ── Deals ── */
      defineAction({
        ...write, name: "create_deal",
        input: z.object({ product: maybe(255), value: money.nullish(), stage: maybe(30), customer_id: maybe(64), expected_close: z.iso.date().nullish(), needs: maybe(5000), notes: maybe(5000) }),
        run: async (ctx, input) => {
          if (!input.product) throw refuse("VALIDATION", "Deal name is required.");
          if (input.customer_id && !(await this.db.crm_contacts.count({ where: { id: input.customer_id, organization_id: ctx.organizationId } }))) throw refuse("NOT_FOUND", "Customer not found.");
          const deal = await this.db.crm_deals.create({
            data: { organization_id: ctx.organizationId, title: input.product, value: input.value ?? 0, contact_id: input.customer_id || null, owner_id: ctx.me?.user.id, expected_close: input.expected_close ? new Date(`${input.expected_close}T00:00:00Z`) : null, needs: input.needs || null, notes: input.notes || null, ...stageChange(stageOf(input.stage) ?? "new", null, null) },
          });
          await tellDeal(this.events, deal, null);
          return { id: deal.id, deal_id: deal.id, product: deal.title, stage: deal.stage, probability: chanceOf(deal) };
        },
      }),
      defineAction({
        ...write, name: "update_deal", input: z.object({ deal_id: id, product: maybe(255), value: money.nullish(), stage: maybe(30) }),
        run: async (ctx, input) => {
          const [deal, old] = await this.db.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM crm_deals WHERE id = ${input.deal_id} FOR UPDATE`;
            const old = await tx.crm_deals.findFirst({ where: { id: input.deal_id, organization_id: ctx.organizationId } });
            if (!old) throw refuse("NOT_FOUND", "Deal not found.");
            if (input.product !== undefined && !input.product) throw refuse("VALIDATION", "Deal name is required.");
            const stage = stageOf(input.stage);
            const deal = await tx.crm_deals.update({ where: { id: old.id }, data: { ...(input.product ? { title: input.product } : {}), ...(input.value === undefined || input.value === null ? {} : { value: input.value }), ...(stage ? { ...stageChange(stage, old, ctx.me?.user.id ?? null), ...(stage === "lost" ? {} : { lost_reason: null }) } : {}) } });
            return [deal, old];
          });
          await tellDeal(this.events, deal, old);
          return { id: deal.id, deal_id: deal.id, product: deal.title, stage: deal.stage, probability: chanceOf(deal) };
        },
      }),
      defineAction({
        ...write, name: "delete_deal", input: z.object({ deal_id: id }),
        run: async (ctx, input) => {
          const own = { organization_id: ctx.organizationId };
          const deal = await this.db.crm_deals.findFirst({ where: { ...own, id: input.deal_id } });
          if (!deal) throw refuse("NOT_FOUND", "Deal not found.");
          const { beforeDelete, links } = RESOURCES.deals;
          await beforeDelete!(deal, this.db, ctx.me!);
          await this.db.$transaction(async (tx) => {
            await unlink(tx, links!, ctx.organizationId, deal.id);
            await tx.crm_deals.delete({ where: { id: deal.id } });
          });
          return { id: deal.id, deal_id: deal.id };
        },
      }),
      defineAction({ ...read, name: "get_deal_detail", input: z.object({ deal_id: id }), run: (ctx, input) => this.deal(ctx.organizationId, input.deal_id) }),
      defineAction({
        ...read, name: "search_deals", input: term.omit({ name: true }),
        run: async (ctx, input) => {
          const like = searched({ ...input, name: null });
          const own = { organization_id: ctx.organizationId };
          const people = await this.db.crm_contacts.findMany({ where: { ...own, name: like }, select: { id: true }, take: 500 });
          const rows = await this.db.crm_deals.findMany({ where: { ...own, OR: [{ title: like }, { contact_id: { in: people.map((p) => p.id) } }] }, orderBy: [{ created_at: "desc" }, { id: "desc" }], take: 10 });
          const names = new Map((await this.db.crm_contacts.findMany({ where: { ...own, id: { in: rows.flatMap((d) => d.contact_id ?? []) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
          return { count: rows.length, deals: rows.map((d) => ({ deal_id: d.id, product: d.title, value: Number(d.value), stage: d.stage, customer: (d.contact_id && names.get(d.contact_id)) || null, customer_id: d.contact_id })) };
        },
      }),

      /* ── The AI ── */
      defineAction({
        ...write, name: "qualify_lead",
        input: z.object({ lead_id: maybe(64), name: maybe(255), company: maybe(255), source: maybe(50), industry: maybe(255), notes: maybe(5000), force_rescore: flag, language }),
        run: async (ctx, input) => ({ id: input.lead_id, ...(await this.ai.qualify(who(ctx, input.language), input)) }),
      }),
      defineAction({
        ...write, name: "generate_message",
        input: z.object({ lead_id: maybe(64), type: maybe(20), channel: maybe(20), customer_name: maybe(255), product: maybe(255), context: maybe(5000), language }),
        run: (ctx, input) => this.ai.message(who(ctx, input.language), input),
      }),
      defineAction({ ...read, name: "suggest_reply", input: z.object({ message_text: z.string().trim().min(1, "Write the message to answer.").max(5000), tone: maybe(50), language }), run: (ctx, input) => this.ai.reply(who(ctx, input.language), input) }),
      defineAction({ ...read, name: "suggest_proposal_context", input: z.object({ customer_name: maybe(255), product: maybe(1000), offer: maybe(2000), language }), run: (ctx, input) => this.ai.context(who(ctx, input.language), input) }),
      defineAction({ ...write, name: "auto_score_deal", input: z.object({ deal_id: id, language }), run: async (ctx, input) => ({ id: input.deal_id, ...(await this.ai.scoreDeal(who(ctx, input.language), input.deal_id)) }) }),
      defineAction({ ...read, name: "generate_insights", input: z.object({ date_range: maybe(50), language }), run: (ctx, input) => this.ai.insights(who(ctx, input.language), ctx.via === "job" || is(ctx, "ADMIN"), input.date_range ?? null) }),

      /* ── Offers ── */
      defineAction({
        ...write, name: "generate_proposal",
        input: z.object({ customer_id: maybe(64), customer_name: maybe(255), deal_id: maybe(64), proposal_id: maybe(64), product: maybe(1000), needs: maybe(5000), budget: z.union([z.string().max(100), z.number()]).nullish(), context: maybe(5000), language }),
        run: (ctx, input) => this.proposals.generate(who(ctx, input.language), input),
      }),
      defineAction({
        ...write, name: "send_proposal", risk: "critical",
        input: z.object({ proposal_id: id, recipient_email: maybe(255), approve: flag, force: flag }),
        run: (ctx, input) => {
          const force = forced(ctx, input.force);
          return this.proposals.send(ctx.organizationId, input.proposal_id, { recipient_email: input.recipient_email, approve: input.approve && is(ctx, "MANAGER"), force, byPerson: ctx.via === "http", userId: ctx.me?.user.id ?? null });
        },
      }),
      defineAction({
        ...write, name: "save_and_send", risk: "critical",
        input: z.object({ client_message_id: maybe(100), customer_id: maybe(64), channel: maybe(30), subject: maybe(255), message: z.string().trim().min(1, "Write the message.").max(10_000), force: flag }),
        run: async (ctx, input) => {
          const force = forced(ctx, input.force);
          if (!input.client_message_id) throw refuse("missing_client_message_id", "The message needs an id of its own.");
          const { name } = await this.db.organizations.findUniqueOrThrow({ where: { id: ctx.organizationId }, select: { name: true } });
          return this.proposals.message(ctx.organizationId, { ...input, client_message_id: input.client_message_id, force, byPerson: ctx.via === "http", userId: ctx.me?.user.id ?? null, business: name });
        },
      }),
      defineAction({
        ...write, name: "convert_proposal_to_invoice", risk: "critical",
        input: z.object({ proposal_id: id, deal_id: maybe(64), customer_id: maybe(64), line_items: z.array(z.unknown()).nullish(), force_new: flag }),
        run: (ctx, input) => this.proposals.invoice(ctx.organizationId, input.proposal_id, { ...input, admin: is(ctx, "ADMIN"), userId: ctx.me?.user.id ?? null }),
      }),
    ]);
  }

  /** One deal, from real records only: with no proposal and no score yet, those parts are empty. */
  private async deal(organizationId: string, dealId: string) {
    const own = { organization_id: organizationId };
    const deal = await this.db.crm_deals.findFirst({ where: { ...own, id: dealId } });
    if (!deal) throw refuse("NOT_FOUND", "Deal not found.");
    const [contact, proposals, scores, order] = await Promise.all([
      deal.contact_id ? this.db.crm_contacts.findFirst({ where: { ...own, id: deal.contact_id } }) : null,
      this.db.sales_proposals.findMany({ where: { ...own, deal_id: deal.id }, orderBy: [{ version: "desc" }, { created_at: "desc" }], take: 20 }),
      this.db.crm_deal_scores.findMany({ where: { ...own, deal_id: deal.id }, orderBy: [{ created_at: "desc" }, { id: "desc" }], take: 30 }),
      deal.origin === "order" ? this.db.orders.findFirst({ where: { ...own, deal_id: deal.id }, select: { id: true, order_number: true, status: true } }) : null,
    ]);
    const [proposal] = proposals;
    const [latest] = scores;
    const percent = (n: unknown): number => Math.round(Number(n ?? 0) * 100);
    // A sale already made has nothing to win.
    const prob = deal.origin === "order" ? null : percent(chanceOf(deal));
    const lines = (proposal?.line_items ?? []) as { description?: string; quantity?: number; unit_price?: number }[];
    const timeline: { kind: string; at: Date; value?: number | string | null }[] = [
      { kind: "created", at: deal.created_at }, ...scores.map((s) => ({ kind: "scored", at: s.created_at, value: percent(s.win_probability) })), ...proposals.flatMap((p) => [{ kind: "proposal", at: p.created_at, value: p.version }, ...(p.sent_at ? [{ kind: "sent", at: p.sent_at, value: p.recipient }] : [])]),
      ...eventsOf(deal).flatMap((e) => (typeof e.at === "string" ? [{ kind: String(e.action), at: new Date(e.at), value: (e.outcome ?? e.lead_number ?? e.order_status ?? null) as string | null }] : [])),
    ];
    return {
      deal_id: deal.id, value: Number(deal.value), product: deal.title, needs: deal.needs, notes: deal.notes, stage: deal.stage, origin: deal.origin, payment_status: deal.payment_status, prob, order,
      contact: contact && { name: contact.name, email: contact.email, phone: contact.phone, tier: contact.customer_tier, customer_id: contact.id },
      line_items: lines.map((l) => ({ item: l.description ?? "", qty: Number(l.quantity ?? 1), unit: Number(l.unit_price ?? 0), total: round2(Number(l.quantity ?? 1) * Number(l.unit_price ?? 0)) })),
      timeline: timeline.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 12),
      proposal: proposal ? { id: proposal.id, version: proposal.version, text: proposal.proposal_text, status: proposal.status, invoice_id: proposal.invoice_id, quote_id: proposal.quote_id, requires_approval: proposal.requires_approval } : null,
      score: { prob, confidence: latest?.confidence == null ? null : percent(latest.confidence), recommended: ((deal.ai_notes as { text?: string } | null)?.text) || null, risks: ((deal.ai_notes as { risk_factors?: string[] } | null)?.risk_factors) ?? [], updated_at: latest?.created_at ?? null, history: scores.map((s) => percent(s.win_probability)).reverse() },
    };
  }
}
