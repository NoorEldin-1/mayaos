import type { IntegrationsService } from "../integrations/integrations.service";
import { callbackUrl, dialogUrl, env, exchangeCode, extendToken, facebookGraph, get, getAll, GraphResponse, Json, MetaApp, must, post, requireApp } from "../integrations/meta/graph";
import { Authorization, Connection, Provider, PublishResult } from "../integrations/provider";
import { accountSettings, AdAccount, notOrganic, pickAccount, Progress, RemoteCampaign, settingsOf } from "./ads-network";

const SCOPES = "ads_management,ads_read,business_management";
const NO_CAP = "LOWEST_COST_WITHOUT_CAP";
const PREDICTION = "status,external_minimum_reach,external_minimum_budget";
const TRIES = 8;

export interface Reservation {
  /** Minor units. */
  budget: number;
  frequencyCap: number;
  start: Date;
  stop: Date;
  pageId: string;
  placements: string[];
}
export interface MetaCampaign {
  accountId: string;
  name: string;
  objective: string;
  /** Minor units; an auction campaign has exactly one of the two. */
  campaignBudget: number | null;
  adSetBudget: number | null;
  goal: string;
  billing: string;
  targeting: Json;
  placements: string[] | null;
  start: Date | null;
  end: Date | null;
  creative: Record<string, string | null | undefined>;
  /** Fixed reach bought in advance, instead of the auction. */
  reservation: Reservation | null;
}

/** Meta said no. `reason` is the line a person can read; `missing` means the thing is no longer there. */
export class MetaRefusal extends Error {
  constructor(message: string, readonly reason: string, readonly missing: boolean) {
    super(message);
  }
}

export type AdPart = "campaigns" | "adsets" | "adcreatives" | "ads";

/** The connection made for ads. Facebook, Instagram and Threads logins use the same calls with their own token. */
export class MetaAdsProvider extends Provider {
  readonly identifier = "meta_ads";
  readonly name = "Meta Ads";

  constructor(private readonly store: IntegrationsService) {
    super();
  }

  private app(): MetaApp {
    return requireApp({ id: env("META_ADS_APP_ID", "FACEBOOK_APP_ID"), secret: env("META_ADS_APP_SECRET", "FACEBOOK_APP_SECRET") }, this.name);
  }

  redirectUrl(state: string): string {
    return dialogUrl(this.app(), callbackUrl(this.identifier), state, SCOPES, env("META_ADS_CONFIG_ID"));
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const app = this.app();
    const { token, expires } = await extendToken(app, (await exchangeCode(app, callbackUrl(this.identifier), code)).token);
    const user = must(await get(`${facebookGraph()}/me`, { fields: "id,name,picture", access_token: token }), this.name);
    const name = user.name ?? this.name;
    return {
      name, username: name, profile_picture: user.picture?.data?.url ?? null, provider_identifier: String(user.id),
      access_token: token, token_expiration: expires, additional_settings: accountSettings(await this.adAccounts(token)),
    };
  }

  async publish(): Promise<PublishResult> {
    throw notOrganic(this.name);
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    const { token, expires } = await extendToken(this.app(), connection.access_token!);
    const accounts = await this.adAccounts(token);
    const selected_ad_account_id = pickAccount(accounts, settingsOf(connection).selected_ad_account_id);
    return this.store.save(connection.id, { access_token: token, token_expiration: expires, additional_settings: { ...accountSettings(accounts), selected_ad_account_id } });
  }

  /** Empty for a login without the ads permission. */
  async adAccounts(token: string): Promise<AdAccount[]> {
    const rows = await getAll(`${facebookGraph()}/me/adaccounts`, { fields: "name,account_id,account_status,currency", access_token: token, limit: 200 });
    return rows.filter((a) => a.id).map((a) => ({
      id: String(a.id), account_id: String(a.account_id ?? ""), name: String(a.name ?? ""), currency: a.currency ?? null, account_status: Number(a.account_status ?? 0),
    }));
  }

  async campaigns(token: string, accountId: string): Promise<RemoteCampaign[]> {
    const fields = "id,name,status,effective_status,objective,buying_type,daily_budget,lifetime_budget,created_time,updated_time";
    const { data = [] } = await read(token, `${account(accountId)}/campaigns`, { fields, limit: 100 });
    const budget = (value: unknown) => (value === undefined || value === null ? null : Number(value));
    return (data as Json[]).filter((c) => c.id).map((c) => ({
      id: String(c.id), name: String(c.name ?? ""), status: String(c.status ?? ""), effective_status: c.effective_status ?? null, objective: c.objective ?? null,
      buying_type: c.buying_type ?? null, daily_budget: budget(c.daily_budget), lifetime_budget: budget(c.lifetime_budget),
      created_time: c.created_time ?? null, updated_time: c.updated_time ?? null,
    }));
  }

  /** Campaigns, ad sets and ads all change status the same way. */
  async setStatus(token: string, remoteId: string, status: string): Promise<void> {
    await write(token, remoteId, { status });
  }

