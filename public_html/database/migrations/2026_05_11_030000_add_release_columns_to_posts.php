<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('posts', function (Blueprint $table) {
            // Remote ID returned by the social platform after publish
            $table->string('release_id')->nullable()->after('state');
            // Public URL of the published post
            $table->text('release_url')->nullable()->after('release_id');
            // Last error message when state = ERROR
            $table->text('error')->nullable()->after('release_url');
            // Media references attached to the post (JSON array of media ids/URLs)
            $table->json('image')->nullable()->after('content');

            $table->index('release_id');
        });
    }

    public function down(): void
    {
        Schema::table('posts', function (Blueprint $table) {
            $table->dropIndex(['release_id']);
            $table->dropColumn(['release_id', 'release_url', 'error', 'image']);
        });
    }
};
