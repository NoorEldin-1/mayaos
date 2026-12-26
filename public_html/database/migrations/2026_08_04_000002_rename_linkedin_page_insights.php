<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Adopt the shared `<platform>_page_insights` naming, and re-key metric history
 * onto the platform rather than the connection type.
 *
 * `linkedin_page` predates the pattern; renaming it keeps every analytics
 * connection consistent. Metric rows move from `linkedin_page:<org>` to
 * `linkedin:<org>` so that history survives — and so that a channel connected
 * for publishing and later for insights shares one continuous series instead of
 * splitting into two.
 */
return new class extends Migration {
    public function up(): void
    {
        DB::table('integrations')
            ->where('identifier', 'linkedin_page')
            ->update(['identifier' => 'linkedin_page_insights']);

        $this->rekey('linkedin_page:', 'linkedin:');
    }

    public function down(): void
    {
        DB::table('integrations')
            ->where('identifier', 'linkedin_page_insights')
            ->update(['identifier' => 'linkedin_page']);

        $this->rekey('linkedin:', 'linkedin_page:');
    }

    /**
     * Move metric rows to a new key prefix, merging into any row that already
     * holds the destination key for that day (keeping the fresher of the two,
     * since the unique index allows only one row per account per day).
     */
    private function rekey(string $from, string $to): void
    {
        $rows = DB::table('page_metrics')->where('account_key', 'like', $from.'%')->get();

        foreach ($rows as $row) {
            $target = $to.substr($row->account_key, strlen($from));

            $existing = DB::table('page_metrics')
                ->where('account_key', $target)
                ->where('date', $row->date)
                ->first();

            if ($existing === null) {
                DB::table('page_metrics')->where('id', $row->id)->update(['account_key' => $target]);

                continue;
            }

            // Keep whichever was fetched more recently, drop the other.
            $keepExisting = ($existing->fetched_at ?? '') >= ($row->fetched_at ?? '');

            DB::table('page_metrics')->where('id', $keepExisting ? $row->id : $existing->id)->delete();

            if (! $keepExisting) {
                DB::table('page_metrics')->where('id', $row->id)->update(['account_key' => $target]);
            }
        }
    }
};
