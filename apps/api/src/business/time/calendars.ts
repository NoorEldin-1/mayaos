import type { calendar_connections, Prisma, time_events } from "@prisma/client";
import { decryptString, encryptString } from "../../common/crypto";
import type { Db } from "../../common/db";
import { cut } from "../../common/http";
import { bearer, call, env, type GraphResponse, type Json, post } from "../../integrations/meta/graph";
import { appUrl } from "../../mail/mail.service";
import { isTimezone } from "../support";
import { fromWall, linesOf, toOutlook, untilOf, wallOf } from "./recurrence";
import { type CalendarProvider, LIMITS, MINUTE, typeOf } from "./rules";

/** What Google and Microsoft want to hear, and what they answer. Nothing here knows about a workspace. */
const APPS = {
  google: {
    name: "Google", id: ["TIME_GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID"], secret: ["TIME_GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET"],
    authorize: () => "https://accounts.google.com/o/oauth2/v2/auth", token: () => "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly",
    // Without these Google gives no lasting key.
    extra: { access_type: "offline", prompt: "consent" },
  },
  outlook: {
    name: "Outlook", id: ["TIME_OUTLOOK_CLIENT_ID", "OUTLOOK_CLIENT_ID", "MICROSOFT_CLIENT_ID"], secret: ["TIME_OUTLOOK_CLIENT_SECRET", "OUTLOOK_CLIENT_SECRET", "MICROSOFT_CLIENT_SECRET"],
    authorize: () => `https://login.microsoftonline.com/${env("OUTLOOK_TENANT_ID") || "common"}/oauth2/v2.0/authorize`, token: () => `https://login.microsoftonline.com/${env("OUTLOOK_TENANT_ID") || "common"}/oauth2/v2.0/token`,
    scope: "openid email offline_access https://graph.microsoft.com/Calendars.ReadWrite",
    extra: { prompt: "select_account" },
  },
} satisfies Record<CalendarProvider, unknown>;
const GOOGLE = "https://www.googleapis.com/calendar/v3/calendars";
const GRAPH = "https://graph.microsoft.com/v1.0";

/** The provider kept saying "slow down" through every try. */
export class TooFast extends Error {}
/** The key we were given does not work any more; only the owner can give a new one. */
export class SignedOut extends Error {}

export const nameOf = (provider: string): string => APPS[provider as CalendarProvider]?.name ?? provider;
const keys = (provider: CalendarProvider) => ({ client_id: env(...APPS[provider].id), client_secret: env(...APPS[provider].secret) });
export const configured = (provider: CalendarProvider): boolean => Object.values(keys(provider)).every(Boolean);
const redirectUri = (provider: CalendarProvider): string => {
  const path = `/api/time/calendar/${provider}/callback`;
  const base = env("TIME_OAUTH_REDIRECT_BASE").replace(/\/$/, "");
  return base ? base + path : appUrl(path);
};

export const authorizeUrl = (provider: CalendarProvider, state: string): string => {
  const app = APPS[provider];
  return `${app.authorize()}?${new URLSearchParams({ client_id: keys(provider).client_id, redirect_uri: redirectUri(provider), response_type: "code", scope: app.scope, state, ...app.extra })}`;
};

export async function exchange(provider: CalendarProvider, code: string) {
  const res = await post(APPS[provider].token(), { grant_type: "authorization_code", code, redirect_uri: redirectUri(provider), ...keys(provider) }, { Accept: "application/json" });
  if (!res.ok || !res.json.access_token) throw new Error(`${nameOf(provider)}: ${reasonOf(res)}`);
  return tokensOf(res.json);
}
const tokensOf = (json: Json) => ({
  access_token: encryptString(String(json.access_token)), access_token_expires_at: new Date(Date.now() + Number(json.expires_in ?? 3600) * 1000),
  // Neither gives a new lasting key every time; the old one stays good.
  ...(json.refresh_token ? { refresh_token: encryptString(String(json.refresh_token)) } : {}),
});
const reasonOf = ({ status, json }: GraphResponse): string => cut(String(json.error_description ?? json.error?.message ?? (typeof json.error === "string" ? json.error : `HTTP ${status}`)), 300);

