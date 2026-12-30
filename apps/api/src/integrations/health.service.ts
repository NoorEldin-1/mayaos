import { Injectable, Logger } from "@nestjs/common";
import type { integrations } from "@prisma/client";
import { Events } from "../business/events";
import { Db } from "../common/db";
import { Cache } from "../common/redis";
import { isMessaging } from "../messaging/messaging";
import { CONNECTED, CONNECTORS, SERVICES } from "../shared/connectors";
import { AppProvider } from "./apps.providers";
import { twilio } from "./channel-calls";
import { Connectors } from "./connectors.service";
import { IntegrationsService } from "./integrations.service";
import { bearer, call, facebookGraph, get, getAs, type GraphResponse, type Json } from "./meta/graph";
import type { Connection } from "./provider";
import { Registry } from "./registry";
import { judge, Refused, SIGNED_OUT, UNREACHABLE, type Verdict } from "./verdict";

const MINUTE = 60_000;
const DAY = 86_400_000;
export interface Check {
  what: "login" | "inbound" | "delivery";
  state: "ok" | "warning" | "error";
  /** Why, as a word the screen knows. Null when all is well. */
  code: string | null;
}
export interface Health {
  level: Check["state"];
  checks: Check[];
}

const INSTAGRAM = "https://graph.instagram.com/v22.0";
const settingsOf = (card: Connection): Json => (card.additional_settings ?? {}) as Json;
/** Instagram connected through Facebook is asked there. */
const throughPage = (card: Connection): boolean => settingsOf(card).login === "facebook";
const me = (card: Connection, fields = "id") => get(`${facebookGraph()}/me`, { fields, access_token: card.access_token ?? "" });

/**
 * The cheapest question for each network. X has none here: every question to X counts against a small allowance, and its
 * sign-in is renewed so often that a dead one shows by itself.
 */
const PINGS: Record<string, (card: Connection) => Promise<GraphResponse>> = {
  facebook: (c) => me(c),
  facebook_page_insights: (c) => me(c),
  meta_ads: (c) => me(c),
  instagram: (c) => (throughPage(c) ? get(`${facebookGraph()}/${c.provider_identifier}`, { fields: "id", access_token: c.access_token ?? "" }) : get(`${INSTAGRAM}/me`, { fields: "user_id", access_token: c.access_token ?? "" })),
  instagram_page_insights: (c) => PINGS.instagram(c),
  instagram_dm: (c) => PINGS.instagram(c),
  messenger: (c) => get(`${facebookGraph()}/${c.provider_identifier}`, { fields: "id", access_token: c.access_token ?? "" }),
  whatsapp: (c) => getAs(c.access_token, `${facebookGraph()}/${c.provider_identifier}`, { fields: "id" }),
  threads: (c) => get("https://graph.threads.net/v1.0/me", { fields: "id", access_token: c.access_token ?? "" }),
  threads_page_insights: (c) => PINGS.threads(c),
  linkedin: (c) => getAs(c.access_token, "https://api.linkedin.com/v2/userinfo"),
  youtube: (c) => getAs(c.access_token, "https://www.googleapis.com/youtube/v3/channels", { part: "id", mine: "true" }),
  youtube_page_insights: (c) => PINGS.youtube(c),
  telegram: (c) => call(`https://api.telegram.org/bot${c.access_token}/getMe`, {}, 20_000),
  sendgrid: (c) => getAs(c.access_token, "https://api.sendgrid.com/v3/scopes"),
  twilio_sms: (c) => twilio(c.provider_identifier, c.access_token ?? ""),
  twilio_voice: (c) => twilio(c.provider_identifier, c.access_token ?? ""),
};

