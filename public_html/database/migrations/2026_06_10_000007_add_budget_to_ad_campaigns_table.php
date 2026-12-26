<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('ad_campaigns', function (Blueprint $table) {
            // Campaign Budget Optimization (CBO): the budget lives on the campaign
            // (shown on the campaign row in Ads Manager) instead of each ad set.
            // Stored in the ad account's minor currency unit (e.g. cents).
            $table->unsignedBigInteger('daily_budget')->nullable()->after('objective');
            $table->unsignedBigInteger('lifetime_budget')->nullable()->after('daily_budget');
            $table->string('bid_strategy')->nullable()->after('lifetime_budget');
        });
    }

    public function down(): void
    {
        Schema::table('ad_campaigns', function (Blueprint $table) {
            $table->dropColumn(['daily_budget', 'lifetime_budget', 'bid_strategy']);
        });
    }
};
