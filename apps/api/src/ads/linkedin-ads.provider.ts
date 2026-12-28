import { call, env, GraphResponse, Json, MetaApp, requireApp } from "../integrations/meta/graph";
import { LinkedInBase } from "../integrations/linkedin.provider";
import type { Authorization, Connection, PublishResult } from "../integrations/provider";
import { accountSettings, AdAccount, AdsNetwork, AdStatus, notOrganic, Progress, RemoteCampaign, reportRange, sentence, timestamp, toMinor } from "./ads-network";

const REST = "https://api.linkedin.com/rest";
/** Objective: what LinkedIn optimizes for and how it charges. */
const OBJECTIVES: Record<string, [optimization: string, cost: string]> = {
  BRAND_AWARENESS: ["MAX_IMPRESSION", "CPM"],
  WEBSITE_VISIT: ["MAX_CLICK", "CPC"],
  ENGAGEMENT: ["MAX_CLICK", "CPC"],
  VIDEO_VIEW: ["MAX_VIDEO_VIEW", "CPV"],
  LEAD_GENERATION: ["MAX_LEAD", "CPM"],
  WEBSITE_CONVERSION: ["MAX_CONVERSION", "CPM"],
  JOB_APPLICANT: ["MAX_CLICK", "CPC"],
};

export interface LinkedInCampaign {
  accountId: string;
  name: string;
  objective: string;
  /** Minor units. */
  dailyBudget: number;
  currency: string;
  locations: string[];
}

export class LinkedInAdsProvider extends LinkedInBase implements AdsNetwork {
  readonly identifier = "linkedin_ads";
  readonly name = "LinkedIn Ads";
  readonly campaignProvider = "linkedin";
  protected readonly scopes = "r_ads rw_ads r_ads_reporting";

  protected app(): MetaApp {
    return requireApp({ id: env("LINKEDIN_ADS_CLIENT_ID", "LINKEDIN_CLIENT_ID"), secret: env("LINKEDIN_ADS_CLIENT_SECRET", "LINKEDIN_CLIENT_SECRET") }, this.name);
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const tokens = await this.exchange(code);
    const accounts = await readAccounts(tokens.access_token);
    const name = accounts[0]?.name ?? this.name;
    return { ...tokens, name, username: name, profile_picture: null, provider_identifier: accounts[0]?.id ?? this.identifier, additional_settings: accountSettings(accounts) };
  }

  async publish(): Promise<PublishResult> {
    throw notOrganic(this.name);
  }

  async fresh(connection: Connection): Promise<Connection> {
    const expires = connection.token_expiration;
    return expires && expires <= new Date() ? this.refreshToken(connection) : connection;
  }

  fetchAdAccounts(connection: Connection): Promise<AdAccount[]> {
    return readAccounts(connection.access_token);
  }

  async campaigns(connection: Connection, accountId: string): Promise<RemoteCampaign[]> {
    const { json } = await rest(connection.access_token, `/adAccounts/${accountId}/adCampaigns?q=search&pageSize=100`);
    return ((json.elements ?? []) as Json[])
      .filter((c) => c.id && !["ARCHIVED", "CANCELED"].includes(c.status))
      .map((c) => ({
        id: String(c.id),
        name: String(c.name ?? ""),
        status: c.status === "ACTIVE" ? "ACTIVE" : "PAUSED",
        effective_status: whyNotServing(c),
        objective: c.objectiveType ?? null,
        buying_type: null,
        daily_budget: c.dailyBudget?.amount ? toMinor(Number(c.dailyBudget.amount)) : null,
        lifetime_budget: c.totalBudget?.amount ? toMinor(Number(c.totalBudget.amount)) : null,
        created_time: timestamp(c.changeAuditStamps?.created?.time),
        updated_time: timestamp(c.changeAuditStamps?.lastModified?.time),
      }));
  }

  /** The ad itself is attached afterwards in LinkedIn Campaign Manager. */
  async create(connection: Connection, input: LinkedInCampaign, saved: Progress): Promise<void> {
    const token = connection.access_token;
    const account = `urn:li:sponsoredAccount:${input.accountId}`;
    const group = idOf(await rest(token, `/adAccounts/${input.accountId}/adCampaignGroups`, {
      account, name: input.name, status: "ACTIVE", runSchedule: { start: Date.now() },
    }), "campaign group id");
    const [optimizationTargetType, costType] = OBJECTIVES[input.objective];
    const campaign = idOf(await rest(token, `/adAccounts/${input.accountId}/adCampaigns`, {
      account,
      campaignGroup: `urn:li:sponsoredCampaignGroup:${group}`,
      name: input.name,
      type: "SPONSORED_UPDATES",
      objectiveType: input.objective,
      optimizationTargetType,
      costType,
      dailyBudget: { amount: (input.dailyBudget / 100).toFixed(2), currencyCode: input.currency },
      locale: { country: "US", language: "en" },
      runSchedule: { start: Date.now() + 30 * 60_000 },
      targetingCriteria: { include: { and: [{ or: { "urn:li:adTargetingFacet:locations": input.locations } }] } },
      status: "PAUSED",
    }), "campaign id");
    await saved.campaign(campaign);
  }

