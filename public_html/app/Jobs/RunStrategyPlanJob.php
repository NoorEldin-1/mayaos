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
 * Runs a Marketing Strategy planning pass off the web request path.
 *
 * tries = 1 on purpose: plan() creates DRAFT posts and is NOT idempotent, so an
 * automatic retry would duplicate drafts. On failure we record it and the user
 * can simply trigger a new plan. timeout 240s < queue retry_after (300s).
 */
class RunStrategyPlanJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries   = 1;
    public int $timeout = 240;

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

        $agent->plan($strategy, $run);

        if ($run->user_id && ($user = User::find($run->user_id))) {
            $notifications->notify(
                $user,
                'strategy_plan_ready',
                $run->summary ?? 'Your content plan is ready for review.',
                '/strategy',
                ['run_id' => $run->id, 'posts_created' => $run->posts_created],
            );
        }
    }

    public function failed(Throwable $e): void
    {
        $run = StrategyRun::find($this->runId);
        if (! $run) {
            return;
        }

        $run->update(['status' => 'failed', 'error' => $e->getMessage()]);

        if ($run->user_id && ($user = User::find($run->user_id))) {
            app(NotificationService::class)->notify(
                $user,
                'strategy_plan_failed',
                'Content plan generation failed. Please try again.',
                '/strategy',
                ['run_id' => $run->id],
            );
        }
    }
}
