<?php

namespace App\Jobs\Plugs;

use App\Models\Plug;
use App\Models\Post;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

class ProcessPlugsJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 3;
    public int $timeout = 60;

    public function __construct(private readonly string $postId) {}

    public function handle(): void
    {
        $post = Post::with('integration')->find($this->postId);

        if (! $post || ! $post->integration_id) {
            return;
        }

        $plugs = Plug::where('integration_id', $post->integration_id)
            ->where('activated', true)
            ->get();

        foreach ($plugs as $plug) {
            try {
                $delay     = (int) ($plug->data['delay'] ?? 0);
                $totalRuns = (int) ($plug->data['totalRuns'] ?? 1);

                for ($i = 0; $i < $totalRuns; $i++) {
                    ExecutePlugJob::dispatch($plug->id, $post->id, $i)
                        ->delay(now()->addMilliseconds($delay * ($i + 1)));
                }
            } catch (\Throwable $e) {
                Log::error("ProcessPlugsJob: plug {$plug->id} failed — " . $e->getMessage());
            }
        }
    }
}
