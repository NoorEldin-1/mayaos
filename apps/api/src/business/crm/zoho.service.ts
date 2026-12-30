import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import type { crm_contacts, Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { zohoHome } from "../../integrations/apps.providers";
import { type Answer, Connectors, reach } from "../../integrations/connectors.service";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { bag } from "../automations/graph/values";
import { asJson, filled, notConnected, refused, text } from "../connectors/apps";
import { PartyService } from "./party.service";

type Json = Record<string, unknown>;
type List = "Contacts" | "Leads";
interface Line {
  token: string;
  base: string;
  settings: Json;
}
const PAGE = 200;
/** Enough for ten thousand people at the first reading. */
const MOST_PAGES = 50;
/** Zoho takes no more in one request. */
const BATCH = 100;
const LISTS: Record<List, string> = { Contacts: "Email,Full_Name,Last_Name,Phone,Modified_Time", Leads: "Full_Name,Last_Name,Email,Phone,Company,Lead_Source,Industry,Modified_Time" };
const COLUMNS: Record<string, string> = { ...LISTS, Accounts: "Account_Name,Phone,Website,Industry,Modified_Time", Deals: "Deal_Name,Stage,Amount,Closing_Date,Modified_Time" };
/** Zoho minds capitals in these names. A list the customer made keeps the name it was given. */
const MODULES = ["Leads", "Contacts", "Accounts", "Deals", "Tasks", "Calls", "Products", "Quotes", "Invoices"];
export const moduleName = (given: string | null | undefined): string => MODULES.find((m) => m.toLowerCase() === given?.trim().toLowerCase()) ?? ((given ?? "").replace(/\W/g, "") || "Leads");
const said = (value: unknown, max = 255): string | null => (typeof value === "string" && value.trim() ? cut(value.trim(), max) : null);
const rows = (answer: Answer): Json[] => { const { data } = bag(answer.json); return Array.isArray(data) ? data.map(bag) : []; };
/** Brackets, commas and backslashes are part of the language of the search. */
const quoted = (value: string): string => value.replace(/[\\(),]/g, "\\$&");
const wordsOf = (answer: Answer): unknown => bag(answer.json).message ?? bag(rows(answer)[0]).message;
/** Whoever Zoho already keeps as a customer stays one there. */
const listOf = (c: crm_contacts): List => (c.zoho_module === "Contacts" || c.lead_status === null || c.lifecycle === "customer" ? "Contacts" : "Leads");

const inputs = {
  find_records: z.object({ module: text(100), email: text(254), criteria: text(1000), limit: z.coerce.number().int().nullish() }),
  upsert_record: z.object({ module: text(100), record: z.record(z.string().max(200), z.unknown()).nullish(), name: text(200), first_name: text(200), last_name: text(200), email: text(254), phone: text(60), company: text(200) }),
};

/**
 * The customers and leads of a workspace, the same here and in Zoho. The last change wins. Our row is stamped with one
 * and the same moment for "changed" and "in step", so what came from Zoho is never sent back to it.
 */
@Injectable()
export class ZohoSync implements OnModuleInit {
  private readonly log = new Logger("zoho");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly connectors: Connectors, private readonly party: PartyService, private readonly registry: ActionRegistry) {}

  onModuleInit(): void {
    const base = { engine: "Zoho", module: "integrations", via: ["agent", "flow"], role: "MANAGER" } as const;
    this.registry.register([
      defineAction({ ...base, name: "find_records", risk: "safe", reads: true, input: inputs.find_records, run: (ctx, i) => this.find(ctx, i) }),
      defineAction({ ...base, name: "upsert_record", risk: "risky", input: inputs.upsert_record, run: (ctx, i) => this.upsert(ctx, i) }),
    ]);
  }

  private async find(ctx: ActionContext, i: z.output<typeof inputs.find_records>) {
    const line = await this.line(ctx.organizationId);
    if (!line) throw notConnected("Zoho");
    const module = moduleName(i.module);
    const limit = Math.max(1, Math.min(i.limit ?? 20, PAGE));
    const criteria = i.criteria?.trim() || (i.email ? `(Email:equals:${quoted(i.email.trim())})` : "");
    // A plain list wants to know which columns.
    const fields = Object.hasOwn(COLUMNS, module) ? COLUMNS[module] : "id,Modified_Time";
    const answer = await this.ask(line, criteria ? `${module}/search?${new URLSearchParams({ criteria, per_page: String(limit) })}` : `${module}?${new URLSearchParams({ fields, per_page: String(limit) })}`);
    if (!answer.ok) throw refused("Zoho", answer, wordsOf(answer));
    const records = rows(answer).slice(0, limit);
    return { status: "ok", records, count: records.length, first_id: records[0]?.id ? String(records[0].id) : null };
  }

  private async upsert(ctx: ActionContext, i: z.output<typeof inputs.upsert_record>) {
    const line = await this.line(ctx.organizationId);
    if (!line) throw notConnected("Zoho");
    const module = moduleName(i.module);
    const record = i.record && Object.keys(i.record).length ? i.record : filled({ Last_Name: i.last_name || i.name, First_Name: i.first_name, Email: i.email, Phone: i.phone, Company: i.company });
    if (!Object.keys(record).length) throw refuse("VALIDATION", "Give a record, or at least a name or an email.");
    const answer = await this.ask(line, `${module}/upsert`, { data: [record] });
    if (!answer.ok) throw refused("Zoho", answer, wordsOf(answer));
    const [first] = rows(answer);
    const id = bag(first?.details).id;
    if (!id) throw refuse("UPSERT_FAILED", `Zoho did not save the record${typeof first?.message === "string" ? `: ${cut(first.message, 200)}` : "."}`);
    return { status: "ok", id: String(id), action: first.action ?? null };
  }

  /** Every workspace with Zoho, or the one that was just connected. One that fails never stops the others. */
  async pullAll(organizationId?: string): Promise<void> {
    for (const org of organizationId ? [organizationId] : await this.connected()) await this.alone(org, () => this.pull(org));
  }

  async pushAll(): Promise<void> {
    for (const org of await this.connected()) await this.alone(org, () => this.push(org));
  }

  private async connected(): Promise<string[]> {
    return (await this.db.integrations.findMany({ where: { identifier: "zoho", disabled: false, status: "connected" }, distinct: ["organization_id"], select: { organization_id: true } })).map((r) => r.organization_id);
  }

  private async alone(org: string, work: () => Promise<unknown>): Promise<void> {
    await this.cache.withLock(`zoho:${org}`, 1800, work).catch((e: Error) => this.log.error(`${org}: ${e.message}`));
  }

  async pull(org: string): Promise<{ customers: number; leads: number } | null> {
    const line = await this.line(org);
    if (!line) return null;
    const started = new Date();
    const customers = await this.read(org, line, "Contacts");
    const leads = await this.read(org, line, "Leads");
    // Only what changed since is asked for the next time.
    const card = await this.db.integrations.findFirst({ where: { organization_id: org, identifier: "zoho", disabled: false }, orderBy: { created_at: "desc" } });
    if (card) await this.db.integrations.update({ where: { id: card.id }, data: { additional_settings: { ...((card.additional_settings ?? {}) as Prisma.JsonObject), pulled_at: started.toISOString() } } });
    return { customers, leads };
  }

  private async read(org: string, line: Line, list: List): Promise<number> {
    const since = said(line.settings.pulled_at);
    let count = 0;
    let next: string | null = null;
    for (let page = 0; page < MOST_PAGES; page++) {
      const query: URLSearchParams = new URLSearchParams({ fields: LISTS[list], per_page: String(PAGE), ...(next ? { page_token: next } : {}) });
      const answer: Answer = await this.ask(line, `${list}?${query}`, undefined, since ? { "If-Modified-Since": since } : {});
      // Nothing changed.
      if (answer.status === 304 || answer.status === 204) break;
      if (!answer.ok) throw new Error(`${list} could not be read (${answer.status}).`);
      for (const row of rows(answer)) if (await this.take(org, list, row).catch((e: Error) => { this.log.warn(`${org} ${list} ${String(row.id)}: ${e.message}`); return false; })) count++;
      const { more_records, next_page_token } = bag(bag(answer.json).info);
      next = more_records === true ? said(next_page_token, 1000) : null;
      if (!next) break;
    }
    return count;
  }

  /** One person from Zoho. False when our side is newer or already knows them better. */
  private async take(org: string, list: List, r: Json): Promise<boolean> {
    const zoho_id = r.id ? String(r.id) : "";
    if (!zoho_id) return false;
    const [email, phone] = [said(r.Email), said(r.Phone, 60)];
    const name = said(r.Full_Name) ?? said(r.Last_Name) ?? "Unknown";
    const now = new Date();
    const stamp = { zoho_id, zoho_module: list, zoho_synced_at: now, updated_at: now };
    const about = list === "Leads" ? { company: said(r.Company) ?? undefined, source: said(r.Lead_Source) ?? undefined, industry: said(r.Industry) ?? undefined } : {};
    const known = await this.party.find(org, { zohoId: zoho_id, email, phone });
    if (!known) {
      await this.party.resolveOrCreate(org, { name, email, phone, zohoId: zoho_id }, { ...about, ...(list === "Leads" ? { lead_status: "new", score: 0, source: about.source ?? "zoho" } : { lead_status: null, source: "zoho" }), ...stamp });
      return true;
    }
    // A customer whose old lead is still there, or the same person written twice in Zoho.
    if (known.zoho_id && known.zoho_id !== zoho_id && !(list === "Contacts" && known.zoho_module === "Leads")) return false;
    const changed = new Date(String(r.Modified_Time ?? ""));
    if (!Number.isNaN(changed.getTime()) && known.updated_at > changed) {
      // Their number is kept, or our newer version would be added there a second time.
      if (!known.zoho_id) await this.db.crm_contacts.updateMany({ where: { id: known.id }, data: { zoho_id, zoho_module: list, updated_at: known.updated_at } });
      return false;
    }
    // What Zoho leaves empty takes nothing away from us.
    await this.db.crm_contacts.update({ where: { id: known.id }, data: { ...about, name, ...filled({ email, phone }), ...stamp } });
    return true;
  }

  /** Whoever changed here since Zoho was connected, and is not in step yet. The rest of the file is never sent. */
  async push(org: string): Promise<number> {
    const line = await this.line(org);
    const from = new Date(String(line?.settings.sync_from ?? ""));
    if (!line || Number.isNaN(from.getTime())) return 0;
    const waiting = await this.db.crm_contacts.findMany({
      where: { organization_id: org, updated_at: { gt: from }, OR: [{ zoho_synced_at: null }, { updated_at: { gt: this.db.crm_contacts.fields.zoho_synced_at } }] }, orderBy: { updated_at: "asc" }, take: 2 * BATCH,
    });
    let count = 0;
    for (const list of ["Contacts", "Leads"] as const) {
      const people = waiting.filter((c) => listOf(c) === list);
      for (let i = 0; i < people.length; i += BATCH) count += await this.send(org, line, list, people.slice(i, i + BATCH));
    }
    return count;
  }

  private async send(org: string, line: Line, list: List, people: crm_contacts[]): Promise<number> {
    const records = people.map((c) => ({
      ...filled({ Last_Name: c.name || "Unknown", Email: c.email, Phone: c.phone, ...(list === "Leads" ? { Company: c.company || "Unknown", Lead_Source: c.source, Industry: c.industry } : {}) }),
      ...(c.zoho_id && c.zoho_module === list ? { id: c.zoho_id } : {}),
    }));
    const answer = await this.ask(line, `${list}/upsert`, { data: records });
    const results = rows(answer);
    if (!results.length) throw new Error(`${list} could not be saved (${answer.status}).`);
    let count = 0;
    for (const [i, person] of people.entries()) {
      const id = bag(results[i]?.details).id;
      const saved = results[i]?.code === "SUCCESS" && id;
      if (saved) count++;
      else this.log.warn(`${org} ${list} ${person.id}: ${String(results[i]?.message ?? "refused")}`);
      const now = new Date();
      const ids = saved ? { zoho_id: String(id), zoho_module: list } : {};
      // One that Zoho refuses waits for its next change instead of being tried again for ever.
      const { count: done } = await this.db.crm_contacts.updateMany({ where: { id: person.id, updated_at: person.updated_at }, data: { ...ids, zoho_synced_at: now, updated_at: now } });
      // Changed again in the meantime: it goes once more in the next round.
      if (!done && saved) await this.db.crm_contacts.updateMany({ where: { id: person.id }, data: ids });
    }
    return count;
  }

  private async line(org: string): Promise<Line | null> {
    const access = await this.connectors.access(org, "zoho");
    return access?.by === "login" ? { token: access.token, base: zohoHome(access.settings), settings: access.settings } : null;
  }

  private ask(line: Line, path: string, body?: object, headers: Record<string, string> = {}): Promise<Answer> {
    const own = { ...headers, Authorization: `Zoho-oauthtoken ${line.token}` };
    return reach(`${line.base}/crm/v6/${path}`, body ? asJson("POST", body, own) : { headers: own });
  }
}
