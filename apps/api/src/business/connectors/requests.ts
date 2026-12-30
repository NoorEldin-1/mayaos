import { z } from "zod";
import type { Cache } from "../../common/redis";
import { cut } from "../../common/http";
import { type Answer, type Connectors, reach } from "../../integrations/connectors.service";
import { CONNECTORS, HIDDEN } from "../../shared/connectors";
import { type ActionContext, refuse } from "../actions/registry";
import { bag } from "../automations/graph/values";
import { asJson, bearer, homeOf, need, notConnected, refused, text } from "./apps";

const MOST_LETTERS = 20_000;
const MOST_AN_HOUR = 1000;
/** Discord takes no more in one message. */
const DISCORD_MAX = 2000;

const anyBody = z.union([z.record(z.string(), z.unknown()), z.array(z.unknown()), z.string().max(200_000)]).nullish();
const headers = z.record(z.string().max(200), z.unknown()).nullish();
const method = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).nullish();

/** The first name that is connected is used. The address is ours: only the path comes from outside. */
const APIS: Record<string, { name: string; cards: string[]; base: string }> = {
  zoho: { name: "Zoho", cards: ["zoho"], base: "" },
  google: { name: "Google", cards: ["google", "gmail", "youtube"], base: "https://www.googleapis.com" },
  zoom: { name: "Zoom", cards: ["zoom"], base: "https://api.zoom.us/v2" },
  linkedin: { name: "LinkedIn", cards: ["linkedin"], base: "https://api.linkedin.com" },
  x: { name: "X", cards: ["twitter"], base: "https://api.x.com" },
  tiktok: { name: "TikTok", cards: ["tiktok"], base: "https://open.tiktokapis.com" },
  outlook: { name: "Outlook", cards: ["outlook"], base: "https://graph.microsoft.com/v1.0" },
  facebook: { name: "Facebook", cards: ["facebook"], base: "https://graph.facebook.com" },
  instagram: { name: "Instagram", cards: ["instagram"], base: "https://graph.facebook.com" },
  whatsapp: { name: "WhatsApp", cards: ["whatsapp"], base: "https://graph.facebook.com" },
};
const ZOHO = /(^|\.)zohoapis\.(com|eu|in|jp|ca|sa|uk|com\.au|com\.cn)$/;

export const requestInputs = {
  http_request: z.object({ method, url: text(4000), headers, body: anyBody }),
  connected_request: z.object({ provider: z.enum(Object.keys(APIS) as [string, ...string[]]).nullish(), method, path: text(4000), query: z.record(z.string().max(200), z.unknown()).nullish(), headers, body: anyBody }),
  chat_webhook: z.object({ service: z.enum(["slack", "discord", "teams"]).nullish(), message: text(20_000), title: text(300), channel: text(200), team_id: text(200), channel_id: text(300), webhook_url: text(2000) }),
};

