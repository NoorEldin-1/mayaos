<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ErrorLog;
use App\Models\Post;
use App\Services\IntegrationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class AnalyticsController extends Controller
{
    public function __construct(
        private readonly IntegrationService $integrationService,
    ) {}

    /**
     * Organization-level post statistics.
     */
    public function overview(Request $request): JsonResponse
    {
        $org  = $this->currentOrg();
        $days = (int) $request->query('days', 30);
        $from = now()->subDays($days);

        $total     = Post::where('organization_id', $org->id)->count();
        $published = Post::where('organization_id', $org->id)->where('state', 'PUBLISHED')->count();
        $errors    = Post::where('organization_id', $org->id)->where('state', 'ERROR')->count();
        $queued    = Post::where('organization_id', $org->id)->where('state', 'QUEUE')->count();

        $recentPublished = Post::where('organization_id', $org->id)
            ->where('state', 'PUBLISHED')
            ->where('published_at', '>=', $from)
            ->selectRaw('DATE(published_at) as date, COUNT(*) as count')
            ->groupBy('date')
            ->orderBy('date')
            ->get();

        return response()->json([
            'totals'          => compact('total', 'published', 'errors', 'queued'),
            'daily_published' => $recentPublished,
        ]);
    }

    /**
     * Per-integration analytics (delegated to the provider).
     */
    public function channel(string $integrationId): JsonResponse
    {
        $org         = $this->currentOrg();
        $integration = $this->integrationService->findOrFail($integrationId);

        abort_unless($integration->organization_id === $org->id, 404);

        $postStats = Post::where('integration_id', $integrationId)
            ->selectRaw('state, COUNT(*) as count')
            ->groupBy('state')
            ->pluck('count', 'state');

        return response()->json([
            'integration' => $integration->only(['id', 'name', 'identifier', 'username']),
            'post_stats'  => $postStats,
        ]);
    }

    /**
     * Error log for the organization.
     */
    public function errors(): JsonResponse
    {
        $org    = $this->currentOrg();
        $errors = ErrorLog::where('organization_id', $org->id)
            ->latest()
            ->paginate(50);

        return response()->json($errors);
    }

    private function currentOrg(): \App\Models\Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');
        return $org;
    }
}
