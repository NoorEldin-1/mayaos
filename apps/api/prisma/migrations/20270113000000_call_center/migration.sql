-- Telephone calls beside the calls from the browser, who answers them, and on which numbers.
ALTER TABLE "calls" ADD COLUMN "direction" TEXT NOT NULL DEFAULT 'inbound',
ADD COLUMN "call_status" TEXT,
ADD COLUMN "call_sid" TEXT,
ADD COLUMN "to_number" TEXT,
ADD COLUMN "agent_config_id" TEXT,
ADD COLUMN "agent" TEXT,
ADD COLUMN "duration_seconds" INTEGER,
ADD COLUMN "recording_url" TEXT,
ADD COLUMN "raw_transcript" TEXT,
ADD COLUMN "sentiment" TEXT,
ADD COLUMN "intent" TEXT,
ADD COLUMN "category" TEXT,
ADD COLUMN "criticality" TEXT,
ADD COLUMN "module_routing" TEXT,
ADD COLUMN "tags" JSONB,
ADD COLUMN "action_items" JSONB,
ADD COLUMN "ai_model" TEXT,
ADD COLUMN "conversation_id" TEXT,
ADD COLUMN "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "calls" SET "started_at" = "created_at";
UPDATE "calls" SET "duration_seconds" = LEAST(86400, GREATEST(0, EXTRACT(EPOCH FROM ("ended_at" - "created_at"))))::INTEGER
WHERE "ended_at" IS NOT NULL AND COALESCE("outcome", '') NOT IN ('missed', 'callback');

CREATE INDEX "calls_call_sid_idx" ON "calls"("call_sid");
CREATE INDEX "calls_organization_id_started_at_idx" ON "calls"("organization_id", "started_at");

CREATE TABLE "voice_agent_configs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "system_prompt" TEXT NOT NULL,
    "voice_id" TEXT,
    "language" TEXT NOT NULL DEFAULT 'auto',
    "greeting" TEXT,
    "ai_model" TEXT,
    "temperature" DOUBLE PRECISION NOT NULL DEFAULT 0.7,
    "max_tokens" INTEGER NOT NULL DEFAULT 300,
    "business_name" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "voice_agent_configs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "voice_agent_configs_organization_id_created_at_idx" ON "voice_agent_configs"("organization_id", "created_at");

CREATE TABLE "voice_numbers" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "agent_config_id" TEXT,
    "phone_number" TEXT NOT NULL,
    "label" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "linked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "voice_numbers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "voice_numbers_organization_id_phone_number_key" ON "voice_numbers"("organization_id", "phone_number");
CREATE INDEX "voice_numbers_phone_number_idx" ON "voice_numbers"("phone_number");
