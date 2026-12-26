<?php

namespace App\Jobs;

use App\Enums\PostState;
use App\Integrations\AbstractIntegration;
use App\Integrations\IntegrationManager;
use App\Models\Post;
use App\Models\PostMetric;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

/**
 * Pulls real engagement metrics for recently published posts into post_metrics,
 * giving the Marketing Strategy agent something to learn from.
 *
 * NOTE: actual fetching depends on each provider implementing fetchInsights()
 * with the platform's insights OAuth scopes. Until those are added, providers
 * return null and that post is simply skipped — the job runs safely either way.
 */
class IngestPostMetricsJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 2;
    public int $timeout = 300;

    public function handle(IntegrationManager $manager): void
    {
        $posts = Post::where('state', PostState::PUBLISHED)
            ->whereNotNull('integration_id')
            ->where('published_at', '>=', now()->subDays(30))
            ->with('integration')
            ->get();

        $updated = 0;

        foreach ($posts as $post) {
            if (! $post->integration || $post->integration->disabled) {
                continue;
            }

            $provider = $manager->forIntegration($post->integration);
            if (! $provider instanceof AbstractIntegration) {
                continue;
            }

            try {
                $metrics = $provider->fetchInsights($post->integration, $post);
            } catch (\Throwable $e) {
                Log::warning('Metric ingestion failed', ['post' => $post->id, 'error' => $e->getMessage()]);
                continue;
            }

            if ($metrics === null) {
                continue; // provider has no insights support yet
            }

            PostMetric::updateOrCreate(
                ['post_id' => $post->id],
                array_merge(
                    ['integration_id' => $post->integration_id, 'fetched_at' => now()],
                    array_intersect_key($metrics, array_flip([
                        'reach', 'impressions', 'likes', 'comments', 'shares', 'clicks',
                    ])),
                ),
            );
            $updated++;
        }

        Log::info('IngestPostMetricsJob complete', ['posts_checked' => $posts->count(), 'metrics_updated' => $updated]);
    }
}
