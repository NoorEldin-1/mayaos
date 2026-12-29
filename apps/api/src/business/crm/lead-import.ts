import { randomUUID } from "crypto";
import type { crm_contacts, Prisma } from "@prisma/client";
import { z } from "zod";
import type { Db } from "../../common/db";
import { cut } from "../../common/http";
import { ALIASES, VALUES } from "../../shared/file-columns";
import { numberOf, oneOf } from "../../shared/sheet";
import { type ActionContext, refuse } from "../actions/registry";
import { cell, type Cells, checkedRows, FILE, imported, part, type PlanRow, RowError, summed, type Summary } from "../file-import";
import { MAX_MONEY, round2 } from "../support";
import { emailKey, phoneMatches, phoneTail } from "./contact-key";
import { leadCode } from "./customers.service";
import { type Stage, stageChange } from "./deal-rules";

type Tx = Prisma.TransactionClient;
/** How many of the new ones the AI may score after one file. Each of them costs money. */
export const SCORE_MAX = 50;
export const LEADS = z.object({ ...FILE, /** On: people who are here already are left alone. Off: what is empty in their file is filled. */ skipDuplicates: z.boolean().nullish().transform((v) => v ?? true) });

interface Lead { row: number; id: string; known: boolean; name: string; email: string | null; phone: string | null; company?: string; industry?: string; source?: string; notes?: string; score?: number; classification?: string; deal?: { value: number; stage: Stage } }
type Known = Pick<crm_contacts, "id" | "email_normalized" | "phone_normalized" | "phone_tail">;

async function planLeads(tx: Tx, org: string, rows: Cells[], skip: boolean): Promise<{ plan: PlanRow[]; leads: Lead[] }> {
  const values = (read: (r: Cells) => string | null) => [...new Set(rows.flatMap((r) => read(r) ?? []))];
  const emails = new Map<string, Known>();
  const phones = new Map<string, Known[]>();
  const select = { id: true, email_normalized: true, phone_normalized: true, phone_tail: true };
  const orderBy = [{ created_at: "asc" as const }, { id: "asc" as const }];
  const [byEmail, byPhone] = [values((r) => emailKey(cell(r, "email"))), values((r) => phoneTail(cell(r, "phone")))];
  // The oldest file of a person is the one that counts.
  for (const c of byEmail.length ? await tx.crm_contacts.findMany({ where: { organization_id: org, email_normalized: { in: byEmail } }, select, orderBy }) : []) if (!emails.has(c.email_normalized!)) emails.set(c.email_normalized!, c);
  for (const c of byPhone.length ? await tx.crm_contacts.findMany({ where: { organization_id: org, phone_tail: { in: byPhone } }, select, orderBy }) : []) phones.set(c.phone_tail!, [...(phones.get(c.phone_tail!) ?? []), c]);
  const seenEmails = new Set<string>();
  const seenPhones = new Map<string, string[]>();
  const plan: PlanRow[] = [];
  const leads: Lead[] = [];
  rows.forEach((row, index) => {
    const at = { row: index + 1, sku: "", name: cut(cell(row, "name"), 255) };
    try {
      if (!at.name) throw new RowError("name_required", "A name is required.");
      const email = emailKey(cut(cell(row, "email"), 255));
      const phone = cut(cell(row, "phone"), 50) || null;
      if (!email && !phone) throw new RowError("contact_required", "An email or a phone number is required.");
      if (email && !z.email().safeParse(email).success) throw new RowError("email_invalid", "This is not an email address.", email);
      const bounded = (key: string, code: string, max: number, message: string) => {
        const typed = cell(row, key);
        const n = typed ? numberOf(typed) : undefined;
        if (n === null || (n !== undefined && (n < 0 || n > max))) throw new RowError(code, message, typed);
        return n;
      };
      const score = bounded("score", "score_invalid", 100, "The score must be a number from 0 to 100.");
      const value = bounded("value", "value_invalid", MAX_MONEY, "The value of the deal must be a number.");
      const typedStage = cell(row, "stage");
      const stage = oneOf(typedStage, VALUES.stage, ALIASES.stage);
      if (typedStage && !stage) throw new RowError("stage_unknown", "This is not a stage of a deal.", typedStage, VALUES.stage.join(", "));
      const tail = phoneTail(phone);
      if ((email && seenEmails.has(email)) || (tail && seenPhones.get(tail)?.some((p) => phoneMatches(p, phone)))) throw new RowError("lead_duplicate_in_file", "This person appears more than once in the file.", email ?? phone ?? undefined);
      if (email) seenEmails.add(email);
      if (tail) seenPhones.set(tail, [...(seenPhones.get(tail) ?? []), phone!]);
      const known = (email && emails.get(email)) || (tail && phones.get(tail)?.find((c) => phoneMatches(c.phone_normalized, phone))) || null;
      if (known && skip) { plan.push({ ...at, action: "skip", code: "lead_known", message: "This person is already here." }); return; }
      const said = (key: string, max: number) => cut(cell(row, key), max) || undefined;
      leads.push({
        row: at.row, id: known?.id ?? randomUUID(), known: Boolean(known), name: at.name, email, phone, company: said("company", 255), industry: said("industry", 255), source: said("source", 50), notes: said("notes", 5000),
        ...(score === undefined ? {} : { score: Math.round(score), classification: score >= 70 ? "hot" : score >= 40 ? "warm" : "cold" }), ...(value === undefined && !stage ? {} : { deal: { value: round2(value ?? 0), stage: stage ?? "new" } }),
      });
      plan.push({ ...at, action: known ? "update" : "create" });
    } catch (e) {
      if (!(e instanceof RowError)) throw e;
      plan.push({ ...at, action: "error", code: e.code, message: e.message, ...(e.value ? { value: cut(e.value, 200) } : {}), ...(e.detail ? { detail: e.detail } : {}) });
    }
  });
  return { plan, leads };
}

