<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('ad_campaigns', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('organization_id')->index();
            $table->string('integration_id')->index();      // the meta_ads connection
            $table->string('ad_account_id');                // act_<id>
            $table->string('provider')->default('meta');    // meta | (future: tiktok, google, linkedin)
            $table->string('name');
            $table->string('objective');                    // OUTCOME_TRAFFIC | OUTCOME_ENGAGEMENT | ...
            $table->json('special_ad_categories')->nullable(); // [] unless housing/employment/credit/etc.
            $table->string('status')->default('PAUSED');    // local intent: PAUSED | ACTIVE | DELETED
            $table->string('effective_status')->nullable(); // mirrored from the platform
            $table->string('remote_id')->nullable()->index(); // platform campaign id
            $table->text('error')->nullable();
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ad_campaigns');
    }
};