  async insights(token: string, campaignId: string): Promise<Json> {
    return (await read(token, `${campaignId}/insights`, { fields: "impressions,reach,clicks,spend,cpc,ctr,cpm" })).data?.[0] ?? {};
  }

  /** The same numbers from the first day until now, with what people did after the click. */
  async results(token: string, id: string): Promise<Json> {
    return (await read(token, `${id}/insights`, { fields: "spend,clicks,impressions,reach,ctr,actions", date_preset: "maximum" })).data?.[0] ?? {};
  }

  /** What Meta knows about the ad account: where it is, its money, its clock and whether it may show ads. */
  async accountFacts(token: string, accountId: string): Promise<{ country: string | null; currency: string | null; timezone: string | null; status: number | null }> {
    const a = await read(token, account(accountId), { fields: "business_country_code,currency,timezone_name,account_status" });
    return { country: a.business_country_code || null, currency: a.currency || null, timezone: a.timezone_name || null, status: a.account_status === undefined ? null : Number(a.account_status) };
  }

  /** Every ad of the account with its campaign, its ad set and what it shows. */
  async adsOf(token: string, accountId: string): Promise<Json[]> {
    const creative = "creative{id,title,body,thumbnail_url,image_url,object_story_spec{link_data{picture},video_data{image_url}},asset_feed_spec{images{url}}}";
    return (await read(token, `${account(accountId)}/ads`, { fields: `id,name,status,campaign_id,adset{id,name,status,daily_budget},${creative}`, limit: 100 })).data ?? [];
  }

  /** One part of a campaign. Who asks keeps the id at once, so that another try goes on from there. */
  build(token: string, accountId: string, part: AdPart, fields: Record<string, unknown>): Promise<string> {
    return create(token, `${account(accountId)}/${part}`, fields);
  }

  async change(token: string, id: string, fields: Record<string, unknown>): Promise<void> {
    await write(token, id, fields);
  }

  async pages(token: string): Promise<{ id: string; name: string }[]> {
    const { json } = await get(`${facebookGraph()}/me/accounts`, { fields: "id,name", limit: 100, access_token: token });
    return ((json.data ?? []) as Json[]).filter((p) => p.id).map((p) => ({ id: String(p.id), name: String(p.name ?? "") }));
  }

  /** Instagram accounts that may appear as the author of ads. */
  async instagramAccounts(token: string, accountId: string): Promise<{ id: string; username: string }[]> {
    const { json } = await get(`${facebookGraph()}/${account(accountId)}/instagram_accounts`, { fields: "id,username", access_token: token });
    return ((json.data ?? []) as Json[]).filter((a) => a.id).map((a) => ({ id: String(a.id), username: String(a.username ?? "") }));
  }

  async searchPlaces(token: string, q: string) {
    const location_types = JSON.stringify(["country", "country_group", "region", "city", "geo_market"]);
    const { data = [] } = await read(token, "search", { type: "adgeolocation", q, location_types, limit: 15 });
    return (data as Json[]).filter((d) => d.key && d.type && d.name).map((d) => {
      const around = [d.region, d.country_name].filter((part) => part && part !== d.name);
      return { key: String(d.key), type: String(d.type), name: String(d.name), label: [d.name, around.join(", ")].filter(Boolean).join(" · "), country_code: d.country_code ?? null };
    });
  }

  async create(token: string, input: MetaCampaign, saved: Progress): Promise<void> {
    const at = account(input.accountId);
    const reserved = input.reservation;
    const instagram = input.creative.object_story_id ? null : (input.creative.instagram_user_id ?? (await this.instagramAccounts(token, input.accountId))[0]?.id);
    // The reservation comes first: when Meta refuses it, nothing is left behind.
    const prediction = reserved && (await this.reserve(token, input, reserved));
    if (prediction) await saved.reservation(prediction);

    const campaign = await create(token, `${at}/campaigns`, {
      name: input.name, objective: input.objective, buying_type: reserved ? "RESERVED" : "AUCTION", status: "PAUSED", special_ad_categories: [],
      ...(reserved ? {} : input.campaignBudget ? { daily_budget: input.campaignBudget, bid_strategy: NO_CAP } : { is_adset_budget_sharing_enabled: false }),
    });
    await saved.campaign(campaign);

    const adSet = await create(token, `${at}/adsets`, {
      name: `${input.name} — Ad set`, campaign_id: campaign, status: "PAUSED",
      ...(prediction
        ? { rf_prediction_id: prediction }
        : {
            billing_event: input.billing, optimization_goal: input.goal,
            targeting: { ...input.targeting, ...(input.placements?.length ? { publisher_platforms: input.placements } : {}), targeting_automation: { advantage_audience: 0 } },
            ...(input.adSetBudget ? { daily_budget: input.adSetBudget, bid_strategy: NO_CAP } : {}),
            ...(input.start ? { start_time: input.start.toISOString() } : {}),
            ...(input.end ? { end_time: input.end.toISOString() } : {}),
          }),
    });
    await saved.adSet(adSet);

    const { object_story_id, page_id, link, message, headline, image_url } = input.creative;
    const creative = await create(token, `${at}/adcreatives`, {
      name: `${input.name} — Ad creative`,
      ...(object_story_id
        ? { object_story_id }
        : { object_story_spec: { page_id, link_data: { link, message: message ?? undefined, name: headline ?? undefined, picture: image_url ?? undefined }, instagram_user_id: instagram ?? undefined } }),
    });
    const ad = await create(token, `${at}/ads`, { name: `${input.name} — Ad`, adset_id: adSet, creative: { creative_id: creative }, status: reserved ? "ACTIVE" : "PAUSED" });
    await saved.ad(ad, creative);
    if (reserved) for (const id of [adSet, campaign]) await this.setStatus(token, id, "ACTIVE");
  }

