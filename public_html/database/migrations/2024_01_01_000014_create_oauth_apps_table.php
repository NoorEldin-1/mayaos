<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('oauth_apps', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->string('name');
            $table->text('description')->nullable();
            $table->string('redirect_url');
            $table->string('client_id')->unique();
            $table->text('client_secret');
            $table->timestamps();
            $table->softDeletes();
        });

        Schema::create('oauth_authorizations', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->uuid('oauth_app_id')->index();
            $table->uuid('user_id')->index();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->text('access_token')->nullable();
            $table->string('authorization_code')->nullable()->index();
            $table->timestamp('code_expires_at')->nullable();
            $table->timestamp('revoked_at')->nullable();
            $table->timestamps();

            $table->foreign('oauth_app_id')->references('id')->on('oauth_apps')->cascadeOnDelete();
            $table->foreign('user_id')->references('id')->on('users')->cascadeOnDelete();
        });

        Schema::create('social_media_agency', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('name');
            $table->uuid('logo_id')->nullable();
            $table->string('website')->nullable();
            $table->string('slug')->unique()->nullable();
            $table->json('social_links')->nullable();
            $table->text('description')->nullable();
            $table->boolean('approved')->default(false);
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('social_media_agency');
        Schema::dropIfExists('oauth_authorizations');
        Schema::dropIfExists('oauth_apps');
    }
};
