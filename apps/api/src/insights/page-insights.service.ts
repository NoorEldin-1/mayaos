import { Injectable, Logger } from "@nestjs/common";
import type { integrations, page_metrics } from "@prisma/client";
import { Db } from "../common/db";
import { Cache } from "../common/redis";
import { InsightsUnavailable } from "../integrations/insights";
import { INSIGHTS, IntegrationsService } from "../integrations/integrations.service";
import type { Connection, DailyMetrics, PageInsights, Provider } from "../integrations/provider";
import { Registry } from "../integrations/registry";

const DAY = 86_400_000;
const EXTRAS_TTL = 7 * 86_400;
const AUTH_TTL = 30 * 86_400;
const FORCE_COOLDOWN = 60;
const NOT_SUPPORTED = "This platform is not supported yet.";

interface Unavailable {
  reason: string;
  message: string;
  retry_at: string | null;
}
type Extras = Pick<PageInsights, "extra" | "breakdowns"> & { note: string | null; at: string };
type Totals = Omit<DailyMetrics, "date"> & { followers: number };
interface Kpi {
  key: string;
  label: string;
  value: number;
  change: number | null;
  since: string | null;
  change_label?: string;
}
interface Trend {
  key: string;
  label: string;
  points: { date: string; value: number }[];
}
interface Options {
  /** The user pressed Refresh: try once even while the platform is throttling us. */
  force?: boolean;
  /** Answer from what is stored; the caller refreshes in the background. */
  defer?: boolean;
}

const startOfDay = (time: number) => new Date(new Date(time).toISOString().slice(0, 10));
const iso = (date: Date) => date.toISOString().slice(0, 10);
const emptyTotals = (): Totals => ({ followers: 0, reach: 0, impressions: 0, engagement: 0, profile_views: 0 });

const unsupported = (requirement: string) => ({
  supported: false, requirement, totals: emptyTotals(), previous: emptyTotals(), daily: [], note: null, stale: false, unavailable: null, extra: [], breakdowns: [], extras_from: null,
});

