<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Provider CDN URLs (notably Instagram's scontent-*.cdninstagram.com)
 * regularly exceed the default VARCHAR(255) length, causing a SQL
 * truncation error on connect. TEXT removes that ceiling.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('integrations', function (Blueprint $table) {
            $table->text('profile_picture')->nullable()->change();
        });
    }

    public function down(): void
    {
        Schema::table('integrations', function (Blueprint $table) {
            $table->string('profile_picture')->nullable()->change();
        });
    }
};
