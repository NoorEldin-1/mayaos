<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('integrations', function (Blueprint $table) {
            $table->char('id', 25)->primary();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->uuid('customer_id')->nullable()->index();

            $table->string('name');
            $table->string('identifier');                       // provider slug, e.g. "twitter"
            $table->string('provider_identifier');              // remote user ID at the provider
            $table->string('username')->nullable();
            $table->string('profile_picture')->nullable();

            $table->text('access_token')->nullable();           // encrypted via cast
            $table->text('refresh_token')->nullable();          // encrypted via cast
            $table->timestamp('token_expiration')->nullable();
            $table->timestamp('refresh_token_expiration')->nullable();

            $table->json('additional_settings')->nullable();
            $table->json('posting_times')->nullable();

            $table->boolean('disabled')->default(false);
            $table->boolean('inBetweenSteps')->default(false);

            $table->timestamps();
            $table->softDeletes();

            $table->unique(['organization_id', 'identifier', 'provider_identifier', 'deleted_at'], 'integrations_org_provider_unique');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('integrations');
    }
};
