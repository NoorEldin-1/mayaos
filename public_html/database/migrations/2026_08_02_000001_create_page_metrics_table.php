<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        // Account/page-level daily snapshots. Distinct from post_metrics, which
        // is per-post: these exist whether or not anything was published, and
        // are kept locally because the platforms only retain a short window
        // (Meta ~90 days) — this is what gives us long-run trend lines.
        Schema::create('page_metrics', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('integration_id');
            $table->string('organization_id')->nullable();
            $table->date('date');
            $table->unsignedBigInteger('followers')->default(0);
            $table->unsignedBigInteger('reach')->default(0);
            $table->unsignedBigInteger('impressions')->default(0);
            $table->unsignedBigInteger('engagement')->default(0);
            $table->unsignedBigInteger('profile_views')->default(0);
            $table->timestamp('fetched_at')->nullable();
            $table->timestamps();

            // One row per account per day — the ingest job upserts on this.
            $table->unique(['integration_id', 'date']);
            $table->index(['organization_id', 'date']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('page_metrics');
    }
};
