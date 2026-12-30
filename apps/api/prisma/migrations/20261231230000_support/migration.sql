-- Customer support: sessions, routing settings, deadlines, triage, surveys and knowledge gaps. Only adds.
ALTER TABLE "support_tickets"
  ADD COLUMN "contact_phone" TEXT,
  ADD COLUMN "session_id" TEXT,
  ADD COLUMN "intent" TEXT,
  ADD COLUMN "category" TEXT,
  ADD COLUMN "sentiment" TEXT,
  ADD COLUMN "ai_confidence" DOUBLE PRECISION,
  ADD COLUMN "ai_draft" TEXT,
  ADD COLUMN "summary" TEXT,
  ADD COLUMN "triage_score" INTEGER,
  ADD COLUMN "triage_band" TEXT,
  ADD COLUMN "triage_recommendation" TEXT,
  ADD COLUMN "resolution_due_at" TIMESTAMP(3),
  ADD COLUMN "sla_at_risk" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "support_tickets_organization_id_status_idx" ON "support_tickets"("organization_id", "status");
CREATE INDEX "support_tickets_conversation_id_idx" ON "support_tickets"("conversation_id");
CREATE INDEX "support_tickets_session_id_idx" ON "support_tickets"("session_id");

ALTER TABLE "support_messages"
  ADD COLUMN "sender_name" TEXT,
  ADD COLUMN "attachments" JSONB,
  ADD COLUMN "delivery_status" TEXT,
  ADD COLUMN "delivery_error" TEXT;

CREATE TABLE "support_sessions" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "conversation_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active',
  "mode" TEXT NOT NULL DEFAULT 'auto',
  "auto_reply_count" INTEGER NOT NULL DEFAULT 0,
  "near_reply_limit" BOOLEAN NOT NULL DEFAULT false,
  "score" INTEGER,
  "score_source" TEXT,
  "survey_sent_at" TIMESTAMP(3),
  "survey_answered_at" TIMESTAMP(3),
  "resolution_note" TEXT,
  "resolved_at" TIMESTAMP(3),
  "resolved_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "support_sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "support_sessions_organization_id_created_at_idx" ON "support_sessions"("organization_id", "created_at");
CREATE INDEX "support_sessions_conversation_id_idx" ON "support_sessions"("conversation_id");

CREATE TABLE "support_settings" (
  "organization_id" TEXT NOT NULL,
  "is_enabled" BOOLEAN NOT NULL DEFAULT true,
  "response_mode" TEXT NOT NULL DEFAULT 'auto',
  "enabled_channels" JSONB,
  "max_auto_replies_per_conversation" INTEGER NOT NULL DEFAULT 5,
  "kb_confidence_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.75,
  "confidence_auto" DOUBLE PRECISION NOT NULL DEFAULT 0.85,
  "confidence_min" DOUBLE PRECISION NOT NULL DEFAULT 0.65,
  "escalate_on_negative_sentiment" BOOLEAN NOT NULL DEFAULT true,
  "escalate_on_critical_priority" BOOLEAN NOT NULL DEFAULT true,
  "auto_close_resolved_hours" INTEGER NOT NULL DEFAULT 48,
  "csat_enabled" BOOLEAN NOT NULL DEFAULT true,
  "csat_threshold" INTEGER NOT NULL DEFAULT 3,
  "max_clarify_attempts" INTEGER NOT NULL DEFAULT 1,
  "ai_instructions" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "support_settings_pkey" PRIMARY KEY ("organization_id")
);

CREATE TABLE "support_sla_policies" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "priority" TEXT NOT NULL,
  "first_response_minutes" INTEGER NOT NULL,
  "resolution_minutes" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "support_sla_policies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "support_sla_policies_organization_id_priority_key" ON "support_sla_policies"("organization_id", "priority");

CREATE TABLE "support_action_log" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "ticket_id" TEXT,
  "session_id" TEXT,
  "action" TEXT NOT NULL,
  "details" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "support_action_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "support_action_log_organization_id_created_at_idx" ON "support_action_log"("organization_id", "created_at");
CREATE INDEX "support_action_log_ticket_id_idx" ON "support_action_log"("ticket_id");

CREATE TABLE "support_vectors" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "hash" TEXT NOT NULL,
  "embedding" DOUBLE PRECISION[],
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "support_vectors_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "support_vectors_organization_id_idx" ON "support_vectors"("organization_id");

CREATE TABLE "knowledge_gaps" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "question" TEXT NOT NULL,
  "embedding" DOUBLE PRECISION[],
  "category" TEXT,
  "size" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'pending_review',
  "article" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "knowledge_gaps_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "knowledge_gaps_organization_id_status_idx" ON "knowledge_gaps"("organization_id", "status");
