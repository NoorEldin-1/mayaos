import type { Cache } from "../common/redis";
import { call, callbackUrl, env, Json, requireApp } from "../integrations/meta/graph";
import { Authorization, Connection, Provider, PublishResult } from "../integrations/provider";
import { accountSettings, AdAccount, AdsNetwork, AdStatus, notOrganic, Progress, RemoteCampaign, reportRange, sentence, toMinor } from "./ads-network";

const REGION_SECONDS = 3600;
const UNITED_STATES = "6252001";
const METRICS = ["spend", "impressions", "reach", "clicks", "ctr", "cpc", "cpm", "conversion"];
const REASONS: Record<string, string | null> = {
  ENABLE: null, DISABLE: null, DELETE: null, "": null,
  BUDGET_EXCEED: "Budget exceeded", NOT_START: "Scheduled — not started", TIME_DONE: "Finished", AUDIT: "In review", AUDIT_DENY: "Rejected", CONTRACT_PENDING: "Contract pending",
};
const REMOTE: Record<string, string> = { ENABLE: "ACTIVE", DELETE: "DELETED" };

export interface TikTokIdentity {
  id: string;
  type: string;
  username: string;
}
export interface TikTokCampaign {
  accountId: string;
  name: string;
  objective: string;
  /** Minor units; exactly one of the two is set. */
  campaignBudget: number | null;
  adSetBudget: number | null;
  goal: string;
  billing: string;
  targeting: { location_ids?: string[]; age_groups?: string[]; gender?: string; languages?: string[] };
  start: Date | null;
  end: Date | null;
  creative: Record<string, unknown>;
}

export class TikTokAdsProvider extends Provider implements AdsNetwork {
  readonly identifier = "tiktok_ads";
  readonly name = "TikTok Ads";
  readonly campaignProvider = "tiktok";

  constructor(private readonly cache: Cache) {
    super();
  }

  private app() {
    return requireApp({ id: env("TIKTOK_ADS_APP_ID"), secret: env("TIKTOK_ADS_SECRET") }, this.name);
  }

  redirectUrl(state: string): string {
    return `https://business-api.tiktok.com/portal/auth?${new URLSearchParams({ app_id: this.app().id, redirect_uri: callbackUrl(this.identifier), state })}`;
  }

  async handleCallback(params: Record<string, string>): Promise<Authorization> {
    const { id, secret } = this.app();
    const data = await api(null, "/oauth2/access_token/", { app_id: id, secret, auth_code: params.auth_code ?? params.code, grant_type: "auth_code" });
    if (!data.access_token) throw new Error("TikTok did not return an access token.");
    const accounts = await this.readAccounts(data.access_token);
    const name = accounts[0]?.name ?? this.name;
    return {
      name, username: name, profile_picture: null, provider_identifier: accounts[0]?.id ?? this.identifier,
      // These tokens last until the advertiser revokes them.
      access_token: data.access_token, token_expiration: null, additional_settings: accountSettings(accounts),
    };
  }

  async publish(): Promise<PublishResult> {
    throw notOrganic(this.name);
  }

  async fresh(connection: Connection): Promise<Connection> {
    if (!connection.access_token) throw new Error("The TikTok Ads connection has no access token. Reconnect TikTok Ads.");
    return connection;
  }

  fetchAdAccounts(connection: Connection): Promise<AdAccount[]> {
    return this.readAccounts(connection.access_token!);
  }

  private async readAccounts(token: string): Promise<AdAccount[]> {
    const { id, secret } = this.app();
    const { list = [] } = await read(token, "/oauth2/advertiser/get/", { app_id: id, secret });
    const ids = (list as Json[]).map((a) => String(a.advertiser_id ?? "")).filter(Boolean);
    const accounts: AdAccount[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const info = await read(token, "/advertiser/info/", {
        advertiser_ids: ids.slice(i, i + 100), fields: ["advertiser_id", "name", "status", "currency", "timezone", "country", "display_timezone", "role"],
      });
      for (const a of (info.list ?? []) as Json[]) {
        if (!a.advertiser_id) continue;
        accounts.push({
          id: String(a.advertiser_id), account_id: String(a.advertiser_id), name: String(a.name ?? a.advertiser_id), currency: a.currency ?? null,
          account_status: /^(STATUS_)?ENABLED?$/.test(a.status ?? "") ? 1 : 2, timezone: a.timezone ?? a.display_timezone ?? null, country: a.country ?? null,
        });
      }
    }
    return accounts;
  }

