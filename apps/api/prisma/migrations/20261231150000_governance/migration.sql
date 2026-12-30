-- The operations hub: what the AI may do by itself, what waits for a person, and a record of every decision. Only adds.
CREATE TABLE "operations_hub_settings" (
  "organization_id" TEXT NOT NULL,
  "is_enabled" BOOLEAN NOT NULL DEFAULT false,
  "auto_execute" BOOLEAN NOT NULL DEFAULT true,
  "auto_reply_enabled" BOOLEAN NOT NULL DEFAULT true,
  "chat_orders_enabled" BOOLEAN NOT NULL DEFAULT false,
  "enabled_channels" JSONB,
  "routing_config" JSONB,
  "confidence_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.7,
  "ops_mode" TEXT NOT NULL DEFAULT 'balanced',
  "reply_debounce_seconds" INTEGER NOT NULL DEFAULT 3,
  "anti_loop_window_seconds" INTEGER NOT NULL DEFAULT 600,
  "anti_loop_max_intakes" INTEGER NOT NULL DEFAULT 60,
  "pending_expiry_minutes" INTEGER NOT NULL DEFAULT 4320,
  "rate_limit_max_replies" INTEGER NOT NULL DEFAULT 10,
  "rate_limit_window_seconds" INTEGER NOT NULL DEFAULT 60,
  "max_reply_chars" INTEGER NOT NULL DEFAULT 4000,
  "blocked_reply_patterns" JSONB,
  "omni_support_mode" TEXT,
  "ai_instructions" JSONB,
  "hours" TEXT NOT NULL DEFAULT 'always',
  "tone" TEXT,
  "instructions" TEXT,
  "handoff_message" TEXT,
  "max_replies" INTEGER NOT NULL DEFAULT 8,
  "open_ticket" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "operations_hub_settings_pkey" PRIMARY KEY ("organization_id")
);

CREATE TABLE "governance_logs" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "engine" TEXT NOT NULL DEFAULT 'operations-hub',
  "action" TEXT NOT NULL,
  "decision" TEXT NOT NULL,
  "reason_code" TEXT,
  "correlation_id" TEXT,
  "payload" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "governance_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "governance_logs_organization_id_created_at_idx" ON "governance_logs"("organization_id", "created_at");

CREATE TABLE "intake_decisions" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "intake_id" TEXT NOT NULL,
  "decision_token" TEXT,
  "decision" TEXT NOT NULL,
  "decided_by" TEXT,
  "note" TEXT,
  "response" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "intake_decisions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "intake_decisions_intake_id_decision_token_key" ON "intake_decisions"("intake_id", "decision_token");
CREATE INDEX "intake_decisions_organization_id_created_at_idx" ON "intake_decisions"("organization_id", "created_at");

ALTER TABLE "conversations" ADD COLUMN "contact_tag" TEXT, ADD COLUMN "tag_source" TEXT;
ALTER TABLE "work_tasks" ADD COLUMN "intake_id" TEXT;
CREATE INDEX "work_tasks_intake_id_idx" ON "work_tasks"("intake_id");
CREATE INDEX "operations_intake_organization_id_message_id_idx" ON "operations_intake"("organization_id", "message_id");

-- The agent of the inbox becomes part of the hub. A workspace where it was off stays off, and one that only drafted still sends nothing.
INSERT INTO "operations_hub_settings" ("organization_id", "is_enabled", "auto_reply_enabled", "enabled_channels", "hours", "tone", "instructions", "handoff_message", "max_replies", "open_ticket", "reply_debounce_seconds", "created_at", "updated_at")
SELECT "organization_id", "mode" <> 'off', COALESCE(CASE WHEN "mode" = 'off' THEN "last_mode" ELSE "mode" END, 'auto') <> 'draft', "channels", "hours", "tone", "instructions", "handoff_message", "max_replies", "open_ticket", 6, "created_at", CURRENT_TIMESTAMP
FROM "inbox_agents";
