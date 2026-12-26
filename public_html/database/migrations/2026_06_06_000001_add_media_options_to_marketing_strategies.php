<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('marketing_strategies', function (Blueprint $table) {
            // Image generation: optional, with a chosen number of posts to apply it to.
            $table->boolean('image_enabled')->default(true)->after('weekly_cadence');
            $table->unsignedSmallInteger('image_count')->nullable()->after('image_enabled'); // null = all posts

            // Video generation (Sora): optional, with a chosen post count and clip length.
            $table->boolean('video_enabled')->default(false)->after('image_count');
            $table->unsignedSmallInteger('video_count')->default(0)->after('video_enabled');
            $table->unsignedSmallInteger('video_seconds')->default(8)->after('video_count'); // 4,8,12,16,20
        });
    }

    public function down(): void
    {
        Schema::table('marketing_strategies', function (Blueprint $table) {
            $table->dropColumn(['image_enabled', 'image_count', 'video_enabled', 'video_count', 'video_seconds']);
        });
    }
};
