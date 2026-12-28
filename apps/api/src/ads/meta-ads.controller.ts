import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Res } from "@nestjs/common";
import type { organizations, Prisma, users } from "@prisma/client";
import type { Response } from "express";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { Org, User } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, parse } from "../common/http";
import { Cache } from "../common/redis";
import type { Json } from "../integrations/meta/graph";
import { draftCampaign, metaBrief } from "./ad-drafts";
import { campaignIdOf } from "./ads-manager.controller";
import { countryCodes, endsAfterStart, moment, toMinor, withValues } from "./ads-network";
import type { Reservation } from "./meta-ads.provider";
import { MetaAdsService } from "./meta-ads.service";

/** Goals each objective accepts; the first is the default. */
const AUCTION: Record<string, string[]> = {
  OUTCOME_AWARENESS: ["REACH", "IMPRESSIONS", "AD_RECALL_LIFT", "THRUPLAY", "TWO_SECOND_CONTINUOUS_VIDEO_VIEWS"],
  OUTCOME_TRAFFIC: ["LINK_CLICKS", "LANDING_PAGE_VIEWS", "REACH", "IMPRESSIONS", "CONVERSATIONS", "QUALITY_CALL"],
  OUTCOME_ENGAGEMENT: [
    "CONVERSATIONS", "POST_ENGAGEMENT", "THRUPLAY", "TWO_SECOND_CONTINUOUS_VIDEO_VIEWS", "PAGE_LIKES", "EVENT_RESPONSES", "LINK_CLICKS", "LANDING_PAGE_VIEWS",
    "REACH", "IMPRESSIONS", "OFFSITE_CONVERSIONS", "QUALITY_CALL",
  ],
  OUTCOME_LEADS: [
    "OFFSITE_CONVERSIONS", "LEAD_GENERATION", "QUALITY_LEAD", "CONVERSATIONS", "QUALITY_CALL", "LINK_CLICKS", "LANDING_PAGE_VIEWS", "REACH", "IMPRESSIONS", "SUBSCRIBERS",
  ],
  OUTCOME_SALES: ["OFFSITE_CONVERSIONS", "VALUE", "CONVERSATIONS", "LINK_CLICKS", "LANDING_PAGE_VIEWS", "REACH", "IMPRESSIONS"],
  OUTCOME_APP_PROMOTION: ["APP_INSTALLS", "APP_INSTALLS_AND_OFFSITE_CONVERSIONS", "OFFSITE_CONVERSIONS", "VALUE", "LINK_CLICKS", "REACH", "IMPRESSIONS"],
};
const RESERVED: Record<string, string[]> = {
  OUTCOME_AWARENESS: ["REACH", "IMPRESSIONS", "AD_RECALL_LIFT", "THRUPLAY"],
  OUTCOME_ENGAGEMENT: ["THRUPLAY", "TWO_SECOND_CONTINUOUS_VIDEO_VIEWS", "POST_ENGAGEMENT", "REACH", "IMPRESSIONS"],
};
/** Kind of place: its field in Meta's targeting, and whether it is wrapped in `{ key }`. */
const PLACES: Record<string, [field: string, keyed: boolean]> = {
  country: ["countries", false],
  country_group: ["country_groups", false],
  region: ["regions", true],
  city: ["cities", true],
  geo_market: ["geo_markets", true],
  zip: ["zips", true],
  electoral_district: ["electoral_districts", true],
};

const accountId = z.string().max(64).nullish();
const age = z.coerce.number().int().min(13).max(65).nullish();
const graphId = z.string().regex(/^\d{1,40}$/).nullish();
const form = z
  .object({
    name: z.string().max(160),
    objective: z.enum(["OUTCOME_TRAFFIC", "OUTCOME_ENGAGEMENT", "OUTCOME_AWARENESS", "OUTCOME_LEADS", "OUTCOME_SALES", "OUTCOME_APP_PROMOTION"]),
    buying_type: z.enum(["AUCTION", "RESERVED"]).nullish(),
    budget_strategy: z.enum(["campaign", "adset"]).nullish(),
    ad_account_id: accountId,
    daily_budget: z.coerce.number().min(1),
    optimization_goal: z.string().max(50).nullish(),
    billing_event: z.string().max(50).nullish(),
    countries: countryCodes,
    locations: z.array(z.object({ key: z.string(), type: z.enum(["country", "country_group", "region", "city", "geo_market", "zip", "electoral_district"]), name: z.string().nullish() })).nullish(),
    age_min: age,
    age_max: age,
    genders: z.array(z.coerce.number().int().min(1).max(2)).nullish(),
    publisher_platforms: z.array(z.enum(["facebook", "instagram", "threads", "audience_network", "messenger"])).nullish(),
    instagram_user_id: graphId,
    start_time: moment,
    end_time: moment,
    frequency_cap: z.coerce.number().int().min(1).max(10).nullish(),
    creative_type: z.enum(["post", "link"]),
    object_story_id: z.string().max(100).nullish(),
    page_id: graphId,
    link: z.url().nullish(),
    message: z.string().nullish(),
    headline: z.string().max(255).nullish(),
    image_url: z.url().nullish(),
  })
  .refine(...endsAfterStart)
  .refine((d) => d.creative_type !== "post" || d.object_story_id, { path: ["object_story_id"], message: "Choose the post to promote." })
  .refine((d) => d.creative_type !== "link" || d.page_id, { path: ["page_id"], message: "Choose the Page that runs the ad." })
  .refine((d) => d.creative_type !== "link" || d.link, { path: ["link"], message: "Add the link the ad opens." });
