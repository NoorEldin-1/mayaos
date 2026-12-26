<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('posts', function (Blueprint $table) {
            $table->char('id', 25)->primary();
            $table->foreignUuid('organization_id')->constrained('organizations')->cascadeOnDelete()->index();
            $table->char('integration_id', 25)->nullable()->index();
            $table->char('parent_post_id', 25)->nullable()->index();

            $table->mediumText('content')->nullable();
            $table->enum('state', ['QUEUE', 'PUBLISHED', 'ERROR', 'DRAFT'])->default('DRAFT')->index();
            $table->timestamp('published_at')->nullable()->index();

            $table->boolean('notify')->default(false);
            $table->boolean('submitted_for_order_approval')->default(false);

            $table->timestamps();
            $table->softDeletes();

            $table->foreign('integration_id')->references('id')->on('integrations')->nullOnDelete();
            $table->foreign('parent_post_id')->references('id')->on('posts')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('posts');
    }
};
