<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('ad_sets', function (Blueprint $table) {
            // Reach & Frequency (RESERVED buying type): the ad set references a
            // reach-frequency prediction instead of carrying its own budget.
            $table->string('rf_prediction_id')->nullable()->after('lifetime_budget');
            $table->unsignedInteger('frequency_cap')->nullable()->after('rf_prediction_id');
        });
    }

    public function down(): void
    {
        Schema::table('ad_sets', function (Blueprint $table) {
            $table->dropColumn(['rf_prediction_id', 'frequency_cap']);
        });
    }
};
