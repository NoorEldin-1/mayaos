import { appUrl } from "../../mail/mail.service";
import type { PostData } from "../provider";

export type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface GraphResponse {
  ok: boolean;
  status: number;
  json: Json;
  headers: Headers;
}

export const env = (...names: string[]): string => names.map((n) => process.env[n]).find((v) => v) ?? "";

export function graphVersion(): string {
  const version = env("META_GRAPH_VERSION") || "v22.0";
  return version.startsWith("v") ? version : `v${version}`;
}

export const facebookGraph = (): string => `https://graph.facebook.com/${graphVersion()}`;

export async function call(url: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<GraphResponse> {
  const headers = new Headers(init.headers);
  // fetch() would add ";charset=UTF-8" to forms, and TikTok calls such a request malformed.
  if (init.body instanceof URLSearchParams && !headers.has("content-type")) headers.set("content-type", "application/x-www-form-urlencoded");
  const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
  const json = (await res.json().catch(() => ({}))) as Json;
  return { ok: res.ok, status: res.status, json: json ?? {}, headers: res.headers };
}

export function get(url: string, params: Record<string, string | number> = {}): Promise<GraphResponse> {
  const target = new URL(url);
  for (const [k, v] of Object.entries(params)) target.searchParams.set(k, String(v));
  return call(target.toString(), {});
}

/** Form encoded: Graph ignores bracketed names such as attached_media[0] inside JSON. */
export function post(url: string, params: Record<string, string>, headers: Record<string, string> = {}): Promise<GraphResponse> {
  return call(url, { method: "POST", headers, body: new URLSearchParams(params) });
}

/** Same calls for the networks that take the token in a header. */
export const bearer = (token: string | null): { Authorization: string } => ({ Authorization: `Bearer ${token ?? ""}` });

export function getAs(token: string | null, url: string, params: Record<string, string | number> = {}): Promise<GraphResponse> {
  const target = new URL(url);
  for (const [k, v] of Object.entries(params)) target.searchParams.set(k, String(v));
  return call(target.toString(), { headers: bearer(token) });
}

export function postJson(token: string | null, url: string, body: object): Promise<GraphResponse> {
  return call(url, { method: "POST", headers: { ...bearer(token), "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

/** Unwraps a response, or throws the platform's own message (which never holds a token). */
export function must(res: GraphResponse, platform: string): Json {
  if (res.ok) return res.json;
  const message = res.json.error?.message ?? res.json.error_message ?? `HTTP ${res.status}`;
  throw new Error(`${platform}: ${message}`);
}

/** Follows `paging.next` and returns every row. */
export async function getAll(url: string, params: Record<string, string | number>): Promise<Json[]> {
  const rows: Json[] = [];
  let res = await get(url, params);
  for (let i = 0; i < 50; i++) {
    rows.push(...((res.json.data as Json[]) ?? []));
    const next = res.json.paging?.next;
    if (!next) break;
    res = await get(next);
  }
  return rows;
}

export interface MetaApp {
  id: string;
  secret: string;
}

export function requireApp(app: MetaApp, name: string): MetaApp {
  if (!app.id || !app.secret) throw new Error(`${name} is not configured yet.`);
  return app;
}

export const appToken = (app: MetaApp): string => `${app.id}|${app.secret}`;

/** Business login takes a configuration id; classic Facebook Login takes scopes. */
export function dialogUrl(app: MetaApp, redirectUri: string, state: string, scopes: string, configId: string, promptLogin = false): string {
  const params = new URLSearchParams({ client_id: app.id, redirect_uri: redirectUri, state, response_type: "code" });
  if (configId) {
    params.set("config_id", configId);
    params.set("override_default_response_type", "true");
  } else params.set("scope", scopes);
  if (promptLogin) params.set("prompt", "login");
  return `https://www.facebook.com/${graphVersion()}/dialog/oauth?${params}`;
}

export const callbackUrl = (identifier: string): string => appUrl(`/integrations/callback/${identifier}`);

export const expiry = (seconds: unknown): Date | null => (seconds ? new Date(Date.now() + Number(seconds) * 1000) : null);

export async function exchangeCode(app: MetaApp, redirectUri: string, code: string): Promise<{ token: string; expires: Date | null }> {
  const json = must(await get(`${facebookGraph()}/oauth/access_token`, { client_id: app.id, client_secret: app.secret, redirect_uri: redirectUri, code }), "Meta");
  if (!json.access_token) throw new Error("Meta did not return an access token.");
  return { token: json.access_token, expires: expiry(json.expires_in) };
}

export async function extendToken(app: MetaApp, token: string): Promise<{ token: string; expires: Date | null }> {
  const json = must(await get(`${facebookGraph()}/oauth/access_token`, { grant_type: "fb_exchange_token", client_id: app.id, client_secret: app.secret, fb_exchange_token: token }), "Meta");
  if (!json.access_token) throw new Error("Meta did not return an access token.");
  return { token: json.access_token, expires: expiry(json.expires_in) };
}

export async function debugToken(app: MetaApp, token: string): Promise<Json | null> {
  const res = await get(`${facebookGraph()}/debug_token`, { input_token: token, access_token: appToken(app) });
  return res.ok ? (res.json.data ?? null) : null;
}

export interface Media {
  url: string;
  isVideo: boolean;
}

export function postMedia(post: PostData): Media[] {
  return post.media.flatMap((m) => {
    const url = m.url ?? (m.path ? appUrl(`/storage/${m.path}`) : null);
    if (!url) return [];
    return [{ url, isVideo: m.is_video ?? /\.(mp4|mov|m4v|avi|webm)$/i.test(url.split(/[?#]/)[0]) }];
  });
}

/** One value of an insights response, whichever shape Meta used. */
export function metric(data: Json[], name: string): unknown {
  const row = data.find((d) => d.name === name);
  return row?.values?.[0]?.value ?? row?.total_value?.value;
}

export const num = (value: unknown): number => (Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0);
