import { Injectable, Logger } from "@nestjs/common";
import type { calendar_connections, time_events } from "@prisma/client";
import { randomString } from "../../common/crypto";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { type ActionContext, ActionRegistry, refuse } from "../actions/registry";
import { Events } from "../events";
import { asJson, authorizeUrl, configured, describe, exchange, freshKey, fromGoogle, fromOutlook, type Incoming, nameOf, pull, type Pulled, SignedOut, TooFast } from "./calendars";
import { CalendarEvents } from "./events.service";
import { type CalendarProvider, MINUTE, PROVIDERS } from "./rules";
import { TimeSettingsStore } from "./settings.service";

const STATE_MINUTES = 10;
const stateKey = (state: string): string => `time-calendar:${state}`;
const isProvider = (value: string | null | undefined): value is CalendarProvider => PROVIDERS.includes(value as CalendarProvider);

/** Connecting a calendar, and bringing what changed in it. */
@Injectable()
export class CalendarSync {
  private readonly log = new Logger("calendar-sync");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly settings: TimeSettingsStore, private readonly calendar: CalendarEvents, private readonly events: Events, private readonly registry: ActionRegistry) {}

  /** The page of Google or Microsoft where the owner says yes. */
  async connect(ctx: ActionContext, provider: string | null | undefined) {
    if (!isProvider(provider)) throw refuse("INVALID_PROVIDER", "Choose Google or Outlook.");
    if (!configured(provider)) throw refuse("MISSING_EXTERNAL_CREDS", `Connecting ${nameOf(provider)} calendars is not set up on this server yet.`);
    const state = randomString(40);
    await this.cache.put(stateKey(state), { org: ctx.organizationId, user: ctx.me?.user.id ?? null, provider }, STATE_MINUTES * 60);
    return { status: "ok", authorization_url: authorizeUrl(provider, state), state, expires_at: new Date(Date.now() + STATE_MINUTES * MINUTE).toISOString() };
  }

  /** Back from that page. Answers why it did not work, or "connected". */
  async callback(provider: string, organizationId: string, userId: string, query: { code?: string; state?: string; error?: string }): Promise<string> {
    if (query.error) return "user_cancelled";
    if (!isProvider(provider) || !query.code || !query.state) return "INVALID_CALLBACK";
    const asked = await this.cache.take<{ org: string; user: string | null; provider: string }>(stateKey(query.state));
    if (!asked || asked.provider !== provider || asked.org !== organizationId || asked.user !== userId) return "INVALID_STATE";
    let tokens: Awaited<ReturnType<typeof exchange>>;
    try {
      tokens = await exchange(provider, query.code);
    } catch (e) {
      this.log.warn(`${provider}: ${(e as Error).message}`);
      return "TOKEN_EXCHANGE_FAILED";
    }
    const about = await describe(provider, tokens.access_token);
    const own = { organization_id: organizationId, provider };
    const card = await this.db.$transaction(async (tx) => {
      const old = await tx.calendar_connections.findMany({ where: { ...own, is_active: true } });
      await tx.calendar_connections.updateMany({ where: { ...own, is_active: true }, data: { is_active: false, access_token: null, refresh_token: null } });
      const made = await tx.calendar_connections.create({ data: { ...own, ...about, ...tokens, connected_by: userId, connected_at: new Date() } });
      // The same calendar again keeps what we know of it. Another one starts empty.
      if (old.some((c) => c.external_calendar_id === about.external_calendar_id)) await tx.time_events.updateMany({ where: own, data: { connection_id: made.id } });
      else if (old.length) await this.forget(tx as unknown as Db, organizationId, provider);
      return made;
    });
    await this.events.record(organizationId, userId, "connect_calendar", "time", card.id, card.primary_email ?? card.calendar_name);
    await this.events.later("calendar-sync", { id: card.id, initial: true }).catch((e: Error) => this.log.warn(e.message));
    return "connected";
  }

  /** Takes the keys and our copy away. The calendar itself is not touched. */
  async disconnect(organizationId: string, id: string): Promise<calendar_connections> {
    const card = await this.db.calendar_connections.findFirst({ where: { id, organization_id: organizationId, is_active: true } });
    if (!card) throw refuse("not_found", "Not found.");
    await this.db.$transaction(async (tx) => {
      await tx.calendar_connections.update({ where: { id }, data: { is_active: false, access_token: null, refresh_token: null, sync_token: null, delta_link: null } });
      await this.forget(tx as unknown as Db, organizationId, card.provider);
    });
    return card;
  }

  private async forget(db: Db, organization_id: string, provider: string): Promise<void> {
    const events = await db.time_events.findMany({ where: { organization_id, provider }, select: { id: true } });
    await db.time_reminders.updateMany({ where: { organization_id, event_id: { in: events.map((e) => e.id) }, delivered: false }, data: { cancelled: true, cancelled_at: new Date() } });
    await db.time_events.deleteMany({ where: { organization_id, provider } });
  }

  /** Every calendar of every workspace that has the section open. One that fails does not stop the others. */
  async sweep(): Promise<void> {
    const cards = await this.db.calendar_connections.findMany({ where: { is_active: true }, orderBy: { last_synced_at: { sort: "asc", nulls: "first" } } });
    for (const card of cards) {
      try {
        if (await this.registry.enabled(card.organization_id, "time")) await this.sync(card.id);
      } catch (e) {
        this.log.error(`${card.id}: ${(e as Error).message}`);
      }
    }
  }

  /** The calendars of one workspace, now. */
  async syncAll(ctx: ActionContext, id?: string | null, initial = false) {
    const cards = (await this.settings.connections(ctx.organizationId)).filter((c) => !id || c.id === id);
    if (!cards.length) throw refuse("NO_CALENDAR_CONNECTED", "Connect a calendar first.");
    const results = [];
    for (const card of cards) results.push(await this.sync(card.id, initial));
    return { status: results.every((r) => r.status === "ok") ? "ok" : "error", results };
  }

  async sync(id: string, initial = false) {
    const done = await this.cache.withLock(`calendar-sync:${id}`, 600, () => this.bring(id, initial));
    return done ?? { status: "ok", connection_id: id, skipped: "already_running" };
  }

  private async bring(id: string, initial: boolean) {
    const card = await this.db.calendar_connections.findFirst({ where: { id, is_active: true } });
    if (!card) return { status: "error", reason_code: "NO_CALENDAR_CONNECTED", connection_id: id };
    const began = Date.now();
    await this.db.calendar_connections.update({ where: { id }, data: { sync_status: "syncing" } });
    try {
      const token = await freshKey(this.db, card);
      const found = await pull(card, token, initial);
      const { upserted, deleted } = await this.apply(card, found, new Date(began));
      const cursor = Object.fromEntries(Object.entries(found.cursor).filter(([, v]) => v));
      await this.db.calendar_connections.update({ where: { id }, data: { ...cursor, sync_status: "ok", last_synced_at: new Date(), sync_duration_ms: Date.now() - began, last_sync_error: null } });
      return { status: "ok", connection_id: id, provider: card.provider, sync_mode: found.mode, events_upserted: upserted, events_deleted: deleted, synced_at: new Date().toISOString() };
    } catch (e) {
      const message = cut((e as Error).message, 500);
      const [sync_status, reason_code] = e instanceof SignedOut ? ["auth_failed", "AUTH_FAILED"] : e instanceof TooFast ? ["rate_limited", "RATE_LIMITED"] : ["error", "SYNC_FAILED"];
      this.log.warn(`${id} ${sync_status}: ${message}`);
      // Never left at "syncing", and never called good: the page shows this.
      await this.db.calendar_connections.update({ where: { id }, data: { sync_status, last_sync_error: message, sync_duration_ms: Date.now() - began } });
      // Said once. The next good sync starts it over.
      if (sync_status === "auth_failed" && (await this.cache.add(`calendar-lost:${id}`, 1, 30 * 24 * 3600))) await this.events.tellAdmins(card.organization_id, "time_calendar_auth_failed", `Reconnect your ${nameOf(card.provider)} calendar: we can no longer read it`, "/time#planner");
      return { status: "error", reason_code, connection_id: id, message };
    } finally {
      const now = await this.db.calendar_connections.findUnique({ where: { id }, select: { sync_status: true } });
      if (now?.sync_status === "ok") await this.cache.forget(`calendar-lost:${id}`);
    }
  }

  private async apply(card: calendar_connections, { events, window }: Pulled, began: Date): Promise<{ upserted: number; deleted: number }> {
    const { organization_id, provider } = card;
    const own = { organization_id, provider };
    const s = await this.settings.get(organization_id);
    const read = events.map(provider === "google" ? fromGoogle : fromOutlook).filter((e): e is Incoming => e !== null);
    // A changed turn hangs on its series, so the series comes first.
    read.sort((a, b) => Number(a.master !== null) - Number(b.master !== null));
    let upserted = 0;
    let deleted = 0;
    const seen = new Set<string>();
    for (const e of read) {
      const where = { organization_id_provider_external_id: { ...own, external_id: e.id } };
      const before = await this.db.time_events.findUnique({ where });
      const master = e.master ? await this.db.time_events.findUnique({ where: { organization_id_provider_external_id: { ...own, external_id: e.master } } }) : null;
      if (e.gone) {
        if (master?.recurrence_rule && (e.original ?? before?.original_start)) {
          const original_start = e.original ?? before!.original_start!;
          const gone = { status: "cancelled", is_exception: true, recurring_master_id: master.id, original_start };
          const length = master.end_at.getTime() - master.start_at.getTime();
          await this.db.time_events.upsert({ where, update: gone, create: { ...own, ...gone, external_id: e.id, connection_id: card.id, title: master.title, start_at: original_start, end_at: new Date(original_start.getTime() + length) } });
          await this.cancel([master.id], original_start);
          seen.add(e.id);
          deleted++;
        } else if (before) deleted += await this.erase(before);
        continue;
      }
      seen.add(e.id);
      // Microsoft lists every turn and the series beside them. A series we keep as one row needs neither.
      if (e.kind === "series" || (e.kind === "turn" && master?.recurrence_rule)) {
        if (before && e.data && e.kind === "series") await this.db.time_events.update({ where: { id: before.id }, data: { title: e.data.title, location: e.data.location, description: e.data.description } });
        continue;
      }
      const link = master?.recurrence_rule ? { recurring_master_id: master.id, is_exception: true, original_start: e.original ?? before?.original_start ?? e.data!.start_at } : { recurring_master_id: null, is_exception: false, original_start: null };
      const data = { ...asJson(e.data!), ...link, connection_id: card.id };
      // The kind somebody chose here is better than a guess from the title.
      const kept = before && before.created_by_source !== "external_sync" ? { event_type: before.event_type } : {};
      const row = await this.db.time_events.upsert({ where, create: { ...own, ...data, external_id: e.id }, update: { ...data, ...kept } });
      if (before && (before.start_at.getTime() !== row.start_at.getTime() || before.recurrence_rule !== row.recurrence_rule)) await this.calendar.keepReminders(row.id, row, s);
      upserted++;
    }
    // After a full look, what did not come back is gone there. What was added here meanwhile is not.
    if (window) {
      const [start, end] = window;
      const rows = await this.db.time_events.findMany({ where: { ...own, external_id: { not: null }, created_at: { lt: began }, start_at: { lt: end }, OR: [{ recurrence_rule: null, start_at: { gte: start } }, { recurrence_rule: { not: null }, OR: [{ recurrence_end: null }, { recurrence_end: { gt: start } }] }] } });
      for (const row of rows) if (!seen.has(row.external_id!) && !row.is_exception && (provider === "google" || !row.recurrence_rule)) deleted += await this.erase(row);
    }
    return { upserted, deleted };
  }

  private async erase(row: time_events): Promise<number> {
    const turns = await this.db.time_events.findMany({ where: { organization_id: row.organization_id, recurring_master_id: row.id }, select: { id: true } });
    const ids = [row.id, ...turns.map((t) => t.id)];
    await this.cancel(ids);
    return (await this.db.time_events.deleteMany({ where: { id: { in: ids } } })).count;
  }

  private async cancel(ids: string[], at?: Date): Promise<void> {
    await this.db.time_reminders.updateMany({ where: { event_id: { in: ids }, delivered: false, cancelled: false, ...(at ? { occurrence_at: at } : {}) }, data: { cancelled: true, cancelled_at: new Date() } });
  }
}
