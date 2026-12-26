<?php

namespace App\Jobs\Plugs;

use App\Models\Plug;
use App\Models\Post;
use App\Support\SsrfGuard;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

class ExecutePlugJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 3;
    public int $timeout = 30;

    public function __construct(
        private readonly string $plugId,
        private readonly string $postId,
        private readonly int    $runIndex,
    ) {}

    public function handle(): void
    {
        $plug = Plug::find($this->plugId);
        $post = Post::with('integration')->find($this->postId);

        if (! $plug || ! $post || ! $plug->activated) {
            return;
        }

        $function = $plug->plug_function;
        $data     = $plug->data ?? [];

        try {
            match ($function) {
                'webhook' => $this->sendWebhook($data, $post),
                default   => Log::info("Plug function [{$function}] is not yet implemented for post {$post->id}."),
            };
        } catch (\Throwable $e) {
            Log::error("ExecutePlugJob [{$function}] failed: " . $e->getMessage());
            throw $e;
        }
    }

    private function sendWebhook(array $data, Post $post): void
    {
        $url = $data['url'] ?? null;
        if (! $url) return;

        SsrfGuard::assertSafe($url);

        Http::timeout(10)
            ->withOptions(['allow_redirects' => ['max' => 0]])
            ->post($url, [
                'event'     => 'plug.executed',
                'post_id'   => $post->id,
                'content'   => $post->content,
                'run_index' => $this->runIndex,
            ]);
    }
}
