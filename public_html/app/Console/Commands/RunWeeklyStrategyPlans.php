<?php

namespace App\Console\Commands;

use App\Jobs\RunStrategyPlanJob;
use App\Jobs\RunStrategyReviewJob;
use App\Models\MarketingStrategy;
use App\Models\StrategyRun;
use Illuminate\Console\Command;

/**
 * Weekly driver for the Marketing Strategy agent.
 *
 * For each active strategy with channels selected, queues a review pass (so
 * insights stay fresh) and a planning pass. In 'auto' mode the plan auto-schedules;
 * in 'suggest' mode it produces drafts and notifies the owner to approve.
 */
class RunWeeklyStrategyPlans extends Command
{
    protected $signature   = 'strategy:run-weekly';
    protected $description = 'Queue weekly review + planning runs for all active marketing strategies';

    public function handle(): int
    {
        $strategies = MarketingStrategy::where('status', 'active')->get();
        $queued = 0;

        foreach ($strategies as $strategy) {
            if (empty($strategy->channels)) {
                continue;
            }

            // Review first (read-only) so the next plan reflects recent performance.
            $review = StrategyRun::create([
                'organization_id'       => $strategy->organization_id,
                'marketing_strategy_id' => $strategy->id,
                'type'                  => 'review',
                'status'                => 'processing',
            ]);
            RunStrategyReviewJob::dispatch($review->id);

            $plan = StrategyRun::create([
                'organization_id'       => $strategy->organization_id,
                'marketing_strategy_id' => $strategy->id,
                'type'                  => 'plan',
                'status'                => 'processing',
            ]);
            RunStrategyPlanJob::dispatch($plan->id);

            $queued++;
        }

        $this->info("Queued weekly runs for {$queued} strategy(ies).");

        return self::SUCCESS;
    }
}
