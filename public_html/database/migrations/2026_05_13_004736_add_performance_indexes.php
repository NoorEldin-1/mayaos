<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('posts', function (Blueprint $table) {
            // Calendar / dashboard queries: list this org's posts in a state, ordered by date.
            $table->index(['organization_id', 'state', 'published_at'], 'posts_org_state_pub_idx');
            // Per-integration timelines.
            $table->index(['integration_id', 'state'], 'posts_integ_state_idx');
        });

        Schema::table('integrations', function (Blueprint $table) {
            $table->index(['organization_id', 'disabled'], 'integrations_org_disabled_idx');
        });
    }

    public function down(): void
    {
        Schema::table('posts', function (Blueprint $table) {
            $table->dropIndex('posts_org_state_pub_idx');
            $table->dropIndex('posts_integ_state_idx');
        });
        Schema::table('integrations', function (Blueprint $table) {
            $table->dropIndex('integrations_org_disabled_idx');
        });
    }
};
