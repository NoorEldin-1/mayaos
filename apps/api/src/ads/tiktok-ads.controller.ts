import { Body, Controller, Get, Post, Query } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { z } from "zod";
import { Org } from "../auth/context";
import { ApiError, parse } from "../common/http";
import { Cache } from "../common/redis";
import { Registry } from "../integrations/registry";
import { tiktokBrief } from "./ad-drafts";
import { AdsManagerController } from "./ads-manager.controller";
import { AdsManagerService, remote } from "./ads-manager.service";
import { countryCodes, endsAfterStart, moment, places, toMinor, withValues } from "./ads-network";
import type { TikTokAdsProvider } from "./tiktok-ads.provider";

/** Objective: goals it accepts (the first is the default) and how TikTok charges. */
const GOALS: Record<string, [goals: string[], billing: string]> = {
  REACH: [["REACH"], "CPM"],
  TRAFFIC: [["CLICK", "LANDING_PAGE_VIEW"], "CPC"],
  VIDEO_VIEWS: [["VIDEO_VIEW", "ENGAGED_VIEW"], "CPV"],
  ENGAGEMENT: [["ENGAGEMENT", "FOLLOWERS", "PROFILE_VISITS"], "CPC"],
  LEAD_GENERATION: [["LEAD_GENERATION", "CONVERT"], "OCPM"],
  WEB_CONVERSIONS: [["CONVERT", "VALUE"], "OCPM"],
  APP_PROMOTION: [["INSTALL", "IN_APP_EVENT"], "OCPM"],
};
const form = z
  .object({
    name: z.string().max(160),
    objective: tiktokBrief.schema.shape.objective,
    budget_strategy: z.enum(["campaign", "adset"]).nullish(),
    ad_account_id: z.string().max(64).nullish(),
    // TikTok accepts about 20 a day at least.
    daily_budget: z.coerce.number().min(20),
    optimization_goal: z.string().max(50).nullish(),
    billing_event: z.string().max(50).nullish(),
    locations: places,
    countries: countryCodes,
    age_groups: z.array(z.enum(["AGE_13_17", "AGE_18_24", "AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_100"])).nullish(),
    gender: tiktokBrief.schema.shape.gender.nullish(),
    languages: z.array(z.string().max(10)).nullish(),
    start_time: moment,
    end_time: moment,
    identity_id: z.string().nullish(),
    identity_type: z.string().max(40).nullish(),
    video_id: z.string().nullish(),
    image_ids: z.array(z.string()).nullish(),
    ad_text: z.string().max(100),
    call_to_action: z.string().max(40).nullish(),
    landing_page_url: z.url(),
    display_name: z.string().max(40).nullish(),
  })
  .refine(...endsAfterStart);

@Controller("api/tiktok-ads-manager")
export class TikTokAdsController extends AdsManagerController<TikTokAdsProvider> {
  protected readonly identifier = "tiktok_ads";
  protected readonly brief = tiktokBrief;

  constructor(ads: AdsManagerService, registry: Registry, cache: Cache) {
    super(ads, registry, cache);
  }

  /** Optional in the form, so a failure only leaves the list empty. */
  @Get("identities")
  async identities(@Query() query: unknown, @Org() org: organizations) {
    const requested = parse(z.object({ ad_account_id: z.string().max(64).nullish() }), query).ad_account_id;
    const { connection, accountId } = await this.ads.open(this.network, org.id, requested);
    return this.network.identities(connection, accountId).catch(() => []);
  }

  @Post("campaigns")
  async create(@Body() body: unknown, @Org() org: organizations) {
    const data = parse(form, body);
    const { card, connection, accountId } = await this.ads.openForCreate(this.network, org.id, data.ad_account_id);
    let location_ids = (data.locations ?? []).map((l) => l.key);
    if (!location_ids.length && data.countries?.length) {
      location_ids = await remote(() => this.network.countryLocationIds(connection, accountId, data.countries!));
      if (!location_ids.length) throw new ApiError(422, "None of the requested countries are available for targeting on this TikTok ad account.");
    }
    const [goals, defaultBilling] = GOALS[data.objective];
    const goal = goals.find((g) => g === data.optimization_goal) ?? goals[0];
    const billing = ["CPC", "CPM", "OCPM", "CPV"].find((b) => b === data.billing_event) ?? defaultBilling;
    const budget = toMinor(data.daily_budget);
    const campaignBudget = data.budget_strategy === "adset" ? null : budget;
    const adSetBudget = campaignBudget === null ? budget : null;
    const targeting = withValues({ location_ids, age_groups: data.age_groups, gender: data.gender, languages: data.languages });
    const creative = withValues({
      identity_id: data.identity_id, identity_type: data.identity_type, ad_format: data.video_id ? "SINGLE_VIDEO" : "SINGLE_IMAGE", video_id: data.video_id, image_ids: data.image_ids,
      ad_text: data.ad_text, call_to_action: data.call_to_action ?? "LEARN_MORE", landing_page_url: data.landing_page_url, display_name: data.display_name,
    });
    const { start_time: start = null, end_time: end = null } = data;
    return this.ads.record(
      {
        organization_id: org.id, integration_id: card.id, ad_account_id: accountId, provider: this.network.campaignProvider,
        name: data.name, objective: data.objective, daily_budget: campaignBudget, bid_strategy: campaignBudget ? "BID_TYPE_NO_BID" : null, special_ad_categories: [],
        ad_sets: {
          create: {
            organization_id: org.id, name: `${data.name} — Ad group`, daily_budget: adSetBudget, billing_event: billing, optimization_goal: goal, bid_strategy: "BID_TYPE_NO_BID",
            targeting: { ...targeting, promotion_type: "WEBSITE" }, start_time: start, end_time: end,
            ads: { create: { organization_id: org.id, name: `${data.name} — Ad`, creative } },
          },
        },
      },
      (saved) => this.network.create(connection, { accountId, name: data.name, objective: data.objective, campaignBudget, adSetBudget, goal, billing, targeting, start, end, creative }, saved),
    );
  }
}
