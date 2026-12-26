<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('notifications', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('user_id')->constrained('users')->cascadeOnDelete();
            $table->foreignUuid('organization_id')->nullable()->constrained('organizations')->cascadeOnDelete();
            $table->text('content');
            $table->timestamp('read_at')->nullable();
            $table->string('url')->nullable();
            $table->timestamps();
        });

        Schema::create('webhooks', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->string('name');
            $table->string('url', 2048);
            $table->timestamps();
            $table->softDeletes();
        });

        Schema::create('integrations_webhooks', function (Blueprint $table) {
            $table->char('integration_id', 25);
            $table->uuid('webhook_id');
            $table->primary(['integration_id', 'webhook_id']);
            $table->foreign('integration_id')->references('id')->on('integrations')->cascadeOnDelete();
            $table->foreign('webhook_id')->references('id')->on('webhooks')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('integrations_webhooks');
        Schema::dropIfExists('webhooks');
        Schema::dropIfExists('notifications');
    }
};
