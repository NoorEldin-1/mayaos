-- Followed places, scores, alerts, reports and drafted replies of the reputation section.
ALTER TABLE "reputation_items" ADD COLUMN "source_id" TEXT,
ADD COLUMN "tone" TEXT,
ADD COLUMN "risk_level" TEXT,
ADD COLUMN "risk_flags" TEXT[];
CREATE INDEX "reputation_items_organization_id_posted_at_idx" ON "reputation_items"("organization_id", "posted_at");
ALTER TABLE "competitors" ADD COLUMN "last_score" INTEGER,
ADD COLUMN "mention_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "avg_sentiment" DOUBLE PRECISION;

CREATE TABLE "reputation_sources" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB,
    "keywords" TEXT[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_synced_at" TIMESTAMP(3),
    "error_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reputation_sources_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reputation_sources_organization_id_is_active_idx" ON "reputation_sources"("organization_id", "is_active");

CREATE TABLE "reputation_scores" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "score_type" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "delta" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "scored_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reputation_scores_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reputation_scores_organization_id_score_type_scored_at_idx" ON "reputation_scores"("organization_id", "score_type", "scored_at");

CREATE TABLE "reputation_alerts" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "alert_type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'medium',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "source_data" JSONB,
    "status" TEXT NOT NULL DEFAULT 'active',
    "resolved_at" TIMESTAMP(3),
    "resolved_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reputation_alerts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reputation_alerts_organization_id_status_idx" ON "reputation_alerts"("organization_id", "status");

CREATE TABLE "reputation_analysis" (
    "organization_id" TEXT NOT NULL,
    "analysis_type" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reputation_analysis_pkey" PRIMARY KEY ("organization_id", "analysis_type")
);

CREATE TABLE "reputation_responses" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "mention_id" TEXT,
    "response_type" TEXT NOT NULL DEFAULT 'friendly',
    "content" TEXT NOT NULL,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reputation_responses_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reputation_responses_organization_id_mention_id_idx" ON "reputation_responses"("organization_id", "mention_id");

CREATE TABLE "reputation_reports" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "report_type" TEXT NOT NULL DEFAULT 'executive',
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "content" JSONB NOT NULL,
    "summary" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reputation_reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reputation_reports_organization_id_created_at_idx" ON "reputation_reports"("organization_id", "created_at");
