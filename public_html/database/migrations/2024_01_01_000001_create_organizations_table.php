<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('organizations', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('name');
            $table->text('description')->nullable();
            $table->string('website')->nullable();
            $table->enum('shortlink', ['NO', 'ALL', 'MIXED'])->default('NO');
            $table->text('content_idea')->nullable();
            $table->enum('subscription_tier', ['FREE', 'STANDARD', 'PRO', 'TEAM', 'ULTIMATE'])->default('FREE');
            $table->timestamp('subscription_expires_at')->nullable();
            $table->string('payment_id')->nullable()->index();
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('organizations');
    }
};
