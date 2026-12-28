import type { Prisma } from "@prisma/client";
import { bearer, env, Json } from "../integrations/meta/graph";
import type { Authorization, Connection, PublishResult } from "../integrations/provider";
import { TwitterProvider } from "../integrations/twitter.provider";
import { AdAccount, AdsNetwork, AdStatus, pickAccount, RemoteCampaign, timestamp } from "./ads-network";

const MCP = "https://ads-api.x.com/mcp";
const LEEWAY_MS = 120_000;
const MAX_PAGES = 10;
const DAY = 86_400_000;
const REPORT_DAYS = 30;
const SLICE_DAYS = 7;
const RECONNECT = "Reconnect X (Twitter) Ads on the Integrations page.";

type Args = Record<string, string | number | boolean | null | undefined>;

export interface XCampaign {
  accountId: string;
  name: string;
  objective: string;
  fundingInstrumentId: string;
  /** Minor units. */
  dailyBudget: number;
  totalBudget: number | null;
  start: Date | null;
  end: Date | null;
  locations: string[];
  tweetId: string;
}
/** Called as soon as each part exists on X, so a later failure does not lose its id. */
export interface XProgress {
  campaign(id: string): Promise<unknown>;
  lineItem(id: string): Promise<unknown>;
  ad(id: string): Promise<unknown>;
}

class Unauthorized extends Error {}

/** X serves its Ads API to third-party apps through an MCP endpoint. */
export class TwitterAdsProvider extends TwitterProvider implements AdsNetwork {
  readonly identifier = "twitter_ads";
  readonly name = "X (Twitter) Ads";
  readonly campaignProvider = "twitter";
  protected readonly scopes = "tweet.read users.read ads.read ads.write offline.access";

  protected app() {
    return { id: env("TWITTER_ADS_CLIENT_ID"), secret: env("TWITTER_ADS_CLIENT_SECRET") };
  }

  async handleCallback(params: Record<string, string>): Promise<Authorization> {
    const account = await super.handleCallback(params);
    // The login itself is fine even when the Ads API is not enabled yet: the screen shows the reason.
    let accounts: AdAccount[] = [];
    let error: string | null = null;
    try {
      accounts = await readAccounts((tool, args) => callTool(account.access_token!, tool, args));
    } catch (e) {
      error = (e as Error).message;
    }
    const settings = { ad_accounts: accounts, selected_ad_account_id: pickAccount(accounts), ads_api_error: error };
    return { ...account, additional_settings: settings as unknown as Prisma.InputJsonObject };
  }

  async publish(): Promise<PublishResult> {
    throw new Error("X (Twitter) Ads is a paid-ads connection and does not publish organic posts.");
  }

  async fresh(connection: Connection, force = false): Promise<Connection> {
    const expires = connection.token_expiration?.getTime();
    if (!force && (!expires || expires > Date.now() + LEEWAY_MS)) return connection;
    if (!connection.refresh_token) throw new Error(`The X (Twitter) Ads connection has expired. ${RECONNECT}`);
    try {
      return await this.refreshToken(connection);
    } catch (e) {
      throw new Error(`Could not refresh the X (Twitter) Ads login. ${RECONNECT} (${(e as Error).message})`);
    }
  }

  fetchAdAccounts(connection: Connection): Promise<AdAccount[]> {
    return readAccounts((tool, args) => this.tool(connection, tool, args));
  }