/** Says how the connections of a workspace are doing, and notices the ones that died without an end date. */
@Injectable()
export class ConnectionHealth {
  private readonly log = new Logger("connections");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly store: IntegrationsService, private readonly registry: Registry, private readonly connectors: Connectors, private readonly events: Events) {}

  /** Every connection that is switched on, asked at most every two minutes. */
  async all(organizationId: string): Promise<Record<string, Health>> {
    return this.cache.remember(`connections:${organizationId}`, 120, async () => {
      const rows = await this.db.integrations.findMany({ where: { organization_id: organizationId, disabled: false }, orderBy: { created_at: "asc" } });
      const out: Record<string, Health> = {};
      await inTurns(rows, async (row) => { out[row.id] = await this.of(row); });
      return out;
    });
  }

  async of(row: integrations): Promise<Health> {
    const { verdict, asked, card } = await this.login(row);
    if (asked) await this.note(row, verdict);
    const checks: Check[] = [{ what: "login", state: verdict ? (verdict.fatal ? "error" : "warning") : "ok", code: verdict?.code ?? (asked ? null : "unchecked") }];
    // A check that fails itself gives no warning: a false alarm is worse than none.
    if (!verdict?.fatal) checks.push(...(await this.messages(card).catch(() => [])));
    const level = (["error", "warning"] as const).find((s) => checks.some((c) => c.state === s)) ?? "ok";
    return { level, checks };
  }

  /** The question behind the button "Test". It is always asked now. */
  async test(row: integrations) {
    await this.cache.forget(`connections:${row.organization_id}`);
    if (row.disabled) return { status: "error", reason_code: "not_connected", transient: false, message: "This connection is switched off." };
    const { level, checks } = await this.of(row);
    const bad = checks.find((c) => c.state === level && level !== "ok");
    const verdict = bad && (await this.db.integrations.findFirst({ where: { id: row.id }, select: { last_error: true } }));
    return bad ? { status: "error", reason_code: bad.code, transient: ["rate_limited", "provider_unavailable"].includes(bad.code ?? ""), message: verdict?.last_error ?? "" } : { status: "ok", reason_code: checks[0].code ?? "connected" };
  }

  /** Renews what ends within the hour and a half: these sign-ins live for an hour, and nobody may be using the app right now. */
  async renew(): Promise<void> {
    const apps = this.registry.all().filter((p) => p.service).map((p) => p.identifier);
    const rows = await this.db.integrations.findMany({ where: { identifier: { in: apps }, disabled: false, status: "connected", refresh_token: { not: null }, token_expiration: { lte: new Date(Date.now() + 90 * MINUTE) } } });
    await inTurns(rows, async (row) => {
      await this.registry.get(row.identifier).refreshToken(this.store.open(row)).catch((e: Error) => this.log.warn(`${row.identifier} ${row.id}: ${e.message}`));
      const now = await this.db.integrations.findFirst({ where: { id: row.id } });
      if (now?.status === "expired") await this.tell(now);
    });
  }

  /** A sign-in without an end, or with a far one, can be taken back at any time. Only a clear no counts. */
  async sweep(): Promise<void> {
    const rows = await this.db.integrations.findMany({ where: { disabled: false, status: "connected", OR: [{ token_expiration: null }, { token_expiration: { gt: new Date(Date.now() + DAY) } }] }, orderBy: { created_at: "asc" } });
    await inTurns(rows, async (row) => {
      const { verdict, asked } = await this.login(row);
      if (asked) await this.note(row, verdict);
    });
  }

  private async note(row: integrations, verdict: Verdict | null): Promise<void> {
    if (await this.store.settle(row, verdict)) await this.tell({ ...row, last_error: verdict!.message });
  }

  private async tell(row: integrations): Promise<void> {
    const app = Object.hasOwn(CONNECTORS, row.identifier) ? CONNECTORS[row.identifier].name : Object.hasOwn(SERVICES, row.identifier) ? SERVICES[row.identifier].name : this.registry.has(row.identifier) ? this.registry.get(row.identifier).name : row.identifier;
    await this.events.tellAdmins(row.organization_id, "integration_expired", `${app} (${row.name}) has to be connected again.`, "/integrations").catch((e: Error) => this.log.warn(e.message));
  }

  /** `asked` is false when there is nobody to ask, which says nothing about the connection. */
  private async login(row: integrations): Promise<{ card: Connection; verdict: Verdict | null; asked: boolean }> {
    let card = this.store.open(row);
    if (!card.access_token && !card.refresh_token) return { card, verdict: SIGNED_OUT, asked: true };
    const provider = this.registry.has(row.identifier) ? this.registry.get(row.identifier) : null;
    try {
      if (CONNECTED.includes(row.identifier) && settingsOf(card).login === "key") {
        const checked = await this.connectors.recheck(card);
        return { card, asked: checked !== null, verdict: checked === false ? { code: "key_rejected", fatal: true, transient: false, message: "The key is no longer accepted. Paste a new one." } : null };
      }
      const over = () => Boolean(card.token_expiration && card.token_expiration.getTime() < Date.now() + MINUTE);
      if (over() && provider && !/^twitter|^x_/.test(row.identifier)) card = await provider.refreshToken(card);
      const ask = provider instanceof AppProvider ? provider.ping(card) : Object.hasOwn(PINGS, row.identifier) ? PINGS[row.identifier](card) : null;
      const res = await ask;
      if (!res) return { card, verdict: over() && !card.refresh_token ? SIGNED_OUT : null, asked: over() && !card.refresh_token };
      return { card, verdict: res.ok && res.json.ok !== false ? null : judge(res), asked: true };
    } catch (e) {
      return { card, verdict: e instanceof Refused ? e.verdict : UNREACHABLE, asked: true };
    }
  }

  /** Whether customers can reach this channel, and we them. */
  private async messages(card: Connection): Promise<Check[]> {
    const provider = this.registry.has(card.identifier) ? this.registry.get(card.identifier) : null;
    if (!provider || !isMessaging(provider) || !provider.check) return [];
    const warning = await provider.check(card);
    if (card.identifier !== "whatsapp") return [{ what: "inbound", state: warning === "webhook_missing" ? "warning" : "ok", code: warning === "webhook_missing" ? warning : null }];
    const checks: Check[] = [{ what: "delivery", state: warning === "test_number" ? "warning" : "ok", code: warning === "test_number" ? warning : null }];
    const waba = settingsOf(card).waba_id;
    if (!waba) return checks;
    const apps = await call(`${facebookGraph()}/${waba}/subscribed_apps`, { headers: bearer(card.access_token) }, 20_000);
    if (!apps.ok) return checks;
    const missing = !apps.json.data?.length;
    return [...checks, { what: "inbound", state: missing ? "warning" : "ok", code: missing ? "webhook_missing" : null }];
  }
}

/** Five at a time, and one that fails never stops the others. */
async function inTurns<T>(rows: T[], work: (row: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < rows.length; i += 5) await Promise.all(rows.slice(i, i + 5).map((row) => work(row).catch(() => undefined)));
}