/** Reads the platform live and keeps a daily copy, because platforms forget and we should not. */
@Injectable()
export class PageInsightsService {
  private readonly log = new Logger("page-insights");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly registry: Registry, private readonly store: IntegrationsService) {}

  /** Only connections made for analytics; one entry per account. */
  async accounts(organizationId: string) {
    const rows = await this.db.integrations.findMany({
      where: { organization_id: organizationId, identifier: { in: INSIGHTS }, disabled: false },
      orderBy: [{ identifier: "asc" }, { created_at: "asc" }],
    });
    const unique = new Map<string, integrations>();
    for (const row of rows) if (!unique.has(this.accountKey(row))) unique.set(this.accountKey(row), row);
    return Promise.all([...unique.values()].map(async (row) => {
      const provider = this.provider(row);
      return {
        id: row.id,
        name: row.name,
        identifier: row.identifier,
        platform: provider?.insightsPlatform() ?? row.identifier,
        username: row.username,
        profile_picture: row.profile_picture,
        disabled: row.disabled,
        supported: provider?.supportsPageInsights ?? false,
        needs_reconnect: await this.needsReconnect(row),
        requirement: provider?.supportsPageInsights ? null : (provider?.pageInsightsRequirement ?? NOT_SUPPORTED),
      };
    }));
  }

  private async needsReconnect(row: integrations): Promise<string | null> {
    const flagged = await this.cache.get<string>(`insights:auth:${row.id}`);
    if (flagged) return flagged;
    if ((row.additional_settings as { meta_access_lost?: { missing?: string[] } } | null)?.meta_access_lost?.missing?.length) {
      return 'A later Meta login removed access to this account. Reconnect it and tick it again (or choose "All current and future").';
    }
    const expired = row.token_expiration && row.token_expiration < new Date() && !row.refresh_token;
    return expired ? "This connection has expired. Reconnect the account to resume insights." : null;
  }

  async read(row: integrations, days: number, { force = false, defer = false }: Options = {}) {
    if (row.disabled) return unsupported("This connection is disabled. Enable it on the Integrations page to resume insights.");
    const provider = this.provider(row);
    if (!provider?.supportsPageInsights) return unsupported(provider?.pageInsightsRequirement ?? NOT_SUPPORTED);
    const key = this.accountKey(row);
    const from = startOfDay(Date.now() - (days - 1) * DAY);
    const to = new Date(startOfDay(Date.now()).getTime() + DAY - 1);

    const extrasKey = `insights:last-extras:${key}`;
    let remembered = await this.cache.get<Extras>(extrasKey);
    const { live, unavailable } = defer ? { live: null, unavailable: null } : await this.fetch(provider, row, from, to, force, remembered !== null);
    if (live) {
      await this.save(row, key, live);
      // Card by card, so one throttled endpoint does not make its cards disappear.
      remembered = {
        extra: mergeByKey(remembered?.extra ?? [], live.extra),
        breakdowns: mergeByKey(remembered?.breakdowns ?? [], live.breakdowns),
        note: live.note ?? remembered?.note ?? null,
        at: new Date().toISOString(),
      };
      await this.cache.put(extrasKey, remembered, EXTRAS_TTL);
    }

    const [rows, before] = await Promise.all([this.stored(key, from, to), this.stored(key, new Date(from.getTime() - days * DAY), new Date(from.getTime() - 1))]);
    const totals: Totals = { ...sumRows(rows), ...live?.totals };
    const previous = sumRows(before);
    const daily = rows.map((m) => ({
      date: iso(m.date), followers: Number(m.followers), reach: Number(m.reach), impressions: Number(m.impressions), engagement: Number(m.engagement), profile_views: Number(m.profile_views),
    }));
    const { kpis, trend } = counterViews(provider, rows, live?.counters);
    for (const [name, label] of Object.entries(kpis ? provider.insightsPeriodKpis : {}) as [keyof Totals, string][]) {
      const had = previous[name] > 0;
      kpis!.push({ key: name, label, value: totals[name], change: had ? totals[name] - previous[name] : null, since: null, change_label: had ? `vs previous ${days}d` : `in ${days}d` });
      trend!.push({ key: name, label: `${label} (by post date)`, points: daily.map((d) => ({ date: d.date, value: d[name] })) });
    }
    return {
      supported: true,
      requirement: null,
      kpis,
      trend,
      totals,
      previous,
      daily,
      note: live?.note ?? remembered?.note ?? null,
      stale: !live && !defer,
      deferred: defer,
      unavailable: unavailable ?? live?.unavailable ?? null,
      extra: remembered?.extra ?? [],
      breakdowns: remembered?.breakdowns ?? [],
      extras_from: !live || live.partial ? (remembered?.at ?? null) : null,
    };
  }

  /** The live read with its protections: token refresh, back-off while throttled, and the "reconnect" flag. */
  private async fetch(provider: Provider, row: integrations, from: Date, to: Date, force: boolean, hasExtras: boolean): Promise<{ live: PageInsights | null; unavailable: Unavailable | null }> {
    const circuit = `insights:circuit:${row.id}`;
    const auth = `insights:auth:${row.id}`;
    if (force && (await this.cache.add(`insights:forced:${row.id}`, true, FORCE_COOLDOWN))) await this.cache.forget(circuit);
    const open = await this.cache.get<Unavailable>(circuit);
    // With nothing stored to show, trying is better than an empty page.
    if (open && hasExtras) return { live: null, unavailable: open };

    let connection: Connection = this.store.open(row);
    if (connection.token_expiration && connection.token_expiration < new Date()) {
      try {
        connection = await provider.refreshToken(connection);
      } catch (e) {
        this.log.warn(`Token refresh failed for ${row.id}: ${(e as Error).message}`);
        const unavailable = { reason: "auth", message: "This connection has expired and could not be renewed. Reconnect the account to resume insights.", retry_at: null };
        await this.cache.put(auth, unavailable.message, AUTH_TTL);
        return { live: null, unavailable };
      }
    }
    try {
      const live = await provider.fetchPageInsights(connection, from, to);
      if (live) await this.cache.forget(auth);
      return { live, unavailable: null };
    } catch (e) {
      this.log.warn(`Insights failed for ${row.id}: ${(e as Error).message}`);
      if (!(e instanceof InsightsUnavailable)) return { live: null, unavailable: null };
      const unavailable = { reason: e.reason, message: e.message, retry_at: e.retryAt?.toISOString() ?? null };
      if (e.reason === "auth") await this.cache.put(auth, e.message, AUTH_TTL);
      if (e.reason === "throttled" && e.retryAt) await this.cache.put(circuit, unavailable, Math.max(60, (e.retryAt.getTime() - Date.now()) / 1000));
      return { live: null, unavailable };
    }
  }

  /** TikTok is slow, so its stored cards are shown at once and refreshed behind the scenes. */
  async canDefer(row: integrations): Promise<boolean> {
    return row.identifier === "tiktok_page_insights" && (await this.cache.get(`insights:last-extras:${this.accountKey(row)}`)) !== null;
  }

  async beginRefresh(row: integrations): Promise<boolean> {
    const key = this.accountKey(row);
    const extras = await this.cache.get<Extras>(`insights:last-extras:${key}`);
    if (!extras || Date.now() - Date.parse(extras.at) < 120_000 || (await this.cache.get(`insights:cooldown:${key}`))) return false;
    return this.cache.add(`insights:refreshing:${key}`, true, 180);
  }

  async isRefreshing(row: integrations): Promise<boolean> {
    return (await this.cache.get(`insights:refreshing:${this.accountKey(row)}`)) !== null;
  }

  async backgroundRefresh(integrationId: string, days: number): Promise<void> {
    const row = await this.db.integrations.findFirst({ where: { id: integrationId } });
    if (!row) return;
    try {
      await this.read(row, days);
    } finally {
      const key = this.accountKey(row);
      await this.cache.put(`insights:cooldown:${key}`, true, 30);
      await this.cache.forget(`insights:refreshing:${key}`);
    }
  }

  private async save(row: integrations, key: string, result: PageInsights): Promise<void> {
    const write = async (date: string, values: Partial<Omit<page_metrics, "counters">> & { counters?: Record<string, number> }) => {
      const data = { ...values, integration_id: row.id, organization_id: row.organization_id, fetched_at: new Date() };
      const id = { account_key: key, date: new Date(date) };
      await this.db.page_metrics.upsert({ where: { account_key_date: id }, create: { ...data, ...id }, update: data });
    };
    const numbers = (m: Partial<DailyMetrics>) =>
      ({ reach: big(m.reach), impressions: big(m.impressions), engagement: big(m.engagement), profile_views: big(m.profile_views) });
    for (const { date, ...metrics } of result.daily) await write(date, numbers(metrics));
    await write(iso(new Date()), {
      followers: big(result.totals.followers),
      ...(result.counters ? { counters: result.counters } : {}),
      ...(result.daily.length ? {} : numbers(result.totals)),
    });
  }

  private stored(key: string, from: Date, to: Date): Promise<page_metrics[]> {
    return this.db.page_metrics.findMany({ where: { account_key: key, date: { gte: startOfDay(from.getTime()), lte: startOfDay(to.getTime()) } }, orderBy: { date: "asc" } });
  }

  /** The platform account, not the card: history survives removing and adding the card again. */
  accountKey(row: integrations): string {
    return this.provider(row)?.insightsAccountKey(row) ?? `${row.identifier}:${row.provider_identifier || row.id}`;
  }

  private provider(row: integrations): Provider | null {
    return this.registry.has(row.identifier) ? this.registry.get(row.identifier) : null;
  }
}

