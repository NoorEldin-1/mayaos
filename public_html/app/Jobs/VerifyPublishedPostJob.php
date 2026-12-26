<?php

namespace App\Jobs;

use App\Enums\PostState;
use App\Integrations\Contracts\VerifiesPublish;
use App\Integrations\IntegrationManager;
use App\Models\ErrorLog;
use App\Models\Post;
use App\Services\PostService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

/**
 * Follow-up for posts a platform accepted but hadn't finished processing when
 * ProcessScheduledPostJob stopped waiting (TikTok's ~20s window).
 *
 * Re-checks every INTERVAL_MINUTES. A late rejection flips the post from
 * PUBLISHED to ERROR with the platform's reason and sends the usual failure
 * notification; confirmation ends the checks. After MAX_CHECKS it gives up and
 * leaves the post as published — the platform has had ample time, and a post
 * that is merely slow should not be reported as failed.
 */
class VerifyPublishedPostJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public const INTERVAL_MINUTES = 2;
    public const MAX_CHECKS       = 15; // ≈ 30 minutes

    public int $tries   = 1;
    public int $timeout = 60;

    /** @param list<string> $publishIds ids the platform hasn't confirmed yet */
    public function __construct(
        private readonly string $postId,
        private readonly array $publishIds,
        private readonly int $check = 1,
    ) {}

    public function handle(IntegrationManager $manager, PostService $postService): void
    {
        $post = Post::with('integration', 'organization')->find($this->postId);

        // Nothing to verify if the post is gone or something else already
        // changed its state (e.g. it was re-published or marked failed).
        if (! $post || ! $post->integration || $post->state !== PostState::PUBLISHED) {
            return;
        }

        $provider = $manager->forIntegration($post->integration);
        if (! $provider instanceof VerifiesPublish) {
            return;
        }

        $integration = $post->integration;
        if ($integration->token_expiration?->isPast()) {
            $integration = $provider->refreshToken($integration);
        }

        $pending = [];

        foreach ($this->publishIds as $publishId) {
            try {
                $status = $provider->publishStatus($integration, $publishId);
            } catch (\Throwable $e) {
                // A transient API error is not a verdict on the post — check again later.
                Log::warning('Publish verification request failed', [
                    'post' => $post->id, 'publish_id' => $publishId, 'error' => $e->getMessage(),
                ]);
                $pending[] = $publishId;
                continue;
            }

            if ($status['state'] === 'failed') {
                $this->markFailed($post, $postService, $provider->name(), $status['reason'] ?? 'unknown reason');
                return;
            }

            if ($status['state'] === 'processing') {
                $pending[] = $publishId;
            }
        }

        if ($pending === []) {
            return; // every id confirmed
        }

        if ($this->check >= self::MAX_CHECKS) {
            Log::warning('Publish still unconfirmed after the verification window; leaving it as published', [
                'post' => $post->id, 'platform' => $integration->identifier, 'publish_ids' => $pending,
            ]);
            return;
        }

        self::dispatch($post->id, $pending, $this->check + 1)
            ->delay(now()->addMinutes(self::INTERVAL_MINUTES));
    }

    private function markFailed(Post $post, PostService $postService, string $platform, string $reason): void
    {
        $message = "{$platform} rejected the post after accepting it: {$reason}";

        ErrorLog::create([
            'message'         => $message,
            'platform'        => $post->integration->identifier,
            'organization_id' => $post->organization_id,
            'post_id'         => $post->id,
            'body'            => ['stage' => 'post-publish verification', 'check' => $this->check],
        ]);

        $postService->markError($post->id, $message);

        ProcessScheduledPostJob::notifyFailure($post->fresh(['integration', 'organization']), $message);
    }
}
