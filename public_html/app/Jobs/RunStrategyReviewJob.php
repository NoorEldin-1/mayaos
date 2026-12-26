<?php

namespace App\Jobs;

use App\Models\MarketingStrategy;
use App\Models\StrategyRun;
use App\Models\User;
use App\Services\NotificationService;
use App\Services\StrategyAgentService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Throwable;

/**
 * Runs a performance-review pass off the web request path.
 * Read-only over metrics, so retries are safe.
 */
class RunStrategyReviewJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 2;
    public int $timeout = 180;

    public function __construct(private readonly string $runId) {}

    public function handle(StrategyAgentService $agent, NotificationService $notifications): void
    {
        $run = StrategyRun::find($this->runId);
        if (! $run || $run->status !== 'processing') {
            return;
        }

        $strategy = MarketingStrategy::find($run->marketing_strategy_id);
        if (! $strategy) {
            $run->update(['status' => 'failed', 'error' => 'Strategy not found.']);
            return;
        }

        $agent->review($strategy, $run);

        if ($run->user_id && ($user = User::find($run->user_id))) {
            $notifications->notify(
                $user,
                'strategy_review_ready',
                $run->summary ?? 'Your performance review is ready.',
                '/strategy',
                ['run_id' => $run->id],
            );
        }
    }

    public function failed(Throwable $e): void
    {
        StrategyRun::where('id', $this->runId)->update([
            'status' => 'failed',
            'error'  => $e->getMessage(),
        ]);
    }
}
