<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('strategy_runs', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('organization_id')->index();
            $table->string('marketing_strategy_id');
            $table->string('user_id')->nullable(); // who triggered it (for notifying)
            $table->enum('type', ['plan', 'review'])->default('plan');
            $table->enum('status', ['processing', 'done', 'failed'])->default('processing');
            $table->text('summary')->nullable();
            $table->json('data')->nullable();      // e.g. created post ids
            $table->unsignedInteger('posts_created')->default(0);
            $table->text('error')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('strategy_runs');
    }
};
