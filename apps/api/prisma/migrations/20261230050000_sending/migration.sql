-- What was sent to customers and what was held back, the mail server of each workspace, and why a message failed.
ALTER TABLE "messages" ADD COLUMN "error_code" TEXT;
ALTER TABLE "messages" ADD COLUMN "meta" JSONB;

CREATE TABLE "send_log" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "error_code" TEXT,
    "detail" TEXT,
    "provider_message_id" TEXT,
    "message_id" TEXT,
    "duration_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "send_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "send_log_organization_id_created_at_idx" ON "send_log"("organization_id", "created_at");
CREATE INDEX "send_log_message_id_idx" ON "send_log"("message_id");

CREATE TABLE "mail_settings" (
    "organization_id" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 587,
    "encryption" TEXT NOT NULL DEFAULT 'tls',
    "username" TEXT,
    "password" TEXT,
    "from_address" TEXT NOT NULL,
    "from_name" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mail_settings_pkey" PRIMARY KEY ("organization_id")
);