/**
 * Starts no automation: a list of five hundred people somebody bought at a fair must not send five hundred messages.
 */
async function write(tx: Tx, org: string, user: string | null, leads: Lead[]): Promise<void> {
  const own = { organization_id: org };
  const fresh = leads.filter((l) => !l.known);
  for (const rows of part(fresh, 500)) {
    await tx.crm_contacts.createMany({
      data: rows.map(({ row: _, known: __, deal, source, ...l }) => ({ ...own, ...l, score: l.score ?? 0, source: source ?? "import", lead_status: !deal || deal.stage === "new" ? "new" : deal.stage === "won" || deal.stage === "lost" ? deal.stage : "converted" })),
    });
    const numbers = await tx.crm_contacts.findMany({ where: { id: { in: rows.map((l) => l.id) } }, select: { id: true, lead_number: true } });
    await tx.crm_activities.createMany({ data: numbers.map((c) => ({ ...own, contact_id: c.id, user_id: user, kind: "created", content: `Lead ${leadCode(c.lead_number)} created` })) });
    const deals = rows.filter((l) => l.deal);
    if (deals.length) await tx.crm_deals.createMany({ data: deals.map((l) => ({ ...own, contact_id: l.id, source_lead_id: l.id, title: cut(l.company ? `${l.company} — ${l.name}` : l.name, 255), value: l.deal!.value, owner_id: user, notes: l.notes, ...stageChange(l.deal!.stage, null, null) })) as Prisma.crm_dealsCreateManyInput[] });
  }
  const known = leads.filter((l) => l.known);
  for (const rows of part(known)) {
    await tx.$executeRaw`UPDATE crm_contacts c SET email = COALESCE(c.email, x.email), phone = COALESCE(c.phone, x.phone), company = COALESCE(c.company, x.company), industry = COALESCE(c.industry, x.industry), score = COALESCE(x.score, c.score), classification = COALESCE(x.classification, c.classification),
        lead_status = CASE WHEN c.lead_status IS NULL AND c.lifecycle = 'prospect' THEN 'new' ELSE c.lead_status END, updated_at = CURRENT_TIMESTAMP
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(id text, email text, phone text, company text, industry text, score int, classification text) WHERE c.id = x.id AND c.organization_id = ${org}`;
    const notes = rows.filter((l) => l.notes);
    if (notes.length) await tx.crm_activities.createMany({ data: notes.map((l) => ({ ...own, contact_id: l.id, user_id: user, kind: "note", content: l.notes! })) });
  }
}

export interface LeadSummary extends Summary { skipped: number; /** New ones without a score, for whoever asked the AI to score them. */ unscored: { id: string; name: string }[] }

export async function importLeads(db: Db, ctx: ActionContext, input: z.output<typeof LEADS>): Promise<LeadSummary> {
  const rows = checkedRows(input.rows);
  const look = async (tx: Tx) => {
    const { plan, leads } = await planLeads(tx, ctx.organizationId, rows, input.skipDuplicates);
    const summary = { ...summed(plan), skipped: plan.filter((p) => p.action === "skip").length, unscored: [] as LeadSummary["unscored"] };
    if (summary.errors === rows.length) throw refuse("import_no_valid_rows", "No row in this file can be imported.", summary);
    return { leads, summary };
  };
  if (input.dryRun) return (await look(db)).summary;
  return imported(db, ctx, "lead", input, async (tx) => {
    // The same lock as everybody who adds a person, so an order that comes in now makes no second file.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`party:${ctx.organizationId}`}))`;
    const { leads, summary } = await look(tx);
    await write(tx, ctx.organizationId, ctx.me?.user.id ?? null, leads);
    summary.unscored = leads.filter((l) => !l.known && l.score === undefined).slice(0, SCORE_MAX).map((l) => ({ id: l.id, name: l.name }));
    return summary;
  });
}
