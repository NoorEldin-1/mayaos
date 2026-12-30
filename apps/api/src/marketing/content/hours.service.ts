import { Injectable } from "@nestjs/common";
import { DAY, settingsOf } from "../../business/support";
import { Db } from "../../common/db";
import { CARDS } from "./platforms";

const ENOUGH = 5;
const LOOK_BACK = 60;
const USUAL: Record<string, number[]> = { instagram: [8, 12, 18], facebook: [9, 13, 19], tiktok: [7, 15, 21], linkedin: [7, 12, 17], x: [8, 12, 17] };

/** The best hours to publish: those of the posts that did well lately, or the usual ones until there are enough of them. */
@Injectable()
export class BestHours {
  constructor(private readonly db: Db) {}

  async of(organizationId: string, platforms: string[]): Promise<Record<string, number[]>> {
    const { timezone } = await settingsOf(this.db, organizationId);
    const hour = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" });
    const entries = await Promise.all(platforms.map(async (platform) => {
      const good = await this.db.posts.findMany({
        where: {
          organization_id: organizationId, state: "PUBLISHED", published_at: { gte: new Date(Date.now() - LOOK_BACK * DAY) }, metric: { classification: { in: ["leading", "promising"] } }, OR: [{ platform }, { platform: null, integration: { identifier: CARDS[platform] } }],
        },
        select: { published_at: true },
      });
      const times = new Map<number, number>();
      for (const { published_at } of good) { const at = Number(hour.format(published_at!)); times.set(at, (times.get(at) ?? 0) + 1); }
      const best = good.length < ENOUGH ? [] : [...times].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3).map(([at]) => at);
      return [platform, best.length ? best : (USUAL[platform] ?? [9, 13, 18])] as const;
    }));
    return Object.fromEntries(entries);
  }
}