  private async reserve(token: string, input: MetaCampaign, r: Reservation): Promise<string> {
    const beyondFacebook = r.placements.some((p) => ["instagram", "threads"].includes(p));
    const instagram = beyondFacebook ? (input.creative.instagram_user_id ?? (await this.instagramAccounts(token, input.accountId))[0]?.id) : null;
    const path = `${account(input.accountId)}/reachfrequencypredictions`;
    const prediction = await create(token, path, {
      objective: input.objective, optimization_goal: input.goal, start_time: seconds(r.start), stop_time: seconds(r.stop), frequency_cap: r.frequencyCap,
      target_spec: {
        ...input.targeting, publisher_platforms: r.placements, device_platforms: ["mobile", "desktop"],
        ...(r.placements.includes("facebook") ? { facebook_positions: ["feed"] } : {}),
        ...(beyondFacebook ? { instagram_positions: ["stream"] } : {}),
      },
      prediction_mode: 1, budget: r.budget, destination_ids: [r.pageId, ...(instagram ? [instagram] : [])],
    });
    await this.untilReservable(token, prediction);
    return create(token, path, { action: "reserve", rf_prediction_id: prediction });
  }

  /** Meta calculates the prediction in the background: 1 is ready, 2 still working, the rest refused. */
  private async untilReservable(token: string, prediction: string): Promise<void> {
    for (let i = 0; i < TRIES; i++) {
      const p = await read(token, prediction, { fields: PREDICTION });
      const status = Number(p.status ?? 2);
      if (status === 1) return;
      if (status !== 2) throw new Error(refusal(Number(p.external_minimum_budget ?? 0), Number(p.external_minimum_reach ?? 0)));
      if (i < TRIES - 1) await new Promise((done) => setTimeout(done, 1500));
    }
    throw new Error("Meta is still calculating this Reach & Frequency reservation. Please try creating the campaign again in a few moments.");
  }
}

function refusal(minBudget: number, minReach: number): string {
  const start = "Meta refused this Reach & Frequency reservation.";
  const budget = `$${Math.ceil(minBudget / 100).toLocaleString("en-US")}`;
  if (minBudget && minReach) {
    return `${start} For this audience and schedule, Meta needs a minimum budget of about ${budget} to guarantee its minimum reach of ${minReach.toLocaleString("en-US")} people. Raise the budget above that — or widen the audience / lengthen the schedule — then try again.`;
  }
  if (minBudget) return `${start} Meta needs a minimum budget of about ${budget} for this reservation. Raise the budget and try again.`;
  return `${start} Meta could not evaluate this reservation right now — this can happen if the audience is too small or the start date is too soon, or if the prediction service is temporarily busy. Try again in a few minutes, and if it persists widen the audience or push the start date later.`;
}

const account = (id: string): string => (id.startsWith("act_") ? id : `act_${id}`);
const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);

function checked({ ok, status, json }: GraphResponse): Json {
  if (ok) return json;
  const { error = {} } = json;
  const said = String(error.error_user_msg || error.message || "Unknown Meta API error").trim();
  const title = String(error.error_user_title ?? "").trim();
  const missing = Number(error.code) === 803 || /does not exist|cannot be loaded due to missing permission|unsupported post request/i.test(`${error.message ?? ""} ${said}`);
  throw new MetaRefusal(`Meta Ads API error (${error.code ?? status}): ${said}`, title && !said.toLowerCase().includes(title.toLowerCase()) ? `${title}: ${said}` : said, missing);
}

async function read(token: string, path: string, params: Record<string, string | number>): Promise<Json> {
  return checked(await get(`${facebookGraph()}/${path}`, { ...params, access_token: token }));
}

/** Graph takes nested values as JSON inside the form. */
async function write(token: string, path: string, params: Record<string, unknown>): Promise<Json> {
  const fields = Object.entries(params).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)]);
  return checked(await post(`${facebookGraph()}/${path}`, { ...Object.fromEntries(fields), access_token: token }));
}

async function create(token: string, path: string, params: Record<string, unknown>): Promise<string> {
  const { id } = await write(token, path, params);
  if (!id) throw new Error(`Meta did not return an id (${path.split("/").pop()}).`);
  return String(id);
}
