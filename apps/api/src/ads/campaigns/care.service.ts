import { Injectable, Logger } from "@nestjs/common";
import { type Prisma } from "@prisma/client";
import { ActionRegistry } from "../../business/actions/registry";
import { DAY, round2 } from "../../business/support";
import { Db } from "../../common/db";
import { MetaAdsService } from "../meta-ads.service";
import { AdCampaigns, type AdCampaign, adsOf, PARTS } from "./campaigns.service";
import { majorOf, over, patternsOf, scoreOf, usual } from "./rules";

const OURS = { provider: "meta", remote_id: { not: null }, archived_at: null } satisfies Prisma.ad_campaignsWhereInput;

/** Looks after campaigns that run: reads their numbers, moves money away from weak ads, and learns from the ones that ended. */
@Injectable()
export class AdCare {
  private readonly log = new Logger("ad-care");

  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly meta: MetaAdsService, private readonly campaigns: AdCampaigns) {}

  /** The numbers of what runs now, every hour. */
  async results(id?: string): Promise<void> {
    await this.each(id ? { id } : { status: "ACTIVE" }, async (c) => void (await this.campaigns.refresh(c)));
  }

  /** Only campaigns whose owner asked for it, and only as often as they said. */
  async optimize(now = new Date()): Promise<void> {
    await this.each({ status: "ACTIVE", auto_optimize: true }, async (c) => {
      const last = c.optimized_at ?? c.launched_at ?? c.created_at;
      if (last && now.getTime() - last.getTime() < c.check_days * DAY) return;
      await this.care(c, now);
    });
  }

  /**
   * Weak ads are paused, and what they cost each day goes to the ads that do well. The campaign never spends more than its owner allowed:
   * inside an ad set Meta shares the budget among the ads that are left, and between ad sets one gets only what another gives up.
   */
  private async care(c: AdCampaign, now: Date): Promise<void> {
    const token = await this.meta.tokenOf(c);
    if (!token) return;
    const { ads: read } = await this.campaigns.refresh(c);
    const live = adsOf(c).filter((a) => a.remote_id && a.status === "ACTIVE" && read.has(a.id));
    if (!live.length) return;
    const avg = usual(live.map((a) => read.get(a.id)!));
    const [paused, winners] = [new Set<string>(), new Set<string>()];
    for (const a of live) {
      const r = read.get(a.id)!;
      // One that has not spent anything yet has not had its chance.
      if (r.spend <= 0) continue;
      const { score, classification } = scoreOf(r, avg);
      const nothing = r.clicks <= 0 && r.conversions <= 0;
      if (nothing || (score !== null && score < c.shift_threshold)) {
        try {
          await this.meta.network.setStatus(token, a.remote_id!, "PAUSED");
        } catch (e) {
          this.log.warn(`ad ${a.id} was not paused: ${(e as Error).message}`);
          continue;
        }
        await this.db.ads.update({ where: { id: a.id }, data: { status: "PAUSED" } });
        paused.add(a.id);
      } else if (classification === "leading" || classification === "promising") winners.add(a.id);
    }
    const moved = paused.size && winners.size ? await this.move(c, token, paused, winners, live.length) : 0;
    await this.db.ad_optimizations.create({
      data: { organization_id: c.organization_id, ad_campaign_id: c.id, ads_paused: paused.size, moved, reason: !paused.size ? "no_action" : moved > 0 ? "paused_underperformers_and_shifted_budget" : "paused_underperformers_no_winner_to_fund" },
    });
    await this.db.ad_campaigns.update({ where: { id: c.id }, data: { optimized_at: now } });
  }

  private async move(c: AdCampaign, token: string, paused: Set<string>, winners: Set<string>, live: number): Promise<number> {
    // A budget on the campaign itself is already shared by Meta among everything that still runs.
    if (Number(c.daily_budget ?? 0) > 0) return round2((majorOf(c.daily_budget, c.currency) / live) * paused.size);
    let moved = 0;
    const good = c.ad_sets.filter((s) => s.remote_id && s.ads.some((a) => winners.has(a.id)) && Number(s.daily_budget ?? 0) > 0);
    for (const s of c.ad_sets) {
      const stopped = s.ads.filter((a) => paused.has(a.id)).length;
      if (!stopped) continue;
      const running = s.ads.filter((a) => a.status === "ACTIVE").length;
      if (good.includes(s)) moved += (majorOf(s.daily_budget, c.currency) / running) * stopped;
      // Nothing is left running here, so all of its budget is free.
      else if (running === stopped && s.remote_id && Number(s.daily_budget ?? 0) > 0) moved += await this.hand(c, token, s, good);
    }
    return round2(moved);
  }

  /** The empty ad set stops first and gives up its budget. Only then do the others get it, so the sum is never higher, not even for a moment. */
  private async hand(c: AdCampaign, token: string, from: AdCampaign["ad_sets"][number], good: AdCampaign["ad_sets"]): Promise<number> {
    if (!good.length) return 0;
    const share = Math.floor(Number(from.daily_budget) / good.length);
    try {
      await this.meta.network.setStatus(token, from.remote_id!, "PAUSED");
    } catch (e) {
      this.log.warn(`ad set ${from.id} was not paused: ${(e as Error).message}`);
      return 0;
    }
    await this.db.ad_sets.update({ where: { id: from.id }, data: { status: "PAUSED", daily_budget: 0 } });
    let given = 0;
    for (const s of good) {
      const budget = Number(s.daily_budget) + share;
      try {
        await this.meta.network.change(token, s.remote_id!, { daily_budget: budget });
      } catch (e) {
        this.log.warn(`ad set ${s.id} did not get more: ${(e as Error).message}`);
        continue;
      }
      await this.db.ad_sets.update({ where: { id: s.id }, data: { daily_budget: budget } });
      s.daily_budget = BigInt(budget);
      given += share;
    }
    return majorOf(given, c.currency);
  }

  /** Once for each campaign whose last day has passed: what its best ads had in common is kept for the next one. */
  async learn(now = new Date()): Promise<void> {
    await this.each({ evolved_at: null, launched_at: { not: null }, ends_on: { lt: now } }, async (c) => {
      if (!over(c.ends_on, null, now)) return;
      // The last numbers, before the verdict.
      await this.campaigns.refresh(c);
      const fresh = await this.db.ad_campaigns.findFirst({ where: { id: c.id }, include: PARTS });
      if (!fresh) return;
      const ads = adsOf(fresh);
      const patterns = patternsOf(ads, c.goal, c.platform);
      const best = patterns ? ads.filter((a) => ["leading", "promising"].includes(a.classification ?? "")).map((a) => a.id) : [];
      await this.db.$transaction([
        this.db.ads.updateMany({ where: { id: { in: best } }, data: { winning_patterns: patterns ?? undefined } }),
        // Its last day stopped it on Meta already.
        this.db.ad_campaigns.update({ where: { id: c.id }, data: { evolved_at: now, completed_at: now, status: "PAUSED", ...(patterns ? { winning_patterns: patterns } : {}) } }),
      ]);
    });
  }

  /** One campaign that fails never holds back the others. */
  private async each(where: Prisma.ad_campaignsWhereInput, work: (c: AdCampaign) => Promise<void>): Promise<void> {
    const rows = await this.db.ad_campaigns.findMany({ where: { ...OURS, ...where }, include: PARTS, orderBy: { created_at: "asc" } });
    const open = new Map<string, boolean>();
    for (const c of rows) {
      const org = c.organization_id;
      if (!open.has(org)) open.set(org, await this.registry.enabled(org, "marketing"));
      if (!open.get(org)) continue;
      await work(c).catch((e: Error) => this.log.error(`campaign ${c.id}: ${e.message}`));
    }
  }
}