type Form = z.infer<typeof form>;

/** Campaigns created here. */
@Controller("api/ads")
export class AdsController {
  constructor(private readonly meta: MetaAdsService, private readonly db: Db) {}

  @Get("status")
  status(@Org() org: organizations, @Query("refresh") refresh?: string) {
    return this.meta.status(org.id, ["1", "true"].includes(refresh ?? ""));
  }

  /** What this person filled in last time. */
  @Get("last-form")
  async lastForm(@Org() org: organizations, @User() user: users, @Res() res: Response) {
    const draft = await this.db.ad_form_drafts.findUnique({ where: { user_id_organization_id: { user_id: user.id, organization_id: org.id } } });
    // Nest sends an empty body for null; the frontend expects JSON.
    res.json(draft?.data ?? null);
  }

  @Get("instagram-accounts")
  instagramAccounts(@Query() query: unknown, @Org() org: organizations) {
    return this.meta.instagramAccounts(org.id, parse(z.object({ ad_account_id: accountId }), query).ad_account_id);
  }

  @Get("geo-search")
  places(@Query() query: unknown, @Org() org: organizations) {
    return this.meta.searchPlaces(org.id, parse(z.object({ q: z.string().min(1).max(100) }), query).q);
  }

  @Post("select-account")
  @HttpCode(200)
  selectAccount(@Body() body: unknown, @Org() org: organizations) {
    return this.meta.select(org.id, parse(z.object({ ad_account_id: z.string().max(64) }), body).ad_account_id);
  }

  @Post("disconnect")
  @HttpCode(200)
  disconnect(@Org() org: organizations) {
    return this.meta.disconnect(org.id);
  }

  @Get("campaigns")
  index(@Org() org: organizations) {
    return this.meta.list(org.id);
  }

  @Post("campaigns")
  async create(@Body() body: Json, @Org() org: organizations, @User() user: users) {
    const data = parse(form, body);
    const reserved = data.buying_type === "RESERVED";
    const budget = toMinor(data.daily_budget);
    const reservation = reserved ? reservationFrom(data, budget) : null;
    const campaignBudget = !reserved && data.budget_strategy !== "adset" ? budget : null;
    const adSetBudget = !reserved && campaignBudget === null ? budget : null;
    const goals = (reserved ? RESERVED : AUCTION)[data.objective];
    const goal = goals.find((g) => g === data.optimization_goal) ?? goals[0];
    const billing = data.billing_event ?? "IMPRESSIONS";
    const targeting = { geo_locations: placesFrom(data), ...withValues({ age_min: data.age_min, age_max: data.age_max, genders: data.genders }) };
    const { page_id, link, message, headline, image_url, instagram_user_id } = data;
    const creative = data.creative_type === "post" ? { object_story_id: data.object_story_id! } : withValues({ page_id, link, message, headline, image_url, instagram_user_id });
    const placements = data.publisher_platforms ?? null;
    const { start_time: start = null, end_time: end = null } = data;

    const target = await this.meta.openForCreate(org.id, data.ad_account_id);
    const campaign = await this.meta.create(
      {
        organization_id: org.id, integration_id: target.card.id, ad_account_id: target.accountId, provider: "meta", name: data.name, objective: data.objective,
        buying_type: reserved ? "RESERVED" : "AUCTION", daily_budget: campaignBudget, bid_strategy: campaignBudget ? "LOWEST_COST_WITHOUT_CAP" : null, special_ad_categories: [],
        ad_sets: {
          create: {
            organization_id: org.id, name: `${data.name} — Ad set`, daily_budget: adSetBudget, frequency_cap: reservation?.frequencyCap, billing_event: billing, optimization_goal: goal,
            publisher_platforms: placements ?? undefined, targeting: targeting as Prisma.InputJsonObject, start_time: start, end_time: end,
            ads: { create: { organization_id: org.id, name: `${data.name} — Ad`, creative } },
          },
        },
      },
      target.token,
      {
        accountId: target.accountId, name: data.name, objective: data.objective, campaignBudget, adSetBudget, goal, billing, targeting, placements, start, end,
        creative: { ...creative, instagram_user_id }, reservation,
      },
    );
    // Kept as typed: the form reads its own date format back.
    const typed = Object.fromEntries(Object.keys(data).map((k) => [k, body[k]])) as Prisma.InputJsonObject;
    const owner = { user_id: user.id, organization_id: org.id };
    await this.db.ad_form_drafts.upsert({ where: { user_id_organization_id: owner }, create: { ...owner, data: typed }, update: { data: typed } });
    return campaign;
  }

