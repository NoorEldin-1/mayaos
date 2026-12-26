<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('subscriptions', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->string('identifier')->nullable();
            $table->enum('period', ['MONTHLY', 'YEARLY'])->default('MONTHLY');
            $table->enum('type', ['FREE', 'STANDARD', 'PRO', 'TEAM', 'ULTIMATE'])->default('STANDARD');
            $table->string('provider_id')->nullable();
            $table->boolean('canceling')->default(false);
            $table->string('status')->default('active');
            $table->timestamp('next_cycle')->nullable();
            $table->json('billing_address')->nullable();
            $table->integer('total_channels_override')->nullable();
            $table->timestamps();
            $table->softDeletes();
        });

        Schema::create('credits', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->string('package_id')->nullable();
            $table->integer('quantity')->default(0);
            $table->timestamps();
        });

        Schema::create('used_codes', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('code');
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('used_codes');
        Schema::dropIfExists('credits');
        Schema::dropIfExists('subscriptions');
    }
};
