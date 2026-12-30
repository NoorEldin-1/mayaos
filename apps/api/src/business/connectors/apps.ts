import { createHash } from "crypto";
import { z } from "zod";
import { cut } from "../../common/http";
import { type Access, type Answer, centreOf, type Connectors, reach } from "../../integrations/connectors.service";
import { CONNECTORS } from "../../shared/connectors";
import { type ActionContext, refuse } from "../actions/registry";
import { bag } from "../automations/graph/values";

type Json = Record<string, unknown>;
type Text = string | null | undefined;

/** An id may come out of an earlier step as a number. */
export const text = (max: number) => z.union([z.string().max(max), z.number().transform(String)]).nullish();
const record = z.record(z.string().max(200), z.unknown()).nullish();
const most = z.coerce.number().int().nullish();
const inline = { token: text(2000) };

export const inputs = {
  airtable_create: z.object({ base_id: text(100), table: text(200), fields: record, ...inline }),
  airtable_find: z.object({ base_id: text(100), table: text(200), filter: text(2000), max: most, ...inline }),
  notion_create_page: z.object({ database_id: text(100), title: text(2000), title_property: text(200), properties: record, ...inline }),
  hubspot_upsert_contact: z.object({ email: text(254), first_name: text(200), last_name: text(200), phone: text(60), company: text(200), properties: record, ...inline }),
  hubspot_find_contact: z.object({ email: text(254), limit: most, ...inline }),
  pipedrive_create_person: z.object({ name: text(200), email: text(254), phone: text(60), ...inline }),
  pipedrive_find_persons: z.object({ term: text(200), limit: most, ...inline }),
  stripe_create_customer: z.object({ email: text(254), name: text(200), phone: text(60), description: text(500), ...inline }),
  stripe_find_customer: z.object({ email: text(254), limit: most, ...inline }),
  mailchimp_upsert_member: z.object({ list_id: text(100), email: text(254), status: z.enum(["subscribed", "pending", "unsubscribed"]).nullish(), first_name: text(200), last_name: text(200), api_key: text(2000) }),
  github_create_issue: z.object({ owner: text(200), repo: text(200), title: text(256), body: text(60_000), labels: z.array(z.string().max(100)).max(50).nullish(), ...inline }),
  trello_create_card: z.object({ list_id: text(100), name: text(500), desc: text(16_000), api_key: text(2000), ...inline }),
  asana_create_task: z.object({ project_id: text(100), name: text(500), notes: text(60_000), ...inline }),
};

export const notConnected = (name: string): Error => refuse("MISSING_EXTERNAL_CREDS", `Connect ${name} in Integrations first.`);
/** The other side said no. Its own words help more than ours. */
export const refused = (name: string, answer: Answer, words?: unknown): Error =>
  refuse(`HTTP_${answer.status}`, `${name} answered with an error (${answer.status})${typeof words === "string" && words ? `: ${cut(words, 200)}` : "."}`, { data: { status_code: answer.status, ok: false } });

export function need(fields: Record<string, unknown>): void {
  const empty = Object.entries(fields).filter(([, v]) => v === null || v === undefined || v === "" || (typeof v === "object" && !Object.keys(v).length)).map(([k]) => k);
  if (empty.length) throw refuse("VALIDATION", `Still empty: ${empty.join(", ")}.`, { errors: Object.fromEntries(empty.map((k) => [k, ["This field is required."]])) });
}

