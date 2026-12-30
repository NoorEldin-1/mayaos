import { Injectable, Logger } from "@nestjs/common";
import { Db } from "../common/db";
import { eachOf } from "../common/each";
import { ADS, INSIGHTS, IntegrationsService, MESSAGING } from "../integrations/integrations.service";
import { CONNECTED } from "../shared/connectors";
import { Registry } from "../integrations/registry";
import type { Score } from "../marketing/engagement/rules";
import { PostScores } from "../marketing/engagement/scores.service";
import { PageInsightsService } from "./page-insights.service";

const DAY = 86_400_000;

/** Nightly work on every connection. One failing account never stops the others. */
@Injectable()
export class UpkeepService {
  private readonly log = new Logger("upkeep");

  constructor(private readonly db: Db, private readonly registry: Registry, private readonly store: IntegrationsService, private readonly insights: PageInsightsService, private readonly scores: PostScores) {}

  /** Renews everything that expires within two weeks. */
  async refreshTokens(): Promise<void> {
    const rows = await this.db.integrations.findMany({ where: { disabled: false, token_expiration: { lte: new Date(Date.now() + 14 * DAY) } }, select: { id: true } });
    await eachOf(rows, this.log, (r) => `Token ${r.id}`, async ({ id }) => {
      // Read again: an earlier refresh may have renewed this card too (X shares one grant).
      const connection = await this.store.find(id);
      if (!connection || !this.registry.has(connection.identifier)) return;
      await this.registry.get(connection.identifier).refreshToken(connection).catch((e: Error) => this.log.warn(`Token refresh failed for ${connection.identifier} ${id}: ${e.message}`));
    });
  }

  async postMetrics(): Promise<void> {
    const posts = await this.db.posts.findMany({ where: { state: "PUBLISHED", integration_id: { not: null }, published_at: { gte: new Date(Date.now() - 30 * DAY) } }, select: { id: true } });
    for (const { id } of posts) await this.postMetric(id);
  }

  /** The numbers of one post, judged. A network that does not answer leaves the old ones, and nothing is given back. */
  async postMetric(id: string): Promise<Score | null> {
    const row = await this.db.posts.findFirst({ where: { id }, include: { integration: true } });
    if (!row) return null;
    const { integration, ...post } = row;
    if (!integration || integration.disabled || integration.deleted_at || !this.registry.has(integration.identifier)) return null;
    try {
      const metrics = await this.registry.get(integration.identifier).fetchInsights(this.store.open(integration), post);
      return metrics && (await this.scores.write(post, integration, metrics));
    } catch (e) {
      this.log.warn(`Metrics failed for post ${post.id}: ${(e as Error).message}`);
      return null;
    }
  }

  /** One read per platform account, through the analytics card when there is one. */
  async pageMetrics(): Promise<void> {
    const rows = await this.db.integrations.findMany({ where: { identifier: { notIn: [...ADS, ...MESSAGING, ...CONNECTED] }, disabled: false } });
    rows.sort((a, b) => Number(INSIGHTS.includes(b.identifier)) - Number(INSIGHTS.includes(a.identifier)));
    const seen = new Set<string>();
    for (const row of rows) {
      const key = `${row.organization_id}|${this.insights.accountKey(row)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await this.insights.read(row, 7).catch((e: Error) => this.log.warn(`Page metrics failed for ${row.id}: ${e.message}`));
    }
  }
}
