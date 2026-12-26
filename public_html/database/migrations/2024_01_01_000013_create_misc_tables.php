<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('third_party', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->string('identifier');
            $table->string('name');
            $table->string('internal_id')->nullable();
            $table->text('api_key')->nullable();
            $table->timestamps();
            $table->softDeletes();
        });

        Schema::create('errors', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->text('message');
            $table->string('platform')->nullable();
            $table->uuid('organization_id')->nullable()->index();
            $table->char('post_id', 25)->nullable()->index();
            $table->json('body')->nullable();
            $table->timestamps();
        });

        Schema::create('mentions', function (Blueprint $table) {
            $table->string('name');
            $table->string('username');
            $table->string('platform');
            $table->string('image')->nullable();
            $table->primary(['name', 'username', 'platform']);
        });

        Schema::create('announcements', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('title');
            $table->text('description')->nullable();
            $table->enum('color', ['INFO', 'WARNING', 'ERROR'])->default('INFO');
            $table->timestamps();
        });

        Schema::create('popular_posts', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('category')->nullable();
            $table->string('topic')->nullable();
            $table->text('content');
            $table->text('hook')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('popular_posts');
        Schema::dropIfExists('announcements');
        Schema::dropIfExists('mentions');
        Schema::dropIfExists('errors');
        Schema::dropIfExists('third_party');
    }
};
