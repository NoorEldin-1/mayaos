<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('posts', function (Blueprint $table) {
            $table->string('strategy_id')->nullable()->after('organization_id')->index();
            $table->string('source', 32)->nullable()->after('strategy_id'); // 'agent' for agent-created drafts
        });
    }

    public function down(): void
    {
        Schema::table('posts', function (Blueprint $table) {
            $table->dropColumn(['strategy_id', 'source']);
        });
    }
};
