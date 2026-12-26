<?php

namespace App\Services;

use App\Integrations\AbstractIntegration;
use App\Integrations\IntegrationManager;
use App\Integrations\Support\InsightsUnavailable;
use App\Models\Integration;
use App\Models\PageMetric;
use App\Repositories\IntegrationRepository;
use Carbon\CarbonInterface;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;

/**
 * Account/page-level insights — the "Page Insights" tab under Marketing.
 *
 * Strategy is live-fetch-plus-snapshot: every read hits the platform for
 * freshness and writes the result into page_metrics, so the local history
 * outlives the platforms' own retention windows (Meta keeps ~90 days). When a
 * live call fails we serve the stored rows instead of an error, because stale
 * numbers beat an empty dashboard.
 */
class PageInsightsService
{
    public function __construct(
        private readonly IntegrationManager $manager,
    ) {}

    /**
     * Every organic connection in the org, each tagged with whether insights
     * are actually available for it. Unsupported ones are still returned —
     * the UI shows them with the reason, rather than hiding the platform.
     *
     * @return array<int, array<string,mixed>>
     */
    public function accounts(string $orgId): array
    {
        // ONLY dedicated analytics connections — the cards from the
        // Integrations page's Analytics section. Posting connections never
        // appear here any more, even as a fallback: the picker mirrors exactly
        // what the user connected for insights, nothing inferred.
        return Integration::where('organization_id', $orgId)
            ->whereIn('identifier', IntegrationRepository::INSIGHTS_IDENTIFIERS)
            // Disabled means disabled: the card leaves the picker entirely and
            // nothing polls the platform until it is enabled again.
            ->where('disabled', false)
            ->orderBy('identifier')
            ->get()
            // The same account connected twice (e.g. a duplicated insights
            // card) would otherwise appear twice; one card per account.
            ->unique(fn (Integration $integration) => $this->accountKey($integration))
            ->map(function (Integration $integration) {
                $provider = $this->providerFor($integration);

                return [
                    'id'              => $integration->id,
                    'name'            => $integration->name,
                    'identifier'      => $integration->identifier,
                    // What the user should see: the platform, never the
                    // internal connection identifier.
                    'platform'        => $provider?->insightsPlatform() ?? $integration->identifier,
                    'username'        => $integration->username,
                    'profile_picture' => $integration->profile_picture,
                    'disabled'        => (bool) $integration->disabled,
                    'supported'       => $provider?->supportsPageInsights() ?? false,
                    'needs_reconnect' => $this->needsReconnect($integration),
                    'requirement'     => $provider?->supportsPageInsights()
                        ? null
                        : ($provider?->pageInsightsRequirement() ?? 'This platform is not supported yet.'),
                ];
            })
            ->values()
            ->all();
    }

    /**
     * A remembered auth failure, or a token that has expired with no refresh
     * token to renew it — either way the user has to reconnect.
     */
    private function needsReconnect(Integration $integration): ?string
    {
        $flagged = Cache::get($this->authKey($integration));

        if (is_string($flagged)) {
            return $flagged;
        }

        if (\App\Integrations\Support\MetaGrantCheck::lostFor($integration) !== null) {
            return 'A later Meta login removed access to this account. Reconnect it and tick it again (or choose "All current and future").';
        }

        return $integration->token_expiration?->isPast() && ! $integration->refresh_token
            ? 'This connection has expired. Reconnect the account to resume insights.'
            : null;
    }

