<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('users', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('name');
            $table->string('email');
            $table->string('password')->nullable();

            // OAuth
            $table->string('provider_name')->nullable();
            $table->string('provider_id')->nullable();

            // Profile
            $table->uuid('picture_id')->nullable()->index();
            $table->string('timezone')->nullable();

            // Verification + auth
            $table->timestamp('email_verified_at')->nullable();
            $table->rememberToken();

            // App flags
            $table->boolean('isSuperAdmin')->default(false);
            $table->boolean('weekly_digest')->default(true);
            $table->boolean('show_welcome_screen')->default(true);
            $table->timestamp('trial_period_end')->nullable();

            $table->timestamps();
            $table->softDeletes();

            $table->unique(['email', 'provider_name']);
        });

        Schema::create('password_reset_tokens', function (Blueprint $table) {
            $table->string('email')->primary();
            $table->string('token');
            $table->timestamp('created_at')->nullable();
        });

        Schema::create('sessions', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('user_id', 36)->nullable()->index();
            $table->string('ip_address', 45)->nullable();
            $table->text('user_agent')->nullable();
            $table->longText('payload');
            $table->integer('last_activity')->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('sessions');
        Schema::dropIfExists('password_reset_tokens');
        Schema::dropIfExists('users');
    }
};
