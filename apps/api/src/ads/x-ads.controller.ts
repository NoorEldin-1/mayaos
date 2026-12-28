import { Body, Controller, Get, Post, Query } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { z } from "zod";
import { Org } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, parse } from "../common/http";
import { Cache } from "../common/redis";
import { Registry } from "../integrations/registry";
import { xBrief } from "./ad-drafts";
import { AdsManagerController } from "./ads-manager.controller";
import { AdsManagerService, remote } from "./ads-manager.service";
import { toMinor } from "./ads-network";
import type { TwitterAdsProvider } from "./x-ads.provider";

const DAY = 86_400_000;
const accountQuery = z.object({ ad_account_id: z.string().max(64).nullish() });
const day = z.iso.date();
const form = z
  .object({
    name: z.string().max(255),
    objective: z.enum(["REACH", "ENGAGEMENTS", "WEBSITE_CLICKS", "VIDEO_VIEWS"]),
    ad_account_id: z.string().max(64).nullish(),
    funding_instrument_id: z.string().max(64),
    daily_budget: z.coerce.number().min(1),
    total_budget: z.coerce.number().nullish(),
    start_date: day.nullish(),
    end_date: day.nullish(),
    countries: z.array(z.string().max(64)).max(50).nullish(),
    tweet_id: z.string().regex(/^\d{5,25}$/).nullish(),
    tweet_url: z.string().max(500).nullish(),
  })
  .refine((d) => !d.total_budget || d.total_budget >= d.daily_budget, { path: ["total_budget"], message: "The total budget must be at least the daily budget." })
  .refine((d) => !d.end_date || d.end_date >= new Date().toISOString().slice(0, 10), { path: ["end_date"], message: "The end date cannot be in the past." })
  .refine((d) => !d.end_date || !d.start_date || d.end_date >= d.start_date, { path: ["end_date"], message: "The end date must be on or after the start date." });

@Controller("api/twitter-ads-manager")
export class TwitterAdsController extends AdsManagerController<TwitterAdsProvider> {
  protected readonly identifier = "twitter_ads";
  protected readonly brief = xBrief;

  constructor(ads: AdsManagerService, registry: Registry, cache: Cache, private readonly db: Db) {
    super(ads, registry, cache);
  }

  @Get("funding-instruments")
  async fundingInstruments(@Query() query: unknown, @Org() org: organizations) {
    const { connection, accountId } = await this.ads.open(this.network, org.id, parse(accountQuery, query).ad_account_id);
    return remote(() => this.network.fundingInstruments(connection, accountId));
  }

  @Get("promotable-posts")
  async promotablePosts(@Query() query: unknown, @Org() org: organizations) {
    const { connection, accountId } = await this.ads.open(this.network, org.id, parse(accountQuery, query).ad_account_id);
    return remote(() => this.network.promotablePosts(connection, accountId));
  }

  @Get("locations")
  async locations(@Query() query: unknown, @Org() org: organizations) {
    const { q } = parse(z.object({ q: z.string().min(2).max(60) }), query);
    const { connection } = await this.ads.open(this.network, org.id);
    return remote(() => this.network.searchLocations(connection, q));
  }

  /** Everything starts paused: only the launch button spends money. */
  @Post("campaigns")
  async create(@Body() body: unknown, @Org() org: organizations) {
    const data = parse(form, body);
    const tweetId = data.tweet_id ?? tweetIdFrom(data.tweet_url);
    const { card, connection, accountId } = await this.ads.openForCreate(this.network, org.id, data.ad_account_id);
    const locations = [...new Set(data.countries ?? [])];
    const start = data.start_date ? new Date(data.start_date) : null;
    // The last day is included, so the campaign ends at the next midnight (UTC).
    const end = data.end_date ? new Date(new Date(data.end_date).getTime() + DAY) : null;
    const dailyBudget = toMinor(data.daily_budget);
    const totalBudget = data.total_budget ? toMinor(data.total_budget) : null;

    return this.ads.record(
      {
        organization_id: org.id, integration_id: card.id, ad_account_id: accountId, provider: this.network.campaignProvider,
        name: data.name, objective: data.objective, daily_budget: dailyBudget, lifetime_budget: totalBudget, bid_strategy: "AUTO", special_ad_categories: [],
        ad_sets: {
          create: {
            organization_id: org.id, name: `${data.name} — Line item`, optimization_goal: data.objective, bid_strategy: "AUTO",
            publisher_platforms: ["ALL_ON_TWITTER"], targeting: { locations }, start_time: start, end_time: end,
            ads: { create: { organization_id: org.id, name: `${data.name} — Promoted post`, creative: { tweet_id: tweetId, ...(data.tweet_url ? { tweet_url: data.tweet_url } : {}) } } },
          },
        },
      },
      (ids) =>
        this.network.create(
          connection,
          { accountId, name: data.name, objective: data.objective, fundingInstrumentId: data.funding_instrument_id, dailyBudget, totalBudget, start, end, locations, tweetId },
          {
            campaign: (remote_id) => this.db.ad_campaigns.update({ where: { id: ids.campaign }, data: { remote_id } }),
            lineItem: (remote_id) => this.db.ad_sets.update({ where: { id: ids.adSet }, data: { remote_id } }),
            ad: (remote_id) => this.db.ads.update({ where: { id: ids.ad }, data: { remote_id } }),
          },
        ),
    );
  }
}

function tweetIdFrom(url?: string | null): string {
  if (!url) throw new ApiError(422, "Pick a post to promote, or paste the URL of one of your posts.");
  const id = /^\d{5,25}$/.exec(url)?.[0] ?? /(?:x|twitter)\.com\/(?:[^/]+|i\/web)\/status(?:es)?\/(\d{5,25})/i.exec(url)?.[1];
  if (!id) throw new ApiError(422, "That does not look like an X post URL (expected something like https://x.com/user/status/123…).");
  return id;
}
