<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('conversations', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('organization_id')->index();
            $table->string('integration_id')->index();      // the messaging connection that owns it
            $table->string('channel');                       // whatsapp | messenger | instagram
            $table->string('contact_id');                    // platform-scoped user id: PSID | IGSID | wa_id
            $table->string('contact_name')->nullable();      // real name/username from the platform
            $table->string('contact_avatar', 2048)->nullable();
            $table->json('labels')->nullable();              // subset of the 8 preset labels, multi-select
            $table->unsignedInteger('unread_count')->default(0);
            $table->timestamp('last_message_at')->nullable()->index();
            $table->string('last_message_preview', 1024)->nullable();
            // When the platform's free-reply window closes (customer's last inbound + 24h).
            // Header "Active/Inactive" pill is derived from this.
            $table->timestamp('window_expires_at')->nullable();
            $table->json('meta')->nullable();                // channel-specific extras (phone_number_id, etc.)
            $table->timestamps();

            // One conversation per (connection, contact).
            $table->unique(['integration_id', 'contact_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('conversations');
    }
};
