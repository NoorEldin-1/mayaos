ALTER TABLE "posts" ADD COLUMN "platform" TEXT;
ALTER TABLE "posts" ADD COLUMN "post_type" TEXT;
ALTER TABLE "posts" ADD COLUMN "topic" TEXT;
ALTER TABLE "posts" ADD COLUMN "hashtags" JSONB;
ALTER TABLE "posts" ADD COLUMN "cta" TEXT;
ALTER TABLE "posts" ADD COLUMN "variations" JSONB;
ALTER TABLE "posts" ADD COLUMN "slides" JSONB;
ALTER TABLE "posts" ADD COLUMN "prompt_id" TEXT;
ALTER TABLE "posts" ADD COLUMN "prompt_version" INTEGER;
ALTER TABLE "posts" ADD COLUMN "pillar_id" TEXT;
ALTER TABLE "posts" ADD COLUMN "lineage" JSONB;
ALTER TABLE "posts" ADD COLUMN "job_id" TEXT;
ALTER TABLE "posts" ADD COLUMN "plan_id" TEXT;
ALTER TABLE "posts" ADD COLUMN "week_index" INTEGER;
CREATE INDEX "posts_job_id_idx" ON "posts"("job_id");
CREATE INDEX "posts_plan_id_idx" ON "posts"("plan_id");
ALTER TABLE "post_metrics" ADD COLUMN "saves" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "post_metrics" ADD COLUMN "video_views" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "post_metrics" ADD COLUMN "points" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "post_metrics" ADD COLUMN "reach_index" DECIMAL(8,2);
ALTER TABLE "post_metrics" ADD COLUMN "engagement_index" DECIMAL(8,2);
ALTER TABLE "post_metrics" ADD COLUMN "score" DECIMAL(8,2);
ALTER TABLE "post_metrics" ADD COLUMN "classification" TEXT;
ALTER TABLE "post_metrics" ADD COLUMN "scored_at" TIMESTAMP(3);
ALTER TABLE "business_settings" ADD COLUMN "brand" JSONB;
CREATE TABLE "marketing_jobs" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "user_id" TEXT,
  "kind" TEXT NOT NULL,
  "input" JSONB NOT NULL,
  "items" JSONB NOT NULL DEFAULT '[]',
  "items_count" INTEGER NOT NULL DEFAULT 0,
  "produced" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "with_images" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'processing',
  "error" TEXT,
  "post_id" TEXT,
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "marketing_jobs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "marketing_jobs_organization_id_created_at_idx" ON "marketing_jobs"("organization_id", "created_at");