/** Headers that say who is talking or how the message is packed are ours to set. */
const PACKING = /^(host|content-length|connection|transfer-encoding|upgrade|te|trailer|expect|keep-alive|proxy-.*)$/i;
const cleanHeaders = (given: Record<string, unknown> | null | undefined, ours: RegExp = PACKING): Record<string, string> =>
  Object.fromEntries(Object.entries(given ?? {}).filter(([k, v]) => /^[\w!#$%&'*+.^`|~-]+$/.test(k) && !PACKING.test(k) && !ours.test(k) && ["string", "number", "boolean"].includes(typeof v)).map(([k, v]) => [k, String(v).replace(/[\r\n]+/g, " ")]));

/** Requests that an automation or the agent puts together itself. */
export class Requests {
  constructor(private readonly connectors: Connectors, private readonly cache: Cache) {}

  async http_request(ctx: ActionContext, i: z.output<typeof requestInputs.http_request>) {
    const how = i.method ?? "GET";
    if (!/^https?:\/\/./i.test(i.url ?? "")) throw refuse("VALIDATION", "Give an address that starts with http:// or https://.");
    await this.count(ctx);
    return shown("The address", await reach(i.url!, packed(how, i.body, cleanHeaders(i.headers))));
  }

  /** Any request to an app the workspace signed in to. The token is added here, and only ever goes to that app. */
  async connected_request(ctx: ActionContext, i: z.output<typeof requestInputs.connected_request>) {
    const api = i.provider ? APIS[i.provider] : null;
    if (!api) throw refuse("VALIDATION", `The app has to be one of: ${Object.keys(APIS).join(", ")}.`);
    const how = i.method ?? "GET";
    const access = await this.connectors.access(ctx.organizationId, ...api.cards);
    if (access?.by !== "login") throw notConnected(api.name);
    // Instagram's own sign-in works with another address than the one through Facebook.
    const base = i.provider === "zoho" ? homeOf(access.settings.api_domain ?? "https://www.zohoapis.com", ZOHO) : i.provider === "instagram" && access.settings.login !== "facebook" ? "https://graph.instagram.com" : api.base;
    const url = new URL(`${base}/${(i.path ?? "").replace(/^[/\\]+/, "")}`);
    for (const [k, v] of Object.entries(i.query ?? {})) if (["string", "number", "boolean"].includes(typeof v)) url.searchParams.set(k, String(v));
    await this.count(ctx);
    const own = { ...cleanHeaders(i.headers, /^(authorization|cookie)$/i), Authorization: `${i.provider === "zoho" ? "Zoho-oauthtoken" : "Bearer"} ${access.token}` };
    return shown(api.name, await reach(url.toString(), packed(how, i.body, own)), access.token);
  }

  async chat_webhook(ctx: ActionContext, i: z.output<typeof requestInputs.chat_webhook>) {
    if (!i.service) throw refuse("VALIDATION", "The service has to be one of: slack, discord, teams.");
    need({ message: i.message });
    const { name } = CONNECTORS[i.service];
    const message = i.message!;
    const access = i.webhook_url ? null : await this.connectors.access(ctx.organizationId, i.service);
    if (access?.by === "login" && i.service === "slack") return this.slack(access.token, i.channel, heading(i.title, "*") + message);
    if (access?.by === "login" && i.service === "teams") return this.teams(access.token, i.team_id, i.channel_id, i.title, message);
    // Discord's sign-in gives an address for one channel instead of a token.
    const url = i.webhook_url || (access?.by === "key" ? access.values.webhook_url : access && typeof access.settings.webhook_url === "string" ? access.settings.webhook_url : "");
    if (!url) throw notConnected(name);
    if (!/^https?:\/\/./i.test(url)) throw refuse("VALIDATION", "Give an address that starts with http:// or https://.");
    await this.count(ctx);
    const body = {
      slack: { text: heading(i.title, "*") + message },
      discord: { content: cut(heading(i.title, "**") + message, DISCORD_MAX) },
      teams: { "@type": "MessageCard", "@context": "http://schema.org/extensions", ...(i.title ? { title: i.title } : {}), text: message },
    }[i.service];
    const res = await reach(url, asJson("POST", body));
    if (!res.ok) throw refused(name, res);
    return { status: "ok", status_code: res.status, ok: true };
  }

  /** Slack answers 200 even when it did not post the message. */
  private async slack(token: string, channel: string | null | undefined, words: string) {
    need({ channel });
    const res = await reach("https://slack.com/api/chat.postMessage", asJson("POST", { channel, text: words }, bearer(token)));
    const { ok, error, ts } = bag(res.json);
    if (!res.ok || ok !== true) throw refused("Slack", res, error);
    return { status: "ok", status_code: res.status, ok: true, ts: ts ?? null };
  }

  private async teams(token: string, team: string | null | undefined, channel: string | null | undefined, title: string | null | undefined, message: string) {
    need({ team_id: team, channel_id: channel });
    const content = `${title ? `<b>${escaped(title)}</b><br>` : ""}${escaped(message).replace(/\n/g, "<br>")}`;
    const res = await reach(`https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(team!)}/channels/${encodeURIComponent(channel!)}/messages`, asJson("POST", { body: { contentType: "html", content } }, bearer(token)));
    const { id, error } = bag(res.json);
    if (!res.ok) throw refused("Microsoft Teams", res, bag(error).message);
    return { status: "ok", status_code: res.status, ok: true, id: id ?? null };
  }

  /** Enough for any honest work, and too little to flood somebody from our server. */
  private async count(ctx: ActionContext): Promise<void> {
    if ((await this.cache.hit(`outgoing:${ctx.organizationId}`, 3600)) > MOST_AN_HOUR) throw refuse("RATE_LIMITED", "Too many requests to other systems this hour. Try again later.");
  }
}

const heading = (title: string | null | undefined, mark: string): string => (title ? `${mark}${title}${mark}\n` : "");
const escaped = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function packed(how: string, body: unknown, own: Record<string, string>): RequestInit {
  if (how === "GET" || body === null || body === undefined || body === "") return { method: how, headers: own };
  const named = Object.keys(own).some((k) => k.toLowerCase() === "content-type");
  if (typeof body === "string") return { method: how, headers: named ? own : { ...own, "Content-Type": looksJson(body) ? "application/json" : "text/plain" }, body };
  return { method: how, headers: named ? own : { ...own, "Content-Type": "application/json" }, body: JSON.stringify(body) };
}
const looksJson = (s: string): boolean => {
  try {
    return typeof JSON.parse(s) === "object";
  } catch {
    return false;
  }
};

/** Keys that an app sends back stay out of the log of a run and away from the agent. */
const KEYS = /("(?:[a-z]+_)*(?:access_token|refresh_token|page_token|id_token|client_secret|app_secret)"\s*:\s*")[^"]*"/gi;
function shown(name: string, answer: Answer, secret?: string) {
  if (!answer.ok) throw refused(name, answer);
  const clean = (secret ? answer.text.split(secret).join(HIDDEN) : answer.text).replace(KEYS, `$1${HIDDEN}"`);
  let json: unknown = null;
  try {
    json = JSON.parse(clean);
  } catch {
    // Shown as text.
  }
  return { status: "ok", status_code: answer.status, ok: true, body: cut(clean, MOST_LETTERS), json: typeof json === "object" ? json : null, truncated: clean.length > MOST_LETTERS };
}
