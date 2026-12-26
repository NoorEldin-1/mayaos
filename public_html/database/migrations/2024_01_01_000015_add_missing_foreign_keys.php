<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('integrations', function (Blueprint $table) {
            $table->foreign('customer_id')
                ->references('id')
                ->on('customers')
                ->nullOnDelete();
        });

        Schema::table('errors', function (Blueprint $table) {
            $table->foreign('organization_id')
                ->references('id')
                ->on('organizations')
                ->cascadeOnDelete();

            $table->foreign('post_id')
                ->references('id')
                ->on('posts')
                ->nullOnDelete();
        });

        Schema::table('users', function (Blueprint $table) {
            $table->foreign('picture_id')
                ->references('id')
                ->on('media')
                ->nullOnDelete();
        });

        Schema::table('social_media_agency', function (Blueprint $table) {
            $table->foreign('logo_id')
                ->references('id')
                ->on('media')
                ->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('social_media_agency', function (Blueprint $table) {
            $table->dropForeign(['logo_id']);
        });

        Schema::table('users', function (Blueprint $table) {
            $table->dropForeign(['picture_id']);
        });

        Schema::table('errors', function (Blueprint $table) {
            $table->dropForeign(['organization_id']);
            $table->dropForeign(['post_id']);
        });

        Schema::table('integrations', function (Blueprint $table) {
            $table->dropForeign(['customer_id']);
        });
    }
};
