ALTER TABLE "ad_campaigns" ALTER COLUMN "integration_id" DROP NOT NULL;
ALTER TABLE "ad_campaigns" ALTER COLUMN "ad_account_id" DROP NOT NULL;
ALTER TABLE "ad_campaigns"
  ADD COLUMN "source" TEXT,
  ADD COLUMN "idempotency_key" TEXT,
  ADD COLUMN "goal" TEXT,
  ADD COLUMN "platform" TEXT,
  ADD COLUMN "priority" TEXT,
  ADD COLUMN "description" TEXT,
  ADD COLUMN "tags" JSONB,
  ADD COLUMN "audience" TEXT,
  ADD COLUMN "narrowing" JSONB,
  ADD COLUMN "landing_url" TEXT,
  ADD COLUMN "conversion_type" TEXT,
  ADD COLUMN "currency" TEXT,
  ADD COLUMN "starts_on" DATE,
  ADD COLUMN "ends_on" DATE,
  ADD COLUMN "auto_optimize" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "check_days" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "shift_threshold" DOUBLE PRECISION NOT NULL DEFAULT 0.4,
  ADD COLUMN "boost_leading_posts" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "prompt_id" TEXT,
  ADD COLUMN "prompt_version" INTEGER,
  ADD COLUMN "metrics" JSONB,
  ADD COLUMN "metrics_at" TIMESTAMP(3),
  ADD COLUMN "launched_at" TIMESTAMP(3),
  ADD COLUMN "optimized_at" TIMESTAMP(3),
  ADD COLUMN "winning_patterns" JSONB,
  ADD COLUMN "evolved_at" TIMESTAMP(3),
  ADD COLUMN "completed_at" TIMESTAMP(3),
  ADD COLUMN "archived_at" TIMESTAMP(3);
CREATE UNIQUE INDEX "ad_campaigns_organization_id_idempotency_key_key" ON "ad_campaigns"("organization_id", "idempotency_key");

ALTER TABLE "ads"
  ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "headline" TEXT,
  ADD COLUMN "primary_text" TEXT,
  ADD COLUMN "description" TEXT,
  ADD COLUMN "cta" TEXT,
  ADD COLUMN "angle" TEXT,
  ADD COLUMN "link_url" TEXT,
  ADD COLUMN "image_url" TEXT,
  ADD COLUMN "image_prompt" TEXT,
  ADD COLUMN "metrics" JSONB,
  ADD COLUMN "score" DOUBLE PRECISION,
  ADD COLUMN "classification" TEXT,
  ADD COLUMN "winning_patterns" JSONB;

CREATE TABLE "ad_optimizations" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "ad_campaign_id" TEXT NOT NULL,
  "ads_paused" INTEGER NOT NULL DEFAULT 0,
  "moved" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "reason" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ad_optimizations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ad_optimizations_ad_campaign_id_created_at_idx" ON "ad_optimizations"("ad_campaign_id", "created_at");
