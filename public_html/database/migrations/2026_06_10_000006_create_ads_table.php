<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('ads', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('ad_set_id')->index();
            $table->string('organization_id')->index();
            $table->string('name');

            // The creative definition. Either references an existing Page post
            // (object_story_id) or an inline link creative (page_id + link +
            // message + image). Stored as-built so we can rebuild/debug it.
            $table->json('creative')->nullable();

            $table->string('remote_creative_id')->nullable();
            $table->string('remote_id')->nullable()->index();
            $table->string('status')->default('PAUSED');
            $table->string('effective_status')->nullable();
            $table->text('error')->nullable();
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ads');
    }
};
