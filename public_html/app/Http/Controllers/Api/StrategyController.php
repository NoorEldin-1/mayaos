<?php

namespace App\Http\Controllers\Api;

use App\Enums\PostState;
use App\Http\Controllers\Controller;
use App\Jobs\ProcessScheduledPostJob;
use App\Jobs\RunStrategyPlanJob;
use App\Jobs\RunStrategyReviewJob;
use App\Models\MarketingStrategy;
use App\Models\Organization;
use App\Models\Post;
use App\Models\StrategyRun;
use App\Services\PostService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class StrategyController extends Controller
{
    public function __construct(private readonly PostService $posts) {}

    /** Current strategy for the org (null if not onboarded yet). */
    public function show(): JsonResponse
    {
        $org = $this->currentOrg();

        return response()->json(
            MarketingStrategy::where('organization_id', $org->id)->first(),
        );
    }

    /** Create or update the brand brief / goals (onboarding + edits). */
    public function save(Request $request): JsonResponse
    {
        $data = $request->validate([
            'brand_name'     => ['nullable', 'string', 'max:120'],
            'brand_voice'    => ['nullable', 'string', 'max:1000'],
            'audience'       => ['nullable', 'string', 'max:1000'],
            'goals'          => ['nullable', 'array'],
            'goals.*'        => ['string', 'max:200'],
            'pillars'        => ['nullable', 'array'],
            'pillars.*'      => ['string', 'max:120'],
            'channels'       => ['nullable', 'array'],
            'channels.*'     => ['string', 'max:50'],
            'weekly_cadence' => ['nullable', 'integer', 'min:1', 'max:21'],
            'autopilot'      => ['nullable', 'in:suggest,auto'],
            'image_enabled'  => ['nullable', 'boolean'],
            'image_count'    => ['nullable', 'integer', 'min:0'],
            'video_enabled'  => ['nullable', 'boolean'],
            'video_count'    => ['nullable', 'integer', 'min:0'],
            'video_seconds'  => ['nullable', 'integer', 'in:4,8,12'],
            'video_quality'  => ['nullable', 'in:720p,pro_1024p,pro_1080p'],
        ]);

        // Images + videos share the total posts (one media item per post), so the
        // combined count can't exceed total (cadence × channels). Images take
        // priority; video gets whatever posts remain.
        $total = (int) ($data['weekly_cadence'] ?? 4) * count($data['channels'] ?? []);
        if ($total > 0) {
            if (isset($data['image_count'])) {
                $data['image_count'] = min($data['image_count'], $total);
            }
            if (isset($data['video_count'])) {
                $data['video_count'] = min($data['video_count'], $total - (int) ($data['image_count'] ?? 0));
                $data['video_count'] = max(0, $data['video_count']);
            }
        }

        $org = $this->currentOrg();

        $strategy = MarketingStrategy::updateOrCreate(
            ['organization_id' => $org->id],
            $data,
        );

        return response()->json($strategy, 201);
    }

    /**
     * Kick off a planning run in the background; returns immediately.
     * The queue worker runs it, so multi-image plans complete reliably with no
     * web-request timeout. The client polls runStatus() until done.
     */
    public function plan(Request $request): JsonResponse
    {
        $org      = $this->currentOrg();
        $strategy = MarketingStrategy::where('organization_id', $org->id)->firstOrFail();

        if (empty($strategy->channels)) {
            return response()->json(['message' => 'Select at least one channel in your strategy first.'], 422);
        }

        $run = StrategyRun::create([
            'organization_id'       => $org->id,
            'marketing_strategy_id' => $strategy->id,
            'user_id'               => $request->user()->id,
            'type'                  => 'plan',
            'status'                => 'processing',
        ]);

        RunStrategyPlanJob::dispatch($run->id);

        return response()->json([
            'status'     => 'processing',
            'run_id'     => $run->id,
            'status_url' => url("/api/strategy/runs/{$run->id}"),
        ], 202);
    }

    /** Kick off a performance-review pass in the background. */
    public function review(Request $request): JsonResponse
    {
        $org      = $this->currentOrg();
        $strategy = MarketingStrategy::where('organization_id', $org->id)->firstOrFail();

        $run = StrategyRun::create([
            'organization_id'       => $org->id,
            'marketing_strategy_id' => $strategy->id,
            'user_id'               => $request->user()->id,
            'type'                  => 'review',
            'status'                => 'processing',
        ]);

        RunStrategyReviewJob::dispatch($run->id);

        return response()->json([
            'status'     => 'processing',
            'run_id'     => $run->id,
            'status_url' => url("/api/strategy/runs/{$run->id}"),
        ], 202);
    }

    /** Latest performance insights (most recent completed review run). */
    public function insights(): JsonResponse
    {
        $org = $this->currentOrg();

        $review = StrategyRun::where('organization_id', $org->id)
            ->where('type', 'review')
            ->where('status', 'done')
            ->latest()
            ->first();

        return response()->json($review);
    }

    /** Recent agent activity. */
    public function runs(): JsonResponse
    {
        $org = $this->currentOrg();

        return response()->json(
            StrategyRun::where('organization_id', $org->id)->latest()->limit(20)->get(),
        );
    }

    /** Poll a single run's status. */
    public function runStatus(string $id): JsonResponse
    {
        $org = $this->currentOrg();
        $run = StrategyRun::where('organization_id', $org->id)->findOrFail($id);

        return response()->json($run);
    }

    /** Agent-drafted posts awaiting approval. */
    public function drafts(): JsonResponse
    {
        $org = $this->currentOrg();

        $drafts = Post::where('organization_id', $org->id)
            ->where('source', 'agent')
            ->where('state', PostState::DRAFT)
            ->with('integration:id,name,identifier,username')
            ->orderBy('published_at')
            ->get();

        return response()->json($drafts);
    }

    /** Approve a draft → schedules it through the existing publish pipeline. */
    public function approve(string $id): JsonResponse
    {
        $org  = $this->currentOrg();
        $post = Post::where('organization_id', $org->id)->where('source', 'agent')->with('integration')->findOrFail($id);

        // Media guard: these platforms cannot publish without media, so block
        // approval rather than let it fail (or publish broken) at publish time.
        $platform = $post->integration?->identifier;
        $hasMedia = is_array($post->image) && count($post->image) > 0;

        if (in_array($platform, ['tiktok', 'instagram'], true) && ! $hasMedia) {
            return response()->json([
                'message' => ucfirst($platform) . ' posts require an image or video. Add media to this draft before approving.',
            ], 422);
        }
        if ($platform === 'youtube' && ! $hasMedia) {
            return response()->json([
                'message' => 'YouTube posts require a video. Attach a video to this draft before approving.',
            ], 422);
        }

        // If the scheduled time has already passed (or is missing), publish now
        // instead of queueing it in the past; otherwise schedule for its time.
        $isPast = $post->published_at === null || $post->published_at->isPast();
        $publishAt = $isPast ? now()->toDateTimeString() : $post->published_at->toDateTimeString();

        $post = $this->posts->schedule($post->id, $publishAt);

        if ($isPast) {
            try {
                ProcessScheduledPostJob::dispatchSync($post->id);
            } catch (\Throwable $e) {
                // The job marks the post ERROR with a friendly message; surface it.
                $post = $post->fresh('integration');
                return response()->json([
                    'message' => $post->error ?? $e->getMessage(),
                    'post'    => $post,
                ], 422);
            }
            $post = $post->fresh('integration');
        }

        return response()->json($post->load('integration'));
    }

    /** Reject (delete) a draft. */
    public function reject(string $id): JsonResponse
    {
        $org  = $this->currentOrg();
        $post = Post::where('organization_id', $org->id)->where('source', 'agent')->findOrFail($id);
        $post->delete();

        return response()->json(['deleted' => true]);
    }

    private function currentOrg(): Organization
    {
        $org = app('current.organization');
        abort_if($org === null, 422, 'Organization context is required.');
        return $org;
    }
}
