import { Injectable, Logger } from "@nestjs/common";
import type { integrations, Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { ApiError, cut } from "../common/http";
import { safeFetch } from "../common/ssrf";
import { type Connector, CONNECTORS, SERVICES } from "../shared/connectors";
import { AppProvider } from "./apps.providers";
import { ChannelKeys } from "./channel-keys.service";
import { IntegrationsService } from "./integrations.service";
import type { Connection } from "./provider";
import { Registry } from "./registry";

type Values = Record<string, string>;
type Bag = Record<string, unknown>;
/** Signed in on the site of the app, or with a key somebody pasted. */
export type Access = { by: "login"; token: string; settings: Bag } | { by: "key"; values: Values };
export interface Answer {
  status: number;
  ok: boolean;
  text: string;
  json: unknown;
}

/** A sign-in that ends within this time is renewed first. */
const MARGIN = 30 * 60_000;
const MOST_READ = 1024 * 1024;

/** One request to another company's server. Every hop has to lead to the public internet. */
export async function reach(url: string, init: RequestInit = {}): Promise<Answer> {
  let res: Awaited<ReturnType<typeof safeFetch>>;
  try {
    res = await safeFetch(url, init, MOST_READ);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    // The address may hold a key, so the words of the error are not passed on.
    throw new ApiError(422, "The other side could not be reached.", { reason_code: "REQUEST_FAILED" });
  }
  const text = res.body.toString("utf8");
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not everybody answers in JSON.
  }
  return { status: res.status, ok: res.status >= 200 && res.status < 300, text, json };
}

/** The data centre is the end of the key: "…-us21". */
export const centreOf = (key: string): string | null => /-([a-z]{2,}\d+)$/i.exec(key.trim())?.[1].toLowerCase() ?? null;

const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}`, "User-Agent": "MayaOS-Automations", Accept: "application/json" } });
const under = (json: unknown, ...path: string[]): unknown => path.reduce<unknown>((at, key) => (at && typeof at === "object" && Object.hasOwn(at, key) ? (at as Bag)[key] : null), json);

const ALL: Record<string, Connector> = { ...SERVICES, ...CONNECTORS };

/** The cheapest question that tells whether a key works, and whose it is. Without one here the key is kept unchecked. */
const CHECKS: Record<string, { ask(v: Values): Promise<Answer>; name(json: unknown): unknown }> = {
  discord: { ask: (v) => reach(v.webhook_url), name: (j) => under(j, "name") },
  airtable: { ask: (v) => reach("https://api.airtable.com/v0/meta/whoami", auth(v.api_token)), name: (j) => under(j, "email") },
  notion: { ask: (v) => reach("https://api.notion.com/v1/users/me", { headers: { ...auth(v.api_token).headers, "Notion-Version": "2022-06-28" } }), name: (j) => under(j, "name") },
  github: { ask: (v) => reach("https://api.github.com/user", auth(v.api_token)), name: (j) => under(j, "login") },
  trello: { ask: (v) => reach(`https://api.trello.com/1/members/me?${new URLSearchParams({ key: v.api_key, token: v.token })}`), name: (j) => under(j, "username") },
  asana: { ask: (v) => reach("https://app.asana.com/api/1.0/users/me", auth(v.api_token)), name: (j) => under(j, "data", "name") },
  hubspot: { ask: (v) => reach("https://api.hubapi.com/account-info/v3/details", auth(v.api_token)), name: (j) => under(j, "uiDomain") },
  pipedrive: { ask: (v) => reach(`https://api.pipedrive.com/v1/users/me?${new URLSearchParams({ api_token: v.api_token })}`), name: (j) => under(j, "data", "company_name") },
  mailchimp: { ask: (v) => reach(`https://${centreOf(v.api_key)}.api.mailchimp.com/3.0/`, { headers: { Authorization: `Basic ${Buffer.from(`key:${v.api_key}`).toString("base64")}` } }), name: (j) => under(j, "account_name") },
};

/** The connections of the apps that the automations and the agent work with. */
@Injectable()
export class Connectors {
  private readonly log = new Logger("connectors");

  constructor(private readonly db: Db, private readonly store: IntegrationsService, private readonly registry: Registry, private readonly channels: ChannelKeys) {}

  async list(organizationId: string) {
    const cards = await this.db.integrations.findMany({ where: { organization_id: organizationId, identifier: { in: Object.keys(ALL) } }, orderBy: { created_at: "desc" } });
    return Object.keys(ALL).map((app) => {
      const card = cards.find((c) => c.identifier === app);
      const provider = this.registry.has(app) ? this.registry.get(app) : null;
      // Null: this app has no sign-in. False: the administrator of the platform still has to set it up.
      const login = ALL[app].login && provider instanceof AppProvider ? provider.ready() : null;
      return { app, login, connection: card ? { id: card.id, account: card.username, disabled: card.disabled, connected_at: (card.additional_settings as Bag | null)?.connected_at ?? card.created_at, by: (card.additional_settings as Bag | null)?.login === "oauth" ? "login" : "key", status: card.status, error_code: card.error_code, checked: (card.additional_settings as Bag | null)?.checked ?? null } : null };
    });
  }