/** Without what was left empty. */
export const filled = <T>(values: Record<string, T>): Record<string, NonNullable<T>> => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null && v !== undefined && v !== "")) as Record<string, NonNullable<T>>;
export const asJson = (method: string, body: object, headers: Record<string, string> = {}): RequestInit => ({ method, headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const between = (value: number | null | undefined, usual: number): number => Math.max(1, Math.min(value ?? usual, 100));
const rows = (value: unknown): Json[] => (Array.isArray(value) ? value.map(bag) : []);
const asId = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : typeof value === "number" ? String(value) : null);
const found = (records: Json[]) => ({ status: "ok", records, count: records.length, first_id: asId(records[0]?.id) });
/** An answer without the id of what was made is not a success. */
const made = (name: string, answer: Answer, id: string | null, more: Json = {}) => {
  if (!id) throw refused(name, answer, "The answer has no id.");
  return { status: "ok", id, ...more };
};
const part = encodeURIComponent;

/** What the automations and the agent do in the apps of other companies. */
export class Apps {
  constructor(private readonly connectors: Connectors) {}

  /** The key on the step comes before the sign-in of the workspace, and that before a stored key. */
  private async token(ctx: ActionContext, app: string, given: Text, field = "api_token"): Promise<string> {
    if (given) return given;
    const access = await this.connectors.access(ctx.organizationId, app);
    const token = access?.by === "login" ? access.token : access?.values[field];
    if (!token) throw notConnected(CONNECTORS[app].name);
    return token;
  }

  async airtable_create(ctx: ActionContext, i: z.output<typeof inputs.airtable_create>) {
    const token = await this.token(ctx, "airtable", i.token);
    need({ base_id: i.base_id, table: i.table, fields: i.fields });
    const res = await reach(`https://api.airtable.com/v0/${part(i.base_id!)}/${part(i.table!)}`, asJson("POST", { fields: i.fields, typecast: true }, bearer(token)));
    const { id, fields, error } = bag(res.json);
    if (!res.ok) throw refused("Airtable", res, bag(error).message ?? error);
    return { ...made("Airtable", res, asId(id), { fields: fields ?? {} }), created: true };
  }

  async airtable_find(ctx: ActionContext, i: z.output<typeof inputs.airtable_find>) {
    const token = await this.token(ctx, "airtable", i.token);
    need({ base_id: i.base_id, table: i.table });
    const query = new URLSearchParams({ maxRecords: String(between(i.max, 20)), ...(i.filter ? { filterByFormula: i.filter } : {}) });
    const res = await reach(`https://api.airtable.com/v0/${part(i.base_id!)}/${part(i.table!)}?${query}`, { headers: bearer(token) });
    const { records, error } = bag(res.json);
    if (!res.ok) throw refused("Airtable", res, bag(error).message ?? error);
    return found(rows(records));
  }

  async notion_create_page(ctx: ActionContext, i: z.output<typeof inputs.notion_create_page>) {
    const token = await this.token(ctx, "notion", i.token);
    need({ database_id: i.database_id, title: i.title });
    const properties = { ...i.properties, [i.title_property || "Name"]: { title: [{ text: { content: i.title } }] } };
    const res = await reach("https://api.notion.com/v1/pages", asJson("POST", { parent: { database_id: i.database_id }, properties }, { ...bearer(token), "Notion-Version": "2022-06-28" }));
    const { id, url, message } = bag(res.json);
    if (!res.ok) throw refused("Notion", res, message);
    return made("Notion", res, asId(id), { url: url ?? null });
  }

  async hubspot_upsert_contact(ctx: ActionContext, i: z.output<typeof inputs.hubspot_upsert_contact>) {
    const token = await this.token(ctx, "hubspot", i.token);
    need({ email: i.email });
    const properties = { ...filled({ email: i.email, firstname: i.first_name, lastname: i.last_name, phone: i.phone, company: i.company }), ...i.properties };
    const res = await reach("https://api.hubapi.com/crm/v3/objects/contacts/batch/upsert", asJson("POST", { inputs: [{ idProperty: "email", id: i.email, properties }] }, bearer(token)));
    const { results, message } = bag(res.json);
    if (!res.ok) throw refused("HubSpot", res, message);
    const [first] = rows(results);
    return made("HubSpot", res, asId(first?.id), { properties: first?.properties ?? {} });
  }

  async hubspot_find_contact(ctx: ActionContext, i: z.output<typeof inputs.hubspot_find_contact>) {
    const token = await this.token(ctx, "hubspot", i.token);
    need({ email: i.email });
    const filterGroups = [{ filters: [{ propertyName: "email", operator: "EQ", value: i.email }] }];
    const res = await reach("https://api.hubapi.com/crm/v3/objects/contacts/search", asJson("POST", { filterGroups, limit: between(i.limit, 10) }, bearer(token)));
    const { results, message } = bag(res.json);
    if (!res.ok) throw refused("HubSpot", res, message);
    return found(rows(results));
  }

  /** Signed in, the account has an address of its own; a key goes to the common one. */
  private async pipedrive(ctx: ActionContext, given: Text): Promise<{ base: string; headers: Record<string, string>; key: Record<string, string> }> {
    const access: Access | null = given ? { by: "key", values: { api_token: given } } : await this.connectors.access(ctx.organizationId, "pipedrive");
    if (access?.by === "login") return { base: `${homeOf(access.settings.api_domain ?? "https://api.pipedrive.com", /(^|\.)pipedrive\.com$/)}/api/v1`, headers: bearer(access.token), key: {} };
    if (!access?.values.api_token) throw notConnected("Pipedrive");
    return { base: "https://api.pipedrive.com/v1", headers: {}, key: { api_token: access.values.api_token } };
  }

  async pipedrive_create_person(ctx: ActionContext, i: z.output<typeof inputs.pipedrive_create_person>) {
    const { base, headers, key } = await this.pipedrive(ctx, i.token);
    need({ name: i.name });
    const query = new URLSearchParams(key).toString();
    const res = await reach(`${base}/persons${query && `?${query}`}`, asJson("POST", filled({ name: i.name, email: i.email, phone: i.phone }), headers));
    const { success, data, error } = bag(res.json);
    if (!res.ok || success !== true) throw refused("Pipedrive", res, error);
    return made("Pipedrive", res, asId(bag(data).id));
  }

  async pipedrive_find_persons(ctx: ActionContext, i: z.output<typeof inputs.pipedrive_find_persons>) {
    const { base, headers, key } = await this.pipedrive(ctx, i.token);
    need({ term: i.term });
    const res = await reach(`${base}/persons/search?${new URLSearchParams({ term: i.term!, limit: String(between(i.limit, 20)), ...key })}`, { headers });
    const { data, error } = bag(res.json);
    if (!res.ok) throw refused("Pipedrive", res, error);
    return found(rows(bag(data).items).map((r) => (r.item ? bag(r.item) : r)));
  }

  /** Only the list of customers: nothing here can take a payment. */
  async stripe_create_customer(ctx: ActionContext, i: z.output<typeof inputs.stripe_create_customer>) {
    const token = await this.token(ctx, "stripe", i.token, "secret_key");
    const params = filled({ email: i.email, name: i.name, phone: i.phone, description: i.description });
    if (!i.email && !i.name) throw refuse("VALIDATION", "Give an email or a name.");
    const res = await reach("https://api.stripe.com/v1/customers", { method: "POST", headers: { ...bearer(token), "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
    const { id, email, error } = bag(res.json);
    if (!res.ok) throw refused("Stripe", res, bag(error).message);
    return made("Stripe", res, asId(id), { email: email ?? null });
  }

  async stripe_find_customer(ctx: ActionContext, i: z.output<typeof inputs.stripe_find_customer>) {
    const token = await this.token(ctx, "stripe", i.token, "secret_key");
    need({ email: i.email });
    const res = await reach(`https://api.stripe.com/v1/customers?${new URLSearchParams({ email: i.email!, limit: String(between(i.limit, 10)) })}`, { headers: bearer(token) });
    const { data, error } = bag(res.json);
    if (!res.ok) throw refused("Stripe", res, bag(error).message);
    return found(rows(data));
  }

  async mailchimp_upsert_member(ctx: ActionContext, i: z.output<typeof inputs.mailchimp_upsert_member>) {
    const access: Access | null = i.api_key ? { by: "key", values: { api_key: i.api_key } } : await this.connectors.access(ctx.organizationId, "mailchimp");
    const key = access?.by === "key" ? (access.values.api_key ?? "") : "";
    const centre = access?.by === "login" ? centreOf(`-${String(access.settings.dc ?? "")}`) : centreOf(key);
    if (!access || !centre) throw notConnected("Mailchimp");
    need({ list_id: i.list_id, email: i.email });
    const status = i.status ?? "subscribed";
    const names = filled({ FNAME: i.first_name, LNAME: i.last_name });
    const member = createHash("md5").update(i.email!.toLowerCase()).digest("hex");
    const res = await reach(
      `https://${centre}.api.mailchimp.com/3.0/lists/${part(i.list_id!)}/members/${member}`,
      asJson("PUT", { email_address: i.email, status_if_new: status, status, ...(Object.keys(names).length ? { merge_fields: names } : {}) }, access.by === "login" ? bearer(access.token) : { Authorization: `Basic ${Buffer.from(`key:${key}`).toString("base64")}` }),
    );
    const answer = bag(res.json);
    if (!res.ok) throw refused("Mailchimp", res, answer.detail);
    return { id: answer.id ?? null, status: answer.status ?? status };
  }

  async github_create_issue(ctx: ActionContext, i: z.output<typeof inputs.github_create_issue>) {
    const token = await this.token(ctx, "github", i.token);
    need({ owner: i.owner, repo: i.repo, title: i.title });
    const body = filled({ title: i.title, body: i.body, labels: i.labels?.length ? i.labels : null } as Record<string, unknown>);
    const res = await reach(`https://api.github.com/repos/${part(i.owner!)}/${part(i.repo!)}/issues`, asJson("POST", body, { ...bearer(token), Accept: "application/vnd.github+json", "User-Agent": "MayaOS-Automations" }));
    const { id, number, html_url, message } = bag(res.json);
    if (!res.ok) throw refused("GitHub", res, message);
    return made("GitHub", res, asId(id), { number: number ?? null, url: html_url ?? null });
  }

  async trello_create_card(ctx: ActionContext, i: z.output<typeof inputs.trello_create_card>) {
    const access = i.api_key && i.token ? null : await this.connectors.access(ctx.organizationId, "trello");
    const stored = access?.by === "key" ? access.values : {};
    const key = i.api_key || stored.api_key;
    const token = i.token || stored.token;
    if (!key || !token) throw notConnected("Trello");
    need({ list_id: i.list_id, name: i.name });
    const res = await reach(`https://api.trello.com/1/cards?${new URLSearchParams(filled({ key, token, idList: i.list_id, name: i.name, desc: i.desc }))}`, { method: "POST" });
    const { id, shortUrl, url } = bag(res.json);
    if (!res.ok) throw refused("Trello", res, res.json === null ? res.text : null);
    return made("Trello", res, asId(id), { url: shortUrl ?? url ?? null });
  }

  async asana_create_task(ctx: ActionContext, i: z.output<typeof inputs.asana_create_task>) {
    const token = await this.token(ctx, "asana", i.token);
    need({ project_id: i.project_id, name: i.name });
    const res = await reach("https://app.asana.com/api/1.0/tasks", asJson("POST", { data: { ...filled({ name: i.name, notes: i.notes }), projects: [i.project_id] } }, bearer(token)));
    const { data, errors } = bag(res.json);
    if (!res.ok) throw refused("Asana", res, rows(errors)[0]?.message);
    return made("Asana", res, asId(bag(data).gid), { url: bag(data).permalink_url ?? null });
  }
}

/** The address an app gave us at the sign-in. The token goes to nobody else. */
export function homeOf(address: unknown, allowed: RegExp): string {
  let url: URL | null = null;
  try {
    url = new URL(String(address));
  } catch {
    // Handled below.
  }
  if (!url || url.protocol !== "https:" || !allowed.test(url.hostname)) throw refuse("HOST_NOT_ALLOWED", "This address is not allowed.");
  return url.origin;
}
