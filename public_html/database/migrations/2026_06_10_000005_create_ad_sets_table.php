<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('ad_sets', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('ad_campaign_id')->index();
            $table->string('organization_id')->index();
            $table->string('name');

            // Budgets are stored in the ad account's MINOR currency unit (e.g. cents),
            // matching what the Marketing API expects. Exactly one is typically set.
            $table->unsignedBigInteger('daily_budget')->nullable();
            $table->unsignedBigInteger('lifetime_budget')->nullable();

            $table->string('billing_event')->default('IMPRESSIONS');     // IMPRESSIONS | LINK_CLICKS | ...
            $table->string('optimization_goal')->default('LINK_CLICKS'); // LINK_CLICKS | REACH | POST_ENGAGEMENT | ...
            $table->string('bid_strategy')->nullable();                  // LOWEST_COST_WITHOUT_CAP | ...

            // Placements: which Meta surfaces to deliver to (facebook, instagram, threads).
            $table->json('publisher_platforms')->nullable();

            // Full Marketing API targeting spec (geo_locations, age, genders, interests…).
            $table->json('targeting')->nullable();

            $table->timestamp('start_time')->nullable();
            $table->timestamp('end_time')->nullable();

            $table->string('status')->default('PAUSED');
            $table->string('effective_status')->nullable();
            $table->string('remote_id')->nullable()->index();
            $table->text('error')->nullable();
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ad_sets');
    }
};
