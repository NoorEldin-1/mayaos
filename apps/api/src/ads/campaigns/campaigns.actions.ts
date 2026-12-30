import { Controller, Get, Injectable, type OnModuleInit } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { z } from "zod";
import { AiSpine } from "../../ai/spine.service";
import { Org } from "../../auth/context";
import { type ActionContext, ActionRegistry, defineAction } from "../../business/actions/registry";
import { flag, id, whole, words } from "../../business/catalog/core";
import { MAX_MONEY } from "../../business/support";
import type { Who } from "../../marketing/content/writer.service";
import { AdCampaigns } from "./campaigns.service";

const who = (ctx: ActionContext): Who => ({ org: ctx.organizationId, user: ctx.me?.user.id ?? null });
const DATE = "The date is not valid.";
/** Left out means unchanged, and empty means none. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}/, DATE).transform((v) => new Date(`${v.slice(0, 10)}T00:00:00Z`)).refine((d) => d.getUTCFullYear() >= 2000 && d.getUTCFullYear() < 2100, DATE).nullish();
const amount = z.coerce.number().min(0).max(MAX_MONEY).nullish();
const countries = z.union([z.string().max(2000), z.array(z.string().max(8)).max(300)]).nullish();
const age = z.coerce.number().int().min(13).max(65).nullish();
const brief = { name: words(180), product: words(1000), topic: words(1000), objective: words(40), platform: words(20), description: words(4000), target_countries: countries };
const campaign = { campaign_id: id };
const ad = { ad_id: id };

@Injectable()
export class AdCampaignActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly campaigns: AdCampaigns) {}

  onModuleInit(): void {
    const team = { engine: "Marketing", module: "marketing", role: "USER", risk: "safe", via: ["http", "agent", "flow", "api"] } as const;
    const all = this.campaigns;
    this.registry.register([
      defineAction({
        ...team, name: "build_campaign",
        input: z.object({
          ...brief, budget_daily: amount, duration_days: whole.nullish(), auto_optimize: flag, optimization_check_days: whole.nullish(), budget_shift_threshold: z.coerce.number().nullish(), boost_leading_posts: flag, priority: words(20),
          tags: z.union([z.string().max(2000), z.array(z.string().max(200)).max(100)]).nullish(), audience: words(2000), start_date: day, end_date: day, ad_account_id: words(64), target_age_min: age, target_age_max: age, target_genders: words(10),
          landing_url: words(2048), conversion_type: words(20), idempotency_key: words(200), ads: z.array(z.record(z.string(), z.unknown())).max(20).nullish(),
        }),
        run: (ctx, input) => all.build(who(ctx), input),
      }),
      defineAction({ ...team, name: "generate_campaign_ads", input: z.object({ ...brief, count: whole.nullish() }), run: (ctx, input) => all.ideas(who(ctx), input) }),
      // Real money is spent from here on, so nobody but a person decides it.
      defineAction({ ...team, name: "publish_campaign", risk: "critical", input: z.object({ ...campaign, activate: flag, countries }), run: (ctx, { campaign_id, ...input }) => all.publish(ctx.organizationId, campaign_id, input) }),
      defineAction({
        ...team, name: "boost_post", risk: "critical", input: z.object({ post_id: id, budget_daily: amount, duration_days: whole.nullish(), ad_account_id: words(64), countries, age_min: age, age_max: age }),
        run: (ctx, input) => all.boost(ctx.organizationId, input),
      }),
      defineAction({ ...team, name: "activate_ad", risk: "critical", input: z.object(ad), run: (ctx, input) => all.switchAd(ctx.organizationId, input.ad_id, "ACTIVE") }),
      defineAction({ ...team, name: "update_ad_set", risk: "critical", input: z.object({ ...campaign, budget_daily: amount, start_date: day, end_date: day }), run: (ctx, { campaign_id, ...input }) => all.updateSet(ctx.organizationId, campaign_id, input) }),
      defineAction({ ...team, name: "pause_campaign", risk: "risky", input: z.object(campaign), run: (ctx, input) => all.pause(ctx.organizationId, input.campaign_id) }),
      defineAction({ ...team, name: "pause_ad", risk: "risky", input: z.object(ad), run: (ctx, input) => all.switchAd(ctx.organizationId, input.ad_id, "PAUSED") }),
      defineAction({
        ...team, name: "update_ad", risk: "risky", input: z.object({ ...ad, headline: words(1000), primary_text: words(5000), caption: words(5000), description: words(1000), cta: words(40), link_url: words(2048) }),
        run: (ctx, { ad_id, ...input }) => all.updateAd(ctx.organizationId, ad_id, input),
      }),
      defineAction({ ...team, name: "delete_campaign", risk: "risky", input: z.object({ ...campaign, force: flag }), run: (ctx, input) => all.remove(ctx.organizationId, input.campaign_id, input.force === true) }),
      defineAction({ ...team, name: "delete_ad", risk: "risky", input: z.object(ad), run: (ctx, input) => all.removeAd(ctx.organizationId, input.ad_id) }),
      defineAction({ ...team, name: "sync_ad_insights", reads: true, input: z.object({}), run: (ctx) => all.results(ctx.organizationId) }),
      defineAction({ ...team, name: "sync_meta", input: z.object({}), run: (ctx) => all.sync(ctx.organizationId) }),
      defineAction({ ...team, name: "list_ad_accounts", reads: true, input: z.object({}), run: (ctx) => all.accounts(ctx.organizationId) }),
      defineAction({ ...team, name: "set_ad_account", input: z.object({ ad_account_id: words(64) }), run: (ctx, input) => all.choose(ctx.organizationId, input.ad_account_id) }),
    ]);
  }
}

@Controller("api/marketing")
export class AdCampaignsController {
  constructor(private readonly campaigns: AdCampaigns, private readonly ai: AiSpine) {}

  @Get("ads")
  async all(@Org() org: organizations) {
    const [campaigns, ai_ready, accounts] = await Promise.all([this.campaigns.list(org.id), this.ai.ready(), this.campaigns.accounts(org.id)]);
    return { ...accounts, campaigns, ai_ready };
  }
}
