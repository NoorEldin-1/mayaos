<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('messages', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('conversation_id')->index();
            $table->string('organization_id')->index();
            $table->string('direction');                     // in | out
            $table->string('provider_message_id')->nullable()->index(); // for dedupe + status updates
            $table->string('sender_user_id')->nullable();    // which agent sent an outbound message
            $table->string('type')->default('text');         // text | image | video | audio | file | template
            $table->text('body')->nullable();
            $table->json('attachments')->nullable();
            // received (inbound) | sent | delivered | read | failed (outbound lifecycle)
            $table->string('status')->default('sent');
            $table->text('error')->nullable();
            $table->timestamp('sent_at')->nullable();
            $table->timestamps();

            $table->index(['conversation_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('messages');
    }
};