  /** The key is kept even when the app does not know it: a key with few permissions may not answer who it belongs to. */
  async connect(organizationId: string, app: string, given: Bag) {
    if (!Object.hasOwn(ALL, app) || !ALL[app].fields.length) throw new ApiError(404, "Not found.");
    const values = this.values(ALL[app], given);
    if (Object.hasOwn(SERVICES, app)) return this.channels.save(organizationId, app, values);
    const url = values.webhook_url;
    if (url !== undefined && !/^https:\/\//i.test(url)) throw new ApiError(422, "The address has to start with https://.", { errors: { webhook_url: ["The address has to start with https://."] } });
    if (app === "mailchimp" && !centreOf(values.api_key)) throw new ApiError(422, "The key has to end like -us21.", { errors: { api_key: ["The key has to end like -us21."] } });
    const { checked, account } = await this.check(app, values);
    const data = { name: CONNECTORS[app].name, provider_identifier: app, username: account, access_token: JSON.stringify(values), refresh_token: null, token_expiration: null, additional_settings: { login: "key", checked, connected_at: new Date().toISOString() } as Prisma.InputJsonObject };
    const old = await this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier: app }, orderBy: { created_at: "desc" } });
    if (old) await this.store.save(old.id, { ...data, disabled: false });
    else await this.store.create(organizationId, app, data);
    return { status: "ok", checked, account };
  }

  /** Asks again whether a stored key works. Null: nobody can tell. */
  async recheck(card: Connection): Promise<boolean | null> {
    return (await this.check(card.identifier, JSON.parse(card.access_token ?? "{}") as Values)).checked;
  }

  /** What opens this app for the workspace, or null when nobody connected it. The first of several names counts. */
  async access(organizationId: string, ...identifiers: string[]): Promise<Access | null> {
    const cards = await this.db.integrations.findMany({ where: { organization_id: organizationId, identifier: { in: identifiers }, disabled: false }, orderBy: { created_at: "desc" } });
    const card = identifiers.map((i) => cards.find((c) => c.identifier === i)).find(Boolean);
    return card ? this.open(card) : null;
  }

  private async open(row: integrations): Promise<Access | null> {
    let card: Connection = this.store.open(row);
    const settings = (row.additional_settings ?? {}) as Bag;
    if (!card.access_token) return null;
    if (settings.login === "key") return { by: "key", values: JSON.parse(card.access_token) as Values };
    const ends = card.token_expiration?.getTime() ?? Infinity;
    if (ends < Date.now() + MARGIN && this.registry.has(card.identifier)) {
      card = await this.registry.get(card.identifier).refreshToken(card).catch((e: Error) => {
        this.log.warn(`${row.identifier} ${row.id}: ${e.message}`);
        return card;
      });
    }
    return card.access_token && (card.token_expiration?.getTime() ?? Infinity) > Date.now() ? { by: "login", token: card.access_token, settings } : null;
  }

  private values(connector: Connector, given: Bag): Values {
    const values = Object.fromEntries(connector.fields.map((f) => [f.name, typeof given[f.name] === "string" ? cut((given[f.name] as string).trim(), 2000) : ""]));
    const empty = connector.fields.filter((f) => !values[f.name]);
    if (empty.length) throw new ApiError(422, "This field is required.", { errors: Object.fromEntries(empty.map((f) => [f.name, ["This field is required."]])) });
    return values;
  }

  /** null: this app has no way to tell. */
  private async check(app: string, values: Values): Promise<{ checked: boolean | null; account: string | null }> {
    if (!Object.hasOwn(CHECKS, app)) return { checked: null, account: null };
    try {
      const answer = await CHECKS[app].ask(values);
      // Only a clear no counts: the app may just be down.
      if (!answer.ok) return { checked: [401, 403, 404].includes(answer.status) ? false : null, account: null };
      const name = CHECKS[app].name(answer.json);
      return { checked: true, account: typeof name === "string" && name ? cut(name, 200) : null };
    } catch (e) {
      const { reason_code } = (e instanceof ApiError ? e.getResponse() : {}) as { reason_code?: string };
      if (reason_code === "HOST_NOT_ALLOWED" || reason_code === "VALIDATION") throw e;
      return { checked: null, account: null };
    }
  }
}