/** A key with at least five minutes left. */
export async function freshKey(db: Db, card: calendar_connections): Promise<string> {
  if (card.access_token && card.access_token_expires_at && card.access_token_expires_at.getTime() > Date.now() + 5 * MINUTE) return decryptString(card.access_token);
  if (!card.refresh_token) throw new SignedOut("There is no key to renew the connection with.");
  const provider = card.provider as CalendarProvider;
  const res = await post(APPS[provider].token(), { grant_type: "refresh_token", refresh_token: decryptString(card.refresh_token), ...keys(provider) }, { Accept: "application/json" });
  // Their own bad moment is not a lost connection.
  if (!res.ok && res.status !== 429 && res.status < 500) throw new SignedOut(reasonOf(res));
  if (!res.ok || !res.json.access_token) throw new Error(reasonOf(res));
  const data = tokensOf(res.json);
  await db.calendar_connections.update({ where: { id: card.id }, data });
  return String(res.json.access_token);
}

const RETRIES = 3;
const LONGEST = 60_000;
const slowDown = (provider: CalendarProvider, { status, json }: GraphResponse): boolean =>
  status === 429 || (provider === "google" && status === 403 && ((json.error?.errors ?? []) as Json[]).some((e) => ["rateLimitExceeded", "userRateLimitExceeded"].includes(e.reason)));
/** Microsoft says how long to wait, in seconds or as a date. Google does not. */
function waitFor(provider: CalendarProvider, { headers }: GraphResponse, attempt: number): number {
  const usual = Math.min(LONGEST, (Number(process.env.TIME_RETRY_MS) || 2000) * 2 ** attempt);
  const said = provider === "outlook" ? headers.get("retry-after")?.trim() : null;
  if (!said) return usual;
  const ms = /^\d+$/.test(said) ? Number(said) * 1000 : Date.parse(said) - Date.now();
  return Number.isNaN(ms) ? usual : Math.min(LONGEST, Math.max(0, ms));
}

