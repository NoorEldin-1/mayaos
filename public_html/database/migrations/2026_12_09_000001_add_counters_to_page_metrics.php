<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Platform-specific lifetime counters (e.g. TikTok following / total likes /
 * video count) snapshotted per day, so growth over a period can be shown for
 * platforms that only expose running totals — not just followers.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('page_metrics', function (Blueprint $table) {
            $table->json('counters')->nullable()->after('profile_views');
        });
    }

    public function down(): void
    {
        Schema::table('page_metrics', function (Blueprint $table) {
            $table->dropColumn('counters');
        });
    }
};
