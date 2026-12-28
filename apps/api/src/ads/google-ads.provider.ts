import { randomString } from "../common/crypto";
import { fileContents } from "../integrations/files";
import type { IntegrationsService } from "../integrations/integrations.service";
import { bearer, call, callbackUrl, env, expiry, getAs, Json, MetaApp, post as send, requireApp } from "../integrations/meta/graph";
import { Authorization, Connection, Provider, PublishResult } from "../integrations/provider";
import { accountSettings, AdAccount, AdsNetwork, AdStatus, notOrganic, Progress, RemoteCampaign, reportRange } from "./ads-network";

const TOKEN = "https://oauth2.googleapis.com/token";
const HOUR = 3600;
const TYPES = {
  VIDEO: { bidding: "targetCpv", adGroup: "VIDEO_TRUE_VIEW_IN_STREAM", bid: "cpvBidMicros" },
  SEARCH: { bidding: "manualCpc", adGroup: "SEARCH_STANDARD", bid: "cpcBidMicros" },
  DISPLAY: { bidding: "manualCpc", adGroup: "DISPLAY_STANDARD", bid: "cpcBidMicros" },
  PERFORMANCE_MAX: { bidding: "maximizeConversionValue", adGroup: "", bid: "" },
};
export type GoogleCampaignType = keyof typeof TYPES;

export interface GoogleCreative {
  final_url: string;
  headlines: string[];
  descriptions: string[];
  video_id?: string;
  call_to_action?: string;
  long_headline?: string;
  business_name?: string;
  marketing_image_url?: string;
  logo_image_url?: string;
}
export interface GoogleCampaign {
  accountId: string;
  name: string;
  type: GoogleCampaignType;
  /** Minor units. */
  dailyBudget: number;
  /** Major units. */
  bid: number | null;
  keywords: { text: string; match_type: string }[];
  creative: GoogleCreative;
}

export class GoogleAdsProvider extends Provider implements AdsNetwork {
  readonly identifier = "google_ads";
  readonly name = "Google Ads";
  readonly campaignProvider = "google_ads";

  constructor(private readonly store: IntegrationsService) {
    super();
  }

  private app(): MetaApp {
    return requireApp({ id: env("GOOGLE_ADS_CLIENT_ID", "GOOGLE_CLIENT_ID"), secret: env("GOOGLE_ADS_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET") }, this.name);
  }