    /**
     * Insights for one connection over the last $days days, with the previous
     * window of equal length included so the UI can show deltas.
     *
     * @return array<string,mixed>
     */
    public function forIntegration(Integration $integration, int $days = 30, bool $force = false, bool $deferLive = false): array
    {
        $provider = $this->providerFor($integration);

        // A disabled connection must make NO platform calls — not the live
        // fetch, not the token refresh. Without this guard, Disable only
        // changed how the card looked while everything kept polling.
        if ($integration->disabled) {
            return [
                'supported'   => false,
                'requirement' => 'This connection is disabled. Enable it on the Integrations page to resume insights.',
                'totals'      => $this->emptyTotals(),
                'previous'    => $this->emptyTotals(),
                'daily'       => [],
                'note'        => null,
                'stale'       => false,
                'unavailable' => null,
                'extra'       => [],
                'breakdowns'  => [],
                'extras_from' => null,
            ];
        }

        if (! $provider || ! $provider->supportsPageInsights()) {
            return [
                'supported'   => false,
                'requirement' => $provider?->pageInsightsRequirement() ?? 'This platform is not supported yet.',
                'totals'      => $this->emptyTotals(),
                'previous'    => $this->emptyTotals(),
                'daily'       => [],
                'note'        => null,
                'stale'       => false,
                'unavailable' => null,
                'extra'       => [],
                'breakdowns'  => [],
                'extras_from' => null,
            ];
        }

        $to   = Carbon::now()->endOfDay();
        $from = Carbon::now()->subDays($days - 1)->startOfDay();

        // Short-lived tokens (YouTube's expire hourly) would otherwise fail the
        // fetch and silently fall back to stored numbers. Same guard the
        // publishing job uses before it talks to a provider.
        $expiredAndUnrefreshable = false;

        if ($integration->token_expiration?->isPast()) {
            try {
                $integration = $provider->refreshToken($integration);
            } catch (\Throwable $e) {
                // An expired token the platform refuses to refresh means the
                // connection is dead until someone reconnects it. Calling on
                // anyway just burns quota for a guaranteed failure — and the
                // resulting error is often a bare 500 that would be misread as
                // a transient platform fault rather than an auth problem.
                $expiredAndUnrefreshable = true;

                Log::warning('Page insights token refresh failed', [
                    'integration' => $integration->id,
                    'error'       => $e->getMessage(),
                ]);
            }
        }

        // An explicit Refresh may retry through an open breaker: the back-off
        // is our estimate of when the platform will recover, and a user who can
        // see stale data should not be held to a guess. Rate limited so holding
        // the button cannot undo the protection it is bypassing.
        if ($force && $this->allowForcedRetry($integration)) {
            Cache::forget($this->circuitKey($integration));
        }

        $live        = null;
        $unavailable = $this->openCircuit($integration);

        // The breaker exists to avoid hammering a throttled platform while we
        // still have something to display. If there is nothing cached to fall
        // back on, showing an empty panel is the worse outcome — try anyway.
        if ($unavailable !== null && ! Cache::has($this->lastExtrasKey($integration))) {
            $unavailable = null;
        }

        if ($unavailable === null && $expiredAndUnrefreshable) {
            $unavailable = [
                'reason'   => InsightsUnavailable::AUTH,
                'message'  => 'This connection has expired and could not be renewed. Reconnect the account to resume insights.',
                'retry_at' => null,
            ];
        }

        if ($unavailable === null && ! $deferLive) {
            try {
                $live = $provider->fetchPageInsights($integration, $from, $to);
            } catch (InsightsUnavailable $e) {
                // A reason we can explain. Throttling also trips the breaker so
                // we stop calling until the platform says it is worth retrying —
                // Meta documents that retrying into a throttle extends the block.
                $unavailable = [
                    'reason'   => $e->reason,
                    'message'  => $e->getMessage(),
                    'retry_at' => $e->retryAt?->toIso8601String(),
                ];

                if ($e->reason === InsightsUnavailable::THROTTLED && $e->retryAt !== null) {
                    Cache::put(
                        $this->circuitKey($integration),
                        $unavailable,
                        max(60, $e->retryAt->diffInSeconds(Carbon::now())),
                    );
                }

                Log::warning('Page insights unavailable', [
                    'integration' => $integration->id,
                    'reason'      => $e->reason,
                    'retry_at'    => $unavailable['retry_at'],
                ]);
            } catch (\Throwable $e) {
                Log::warning('Page insights fetch failed', [
                    'integration' => $integration->id,
                    'error'       => $e->getMessage(),
                ]);
            }
        }

        if ($live !== null) {
            $this->store($integration, $live);
        }

        // Merge card by card rather than all-or-nothing. A partial fetch (one
        // throttled endpoint out of several) refreshes what it could read and
        // leaves the rest of the remembered set intact — so a card seen once
        // keeps showing instead of disappearing on the next partial fetch.
        $remembered = Cache::get($this->lastExtrasKey($integration), []);

        if ($live !== null) {
            $remembered = [
                'extra'      => $this->mergeByKey($remembered['extra'] ?? [], $live['extra'] ?? []),
                'breakdowns' => $this->mergeByKey($remembered['breakdowns'] ?? [], $live['breakdowns'] ?? []),
                'note'       => $live['note'] ?? ($remembered['note'] ?? null),
                'at'         => Carbon::now()->toIso8601String(),
            ];

            Cache::put($this->lastExtrasKey($integration), $remembered, self::LAST_EXTRAS_TTL);
        }

        // Remember an auth failure so the account picker can flag the connection
        // without every page load having to discover it again; clear it the
        // moment a fetch succeeds.
        if (($unavailable['reason'] ?? null) === InsightsUnavailable::AUTH) {
            Cache::put($this->authKey($integration), $unavailable['message'], self::AUTH_FLAG_TTL);
        } elseif ($live !== null) {
            Cache::forget($this->authKey($integration));
        }

        // Read back from the DB either way: it merges today's live numbers with
        // the history the nightly job accumulated, which the platform itself
        // can no longer serve.
        $daily    = $this->storedDaily($integration, $from, $to);
        $previous = $this->storedTotals(
            $integration,
            (clone $from)->subDays($days),
            (clone $from)->subSecond(),
        );

        // Live values win, but a metric the provider could not read this time
        // (a throttled endpoint, say) falls back to the stored snapshot rather
        // than being reported as zero.
        $totals = ($live['totals'] ?? []) + $this->storedTotals($integration, $from, $to);



        // A partial fetch still has a reason worth showing.
        $unavailable ??= $live['unavailable'] ?? null;

        // Platforms that report lifetime counters instead of the shared KPIs
        // get tiles and trend lines built from the daily counter snapshots.
        [$kpis, $trend] = $this->counterViews($integration, $provider, $from, $to, $live['counters'] ?? null);

        // Window metrics (e.g. X impressions) next to the counters.
        if ($kpis !== null) {
            foreach ($provider->insightsPeriodKpis() as $key => $label) {
                $value = (int) ($totals[$key] ?? 0);
                $prev  = (int) ($previous[$key] ?? 0);
                $kpis[] = [
                    'key'          => $key,
                    'label'        => $label,
                    'value'        => $value,
                    'change'       => $prev > 0 ? $value - $prev : null,
                    'since'        => null,
                    'change_label' => $prev > 0 ? 'vs previous '.$days.'d' : 'in '.$days.'d',
                ];
                $trend[] = [
                    'key'    => $key,
                    'label'  => $label.' (by post date)',
                    'points' => array_map(fn (array $d) => ['date' => $d['date'], 'value' => (int) ($d[$key] ?? 0)], $daily),
                ];
            }
        }

        return [
            'supported'   => true,
            'requirement' => null,
            'kpis'        => $kpis,
            'trend'       => $trend,
            'totals'      => $totals,
            'previous'    => $previous,
            'daily'       => $daily,
            'note'        => $live['note'] ?? ($remembered['note'] ?? null),
            'stale'       => $live === null && ! $deferLive,
            'deferred'    => $deferLive,
            // Why the live read did not happen, when we can say. Null means the
            // numbers are fresh, or that the platform simply had nothing to add.
            'unavailable' => $unavailable,
            // Window aggregates and dimensional rollups have no per-day
            // snapshot, so they cannot come from page_metrics. When the live
            // call fails we serve the last set we held rather than an empty
            // panel — otherwise a throttle looks like the metrics vanished,
            // and the "last ones retrieved" banner would be untrue.
            // Always the merged view: freshest of everything ever retrieved.
            'extra'       => $remembered['extra'] ?? ($live['extra'] ?? []),
            'breakdowns'  => $remembered['breakdowns'] ?? ($live['breakdowns'] ?? []),
            'extras_from' => ($live === null || ($live['partial'] ?? false))
                ? ($remembered['at'] ?? null)
                : null,
        ];
    }