  async campaigns(connection: Connection, accountId: string): Promise<RemoteCampaign[]> {
    const rows = (await this.pages(connection, "list_campaigns", { account_id: accountId, count: 200, with_draft: true })).filter((c) => !c.deleted && c.id);
    const items = await this.firstLineItems(connection, accountId, rows.map((c) => String(c.id)));
    return rows
      .map((c) => {
        const item = items.get(String(c.id)) ?? {};
        return {
          id: String(c.id),
          name: String(c.name ?? ""),
          status: ["ACTIVE", "DRAFT"].includes(c.entity_status) ? c.entity_status : "PAUSED",
          effective_status: whyNotServing(c),
          objective: item.objective ?? null,
          buying_type: null,
          // X moved budgets to the line item; older campaigns still carry them.
          daily_budget: fromMicro(item.daily_budget_amount_local_micro ?? c.daily_budget_amount_local_micro),
          lifetime_budget: fromMicro(item.total_budget_amount_local_micro ?? c.total_budget_amount_local_micro),
          currency: c.currency ?? null,
          created_time: timestamp(c.created_at),
          updated_time: timestamp(c.updated_at),
        };
      })
      .sort((a, b) => (b.created_time ?? "").localeCompare(a.created_time ?? ""));
  }

  async create(connection: Connection, input: XCampaign, saved: XProgress): Promise<void> {
    const account = { account_id: input.accountId };
    const campaign = await this.tool(connection, "create_campaign", { ...account, name: input.name, funding_instrument_id: input.fundingInstrumentId });
    const campaignId = idOf(campaign, "campaign id");
    await saved.campaign(campaignId);

    const soonest = new Date(Date.now() + 5 * 60_000);
    const item = await this.tool(connection, "create_line_item", {
      ...account,
      campaign_id: campaignId,
      name: input.name,
      objective: input.objective,
      product_type: "PROMOTED_TWEETS",
      placements: "ALL_ON_TWITTER",
      bid_strategy: "AUTO",
      daily_budget_amount_local_micro: input.dailyBudget * 10_000,
      total_budget_amount_local_micro: input.totalBudget === null ? null : input.totalBudget * 10_000,
      start_time: iso(input.start && input.start > soonest ? input.start : soonest),
      end_time: input.end && iso(input.end),
    });
    const lineItemId = idOf(item, "line item id");
    await saved.lineItem(lineItemId);

    for (const location of input.locations) {
      await this.tool(connection, "add_targeting_criterion", { ...account, line_item_id: lineItemId, targeting_type: "LOCATION", targeting_value: location });
    }
    const promoted = await this.tool(connection, "promote_post", { ...account, line_item_id: lineItemId, tweet_ids: input.tweetId });
    const row = Array.isArray(promoted.data) ? promoted.data[0] : promoted.data;
    if (row?.id) await saved.ad(String(row.id));
  }

  async setStatus(connection: Connection, accountId: string, campaignId: string, status: AdStatus, adSetIds: string[]): Promise<void> {
    const account = { account_id: accountId };
    if (status === "PAUSED") return void (await this.tool(connection, "update_campaign", { ...account, campaign_id: campaignId, entity_status: "PAUSED" }));
    for (const id of adSetIds) await this.tool(connection, "activate_line_item", { ...account, line_item_id: id });
    await this.tool(connection, "activate_campaign", { ...account, campaign_id: campaignId });
  }

  async remove(connection: Connection, accountId: string, campaignId: string): Promise<string> {
    await this.setStatus(connection, accountId, campaignId, "PAUSED", []);
    return "Campaign paused on X. X does not let apps delete campaigns, so delete it at ads.x.com to remove it completely.";
  }

