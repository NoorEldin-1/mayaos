<?php

namespace App\Jobs;

use App\Enums\PostState;
use App\Integrations\IntegrationManager;
use App\Jobs\Plugs\ProcessPlugsJob;
use App\Mail\PostFailedMail;
use App\Mail\PostPublishedMail;
use App\Models\ErrorLog;
use App\Models\Post;
use App\Services\NotificationService;
use App\Services\PostService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Mail;
use Throwable;

class ProcessScheduledPostJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 3;
    public int $timeout = 120;

    public function __construct(private readonly string $postId) {}

    /** Longest a single publish may take (video processing polls included). */
    private const LOCK_SECONDS = 900;

    public function handle(PostService $postService, IntegrationManager $manager): void
    {
        // One publisher per post. "Post now" publishes inside the web request
        // while the every-minute posts:dispatch-scheduled sees the same post as
        // due (still QUEUE until the platform answers) and would publish it a
        // second time — the duplicate posts users saw. Whoever holds the lock
        // publishes; anyone else skips. The state is re-read after locking.
        $lock = Cache::lock('publish-post:'.$this->postId, self::LOCK_SECONDS);

        if (! $lock->get()) {
            return;
        }

        try {
            $this->publishOnce($postService, $manager);
        } finally {
            $lock->release();
        }
    }

    private function publishOnce(PostService $postService, IntegrationManager $manager): void
    {
        $post = Post::with('integration', 'organization')->find($this->postId);

        if (! $post || ! $post->integration) {
            return;
        }

        // Idempotency guard: only QUEUE posts should be dispatched.
        // Prevents double-publishing when retries fire after a partial success.
        if ($post->state !== PostState::QUEUE) {
            return;
        }

        if ($post->integration->disabled) {
            $postService->markError($post->id);
            return;
        }

        try {
            $provider = $manager->forIntegration($post->integration);

            // Refresh token if needed
            if ($post->integration->token_expiration?->isPast()) {
                $post->integration = $provider->refreshToken($post->integration);
            }

            $result = $provider->publish($post->integration, [
                'content'   => $post->content,
                'post_id'   => $post->id,
                'media'     => $post->image ?? [],
                // Per-platform publish options the user chose in the composer
                // (e.g. TikTok privacy level and interaction switches).
                'settings'  => $post->settings ?? [],
            ]);

            $postService->markPublished($post->id, [
                'release_id'  => $result['id']  ?? ($result['uri'] ?? null),
                'release_url' => $result['url'] ?? null,
            ]);

            $this->notifyPublished($post->fresh(['integration', 'organization']));

            // Some platforms (TikTok) keep processing after accepting the post
            // and can still reject it. Re-check anything left unconfirmed so a
            // late rejection turns the post into ERROR instead of a false success.
            if (! empty($result['verify'])) {
                VerifyPublishedPostJob::dispatch($post->id, array_values($result['verify']))
                    ->delay(now()->addMinutes(VerifyPublishedPostJob::INTERVAL_MINUTES));
            }

            ProcessPlugsJob::dispatch($post->id);
        } catch (Throwable $e) {
            ErrorLog::create([
                'message'         => $e->getMessage(),
                'platform'        => $post->integration->identifier ?? null,
                'organization_id' => $post->organization_id,
                'post_id'         => $post->id,
                'body'            => ['trace' => mb_substr($e->getTraceAsString(), 0, 2000)],
            ]);

            $postService->markError($post->id, $e->getMessage());

            self::notifyFailure($post->fresh(['integration', 'organization']), $e->getMessage());

            throw $e;
        }
    }

    private function notifyPublished(?Post $post): void
    {
        if (! $post) {
            return;
        }
        $user = $post->organization?->owner();
        if (! $user) {
            return;
        }

        if ($user->wantsEmail('post_published')) {
            Mail::to($user->email)->queue(new PostPublishedMail($post));
        }

        if ($user->wantsPush('post_published')) {
            app(NotificationService::class)->notify(
                $user,
                'post_published',
                'Your post on ' . ($post->integration->name ?? 'social media') . ' was published.',
                $post->release_url,
                ['post_id' => $post->id],
            );
        }
    }

    /** Email + bell notification for a failed post — also used by VerifyPublishedPostJob. */
    public static function notifyFailure(?Post $post, string $error): void
    {
        if (! $post) {
            return;
        }
        $user = $post->organization?->owner();
        if (! $user) {
            return;
        }

        if ($user->wantsEmail('post_failed')) {
            Mail::to($user->email)->queue(new PostFailedMail($post));
        }

        if ($user->wantsPush('post_failed')) {
            app(NotificationService::class)->notify(
                $user,
                'post_failed',
                'Post to ' . ($post->integration->name ?? 'social media') . ' failed: ' . \Illuminate\Support\Str::limit($error, 120),
                '/posts/' . $post->id,
                ['post_id' => $post->id, 'error' => $error],
            );
        }
    }

    public function failed(Throwable $_e): void
    {
        // ErrorLog already written in handle()'s catch; nothing extra to do here.
    }
}
