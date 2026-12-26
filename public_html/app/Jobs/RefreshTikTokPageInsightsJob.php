<?php

namespace App\Jobs;

use App\Models\Integration;
use App\Services\PageInsightsService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

/** Refresh one cached TikTok Page Insights connection outside the web request. */
class RefreshTikTokPageInsightsJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 1;
    public int $timeout = 180;

    public function __construct(
        public readonly string $integrationId,
        public readonly int $days,
    ) {}

    public function handle(PageInsightsService $insights): void
    {
        $integration = Integration::find($this->integrationId);
        if (! $integration || $integration->identifier !== 'tiktok_page_insights') {
            return;
        }

        try {
            $insights->forIntegration($integration, $this->days);
        } catch (\Throwable $e) {
            Log::warning('TikTok Page Insights background refresh failed', [
                'integration' => $integration->id,
                'error' => $e->getMessage(),
            ]);
        } finally {
            $insights->finishDeferredRefresh($integration);
        }
    }
}
