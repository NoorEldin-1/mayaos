<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('posts', function (Blueprint $table) {
            // Per-platform publish options chosen by the user in the composer,
            // keyed by integration identifier — e.g.
            // {"tiktok":{"privacy_level":"PUBLIC_TO_EVERYONE","disable_comment":false,...}}.
            // TikTok's Content Posting API audit requires these to come from the
            // creator's own selection rather than being hardcoded.
            $table->json('settings')->nullable()->after('image');
        });
    }

    public function down(): void
    {
        Schema::table('posts', function (Blueprint $table) {
            $table->dropColumn('settings');
        });
    }
};
