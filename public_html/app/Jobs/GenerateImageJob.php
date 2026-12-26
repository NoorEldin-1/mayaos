<?php

namespace App\Jobs;

use App\Models\AiImageJob;
use App\Models\Media;
use App\Models\User;
use App\Services\AiService;
use App\Services\MediaService;
use App\Services\NotificationService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Throwable;

/**
 * Generates an AI image off the web request path.
 *
 * Timeout budget (worst case): OpenAI client (120s) < this job timeout (240s)
 * < queue retry_after (300s). That ordering guarantees a single slow attempt is
 * never killed early, and the queue never re-dispatches a job that is still
 * running. If every retry fails, failed() records a clean error — the user polls
 * a status endpoint, so they NEVER receive a 504 from a slow OpenAI call.
 */
class GenerateImageJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries     = 3;
    public int $timeout   = 240;
    public array $backoff = [15, 60]; // seconds to wait before retry 2 and 3

    public function __construct(private readonly string $jobRecordId) {}

    public function handle(AiService $ai, MediaService $media, NotificationService $notifications): void
    {
        $record = AiImageJob::find($this->jobRecordId);

        // Idempotency: a retry that fires after a successful run finds it done.
        if (! $record || $record->status === 'done') {
            return;
        }

        $bytes = $ai->generateImage($record->prompt);          // the slow call — no user waiting
        $item  = $media->uploadFromBinary($bytes, $record->organization_id);

        $record->update([
            'status'   => 'done',
            'media_id' => $item->id,
            'error'    => null,
        ]);

        if ($user = User::find($record->user_id)) {
            $notifications->notify(
                $user,
                'image_ready',
                'Your AI image is ready.',
                $media->publicUrl($item),
                ['job_id' => $record->id, 'media_id' => $item->id],
            );
        }
    }

    /**
     * Runs after all retries are exhausted or the job times out.
     * This is the worst-case landing spot: a clean, recorded failure.
     */
    public function failed(Throwable $e): void
    {
        $record = AiImageJob::find($this->jobRecordId);
        if (! $record) {
            return;
        }

        $record->update([
            'status' => 'failed',
            'error'  => $e->getMessage(),
        ]);

        if ($user = User::find($record->user_id)) {
            app(NotificationService::class)->notify(
                $user,
                'image_failed',
                'AI image generation failed. Please try again.',
                null,
                ['job_id' => $record->id],
            );
        }
    }
}
