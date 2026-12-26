<?php

namespace App\Integrations;

use App\Integrations\Contracts\IntegrationInterface;
use App\Models\Integration;
use App\Models\Post;

abstract class AbstractIntegration implements IntegrationInterface
{
    public function refreshToken(Integration $integration): Integration
    {
        // Default: no-op — providers override when refresh tokens are supported
        return $integration;
    }

    /**
     * Fetch engagement metrics for an already-published post.
     *
     * Returns null when this provider does not (yet) support insights — that
     * requires the platform's insights/analytics OAuth scopes. Providers that
     * support it should override and return an associative array of integer
     * metrics, e.g. ['reach'=>.., 'impressions'=>.., 'likes'=>.., 'comments'=>..,
     * 'shares'=>.., 'clicks'=>..].
     *
     * @return array<string,int>|null
     */
    public function fetchInsights(Integration $integration, Post $post): ?array
    {
        return null;
    }

    /**
     * Whether this provider can serve account/page-level insights with the
     * OAuth scopes the app currently requests. The UI uses this to decide
     * between rendering a dashboard and rendering the "not available yet"
     * placeholder — so it must reflect reality, not intent.
     */
    public function supportsPageInsights(): bool
    {
        return false;
    }

    /**
     * Human-readable reason page insights are unavailable, shown verbatim in
     * the Page Insights placeholder. Null when the provider supports them.
     */
    public function pageInsightsRequirement(): ?string
    {
        return 'This platform does not expose page insights with the permissions this app currently holds.';
    }

    /**
     * Fetch account/page-level insights for a date range.
     *
     * Returns null when unsupported or when the platform call fails — callers
     * fall back to whatever is already stored in page_metrics.
     *
     * Shape:
     *   [
     *     'totals' => ['followers'=>int,'reach'=>int,'impressions'=>int,'engagement'=>int,'profile_views'=>int],
     *     'daily'  => [['date'=>'YYYY-MM-DD','reach'=>int,'impressions'=>int,'engagement'=>int,'profile_views'=>int], ...],
     *     'note'   => ?string,  // caveat shown under the KPIs, e.g. "lifetime totals, not the selected range"
     *
     *     // Platform-specific scalars the five shared KPIs don't cover.
     *     // format: number|percent|duration_ms|duration_min|duration_sec
     *     'extra' => [['key'=>string,'label'=>string,'value'=>int|float,'format'=>string], ...],
     *
     *     // Dimensional data — audience demographics, traffic sources, rankings.
     *     // type: bar (single value per row) | table (columns + rows)
     *     'breakdowns' => [[
     *         'key'=>string, 'label'=>string, 'type'=>'bar'|'table',
     *         'rows'=>[['label'=>string,'value'=>int], ...],           // bar
     *         'columns'=>[string,...], 'records'=>[[mixed,...], ...],  // table
     *     ], ...],
     *   ]
     *
     * @return array{totals: array<string,int>, daily: array<int, array<string,mixed>>}|null
     */
    public function fetchPageInsights(Integration $integration, \DateTimeInterface $from, \DateTimeInterface $to): ?array
    {
        return null;
    }

    /**
     * Stable identity of the PLATFORM account behind this connection.
     *
     * Metric history is keyed on this rather than on the integration row id,
     * because that id is regenerated whenever a connection is removed and
     * re-added — which happens routinely, since tokens get revoked and expire.
     * Keying on the row id silently orphaned the accumulated history on every
     * reconnect, and no platform will backfill it.
     */
    /**
     * The PLATFORM this connection reports on, independent of which connection
     * type it is.
     *
     * A channel can be connected twice — once for publishing, once as a
     * dedicated insights connection — and both describe the same platform
     * account. Insight history and UI labels key on this, so swapping one for
     * the other neither orphans the accumulated history nor surfaces an
     * internal identifier like "linkedin_page_insights" to the user.
     */
    public function insightsPlatform(): string
    {
        return $this->identifier();
    }

    public function insightsAccountKey(Integration $integration): string
    {
        $account = $integration->provider_identifier ?: $integration->id;

        return $this->insightsPlatform().':'.$account;
    }

    /**
     * Lifetime counters this platform reports instead of the shared reach /
     * impressions / engagement / profile-views KPIs, as key => label. When
     * non-empty, fetchPageInsights() returns them under 'counters', they are
     * snapshotted daily, and the panel shows them (with growth over the
     * selected period) in place of the shared KPI row and trend metrics.
     *
     * @return array<string,string>
     */
    public function insightsCounters(): array
    {
        return [];
    }

    /**
     * Shared window metrics (keys of 'totals', e.g. impressions/engagement)
     * shown as KPI tiles beside the counters, compared with the previous
     * window, and charted from the stored daily rows. Only used together
     * with insightsCounters().
     *
     * @return array<string,string> key => label
     */
    public function insightsPeriodKpis(): array
    {
        return [];
    }

    /**
     * Raise a typed failure when a page-insights response is one we can explain
     * — throttling, revoked credentials, or a platform outage.
     *
     * Returning null from fetchPageInsights() still means "nothing to report";
     * this is for the cases the user can act on, or that should stop us calling
     * again for a while.
     */
    protected function guardInsightsResponse(\Illuminate\Http\Client\Response $response, string $platform): void
    {
        $failure = \App\Integrations\Support\InsightsUnavailable::fromResponse($response, $platform);

        if ($failure !== null) {
            throw $failure;
        }
    }

    public function mentions(Integration $integration, string $query): array
    {
        // Default: no mention autocomplete
        return [];
    }

    protected function buildPostingData(Integration $integration): array
    {
        return [
            'integration_id'       => $integration->id,
            'provider_identifier'  => $integration->provider_identifier,
            'username'             => $integration->username,
            'profile_picture'      => $integration->profile_picture,
        ];
    }
}