  async campaigns(connection: Connection, accountId: string): Promise<RemoteCampaign[]> {
    const { list = [] } = await read(connection.access_token, "/campaign/get/", {
      advertiser_id: accountId, page_size: 100,
      fields: ["campaign_id", "campaign_name", "objective_type", "budget", "budget_mode", "operation_status", "secondary_status", "create_time", "modify_time"],
    });
    return (list as Json[]).filter((c) => c.campaign_id).map((c) => {
      const budget = (mode: string) => (c.budget_mode === mode && c.budget !== undefined ? toMinor(Number(c.budget)) : null);
      return {
        id: String(c.campaign_id),
        name: String(c.campaign_name ?? ""),
        status: REMOTE[c.operation_status] ?? "PAUSED",
        effective_status: reason(c.secondary_status),
        objective: c.objective_type ?? null,
        buying_type: null,
        daily_budget: budget("BUDGET_MODE_DAY"),
        lifetime_budget: budget("BUDGET_MODE_TOTAL"),
        created_time: c.create_time ?? null,
        updated_time: c.modify_time ?? null,
      };
    });
  }

  async create(connection: Connection, input: TikTokCampaign, saved: Progress): Promise<void> {
    const token = connection.access_token;
    const advertiser_id = input.accountId;
    const identity = await this.identityFor(connection, input);
    const campaign = await api(token, "/campaign/create/", {
      advertiser_id, campaign_name: input.name, objective_type: input.objective, operation_status: "DISABLE",
      // Without a campaign budget the ad group holds it.
      ...(input.campaignBudget ? dayBudget(input.campaignBudget) : { budget_mode: "BUDGET_MODE_INFINITE" }),
    });
    if (!campaign.campaign_id) throw new Error("TikTok did not return a campaign id.");
    await saved.campaign(String(campaign.campaign_id));

    const group = await api(token, "/adgroup/create/", {
      advertiser_id, campaign_id: campaign.campaign_id, adgroup_name: `${input.name} — Ad group`, promotion_type: "WEBSITE",
      placement_type: "PLACEMENT_TYPE_NORMAL", placements: ["PLACEMENT_TIKTOK"],
      billing_event: input.billing, optimization_goal: input.goal, bid_type: "BID_TYPE_NO_BID", operation_status: "DISABLE",
      ...(input.adSetBudget ? dayBudget(input.adSetBudget) : {}),
      schedule_start_time: clock(input.start ?? new Date(Date.now() + 30 * 60_000)),
      ...(input.end ? { schedule_type: "SCHEDULE_START_END", schedule_end_time: clock(input.end) } : { schedule_type: "SCHEDULE_FROM_NOW" }),
      ...input.targeting,
      // TikTok requires a place; the old site used the United States when none was given.
      location_ids: input.targeting.location_ids ?? [UNITED_STATES],
    });
    if (!group.adgroup_id) throw new Error("TikTok did not return an ad group id.");
    await saved.adSet(String(group.adgroup_id));

    const ad = await api(token, "/ad/create/", {
      advertiser_id, adgroup_id: group.adgroup_id,
      creatives: [{ ad_name: `${input.name} — Ad`, ...input.creative, identity_id: identity.id, identity_type: identity.type }],
    });
    if (ad.ad_ids?.[0]) await saved.ad(String(ad.ad_ids[0]));
  }

  async setStatus(connection: Connection, accountId: string, campaignId: string, status: AdStatus, adSetIds: string[]): Promise<void> {
    if (adSetIds.length) await api(connection.access_token, "/adgroup/status/update/", { advertiser_id: accountId, adgroup_ids: adSetIds, operation_status: "ENABLE" });
    await this.operate(connection, accountId, campaignId, status === "ACTIVE" ? "ENABLE" : "DISABLE");
  }

  async remove(connection: Connection, accountId: string, campaignId: string): Promise<null> {
    await this.operate(connection, accountId, campaignId, "DELETE");
    return null;
  }

