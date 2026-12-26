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
 * Generates and attaches ONE Sora video to a single agent draft.
 *
 * Sora renders for a few minutes, so this job has a long timeout (600s) and the
 * queue's retry_after is set above it. One video per job keeps each render
 * isolated with its own timeout + retries. For autopilot, the post is scheduled
 * only after the video attaches. The attached media carries is_video so the
 * provider's findVideo() publishes it as a video.
 */
class GenerateDraftVideoJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries     = 2;
    public int $timeout   = 600;
    public array $backoff = [30];

    public function __construct(
        private readonly string $postId,
        private readonly string $prompt,
        private readonly int $seconds = 8,
        private readonly bool $autoSchedule = false,
        private readonly ?string $publishAt = null,
        private readonly ?string $model = null,
        private readonly ?string $size = null,
    ) {}

    public function handle(AiService $ai, MediaService $media, PostService $posts): void
    {
        $post = Post::find($this->postId);
        if (! $post) {
            return;
        }

        // Idempotency: skip if it already has media (e.g. on retry).
        if (! (is_array($post->image) && count($post->image) > 0)) {
            $bytes     = $ai->generateVideo($this->prompt, $this->seconds, $this->model, $this->size);
            $mediaItem = $media->uploadFromVideoBinary($bytes, $post->organization_id);
            $post->update(['image' => [[
                'id'       => $mediaItem->id,
                'url'      => $media->publicUrl($mediaItem),
                'path'     => $mediaItem->path,
                'is_video' => true,
            ]]]);
        }

        if ($this->autoSchedule && $this->publishAt && $post->fresh()->state === PostState::DRAFT) {
            $posts->schedule($post->id, $this->publishAt);
        }
    }

    public function failed(Throwable $e): void
    {
        // Video couldn't be generated after retries: the post stays a DRAFT with no
        // media. The approval guard blocks publishing it, so it never goes out broken.
        Log::warning('Draft video generation failed', ['post' => $this->postId, 'error' => $e->getMessage()]);
    }
}
