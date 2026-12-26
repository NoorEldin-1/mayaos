<?php

namespace App\Console\Commands;

use App\Jobs\ProcessScheduledPostJob;
use App\Services\PostService;
use Illuminate\Console\Command;

class DispatchScheduledPosts extends Command
{
    protected $signature   = 'posts:dispatch-scheduled';
    protected $description = 'Dispatch queued posts whose publish time has passed';

    public function handle(PostService $postService): int
    {
        $posts = $postService->getDueForPublishing();

        if ($posts->isEmpty()) {
            $this->info('No posts due for publishing.');
            return self::SUCCESS;
        }

        // dispatchSync runs the job inline in the current PHP process — this
        // is what shared-hosting deployments need, since they typically have
        // no persistent queue worker. A long publish blocks the cron run but
        // posts:dispatch-scheduled is itself triggered by the per-minute
        // scheduler, so the next tick still fires on time.
        foreach ($posts as $post) {
            try {
                ProcessScheduledPostJob::dispatchSync($post->id);
                $this->line("Published post [{$post->id}]");
            } catch (\Throwable $e) {
                // markError was already called inside the job; just surface it.
                $this->error("Post [{$post->id}] failed: " . $e->getMessage());
            }
        }

        $this->info("Processed {$posts->count()} post(s).");
        return self::SUCCESS;
    }
}
