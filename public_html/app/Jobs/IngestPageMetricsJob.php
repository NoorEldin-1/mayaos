<?php

namespace App\Jobs;

use App\Models\Integration;
use App\Repositories\IntegrationRepository;
use App\Services\PageInsightsService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

/**
 * Nightly snapshot of account/page-level insights into page_metrics.
 *
 * This is what makes long-run trends possible: the platforms only serve a
 * short retention window (Meta ~90 days) and none of them backfill follower
 * counts at all, so the history has to be accumulated locally, one day at a
 * time. Providers without insights support return null and are skipped, so
 * the job is safe to run regardless of which permissions are approved.
 */
class IngestPageMetricsJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 2;
    public int $timeout = 600;

    public function handle(PageInsightsService $insights): void
    {
        // Mirrors PageInsightsService::accounts() — analytics-only connections
        // are snapshotted too, only ads and messaging are skipped.
        $manager = app(\App\Integrations\IntegrationManager::class);

        $integrations = Integration::whereNotIn('identifier', array_merge(
            IntegrationRepository::ADS_IDENTIFIERS,
            IntegrationRepository::MESSAGING_IDENTIFIERS,
        ))
            ->where('disabled', false)
            ->get()
            // One fetch per platform account. When posting and a dedicated
            // insights connection cover the same account they'd hit the same
            // endpoints twice — pure quota waste, which matters on LinkedIn's
            // daily caps. Dedicated connections are preferred as the fetcher.
            ->sortByDesc(fn (Integration $i) => in_array($i->identifier, IntegrationRepository::INSIGHTS_IDENTIFIERS, true))
            ->unique(function (Integration $i) use ($manager) {
                $provider = $manager->has($i->identifier) ? $manager->forIntegration($i) : null;

                return $provider instanceof \App\Integrations\AbstractIntegration
                    ? $i->organization_id.'|'.$provider->insightsAccountKey($i)
                    : $i->id;
            })
            ->values();

        $stored = 0;

        foreach ($integrations as $integration) {
            try {
                // A short window is enough for a nightly run and keeps the API
                // cost low — it also lets late-arriving platform data correct
                // the last few days. forIntegration() writes what it fetches.
                $result = $insights->forIntegration($integration, 7);
            } catch (\Throwable $e) {
                Log::warning('Page metric ingestion failed', [
                    'integration' => $integration->id,
                    'error'       => $e->getMessage(),
                ]);

                continue;
            }

            if ($result['supported'] && ! $result['stale']) {
                $stored++;
            }
        }

        Log::info('Page metric ingestion finished', [
            'checked' => $integrations->count(),
            'stored'  => $stored,
        ]);
    }
}
