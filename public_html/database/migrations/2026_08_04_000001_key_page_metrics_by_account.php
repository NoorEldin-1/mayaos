<?php

use App\Integrations\AbstractIntegration;
use App\Integrations\IntegrationManager;
use App\Models\Integration;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Re-key page_metrics on the platform account instead of the integration row.
 *
 * Removing and re-adding a connection mints a new integration id, which
 * orphaned every accumulated metric row for that account — the trend chart
 * restarted from empty and the old history became unreachable. Since no
 * platform backfills follower history, that data was gone for good.
 *
 * Existing rows are re-keyed and merged; where the old and new connection for
 * the same account both recorded a given day, the more recently fetched row
 * wins.
 */
return new class extends Migration {
    public function up(): void
    {
        Schema::table('page_metrics', function (Blueprint $table) {
            $table->string('account_key')->nullable()->after('integration_id');
            $table->index('account_key');
        });

        $this->backfill();
        $this->deduplicate();

        Schema::table('page_metrics', function (Blueprint $table) {
            $table->dropUnique(['integration_id', 'date']);
            $table->unique(['account_key', 'date']);
        });
    }

    public function down(): void
    {
        Schema::table('page_metrics', function (Blueprint $table) {
            $table->dropUnique(['account_key', 'date']);
            $table->unique(['integration_id', 'date']);
            $table->dropIndex(['account_key']);
            $table->dropColumn('account_key');
        });
    }

    /** Derive the account key for every integration that has metric rows. */
    private function backfill(): void
    {
        $manager = app(IntegrationManager::class);

        $ids = DB::table('page_metrics')->distinct()->pluck('integration_id');

        foreach ($ids as $id) {
            // withTrashed: the whole point is to rescue history whose connection
            // was deleted.
            $integration = Integration::withTrashed()->find($id);

            if (! $integration) {
                // No connection row at all — the key cannot be derived, and the
                // rows can never be matched to an account again.
                DB::table('page_metrics')->where('integration_id', $id)->delete();

                continue;
            }

            $provider = $manager->has($integration->identifier)
                ? $manager->forIntegration($integration)
                : null;

            $key = $provider instanceof AbstractIntegration
                ? $provider->insightsAccountKey($integration)
                : $integration->identifier.':'.($integration->provider_identifier ?: $integration->id);

            DB::table('page_metrics')->where('integration_id', $id)->update(['account_key' => $key]);
        }
    }

    /** One row per account per day — keep the freshest of any duplicates. */
    private function deduplicate(): void
    {
        $dupes = DB::table('page_metrics')
            ->select('account_key', 'date')
            ->groupBy('account_key', 'date')
            ->havingRaw('COUNT(*) > 1')
            ->get();

        foreach ($dupes as $dupe) {
            $rows = DB::table('page_metrics')
                ->where('account_key', $dupe->account_key)
                ->where('date', $dupe->date)
                ->orderByDesc('fetched_at')
                ->orderByDesc('created_at')
                ->pluck('id');

            // Keep the first (most recently fetched), drop the rest.
            DB::table('page_metrics')->whereIn('id', $rows->slice(1))->delete();
        }
    }
};