  @Get("campaigns/:id")
  show(@Param("id") id: string, @Org() org: organizations) {
    return this.meta.campaign(org.id, id);
  }

  @Post("campaigns/:id/launch")
  @HttpCode(200)
  async launch(@Param("id") id: string, @Org() org: organizations) {
    return this.meta.switchStatus(await this.meta.campaign(org.id, id), "ACTIVE");
  }

  @Post("campaigns/:id/pause")
  @HttpCode(200)
  async pause(@Param("id") id: string, @Org() org: organizations) {
    return this.meta.switchStatus(await this.meta.campaign(org.id, id), "PAUSED");
  }

  @Get("campaigns/:id/insights")
  async insights(@Param("id") id: string, @Org() org: organizations) {
    return this.meta.insights(await this.meta.campaign(org.id, id));
  }

  @Delete("campaigns/:id")
  async destroy(@Param("id") id: string, @Org() org: organizations) {
    return this.meta.remove(await this.meta.campaign(org.id, id));
  }
}

/** Every campaign of the ad account, also those created on Meta itself. */
@Controller("api/ads-manager")
export class MetaAdsManagerController {
  constructor(private readonly meta: MetaAdsService, private readonly cache: Cache) {}

  @Get("campaigns")
  campaigns(@Query() query: unknown, @Org() org: organizations) {
    return this.meta.remoteCampaigns(org.id, parse(z.object({ ad_account_id: accountId }), query).ad_account_id);
  }

  @Post("campaigns/:id/status")
  @HttpCode(200)
  setStatus(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations) {
    return this.meta.setRemoteStatus(org.id, campaignIdOf(id), parse(z.object({ status: z.enum(["ACTIVE", "PAUSED"]) }), body).status);
  }

  @Get("campaigns/:id/insights")
  insights(@Param("id") id: string, @Org() org: organizations) {
    return this.meta.remoteInsights(org.id, campaignIdOf(id));
  }

  @Delete("campaigns/:id")
  destroy(@Param("id") id: string, @Org() org: organizations) {
    return this.meta.removeRemote(org.id, campaignIdOf(id));
  }

  @Get("pages")
  pages(@Org() org: organizations) {
    return this.meta.pages(org.id);
  }

  @Post("ai-draft")
  @HttpCode(200)
  async aiDraft(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const { prompt } = parse(z.object({ prompt: z.string().min(10).max(2000) }), body);
    await limitAi(this.cache, user.id);
    return draftCampaign(metaBrief, prompt, await this.meta.context(org.id));
  }
}

function placesFrom({ locations, countries }: Form): Json {
  const geo: Record<string, unknown[]> = {};
  for (const { key, type } of locations ?? []) {
    const [field, keyed] = PLACES[type];
    (geo[field] ??= []).push(keyed ? { key } : key);
  }
  return Object.keys(geo).length ? geo : { countries: countries?.length ? countries : ["US"] };
}

function reservationFrom(data: Form, budget: number): Reservation {
  if (!RESERVED[data.objective]) throw new ApiError(422, "Reservation supports only the Awareness and Engagement objectives.");
  if (!data.start_time || !data.end_time || !data.frequency_cap) throw new ApiError(422, "Reservation requires a start date, end date, and frequency cap.");
  const pageId = data.creative_type === "link" ? data.page_id : /^(\d+)_/.exec(data.object_story_id ?? "")?.[1];
  if (!pageId) throw new ApiError(422, "Reservation needs a Page as the destination (a page_id or a page post).");
  const noon = (day: Date) => new Date(new Date(day).setUTCHours(12, 0, 0, 0));
  const hour = 3_600_000;
  const now = Date.now();
  // Meta needs some time before the start, and at least a day between the two.
  const start = noon(data.start_time).getTime() < now + hour ? new Date(now + 3 * hour) : noon(data.start_time);
  const stop = noon(data.end_time) <= start ? new Date(start.getTime() + 7 * 24 * hour) : noon(data.end_time);
  return { budget, frequencyCap: data.frequency_cap, start, stop, pageId, placements: data.publisher_platforms?.length ? data.publisher_platforms : ["facebook"] };
}
