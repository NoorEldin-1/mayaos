<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('marketing_strategies', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('organization_id')->unique(); // one strategy per organization
            $table->string('brand_name')->nullable();
            $table->text('brand_voice')->nullable();
            $table->text('audience')->nullable();
            $table->json('goals')->nullable();    // ["grow IG engagement", ...]
            $table->json('pillars')->nullable();  // content themes
            $table->json('channels')->nullable(); // integration identifiers to target, e.g. ["instagram","tiktok"]
            $table->unsignedSmallInteger('weekly_cadence')->default(4); // posts per channel per week
            $table->enum('autopilot', ['suggest', 'auto'])->default('suggest');
            $table->enum('status', ['active', 'paused'])->default('active');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('marketing_strategies');
    }
};