    /** Whether the last full platform response can paint a TikTok view immediately. */
    public function hasCachedExtras(Integration $integration): bool
    {
        $cached = Cache::get($this->lastExtrasKey($integration));

        return is_array($cached) && (! empty($cached['extra']) || ! empty($cached['breakdowns']));
    }

    /** Acquire a short-lived, per-account background refresh slot. */
    public function beginDeferredRefresh(Integration $integration): bool
    {
        if (! $this->hasCachedExtras($integration) || ! $this->cachedExtrasNeedRefresh($integration)) {
            return false;
        }

        if (Cache::has($this->deferredCooldownKey($integration))) {
            return false;
        }

        return Cache::add($this->deferredRefreshKey($integration), true, now()->addMinutes(3));
    }

    public function deferredRefreshInProgress(Integration $integration): bool
    {
        return (bool) Cache::get($this->deferredRefreshKey($integration));
    }

    public function finishDeferredRefresh(Integration $integration): void
    {
        Cache::forget($this->deferredRefreshKey($integration));
        // Avoid a queue storm when TikTok is temporarily unavailable.
        Cache::put($this->deferredCooldownKey($integration), true, now()->addSeconds(30));
    }

    /**
     * Persist a live result as today's snapshot, plus any dated rows the
     * platform returned for earlier days in the window.
     *
     * @param  array<string,mixed>  $result
     */
    public function store(Integration $integration, array $result): void
    {
        $totals = $result['totals'] ?? [];

        foreach (($result['daily'] ?? []) as $row) {
            if (empty($row['date'])) {
                continue;
            }

            $this->upsert($integration, $row['date'], [
                'reach'         => (int) ($row['reach'] ?? 0),
                'impressions'   => (int) ($row['impressions'] ?? 0),
                'engagement'    => (int) ($row['engagement'] ?? 0),
                'profile_views' => (int) ($row['profile_views'] ?? 0),
            ]);
        }

        // Followers is a stock: record today's value so a trend can be built
        // from snapshots, since no platform backfills follower history.
        $today = Carbon::now()->toDateString();
        $counters = array_map('intval', array_filter(
            (array) ($result['counters'] ?? []),
            'is_numeric',
        ));
        $this->upsert($integration, $today, [
            'followers' => (int) ($totals['followers'] ?? 0),
        ] + ($counters ? ['counters' => $counters] : []) + (empty($result['daily']) ? [
            'reach'         => (int) ($totals['reach'] ?? 0),
            'impressions'   => (int) ($totals['impressions'] ?? 0),
            'engagement'    => (int) ($totals['engagement'] ?? 0),
            'profile_views' => (int) ($totals['profile_views'] ?? 0),
        ] : []));
    }