  redirectUrl(state: string): string {
    const params = {
      client_id: this.app().id, redirect_uri: callbackUrl(this.identifier), response_type: "code", scope: "https://www.googleapis.com/auth/adwords",
      state, access_type: "offline", prompt: "consent", include_granted_scopes: "true",
    };
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams(params)}`;
  }

  private async token(params: Record<string, string>): Promise<Json> {
    const { id, secret } = this.app();
    const res = await send(TOKEN, { ...params, client_id: id, client_secret: secret });
    if (!res.ok || !res.json.access_token) throw new Error(`Google Ads: ${res.json.error_description ?? `HTTP ${res.status}`}`);
    return res.json;
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const token = await this.token({ grant_type: "authorization_code", code, redirect_uri: callbackUrl(this.identifier) });
    if (!token.refresh_token) {
      throw new Error("Google did not return a refresh token. Disconnect any prior Google Ads authorization for this app in your Google Account permissions, then reconnect.");
    }
    const profile = await getAs(token.access_token, "https://www.googleapis.com/oauth2/v2/userinfo");
    const user = profile.ok ? profile.json : {};
    const accounts = await readAccounts(token.access_token);
    const fallback = accounts[0]?.name ?? this.name;
    return {
      name: user.name ?? fallback, username: user.email ?? fallback, profile_picture: user.picture ?? null,
      provider_identifier: String(user.id ?? accounts[0]?.id ?? this.identifier),
      access_token: token.access_token, refresh_token: token.refresh_token, token_expiration: expiry(token.expires_in ?? HOUR),
      additional_settings: accountSettings(accounts),
    };
  }

  async publish(): Promise<PublishResult> {
    throw notOrganic(this.name);
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.refresh_token) throw new Error("This Google Ads connection has no refresh token. Reconnect Google Ads.");
    const token = await this.token({ grant_type: "refresh_token", refresh_token: connection.refresh_token });
    return this.store.save(connection.id, {
      access_token: token.access_token, refresh_token: token.refresh_token ?? connection.refresh_token, token_expiration: expiry(token.expires_in ?? HOUR),
    });
  }

  async fresh(connection: Connection): Promise<Connection> {
    return connection.token_expiration && connection.token_expiration > new Date() ? connection : this.refreshToken(connection);
  }

  fetchAdAccounts(connection: Connection): Promise<AdAccount[]> {
    return readAccounts(connection.access_token!);
  }

  async campaigns(connection: Connection, accountId: string): Promise<RemoteCampaign[]> {
    const rows = await search(connection.access_token, accountId,
      "SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.campaign_budget, campaign_budget.amount_micros, " +
        "campaign.start_date_time, campaign.end_date_time FROM campaign ORDER BY campaign.id DESC LIMIT 100");
    return rows.filter((r) => r.campaign?.id).map(({ campaign: c, campaignBudget }) => ({
      id: String(c.id),
      name: String(c.name ?? ""),
      status: ({ ENABLED: "ACTIVE", REMOVED: "DELETED" } as Record<string, string>)[c.status] ?? "PAUSED",
      effective_status: null,
      objective: c.advertisingChannelType ?? null,
      buying_type: null,
      daily_budget: campaignBudget?.amountMicros ? Math.round(Number(campaignBudget.amountMicros) / 10_000) : null,
      lifetime_budget: null,
      created_time: null,
      updated_time: null,
    }));
  }

  async create(connection: Connection, input: GoogleCampaign, saved: Progress): Promise<void> {
    const account = new Account(connection.access_token, input.accountId);
    const type = TYPES[input.type];
    const budget = await account.add("campaignBudgets", {
      // Budget names must be unique in the account.
      name: `${input.name} — Budget — ${randomString(8)}`, amountMicros: String(input.dailyBudget * 10_000), deliveryMethod: "STANDARD", explicitlyShared: false,
    });
    const campaign = await account.add("campaigns", { name: input.name, advertisingChannelType: input.type, status: "PAUSED", campaignBudget: budget, [type.bidding]: {} });
    await saved.campaign(lastPart(campaign));

    if (input.type === "PERFORMANCE_MAX") {
      const group = await account.add("assetGroups", { campaign, name: `${input.name} — Asset group`, finalUrls: [input.creative.final_url], status: "PAUSED" });
      await saved.adSet(lastPart(group));
      const image = await account.assetGroupAssets(group, input.creative);
      await saved.ad(lastPart(group), image);
      return;
    }
    const adGroup = await account.add("adGroups", {
      campaign, name: `${input.name} — Ad group`, status: "PAUSED", type: type.adGroup,
      ...(input.bid ? { [type.bid]: String(Math.round(input.bid * 100) * 10_000) } : {}),
    });
    await saved.adSet(lastPart(adGroup));
    if (input.type === "SEARCH") {
      await account.mutate("adGroupCriteria", input.keywords.map((k) => ({ create: { adGroup, keyword: { text: k.text, matchType: k.match_type } } })));
    }
    const { creativeId, ...ad } = await account.ad(input.type, input.creative);
    // The paused campaign and ad group hold it back, so launching needs no third step.
    const created = await account.add("adGroupAds", { adGroup, status: "ENABLED", ad: { finalUrls: [input.creative.final_url], ...ad } });
    await saved.ad(lastPart(created), creativeId);
  }

  async setStatus(connection: Connection, accountId: string, campaignId: string, status: AdStatus, adSetIds: string[]): Promise<void> {
    const account = new Account(connection.access_token, accountId);
    if (adSetIds.length) {
      const [row] = await search(connection.access_token, accountId, `SELECT campaign.advertising_channel_type FROM campaign WHERE campaign.id = ${digits(campaignId)}`);
      const kind = row?.campaign?.advertisingChannelType === "PERFORMANCE_MAX" ? "assetGroups" : "adGroups";
      for (const id of adSetIds) await account.enable(kind, id, "ENABLED");
    }
    await account.enable("campaigns", digits(campaignId), status === "ACTIVE" ? "ENABLED" : "PAUSED");
  }

  async remove(connection: Connection, accountId: string, campaignId: string): Promise<null> {
    const account = new Account(connection.access_token, accountId);
    // Google does not accept REMOVED as a status: a campaign goes away with its own operation.
    await account.mutate("campaigns", [{ remove: `customers/${account.id}/campaigns/${digits(campaignId)}` }]);
    return null;
  }

  async insights(connection: Connection, accountId: string, campaignId: string): Promise<Record<string, number>> {
    const { from, to } = reportRange();
    const [row] = await search(connection.access_token, accountId,
      "SELECT metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.video_views, metrics.ctr, metrics.average_cpv " +
        `FROM campaign WHERE campaign.id = ${digits(campaignId)} AND segments.date BETWEEN '${from}' AND '${to}'`);
    const m = (row?.metrics ?? {}) as Json;
    const out: Record<string, number> = {};
    const add = (name: string, value: unknown, scale = 1, places = 2) => {
      if (value !== undefined && value !== null) out[name] = scale === 1 ? Number(value) : Number((Number(value) / scale).toFixed(places));
    };
    add("impressions", m.impressions);
    add("clicks", m.clicks);
    add("video_views", m.videoViews);
    add("spend", m.costMicros, 1_000_000);
    add("ctr", m.ctr);
    add("cpv", m.averageCpv, 1_000_000, 4);
    return out;
  }
}

/** Writes to one Google Ads customer. */
class Account {
  readonly id: string;

  constructor(private readonly token: string | null, accountId: string) {
    this.id = digits(accountId);
  }

  async mutate(resource: string, operations: object[]): Promise<Json> {
    return request(this.token, `/customers/${this.id}/${resource}:mutate`, { operations });
  }

  async add(resource: string, create: object): Promise<string> {
    const name = (await this.mutate(resource, [{ create }])).results?.[0]?.resourceName;
    if (!name) throw new Error(`Google Ads did not return the created item (${resource}).`);
    return name;
  }

  async enable(resource: string, id: string, status: string): Promise<void> {
    await this.mutate(resource, [{ update: { resourceName: `customers/${this.id}/${resource}/${id}`, status }, updateMask: "status" }]);
  }

  async ad(type: GoogleCampaignType, c: GoogleCreative): Promise<{ creativeId?: string; [kind: string]: unknown }> {
    const copy = { headlines: c.headlines.map(text), descriptions: c.descriptions.map(text) };
    if (type === "SEARCH") return { responsiveSearchAd: copy };
    if (type === "DISPLAY") {
      const image = await this.image(c.marketing_image_url!);
      const logo = await this.image(c.logo_image_url!);
      return {
        creativeId: image,
        responsiveDisplayAd: { ...copy, longHeadline: text(c.long_headline!), businessName: c.business_name, marketingImages: [{ asset: image }], logoImages: [{ asset: logo }] },
      };
    }
    const video = await this.add("assets", { type: "YOUTUBE_VIDEO", youtubeVideoAsset: { youtubeVideoId: c.video_id } });
    const action = c.call_to_action && (await this.add("assets", { type: "CALL_TO_ACTION", callToActionAsset: { callToAction: c.call_to_action } }));
    return { creativeId: video, videoResponsiveAd: { ...copy, videos: [{ asset: video }], ...(action ? { callToActions: [{ asset: action }] } : {}) } };
  }

  async assetGroupAssets(assetGroup: string, c: GoogleCreative): Promise<string> {
    const parts: [string, string][] = [
      ...c.headlines.map((v): [string, string] => ["HEADLINE", v]),
      ...c.descriptions.map((v): [string, string] => ["DESCRIPTION", v]),
      ["LONG_HEADLINE", c.long_headline!],
      ["BUSINESS_NAME", c.business_name!],
    ];
    const operations: object[] = [];
    const link = (fieldType: string, asset: string) => operations.push({ create: { assetGroup, asset, fieldType } });
    for (const [field, value] of parts) link(field, await this.add("assets", { type: "TEXT", textAsset: { text: value } }));
    const image = await this.image(c.marketing_image_url!);
    link("MARKETING_IMAGE", image);
    link("LOGO", await this.image(c.logo_image_url!));
    await this.mutate("assetGroupAssets", operations);
    return image;
  }

  private async image(url: string): Promise<string> {
    const data = (await fileContents(url)).toString("base64");
    return this.add("assets", { type: "IMAGE", imageAsset: { data } });
  }
}

async function readAccounts(token: string): Promise<AdAccount[]> {
  const { resourceNames = [] } = await request(token, "/customers:listAccessibleCustomers");
  const found = await Promise.all((resourceNames as string[]).map(async (name): Promise<AdAccount | null> => {
    const id = lastPart(name);
    // Accounts that are closed or not set up refuse the query; the others still count.
    const [row] = await search(token, id, "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.status FROM customer LIMIT 1").catch(() => []);
    const c = row?.customer;
    return c ? { id, account_id: id, name: String(c.descriptiveName ?? id), currency: c.currencyCode ?? null, account_status: c.status === "ENABLED" ? 1 : 2, timezone: c.timeZone ?? null, country: null } : null;
  }));
  return found.filter((a): a is AdAccount => a !== null);
}

async function search(token: string | null, accountId: string, query: string): Promise<Json[]> {
  return ((await request(token, `/customers/${digits(accountId)}/googleAds:search`, { query })).results ?? []) as Json[];
}

async function request(token: string | null, path: string, body?: object): Promise<Json> {
  const version = env("GOOGLE_ADS_API_VERSION") || "v24";
  const manager = env("GOOGLE_ADS_LOGIN_CUSTOMER_ID").replace(/\D/g, "");
  const res = await call(`https://googleads.googleapis.com/${version.startsWith("v") ? version : `v${version}`}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      ...bearer(token), "Content-Type": "application/json", "developer-token": env("GOOGLE_ADS_DEVELOPER_TOKEN"), ...(manager ? { "login-customer-id": manager } : {}),
    },
    body: body && JSON.stringify(body),
  });
  if (res.ok) return res.json;
  const message = res.json.error?.message ?? "Unknown error.";
  const detail = res.json.error?.details?.[0]?.errors?.[0]?.message;
  throw new Error(`Google Ads API error: ${message}${detail && detail !== message ? ` — ${detail}` : ""}`);
}

function digits(id: string): string {
  const value = id.replace(/-/g, "");
  if (!/^\d+$/.test(value)) throw new Error("That is not a Google Ads id.");
  return value;
}

const text = (value: string) => ({ text: value });
const lastPart = (resourceName: string): string => resourceName.split("/").pop()!;
