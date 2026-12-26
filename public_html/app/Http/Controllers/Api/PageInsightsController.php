<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Jobs\RefreshTikTokPageInsightsJob;
use App\Services\IntegrationService;
use App\Services\PageInsightsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PageInsightsController extends Controller
{
    public function __construct(
        private readonly PageInsightsService $insights,
        private readonly IntegrationService $integrationService,
    ) {}

    /** Connections in the org, each flagged supported / not-yet-supported. */
    public function accounts(): JsonResponse
    {
        return response()->json([
            'accounts' => $this->insights->accounts($this->currentOrg()->id),
        ]);
    }

    /** Insights for one connection over the requested window. */
    public function show(Request $request, string $integrationId): JsonResponse
    {
        $org         = $this->currentOrg();
        $integration = $this->integrationService->findOrFail($integrationId);

        abort_unless($integration->organization_id === $org->id, 404);

        $days = (int) $request->query('days', 30);
        $days = max(7, min($days, 90)); // Meta retains ~90 days; anything longer comes from our snapshots

        $deferTikTok = $integration->identifier === 'tiktok_page_insights'
            && ! $request->boolean('force')
            && $this->insights->hasCachedExtras($integration);

        $result = $this->insights->forIntegration(
            $integration,
            $days,
            $request->boolean('force'),
            $deferTikTok,
        );

        if ($deferTikTok && $this->insights->beginDeferredRefresh($integration)) {
            RefreshTikTokPageInsightsJob::dispatch($integration->id, $days);
        }

        return response()->json([
            'integration' => $integration->only(['id', 'name', 'identifier', 'username', 'profile_picture']),
            'days'        => $days,
            'fetched_at'  => now()->toIso8601String(),
            'refreshing'  => $deferTikTok && $this->insights->deferredRefreshInProgress($integration),
        ] + $result)
            // These numbers change minute to minute — never let a browser or
            // proxy serve a remembered copy in place of a live read.
            ->header('Cache-Control', 'no-store, no-cache, must-revalidate')
            ->header('Pragma', 'no-cache');
    }

    private function currentOrg(): \App\Models\Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');

        return $org;
    }
}
