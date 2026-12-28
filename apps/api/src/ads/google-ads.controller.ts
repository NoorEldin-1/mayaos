import { Body, Controller, Post } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { z } from "zod";
import { Org } from "../auth/context";
import { parse } from "../common/http";
import { Cache } from "../common/redis";
import { Registry } from "../integrations/registry";
import { googleBrief } from "./ad-drafts";
import { AdsManagerController } from "./ads-manager.controller";
import { AdsManagerService } from "./ads-manager.service";
import { countryCodes, endsAfterStart, moment, places, toMinor, withValues } from "./ads-network";
import type { GoogleAdsProvider } from "./google-ads.provider";

const lines = (min: number, max: number, length: number) => z.array(z.string().max(length)).min(min).max(max);
const bid = z.coerce.number().min(0).nullish();
const base = {
  name: z.string().max(160),
  ad_account_id: z.string().max(64).nullish(),
  daily_budget: z.coerce.number().min(1),
  final_url: z.url(),
  locations: places,
  countries: countryCodes,
  languages: z.array(z.string().max(10)).nullish(),
  start_time: moment,
  end_time: moment,
};
const images = { long_headline: z.string().max(90), business_name: z.string().max(25), marketing_image_url: z.url(), logo_image_url: z.url() };
/** Google's own limits for each kind of campaign. */
const form = z
  .discriminatedUnion("campaign_type", [
    z.object({
      ...base, campaign_type: z.literal("VIDEO"), video_id: z.string().length(11), headlines: lines(1, 5, 30), descriptions: lines(1, 5, 90),
      call_to_action: z.string().max(40).nullish(), cpv_bid: bid,
    }),
    z.object({
      ...base, campaign_type: z.literal("SEARCH"), keywords: z.array(z.object({ text: z.string().max(80), match_type: z.enum(["BROAD", "PHRASE", "EXACT"]) })).min(1).max(20),
      headlines: lines(3, 15, 30), descriptions: lines(2, 4, 90), cpc_bid: bid,
    }),
    z.object({ ...base, ...images, campaign_type: z.literal("DISPLAY"), headlines: lines(1, 5, 30), descriptions: lines(1, 5, 90), cpc_bid: bid }),
    z.object({ ...base, ...images, campaign_type: z.literal("PERFORMANCE_MAX"), headlines: lines(3, 5, 30), descriptions: lines(2, 5, 90) }),
  ])
  .refine(...endsAfterStart);

const RECORD = {
  VIDEO: { billing_event: "CPV", optimization_goal: "VIDEO_VIEW", bid_strategy: "TARGET_CPV" },
  SEARCH: { billing_event: "CLICKS", optimization_goal: "CLICKS", bid_strategy: "MANUAL_CPC" },
  DISPLAY: { billing_event: "CLICKS", optimization_goal: "CLICKS", bid_strategy: "MANUAL_CPC" },
  PERFORMANCE_MAX: { billing_event: "CLICKS", optimization_goal: "CONVERSIONS", bid_strategy: "MAXIMIZE_CONVERSION_VALUE" },
};

@Controller("api/google-ads-manager")
export class GoogleAdsController extends AdsManagerController<GoogleAdsProvider> {
  protected readonly identifier = "google_ads";
  protected readonly brief = googleBrief;

  constructor(ads: AdsManagerService, registry: Registry, cache: Cache) {
    super(ads, registry, cache);
  }

  @Post("campaigns")
  async create(@Body() body: unknown, @Org() org: organizations) {
    const data = parse(form, body);
    const type = data.campaign_type;
    const { card, connection, accountId } = await this.ads.openForCreate(this.network, org.id, data.ad_account_id);
    const amount = "cpv_bid" in data ? data.cpv_bid : "cpc_bid" in data ? data.cpc_bid : null;
    const keywords = type === "SEARCH" ? data.keywords : [];
    const creative = {
      final_url: data.final_url, headlines: data.headlines, descriptions: data.descriptions,
      ...(type === "VIDEO" ? { video_id: data.video_id, call_to_action: data.call_to_action ?? "LEARN_MORE" } : {}),
      ...(type === "DISPLAY" || type === "PERFORMANCE_MAX"
        ? { long_headline: data.long_headline, business_name: data.business_name, marketing_image_url: data.marketing_image_url, logo_image_url: data.logo_image_url }
        : {}),
    };
    // Places, languages and dates are kept with the campaign but not sent to Google, as on the old site.
    const targeting = withValues({ locations: data.locations, countries: data.countries, languages: data.languages, bid: amount, keywords });
    const dailyBudget = toMinor(data.daily_budget);
    return this.ads.record(
      {
        organization_id: org.id, integration_id: card.id, ad_account_id: accountId, provider: this.network.campaignProvider,
        name: data.name, objective: type, daily_budget: dailyBudget, bid_strategy: RECORD[type].bid_strategy, special_ad_categories: [],
        ad_sets: {
          create: {
            organization_id: org.id, name: `${data.name} — ${type === "PERFORMANCE_MAX" ? "Asset group" : "Ad group"}`, ...RECORD[type],
            targeting, start_time: data.start_time ?? null, end_time: data.end_time ?? null,
            ads: { create: { organization_id: org.id, name: `${data.name} — Ad`, creative } },
          },
        },
      },
      (saved) => this.network.create(connection, { accountId, name: data.name, type, dailyBudget, bid: amount ?? null, keywords, creative }, saved),
    );
  }
}