async function ask(provider: CalendarProvider, token: string, method: string, url: string, body?: object): Promise<GraphResponse> {
  const headers = { ...bearer(token), Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(provider === "outlook" ? { Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text"' } : {}) };
  for (let attempt = 0; ; attempt++) {
    const res = await call(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }, 30_000);
    if (!slowDown(provider, res)) return res;
    if (attempt >= RETRIES) throw new TooFast(`${nameOf(provider)} asked us to slow down ${attempt + 1} times.`);
    await new Promise((done) => setTimeout(done, waitFor(provider, res, attempt)));
  }
}
const must = (provider: CalendarProvider, res: GraphResponse): Json => {
  if (res.ok) return res.json;
  if (res.status === 401) throw new SignedOut(reasonOf(res));
  throw new Error(`${nameOf(provider)}: ${reasonOf(res)}`);
};
const eventsOf = (calendar: string | null): string => `${GOOGLE}/${encodeURIComponent(calendar || "primary")}/events`;

/** Which calendar this is. The connection works without it. */
export async function describe(provider: CalendarProvider, encrypted: string) {
  const token = decryptString(encrypted);
  try {
    if (provider === "google") {
      const cal = must(provider, await ask(provider, token, "GET", `${GOOGLE}/primary`));
      const id = String(cal.id ?? "primary");
      return { external_calendar_id: id, calendar_name: cut(String(cal.summary ?? id), 255), primary_email: id.includes("@") ? id : null, timezone: isTimezone(String(cal.timeZone ?? "")) ? String(cal.timeZone) : null };
    }
    const cal = must(provider, await ask(provider, token, "GET", `${GRAPH}/me/calendar`));
    const email = cal.owner?.address ? String(cal.owner.address) : null;
    return { external_calendar_id: String(cal.id ?? ""), calendar_name: cut(String(cal.name ?? email ?? "Outlook Calendar"), 255), primary_email: email, timezone: null };
  } catch {
    return { external_calendar_id: "primary", calendar_name: `${nameOf(provider)} Calendar`, primary_email: null, timezone: null };
  }
}

export interface Pulled {
  events: Json[];
  mode: "initial" | "delta";
  cursor: { sync_token?: string | null; delta_link?: string | null };
  /** What a full pull looked at; what we have from there and did not come back is gone. */
  window?: [Date, Date];
}
/** What changed since the last time, or everything when there was none or it is too long ago. */
export async function pull(card: calendar_connections, token: string, initial: boolean): Promise<Pulled> {
  const provider = card.provider as CalendarProvider;
  const cursor = provider === "google" ? card.sync_token : card.delta_link;
  if (cursor && !initial) {
    const found = await walk(provider, token, provider === "google" ? `${eventsOf(card.external_calendar_id)}?${new URLSearchParams({ syncToken: cursor, showDeleted: "true", maxResults: "250" })}` : cursor);
    if (found) return { ...found, mode: "delta" };
  }
  const now = Date.now();
  const window: [Date, Date] = [new Date(now - LIMITS.pastDays * 24 * 60 * MINUTE), new Date(now + LIMITS.futureDays * 24 * 60 * MINUTE)];
  const [from, to] = window.map((d) => d.toISOString());
  const found = await walk(provider, token, provider === "google"
    ? `${eventsOf(card.external_calendar_id)}?${new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "false", showDeleted: "false", maxResults: "250" })}`
    : `${GRAPH}/me/calendarView/delta?${new URLSearchParams({ startDateTime: from, endDateTime: to })}`);
  if (!found) throw new Error(`${nameOf(provider)}: HTTP 410`);
  return { ...found, mode: "initial", window };
}
/** All pages. Null when the place to go on from is too old. */
async function walk(provider: CalendarProvider, token: string, first: string): Promise<Pick<Pulled, "events" | "cursor"> | null> {
  const events: Json[] = [];
  let next: string | null = first;
  let mark: string | null = null;
  while (next) {
    const res: GraphResponse = await ask(provider, token, "GET", next);
    if (res.status === 410) return null;
    const json = must(provider, res);
    events.push(...(((provider === "google" ? json.items : json.value) ?? []) as Json[]));
    mark = (provider === "google" ? json.nextSyncToken : json["@odata.deltaLink"]) ?? mark;
    if (provider === "google") {
      const url: URL = new URL(first);
      if (json.nextPageToken) url.searchParams.set("pageToken", String(json.nextPageToken));
      next = json.nextPageToken ? url.toString() : null;
    } else next = json["@odata.nextLink"] ?? null;
  }
  return { events, cursor: provider === "google" ? { sync_token: mark } : { delta_link: mark } };
}

export type EventData = Pick<time_events, "title" | "description" | "start_at" | "end_at" | "timezone" | "all_day" | "location" | "recurrence_rule" | "recurrence_end" | "status" | "visibility" | "event_type" | "busy"> & { attendees: string[] };
export interface Incoming {
  id: string;
  gone: boolean;
  /** The event it is one turn of, and when that turn would have been. */
  master: string | null;
  original: Date | null;
  /** An unchanged turn, or the series itself, as Microsoft lists them. */
  kind: "single" | "turn" | "series";
  data: EventData | null;
}
const moment = (value: unknown, utc = false): Date | null => {
  if (!value) return null;
  const text = String(value);
  const at = new Date(utc && !/(Z|[+-]\d\d:?\d\d)$/i.test(text) ? `${text}Z` : text);
  return Number.isNaN(at.getTime()) ? null : at;
};
const said = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? cut(value.trim(), max) : null);
const plain = (html: unknown): string | null => said(typeof html === "string" ? html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ") : null, 8000);

export function fromGoogle(e: Json): Incoming | null {
  const id = String(e.id ?? "");
  if (!id) return null;
  const about = { id, master: e.recurringEventId ? String(e.recurringEventId) : null, original: moment(e.originalStartTime?.dateTime ?? e.originalStartTime?.date), kind: "single" as const };
  if (e.status === "cancelled") return { ...about, gone: true, data: null };
  const start = moment(e.start?.dateTime ?? e.start?.date);
  const end = moment(e.end?.dateTime ?? e.end?.date) ?? start;
  if (!start || !end) return null;
  const all_day = Boolean(e.start?.date && !e.start?.dateTime);
  const title = said(e.summary, 500) ?? "(untitled)";
  const description = said(e.description, 8000);
  const timezone = isTimezone(String(e.start?.timeZone ?? "")) && e.start?.timeZone ? String(e.start.timeZone) : null;
  const rule = (Array.isArray(e.recurrence) ? (e.recurrence as unknown[]) : []).filter((l): l is string => typeof l === "string").join("\n") || null;
  return {
    ...about, gone: false,
    data: {
      title, description, start_at: start, end_at: end, timezone, all_day, location: said(e.location, 1000), attendees: ((e.attendees ?? []) as Json[]).flatMap((a) => (a.email ? [String(a.email)] : [])),
      recurrence_rule: rule, recurrence_end: untilOf({ rule, start, timezone: timezone ?? "UTC", allDay: all_day }), status: e.status === "tentative" ? "tentative" : "confirmed",
      visibility: ["private", "confidential"].includes(e.visibility) ? "private" : e.visibility === "public" ? "public" : "default", event_type: typeOf(title, description ?? ""), busy: e.transparency !== "transparent",
    },
  };
}

export function fromOutlook(e: Json): Incoming | null {
  const id = String(e.id ?? "");
  if (!id) return null;
  const about = { id, master: e.seriesMasterId ? String(e.seriesMasterId) : null, original: moment(e.originalStart), kind: e.type === "seriesMaster" ? ("series" as const) : e.type === "occurrence" ? ("turn" as const) : ("single" as const) };
  if (e["@removed"] || e.isCancelled) return { ...about, gone: true, data: null };
  const read = (at: Json | undefined): Date | null => {
    const zone = String(at?.timeZone ?? "UTC");
    const wall = moment(at?.dateTime, true);
    return wall && zone !== "UTC" && isTimezone(zone) ? fromWall(wall.getTime(), zone) : wall;
  };
  const start = read(e.start);
  const end = read(e.end) ?? start;
  if (!start || !end) return null;
  const title = said(e.subject, 500) ?? "(untitled)";
  const description = plain(e.body?.content);
  const zone = String(e.originalStartTimeZone ?? "");
  return {
    ...about, gone: false,
    data: {
      title, description, start_at: start, end_at: end, timezone: zone && isTimezone(zone) ? zone : null, all_day: Boolean(e.isAllDay), location: said(e.location?.displayName, 1000),
      attendees: ((e.attendees ?? []) as Json[]).flatMap((a) => (a.emailAddress?.address ? [String(a.emailAddress.address)] : [])), recurrence_rule: null, recurrence_end: null,
      status: e.showAs === "tentative" ? "tentative" : "confirmed", visibility: ["private", "confidential"].includes(e.sensitivity) ? "private" : "default", event_type: typeOf(title, description ?? ""), busy: e.showAs !== "free",
    },
  };
}

/** What we tell a provider about an event, new or already known there. Google also keeps our own number of it. */
export function bodyFor(provider: CalendarProvider, e: EventData & { id: string }, fallback: string, known = false): object {
  const zone = e.timezone || fallback;
  if (provider === "google") {
    const at = (d: Date) => (e.all_day ? { date: d.toISOString().slice(0, 10), ...(known ? { dateTime: null } : {}) } : { dateTime: d.toISOString(), timeZone: zone, ...(known ? { date: null } : {}) });
    return {
      summary: e.title, description: e.description ?? "", location: e.location ?? "", visibility: e.visibility, attendees: e.attendees.map((email) => ({ email })),
      ...(e.recurrence_rule ? { recurrence: linesOf(e.recurrence_rule) } : {}), extendedProperties: { private: { mayaos_local_id: e.id } }, start: at(e.start_at), end: at(e.end_at),
    };
  }
  const at = (d: Date) => (e.all_day ? { dateTime: `${d.toISOString().slice(0, 10)}T00:00:00`, timeZone: "UTC" } : { dateTime: new Date(wallOf(d, zone)).toISOString().slice(0, 19), timeZone: zone });
  const recurrence = toOutlook({ rule: e.recurrence_rule, start: e.start_at, timezone: zone, allDay: e.all_day });
  return {
    subject: e.title, body: { contentType: "text", content: e.description ?? "" }, location: { displayName: e.location ?? "" }, sensitivity: e.visibility === "private" ? "private" : "normal", isAllDay: e.all_day, start: at(e.start_at), end: at(e.end_at),
    attendees: e.attendees.map((address) => ({ emailAddress: { address }, type: "required" })), ...(recurrence ? { recurrence } : {}),
  };
}

const oneOf = (card: calendar_connections, id: string): string => (card.provider === "google" ? `${eventsOf(card.external_calendar_id)}/${encodeURIComponent(id)}` : `${GRAPH}/me/events/${encodeURIComponent(id)}`);
const told = (card: calendar_connections, url: string, notify: boolean): string => (card.provider === "google" ? `${url}?sendUpdates=${notify ? "all" : "none"}` : url);

export async function insert(card: calendar_connections, token: string, body: object, notify: boolean): Promise<string> {
  const provider = card.provider as CalendarProvider;
  const json = must(provider, await ask(provider, token, "POST", told(card, provider === "google" ? eventsOf(card.external_calendar_id) : `${GRAPH}/me/events`, notify), body));
  if (!json.id) throw new Error(`${nameOf(provider)}: no id`);
  return String(json.id);
}
export async function change(card: calendar_connections, token: string, id: string, body: object, notify: boolean): Promise<string> {
  const provider = card.provider as CalendarProvider;
  return String(must(provider, await ask(provider, token, "PATCH", told(card, oneOf(card, id), notify), body)).id ?? id);
}
/** What is already gone there is fine. */
export async function erase(card: calendar_connections, token: string, id: string, notify: boolean): Promise<void> {
  const provider = card.provider as CalendarProvider;
  const res = await ask(provider, token, "DELETE", told(card, oneOf(card, id), notify));
  if (![404, 410].includes(res.status)) must(provider, res);
}

/** The name Google gives one turn of a series. */
export const turnId = (master: string, original: Date, allDay: boolean): string => {
  const at = original.toISOString().replace(/[-:]/g, "").slice(0, 15);
  return `${master}_${allDay ? at.slice(0, 8) : `${at}Z`}`;
};
/** Microsoft knows a turn only by a name of its own. */
export async function outlookTurn(card: calendar_connections, token: string, master: string, original: Date): Promise<string> {
  const [from, to] = [original.getTime() - MINUTE, original.getTime() + MINUTE].map((t) => new Date(t).toISOString());
  const json = must("outlook", await ask("outlook", token, "GET", `${GRAPH}/me/events/${encodeURIComponent(master)}/instances?${new URLSearchParams({ startDateTime: from, endDateTime: to })}`));
  const id = ((json.value ?? []) as Json[])[0]?.id;
  if (!id) throw new Error("Outlook: that turn of the event was not found.");
  return String(id);
}
export const asJson = (data: EventData): Omit<EventData, "attendees"> & { attendees: Prisma.InputJsonArray } => ({ ...data, attendees: data.attendees });
