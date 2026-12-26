<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('plugs', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->string('plug_function');
            $table->json('data')->nullable();
            $table->char('integration_id', 25)->index();
            $table->boolean('activated')->default(true);
            $table->timestamps();

            $table->foreign('integration_id')->references('id')->on('integrations')->cascadeOnDelete();
        });

        Schema::create('existing_plug_data', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->char('integration_id', 25)->index();
            $table->string('method_name');
            $table->string('value');
            $table->timestamps();

            $table->foreign('integration_id')->references('id')->on('integrations')->cascadeOnDelete();
        });

        Schema::create('autopost', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete();
            $table->string('title');
            $table->text('content')->nullable();
            $table->boolean('on_slot')->default(false);
            $table->boolean('sync_last')->default(false);
            $table->string('url');
            $table->string('last_url')->nullable();
            $table->boolean('active')->default(true);
            $table->boolean('add_picture')->default(false);
            $table->boolean('generate_content')->default(false);
            $table->json('integrations')->default('[]');
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('autopost');
        Schema::dropIfExists('existing_plug_data');
        Schema::dropIfExists('plugs');
    }
};
