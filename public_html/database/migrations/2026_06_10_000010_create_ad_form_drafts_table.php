<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        // Per-user (per-org) snapshot of the last paid-ads campaign inputs, so the
        // create form is pre-filled with that user's own last campaign — not anyone
        // else's, and surviving across devices/browsers.
        Schema::create('ad_form_drafts', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('user_id')->index();
            $table->string('organization_id')->index();
            $table->json('data')->nullable();
            $table->timestamps();
            $table->unique(['user_id', 'organization_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ad_form_drafts');
    }
};
