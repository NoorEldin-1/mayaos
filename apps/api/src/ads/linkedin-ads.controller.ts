import { Body, Controller, Post } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { z } from "zod";
import { Org } from "../auth/context";
import { ApiError, parse } from "../common/http";
import { Cache } from "../common/redis";
import { Registry } from "../integrations/registry";
import { linkedinBrief } from "./ad-drafts";
import { AdsManagerController } from "./ads-manager.controller";
import { AdsManagerService, remote } from "./ads-manager.service";
import { places, toMinor } from "./ads-network";
import type { LinkedInAdsProvider } from "./linkedin-ads.provider";

const form = z.object({
  name: z.string().max(160),
  objective: linkedinBrief.schema.shape.objective,
  ad_account_id: z.string().max(64).nullish(),
  // LinkedIn accepts about 10 a day at least.
  daily_budget: z.coerce.number().min(10),
  locations: places,
  countries: z.array(z.string().max(60)).nullish(),
});

@Controller("api/linkedin-ads-manager")
export class LinkedInAdsController extends AdsManagerController<LinkedInAdsProvider> {
  protected readonly identifier = "linkedin_ads";
  protected readonly brief = linkedinBrief;

  constructor(ads: AdsManagerService, registry: Registry, cache: Cache) {
    super(ads, registry, cache);
  }

  @Post("campaigns")
  async create(@Body() body: unknown, @Org() org: organizations) {
    const data = parse(form, body);
    const { card, account, connection, accountId } = await this.ads.openForCreate(this.network, org.id, data.ad_account_id);
    const given = (data.locations ?? []).map((l) => l.key);
    const locations = given.length ? given : await remote(() => this.network.locationsFor(connection, data.countries ?? []));
    if (!locations.length) throw new ApiError(422, "LinkedIn requires at least one target location, and none of the requested ones could be resolved.");
    const dailyBudget = toMinor(data.daily_budget);
    return this.ads.record(
      {
        organization_id: org.id, integration_id: card.id, ad_account_id: accountId, provider: this.network.campaignProvider,
        name: data.name, objective: data.objective, daily_budget: dailyBudget, special_ad_categories: [],
      },
      (saved) => this.network.create(connection, { accountId, name: data.name, objective: data.objective, dailyBudget, currency: account.currency ?? "USD", locations }, saved),
    );
  }
}