    /** @param array<string,mixed> $values */
    private function upsert(Integration $integration, string $date, array $values): void
    {
        // Keyed on the platform account, so history survives a disconnect and
        // reconnect of the same page. integration_id is still recorded, but as
        // a pointer to the current connection rather than the identity.
        PageMetric::updateOrCreate(
            ['account_key' => $this->accountKey($integration), 'date' => $date],
            $values + [
                'integration_id'  => $integration->id,
                'organization_id' => $integration->organization_id,
                'fetched_at'      => Carbon::now(),
            ],
        );
    }

    /** Stable platform-account identity for this connection. */
    private function accountKey(Integration $integration): string
    {
        $provider = $this->providerFor($integration);

        return $provider?->insightsAccountKey($integration)
            ?? $integration->identifier.':'.($integration->provider_identifier ?: $integration->id);
    }

    /**
     * KPI tiles and trend series for a provider's lifetime counters. Each tile
     * carries the latest value and the change across the snapshots inside the
     * window (null until there are two days of history to compare).
     *
     * @param  array<string,int>|null  $liveCounters
     * @return array{0: array<int,array<string,mixed>>|null, 1: array<int,array<string,mixed>>|null}
     */
    private function counterViews(Integration $integration, AbstractIntegration $provider, CarbonInterface $from, CarbonInterface $to, ?array $liveCounters): array
    {
        $labels = $provider->insightsCounters();
        if (! $labels) {
            return [null, null];
        }

        $rows = PageMetric::where('account_key', $this->accountKey($integration))
            ->whereBetween('date', [$from->toDateString(), $to->toDateString()])
            ->orderBy('date')
            ->get()
            ->filter(fn (PageMetric $m) => is_array($m->counters) && $m->counters !== []);

        $first = $rows->first()?->counters ?? [];
        $last  = $liveCounters ?? ($rows->last()?->counters ?? []);

        $kpis = [];
        $trend = [];
        foreach ($labels as $key => $label) {
            $value = (int) ($last[$key] ?? 0);
            $kpis[] = [
                'key'    => $key,
                'label'  => $label,
                'value'  => $value,
                'change' => $rows->count() >= 2 && isset($first[$key]) ? $value - (int) $first[$key] : null,
                'since'  => $rows->count() >= 2 ? $rows->first()->date->toDateString() : null,
            ];

            $points = $rows->map(fn (PageMetric $m) => [
                'date'  => $m->date->toDateString(),
                'value' => (int) ($m->counters[$key] ?? 0),
            ])->values()->all();

            $trend[] = ['key' => $key, 'label' => $label, 'points' => $points];

            // Day-over-day gains read better than a flat cumulative line for
            // slow-moving counters, so offer both.
            $gains = [];
            for ($i = 1; $i < count($points); $i++) {
                $gains[] = ['date' => $points[$i]['date'], 'value' => $points[$i]['value'] - $points[$i - 1]['value']];
            }
            $trend[] = ['key' => $key.'_daily', 'label' => 'Daily change: '.strtolower($label), 'points' => $gains];
        }

        return [$kpis, $trend];
    }