  async insights(connection: Connection, accountId: string, campaignId: string): Promise<Record<string, number>> {
    const { from, to } = reportRange();
    const { list = [] } = await read(connection.access_token, "/report/integrated/get/", {
      advertiser_id: accountId, report_type: "BASIC", data_level: "AUCTION_CAMPAIGN", dimensions: ["campaign_id"], metrics: METRICS, start_date: from, end_date: to,
      filters: [{ field_name: "campaign_ids", filter_type: "IN", filter_value: JSON.stringify([campaignId]) }],
    });
    const metrics = ((list as Json[])[0]?.metrics ?? {}) as Json;
    return Object.fromEntries(["impressions", "reach", "clicks", "spend", "cpc", "ctr", "cpm"].filter((k) => metrics[k] !== undefined && metrics[k] !== null).map((k) => [k, metrics[k]]));
  }

  /** Who the ad appears to come from. */
  async identities(connection: Connection, accountId: string): Promise<TikTokIdentity[]> {
    const { identity_list = [] } = await read(connection.access_token, "/identity/get/", { advertiser_id: accountId });
    return (identity_list as Json[]).filter((i) => i.identity_id).map((i) => ({
      id: String(i.identity_id), type: String(i.identity_type ?? "CUSTOMIZED_USER"), username: String(i.display_name ?? i.identity_id),
    }));
  }

  async countryLocationIds(connection: Connection, accountId: string, countries: string[]): Promise<string[]> {
    const wanted = new Set(countries.map((c) => c.toUpperCase()));
    const regions = await this.cache.remember(`tiktok-ads-regions:${accountId}`, REGION_SECONDS, async () => {
      const { region_info = [] } = await read(connection.access_token, "/tool/region/", { advertiser_id: accountId, placements: ["PLACEMENT_TIKTOK"], objective_type: "TRAFFIC" });
      return region_info as Json[];
    });
    return [...new Set(regions.filter((r) => r.location_id && wanted.has(String(r.region_code ?? "").toUpperCase())).map((r) => String(r.location_id)))];
  }

  private async identityFor(connection: Connection, { accountId, creative }: TikTokCampaign): Promise<{ id: string; type: string }> {
    if (creative.identity_id) return { id: String(creative.identity_id), type: String(creative.identity_type ?? "CUSTOMIZED_USER") };
    const [first] = await this.identities(connection, accountId);
    if (!first) {
      throw new Error("This TikTok ad account has no identity to run ads as. Create one in TikTok Ads Manager (Assets → Identities), or connect a TikTok account to the ad account, then try again.");
    }
    return first;
  }

  private operate(connection: Connection, accountId: string, campaignId: string, operation_status: string): Promise<Json> {
    return api(connection.access_token, "/campaign/status/update/", { advertiser_id: accountId, campaign_ids: [campaignId], operation_status });
  }
}

function endpoint(path: string): string {
  const version = env("TIKTOK_ADS_API_VERSION") || "v1.3";
  return `https://business-api.tiktok.com/open_api/${version.startsWith("v") ? version : `v${version}`}${path}`;
}

/** TikTok answers 200 even for failures; `code` tells them apart. */
async function send(url: string, init: RequestInit): Promise<Json> {
  const { json } = await call(url, init);
  if (json.code !== 0) throw new Error(`TikTok Ads API error (${json.code ?? "no answer"}): ${json.message ?? "Unknown error."}`);
  return json.data ?? {};
}

function read(token: string | null, path: string, query: Record<string, unknown>): Promise<Json> {
  const url = new URL(endpoint(path));
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  return send(url.toString(), { headers: { "Access-Token": token ?? "" } });
}

function api(token: string | null, path: string, body: object): Promise<Json> {
  return send(endpoint(path), { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { "Access-Token": token } : {}) }, body: JSON.stringify(body) });
}

function reason(secondary?: string): string | null {
  const key = (secondary ?? "").toUpperCase().replace(/CAMPAIGN_STATUS_|ADVERTISER_/g, "");
  return key in REASONS ? REASONS[key] : sentence(key);
}

const dayBudget = (minor: number) => ({ budget_mode: "BUDGET_MODE_DAY", budget: minor / 100 });
const clock = (date: Date): string => date.toISOString().slice(0, 19).replace("T", " ");
