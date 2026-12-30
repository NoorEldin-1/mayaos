-- A score can be counted without reading the website again, and keeps its four parts as numbers.
ALTER TABLE "google_scores" ALTER COLUMN "url" DROP NOT NULL;
ALTER TABLE "google_scores" ADD COLUMN "overall_score" DOUBLE PRECISION,
ADD COLUMN "reviews_score" DOUBLE PRECISION,
ADD COLUMN "website_seo_score" DOUBLE PRECISION,
ADD COLUMN "gbp_score" DOUBLE PRECISION,
ADD COLUMN "local_seo_score" DOUBLE PRECISION,
ADD COLUMN "breakdown" JSONB,
ADD COLUMN "delta" DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE TABLE "google_profiles" (
    "organization_id" TEXT NOT NULL,
    "business_name" TEXT,
    "business_address" TEXT,
    "business_phone" TEXT,
    "business_category" TEXT,
    "google_place_id" TEXT,
    "website_url" TEXT,
    "gbp_checklist" JSONB NOT NULL DEFAULT '{}',
    "local_seo_config" JSONB NOT NULL DEFAULT '{}',
    "scoring_weights" JSONB NOT NULL DEFAULT '{}',
    "auto_refresh_hours" INTEGER NOT NULL DEFAULT 24,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "google_profiles_pkey" PRIMARY KEY ("organization_id")
);

CREATE TABLE "google_tasks" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'general',
    "priority" TEXT NOT NULL DEFAULT 'medium',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "impact_estimate" TEXT,
    "effort" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "completed_at" TIMESTAMP(3),
    "completed_by" TEXT,
    "ai_generated" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "google_tasks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "google_tasks_organization_id_status_idx" ON "google_tasks"("organization_id", "status");

CREATE TABLE "google_audits" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "audit_type" TEXT NOT NULL DEFAULT 'full',
    "result" JSONB NOT NULL,
    "issues" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "google_audits_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "google_audits_organization_id_created_at_idx" ON "google_audits"("organization_id", "created_at");
