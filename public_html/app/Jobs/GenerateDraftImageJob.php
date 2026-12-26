<?php

namespace App\Jobs;

use App\Enums\PostState;
use App\Models\Post;
use App\Services\AiService;
use App\Services\MediaService;
use App\Services\PostService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Generates and attaches ONE image to a single agent draft.
 *
 * One image per job (timeout 150s < queue retry_after 300s) means a plan with
 * many required-media posts can never blow a single job's timeout — each image
 * runs and retries independently, so every TikTok/Instagram draft reliably gets
 * its image. For autopilot, the post is scheduled only after the image attaches.
 */
class GenerateDraftImageJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries     = 3;
    public int $timeout   = 150;
    public array $backoff = [10, 30];

    public function __construct(
        private readonly string $postId,
        private readonly string $prompt,
        private readonly bool $autoSchedule = false,
        private readonly ?string $publishAt = null,
    ) {}

    public function handle(AiService $ai, MediaService $media, PostService $posts): void
    {
        $post = Post::find($this->postId);
        if (! $post) {
            return;
        }

        // Idempotency: only generate if it doesn't already have media (e.g. on retry).
        if (! (is_array($post->image) && count($post->image) > 0)) {
            $bytes     = $ai->generateImage($this->prompt);
            $mediaItem = $media->uploadFromBinary($bytes, $post->organization_id);
            $post->update(['image' => [[
                'id'  => $mediaItem->id,
                'url' => $media->publicUrl($mediaItem),
            ]]]);
        }

        // Autopilot: now that media exists, it's safe to schedule for publishing.
        if ($this->autoSchedule && $this->publishAt && $post->fresh()->state === PostState::DRAFT) {
            $posts->schedule($post->id, $this->publishAt);
        }
    }

    public function failed(Throwable $e): void
    {
        // Image couldn't be generated after retries: the post stays a DRAFT with no
        // media. The approval guard blocks publishing it, so it never goes out broken.
        Log::warning('Draft image generation failed', ['post' => $this->postId, 'error' => $e->getMessage()]);
    }
}
