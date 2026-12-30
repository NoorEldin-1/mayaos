-- An automation can also be a drawing with branches. The lists of steps that exist stay as they are.
ALTER TABLE "automations" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'steps',
ADD COLUMN "graph" JSONB,
ADD COLUMN "description" TEXT,
ADD COLUMN "is_test_mode" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "created_by" TEXT,
ADD COLUMN "webhook_token" TEXT,
ADD COLUMN "webhook_secret" TEXT,
ADD COLUMN "webhook_require_signature" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "runs" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "success_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "consecutive_failures" INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX "automations_webhook_token_key" ON "automations"("webhook_token");
CREATE INDEX "automations_trigger_active_idx" ON "automations"("trigger", "active");

ALTER TABLE "automation_runs" ADD COLUMN "started_by" TEXT NOT NULL DEFAULT 'event',
ADD COLUMN "user_id" TEXT,
ADD COLUMN "graph" JSONB,
ADD COLUMN "results" JSONB,
ADD COLUMN "state" JSONB;

-- One thing that happens and one answer to it.
CREATE TABLE "automation_rules" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "trigger_type" TEXT NOT NULL,
    "trigger_config" JSONB,
    "conditions" JSONB,
    "action_type" TEXT NOT NULL,
    "action_config" JSONB,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "is_test_mode" BOOLEAN NOT NULL DEFAULT true,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "success_count" INTEGER NOT NULL DEFAULT 0,
    "last_run_at" TIMESTAMP(3),
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_rules_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "automation_rules_organization_id_created_at_idx" ON "automation_rules"("organization_id", "created_at");
CREATE INDEX "automation_rules_enabled_trigger_type_idx" ON "automation_rules"("enabled", "trigger_type");

CREATE TABLE "automation_rule_runs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "trigger_type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "matched" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "dedup_key" TEXT,
    "payload" JSONB,
    "result" JSONB,
    "ran_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_rule_runs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "automation_rule_runs_organization_id_ran_at_idx" ON "automation_rule_runs"("organization_id", "ran_at");
CREATE INDEX "automation_rule_runs_rule_id_dedup_key_idx" ON "automation_rule_runs"("rule_id", "dedup_key");