const big = (value: number | undefined): bigint => BigInt(Math.trunc(value ?? 0));

function mergeByKey<T extends { key: string }>(old: T[], fresh: T[]): T[] {
  return [...new Map([...old, ...fresh].map((c) => [c.key, c])).values()];
}

function sumRows(rows: page_metrics[]): Totals {
  const sum = (k: "reach" | "impressions" | "engagement" | "profile_views") => rows.reduce((n, r) => n + Number(r[k]), 0);
  return { followers: Number(rows.at(-1)?.followers ?? 0), reach: sum("reach"), impressions: sum("impressions"), engagement: sum("engagement"), profile_views: sum("profile_views") };
}

/** Tiles and lines for platforms that only report lifetime counters: growth comes from our daily copies. */
function counterViews(provider: Provider, rows: page_metrics[], live?: Record<string, number>): { kpis: Kpi[] | null; trend: Trend[] | null } {
  const labels = Object.entries(provider.insightsCounters);
  if (!labels.length) return { kpis: null, trend: null };
  const days = rows.map((r) => ({ date: iso(r.date), counters: (r.counters ?? {}) as Record<string, number> })).filter((d) => Object.keys(d.counters).length);
  const last = live ?? days.at(-1)?.counters ?? {};
  const comparable = days.length >= 2;
  const kpis: Kpi[] = [];
  const trend: Trend[] = [];
  for (const [key, label] of labels) {
    const value = last[key] ?? 0;
    const first = days[0]?.counters[key];
    kpis.push({ key, label, value, change: comparable && first !== undefined ? value - first : null, since: comparable ? days[0].date : null });
    const points = days.map((d) => ({ date: d.date, value: d.counters[key] ?? 0 }));
    const gains = points.slice(1).map((p, i) => ({ date: p.date, value: p.value - points[i].value }));
    trend.push({ key, label, points }, { key: `${key}_daily`, label: `Daily change: ${label.toLowerCase()}`, points: gains });
  }
  return { kpis, trend };
}