  async insights(connection: Connection, accountId: string, campaignId: string): Promise<Record<string, number>> {
    const end = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const sums: Record<string, number> = {};
    // X answers for at most a week at a time.
    for (let from = end - REPORT_DAYS * DAY; from < end; from += SLICE_DAYS * DAY) {
      const res = await this.tool(connection, "get_account_stats", {
        account_id: accountId,
        entity: "CAMPAIGN",
        entity_ids: campaignId,
        start_time: iso(new Date(from)),
        end_time: iso(new Date(Math.min(from + SLICE_DAYS * DAY, end))),
        granularity: "TOTAL",
        metric_groups: "ENGAGEMENT,BILLING,VIDEO",
        placement: "ALL_ON_TWITTER",
      });
      for (const [name, values] of Object.entries((res.data?.[0]?.id_data?.[0]?.metrics ?? {}) as Json)) {
        for (const value of [values].flat()) if (typeof value === "number") sums[name] = (sums[name] ?? 0) + value;
      }
    }
    const of = (name: string) => sums[name] ?? 0;
    const [impressions, engagements, clicks] = [of("impressions"), of("engagements"), of("clicks")];
    const spend = of("billed_charge_local_micro") / 1_000_000;
    if (!impressions && !engagements && !spend) return {};
    return {
      impressions, engagements, clicks,
      link_clicks: of("url_clicks"),
      spend: round(spend),
      video_views: of("video_total_views"),
      follows: of("follows"), likes: of("likes"), retweets: of("retweets"), replies: of("replies"),
      ctr: ratio(clicks * 100, impressions),
      cpc: ratio(spend, clicks),
      cpm: ratio(spend * 1000, impressions),
      engagement_rate: ratio(engagements * 100, impressions),
    };
  }

  async fundingInstruments(connection: Connection, accountId: string) {
    const rows = await this.pages(connection, "list_funding_instruments", { account_id: accountId, count: 200 });
    return rows
      .filter((f) => !f.deleted && String(f.entity_status ?? "ACTIVE").toUpperCase() === "ACTIVE" && f.able_to_fund !== false)
      .map((f) => ({
        id: String(f.id), name: String(f.name ?? f.description ?? f.type ?? f.id), description: f.description ?? null, currency: f.currency ?? null, type: f.type ?? null,
      }));
  }

  async promotablePosts(connection: Connection, accountId: string) {
    const res = await this.tool(connection, "list_account_posts", { account_id: accountId, tweet_type: "PUBLISHED", timeline_type: "ALL", count: 20, trim_user: true });
    const posts = new Map<string, { id: string; text: string; created_at: string | null; user_id: string }>();
    for (const t of (res.data ?? []) as Json[]) {
      const id = String(t.id_str ?? t.tweet_id ?? t.id ?? "");
      if (!id || posts.has(id)) continue;
      posts.set(id, {
        id,
        text: String(t.full_text ?? t.text ?? t.name ?? ""),
        created_at: timestamp(t.created_at),
        user_id: String(t.user?.id_str ?? t.user_id ?? connection.provider_identifier),
      });
    }
    return [...posts.values()].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  }

  async searchLocations(connection: Connection, q: string) {
    const res = await this.tool(connection, "search_targeting_locations", { location_type: "COUNTRIES", q, count: 15 });
    return ((res.data ?? []) as Json[])
      .filter((l) => l.targeting_value && l.name)
      .map((l) => ({ key: String(l.targeting_value), name: String(l.name), country_code: l.country_code ?? null }));
  }

  /** Budget and objective live on the line item. Without them the list is still useful. */
  private async firstLineItems(connection: Connection, accountId: string, ids: string[]): Promise<Map<string, Json>> {
    const found = new Map<string, Json>();
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200).join(",");
      const rows = await this.pages(connection, "list_line_items", { account_id: accountId, campaign_ids: chunk, count: 1000, with_draft: true }).catch(() => []);
      for (const row of rows) if (row.campaign_id && !found.has(String(row.campaign_id))) found.set(String(row.campaign_id), row);
    }
    return found;
  }

  private pages(connection: Connection, tool: string, args: Args): Promise<Json[]> {
    return allPages((name, a) => this.tool(connection, name, a), tool, args);
  }

  /** X sometimes rejects a token before its expiry, so one renewal is tried. */
  private async tool(connection: Connection, tool: string, args: Args): Promise<Json> {
    if (!connection.access_token) throw new Error(`The X (Twitter) Ads connection has no access token. ${RECONNECT}`);
    try {
      return await callTool(connection.access_token, tool, args);
    } catch (e) {
      if (!(e instanceof Unauthorized) || !connection.refresh_token) throw e;
    }
    // The caller keeps using this object for its next calls.
    Object.assign(connection, await this.fresh(connection, true));
    return callTool(connection.access_token!, tool, args);
  }
}

