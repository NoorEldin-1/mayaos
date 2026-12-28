import { Body, Delete, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { Org, User } from "../auth/context";
import { ApiError, parse } from "../common/http";
import type { Cache } from "../common/redis";
import type { Registry } from "../integrations/registry";
import { draftCampaign } from "./ad-drafts";
import type { AdsManagerService } from "./ads-manager.service";
import type { AdsNetwork } from "./ads-network";

const account = z.string().max(64).nullish();

/** Remote ids go into network queries, so nothing but an id may pass. */
export function campaignIdOf(value: string): string {
  if (!/^[\w:-]{1,64}$/.test(value)) throw new ApiError(404, "Not found.");
  return value;
}

/** Routes shared by the TikTok, LinkedIn, X and Google screens; each network adds its own creation form. */
export abstract class AdsManagerController<N extends AdsNetwork> {
  protected abstract readonly identifier: string;
  protected abstract readonly brief: { system: string; schema: z.ZodType };

  constructor(protected readonly ads: AdsManagerService, private readonly registry: Registry, private readonly cache: Cache) {}

  protected get network(): N {
    return this.registry.get(this.identifier) as unknown as N;
  }

  @Get("status")
  status(@Org() org: organizations, @Query("refresh") refresh?: string) {
    return this.ads.status(this.network, org.id, ["1", "true"].includes(refresh ?? ""));
  }

  @Post("select-account")
  @HttpCode(200)
  selectAccount(@Body() body: unknown, @Org() org: organizations) {
    const { ad_account_id } = parse(z.object({ ad_account_id: z.string().max(64) }), body);
    return this.ads.select(this.network, org.id, ad_account_id);
  }

  @Post("disconnect")
  @HttpCode(200)
  disconnect(@Org() org: organizations) {
    return this.ads.disconnect(this.network, org.id);
  }

  @Get("campaigns")
  campaigns(@Org() org: organizations, @Query() query: unknown) {
    return this.ads.campaigns(this.network, org.id, parse(z.object({ ad_account_id: account }), query).ad_account_id);
  }

  @Post("campaigns/:id/status")
  @HttpCode(200)
  setStatus(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations) {
    const data = parse(z.object({ status: z.enum(["ACTIVE", "PAUSED"]), ad_account_id: account }), body);
    return this.ads.setStatus(this.network, org.id, campaignIdOf(id), data.status, data.ad_account_id);
  }

  @Get("campaigns/:id/insights")
  insights(@Param("id") id: string, @Query() query: unknown, @Org() org: organizations) {
    return this.ads.insights(this.network, org.id, campaignIdOf(id), parse(z.object({ ad_account_id: account }), query).ad_account_id);
  }

  @Delete("campaigns/:id")
  destroy(@Param("id") id: string, @Query() query: unknown, @Org() org: organizations) {
    return this.ads.remove(this.network, org.id, campaignIdOf(id), parse(z.object({ ad_account_id: account }), query).ad_account_id);
  }

  @Post("ai-draft")
  @HttpCode(200)
  async aiDraft(@Body() body: unknown, @Org() org: organizations, @User() user: users) {
    const { prompt } = parse(z.object({ prompt: z.string().min(10).max(2000) }), body);
    await limitAi(this.cache, user.id);
    return draftCampaign(this.brief, prompt, await this.ads.context(this.network, org.id));
  }
}
