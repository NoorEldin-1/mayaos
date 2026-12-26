<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('marketing_strategies', function (Blueprint $table) {
            // Video quality tier: '720p' (sora-2), 'pro_720p' / 'pro_1024p' (sora-2-pro).
            $table->string('video_quality', 20)->default('720p')->after('video_seconds');
        });
    }

    public function down(): void
    {
        Schema::table('marketing_strategies', function (Blueprint $table) {
            $table->dropColumn('video_quality');
        });
    }
};