type Tool = (tool: string, args: Args) => Promise<Json>;

async function allPages(call: Tool, tool: string, args: Args): Promise<Json[]> {
  const rows: Json[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await call(tool, { ...args, cursor });
    rows.push(...((res.data as Json[]) ?? []));
    cursor = res.next_cursor;
    if (!cursor) break;
  }
  return rows;
}

async function readAccounts(call: Tool): Promise<AdAccount[]> {
  const rows = (await allPages(call, "list_ads_accounts", { count: 200 })).filter((a) => !a.deleted);
  return Promise.all(rows.map(async (a) => {
    // The account has no currency of its own; its payment method does.
    const funding = await call("list_funding_instruments", { account_id: a.id, count: 50 }).catch(() => ({}) as Json);
    return {
      id: String(a.id),
      account_id: String(a.id),
      name: String(a.name ?? a.id),
      currency: ((funding.data ?? []) as Json[]).find((f) => !f.deleted)?.currency ?? null,
      timezone: a.timezone ?? null,
      country_code: a.country_code ?? null,
      account_status: a.approval_status === "ACCEPTED" ? 1 : 2,
    };
  }));
}

async function callTool(token: string, name: string, args: Args): Promise<Json> {
  const given = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== null && v !== undefined && v !== ""));
  const res = await fetch(MCP, {
    method: "POST",
    headers: { ...bearer(token), Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name, arguments: given } }),
    signal: AbortSignal.timeout(45_000),
  });
  if (res.status === 401) throw new Unauthorized(`X rejected the Ads login (401). ${RECONNECT}`);
  if (!res.ok) throw new Error(`X Ads error (HTTP ${res.status}).`);
  const raw = await res.text();
  const rpc = parseJson(/^data: (.*)$/m.exec(raw)?.[1] ?? raw);
  if (!rpc) throw new Error("X Ads returned an unreadable answer.");
  if (rpc.error) throw new Error(`X Ads: ${rpc.error.message ?? "request failed"}`);
  const text = String(((rpc.result?.content ?? []) as Json[]).find((c) => c.type === "text")?.text ?? "");
  const json = parseJson(text);
  if (rpc.result?.isError) throw new Error(explain(json ?? {}, text));
  return json ?? {};
}

function parseJson(text: string): Json | null {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function explain(json: Json, raw: string): string {
  if (json.reason === "client-not-enrolled") {
    return 'X Ads is not enabled for the Kha Marketing Ads developer app. In console.x.com, connect the "Ads" plan (Ads Starter) to that app, then try again.';
  }
  const errors = [json.errors ?? []].flat().map((e) => (typeof e === "string" ? e : `${e.message ?? ""}${e.parameter ? ` (${e.parameter})` : ""}`)).filter(Boolean);
  return `X Ads: ${errors.join(" ") || json.detail || json.title || json.message || raw.trim().slice(0, 300) || "Unknown error."}`;
}

function whyNotServing(campaign: Json): string | null {
  const reason = ((campaign.reasons_not_servable ?? []) as string[]).find((r) => r !== "PAUSED_BY_ADVERTISER");
  if (!reason) return null;
  const words = reason.replace(/_/g, " ").toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
}

function idOf(res: Json, what: string): string {
  if (!res.data?.id) throw new Error(`X did not return a ${what}.`);
  return String(res.data.id);
}

const fromMicro = (micro: unknown): number | null => (micro === null || micro === undefined ? null : Math.round(Number(micro) / 10_000));
const iso = (date: Date): string => date.toISOString().replace(/\.\d+Z$/, "Z");
const round = (value: number): number => Math.round(value * 100) / 100;
const ratio = (part: number, whole: number): number => (whole ? round(part / whole) : 0);
