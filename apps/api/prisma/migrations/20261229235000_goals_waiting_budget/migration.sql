ALTER TABLE "business_settings" ADD COLUMN "ai_monthly_budget" DECIMAL(10,2);

ALTER TABLE "business_settings" ADD COLUMN "ai_person_limit" INTEGER;

ALTER TABLE "business_settings" ADD COLUMN "ai_alerted" TEXT;

ALTER TABLE "business_settings" ADD COLUMN "digest_enabled" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "business_settings" ADD COLUMN "digest_week" TEXT;

ALTER TABLE "automation_runs" ADD COLUMN "steps" JSONB;

ALTER TABLE "automation_runs" ADD COLUMN "vars" JSONB;

ALTER TABLE "automation_runs" ADD COLUMN "next_step" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "automation_runs" ADD COLUMN "resume_at" TIMESTAMP(3);

CREATE INDEX "automation_runs_status_resume_at_idx" ON "automation_runs"("status", "resume_at");

CREATE TABLE "business_goals" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "target" DECIMAL(14,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_goals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "business_goals_organization_id_created_at_idx" ON "business_goals"("organization_id", "created_at");

CREATE UNIQUE INDEX "business_goals_organization_id_month_metric_key" ON "business_goals"("organization_id", "month", "metric");

CREATE TABLE "agent_memos" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_memos_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "agent_memos_organization_id_created_at_idx" ON "agent_memos"("organization_id", "created_at");