  async setStatus(connection: Connection, accountId: string, campaignId: string, status: AdStatus): Promise<void> {
    await this.patchStatus(connection, accountId, campaignId, status);
  }

  async remove(connection: Connection, accountId: string, campaignId: string): Promise<null> {
    await this.patchStatus(connection, accountId, campaignId, "ARCHIVED");
    return null;
  }

  async insights(connection: Connection, _accountId: string, campaignId: string): Promise<Record<string, number>> {
    const { from, to } = reportRange();
    const date = (d: string) => { const [year, month, day] = d.split("-").map(Number); return `(year:${year},month:${month},day:${day})`; };
    // LinkedIn reads its own list syntax here, so the address is written by hand.
    const query =
      `q=analytics&pivot=CAMPAIGN&timeGranularity=ALL&dateRange=(start:${date(from)},end:${date(to)})` +
      `&campaigns=List(urn%3Ali%3AsponsoredCampaign%3A${encodeURIComponent(campaignId)})` +
      "&fields=impressions,clicks,costInLocalCurrency,externalWebsiteConversions,oneClickLeads";
    const row = (await rest(connection.access_token, `/adAnalytics?${query}`)).json.elements?.[0] as Json | undefined;
    if (!row) return {};
    const { impressions, clicks } = row;
    return present({
      impressions, clicks, spend: row.costInLocalCurrency,
      ctr: impressions && clicks !== undefined ? Math.round((clicks / impressions) * 100_000) / 1000 : undefined,
      conversions: row.externalWebsiteConversions, leads: row.oneClickLeads,
    });
  }

  /** LinkedIn targets its own location ids; names it does not know are skipped. */
  async locationsFor(connection: Connection, names: string[]): Promise<string[]> {
    const found = await Promise.all(names.slice(0, 10).map(async (name) => {
      const path = `/adTargetingEntities?q=TYPEAHEAD&facet=urn%3Ali%3AadTargetingFacet%3Alocations&query=${encodeURIComponent(name)}`;
      const { json } = await rest(connection.access_token, path).catch(() => ({ json: {} as Json }));
      return json.elements?.[0]?.urn as string | undefined;
    }));
    return [...new Set(found.filter((urn): urn is string => Boolean(urn)))];
  }

  private async patchStatus(connection: Connection, accountId: string, campaignId: string, status: string): Promise<void> {
    await rest(connection.access_token, `/adAccounts/${accountId}/adCampaigns/${campaignId}`, { patch: { $set: { status } } }, { "X-RestLi-Method": "PARTIAL_UPDATE" });
  }
}

async function readAccounts(token: string | null): Promise<AdAccount[]> {
  const { json } = await rest(token, "/adAccounts?q=search&pageSize=100");
  return ((json.elements ?? []) as Json[]).filter((a) => a.id).map((a) => ({
    id: String(a.id), account_id: String(a.id), name: String(a.name ?? a.id), currency: a.currency ?? null, account_status: a.status === "ACTIVE" ? 1 : 2,
  }));
}

async function rest(token: string | null, path: string, body?: object, extra: Record<string, string> = {}): Promise<GraphResponse> {
  if (!token) throw new Error("The LinkedIn Ads connection has no access token. Reconnect LinkedIn Ads.");
  const res = await call(`${REST}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`, "LinkedIn-Version": env("LINKEDIN_ADS_API_VERSION") || "202606", "X-Restli-Protocol-Version": "2.0.0",
      ...(body ? { "Content-Type": "application/json" } : {}), ...extra,
    },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`LinkedIn Ads API error (${res.status}): ${res.json.message ?? "Unknown error."}`);
  return res;
}

/** LinkedIn answers a creation with the new id in a header. */
function idOf(res: GraphResponse, what: string): string {
  const id = res.headers.get("x-restli-id");
  if (!id) throw new Error(`LinkedIn did not return a ${what}.`);
  return id;
}

function whyNotServing(campaign: Json): string | null {
  if (campaign.status === "DRAFT") return "Draft — needs an ad in Campaign Manager";
  if (campaign.status === "COMPLETED") return "Finished";
  const hold = ((campaign.servingStatuses ?? []) as string[]).find((s) => !["RUNNABLE", "STOPPED"].includes(s));
  return hold ? sentence(hold) : null;
}

const present = (values: Record<string, unknown>): Record<string, number> =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== null)) as Record<string, number>;