    /** @return array<int, array<string,mixed>> */
    private function storedDaily(Integration $integration, CarbonInterface $from, CarbonInterface $to): array
    {
        return PageMetric::where('account_key', $this->accountKey($integration))
            ->whereBetween('date', [$from->toDateString(), $to->toDateString()])
            ->orderBy('date')
            ->get()
            ->map(fn (PageMetric $m) => [
                'date'          => $m->date->toDateString(),
                'followers'     => $m->followers,
                'reach'         => $m->reach,
                'impressions'   => $m->impressions,
                'engagement'    => $m->engagement,
                'profile_views' => $m->profile_views,
            ])
            ->all();
    }

    /** @return array<string,int> */
    private function storedTotals(Integration $integration, CarbonInterface $from, CarbonInterface $to): array
    {
        $rows = PageMetric::where('account_key', $this->accountKey($integration))
            ->whereBetween('date', [$from->toDateString(), $to->toDateString()])
            ->orderBy('date')
            ->get();

        if ($rows->isEmpty()) {
            return $this->emptyTotals();
        }

        return [
            'followers'     => (int) $rows->last()->followers,
            'reach'         => (int) $rows->sum('reach'),
            'impressions'   => (int) $rows->sum('impressions'),
            'engagement'    => (int) $rows->sum('engagement'),
            'profile_views' => (int) $rows->sum('profile_views'),
        ];
    }

    /** @return array<string,int> */
    private function emptyTotals(): array
    {
        return [
            'followers'     => 0,
            'reach'         => 0,
            'impressions'   => 0,
            'engagement'    => 0,
            'profile_views' => 0,
        ];
    }

    /**
     * The open-circuit record for this connection, or null when calls may
     * proceed. Set only by throttling, and only until the platform's own stated
     * retry time.
     *
     * @return array<string,mixed>|null
     */
    private function openCircuit(Integration $integration): ?array
    {
        $open = Cache::get($this->circuitKey($integration));

        return is_array($open) ? $open : null;
    }

    private function circuitKey(Integration $integration): string
    {
        return "insights:circuit:{$integration->id}";
    }

    /** Shortest gap between two forced retries of the same connection. */
    private const FORCE_COOLDOWN = 60;

    /**
     * True at most once per cooldown window. Without this, a user clicking
     * Refresh repeatedly during a throttle would spend the very quota the
     * breaker exists to protect.
     */
    private function allowForcedRetry(Integration $integration): bool
    {
        $key = "insights:forced:{$integration->id}";

        if (Cache::get($key)) {
            return false;
        }

        Cache::put($key, true, self::FORCE_COOLDOWN);

        return true;
    }

    /** How long a "needs reconnecting" flag survives without being refreshed. */
    private const AUTH_FLAG_TTL = 60 * 60 * 24 * 30;

    private function authKey(Integration $integration): string
    {
        return "insights:auth:{$integration->id}";
    }

    /** Long enough to ride out a day-long throttle with room to spare. */
    private const LAST_EXTRAS_TTL = 60 * 60 * 24 * 7;

    /**
     * Overlay fresh cards onto remembered ones, matching on their `key`.
     *
     * @param  array<int, array<string,mixed>>  $old
     * @param  array<int, array<string,mixed>>  $new
     * @return array<int, array<string,mixed>>
     */
    private function mergeByKey(array $old, array $new): array
    {
        $merged = [];

        foreach ([...$old, ...$new] as $card) {
            if (isset($card['key'])) {
                $merged[$card['key']] = $card;
            }
        }

        return array_values($merged);
    }

    private function lastExtrasKey(Integration $integration): string
    {
        return 'insights:last-extras:'.$this->accountKey($integration);
    }

    private function deferredRefreshKey(Integration $integration): string
    {
        return 'insights:deferred-refresh:'.$this->accountKey($integration);
    }

    private function deferredCooldownKey(Integration $integration): string
    {
        return 'insights:deferred-cooldown:'.$this->accountKey($integration);
    }

    private function cachedExtrasNeedRefresh(Integration $integration): bool
    {
        $cached = Cache::get($this->lastExtrasKey($integration), []);
        $at = is_array($cached) ? ($cached['at'] ?? null) : null;

        if (! is_string($at)) {
            return true;
        }

        try {
            return Carbon::parse($at)->lt(now()->subMinutes(2));
        } catch (\Throwable) {
            return true;
        }
    }

    private function providerFor(Integration $integration): ?AbstractIntegration
    {
        if (! $this->manager->has($integration->identifier)) {
            return null;
        }

        $provider = $this->manager->forIntegration($integration);

        return $provider instanceof AbstractIntegration ? $provider : null;
    }
}
