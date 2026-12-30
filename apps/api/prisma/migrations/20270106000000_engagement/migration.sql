-- The score of a post keeps four digits, and Facebook says which reactions it got.
ALTER TABLE "post_metrics" ALTER COLUMN "reach_index" SET DATA TYPE DECIMAL(10,4),
ALTER COLUMN "engagement_index" SET DATA TYPE DECIMAL(10,4),
ALTER COLUMN "score" SET DATA TYPE DECIMAL(10,4),
ADD COLUMN "reactions_breakdown" JSONB;

-- What a post of an account usually gets.
CREATE TABLE "account_averages" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "account_key" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "avg_reach" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "avg_points" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "posts_count" INTEGER NOT NULL DEFAULT 0,
    "calculated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_averages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "account_averages_organization_id_account_key_key" ON "account_averages"("organization_id", "account_key");

-- Instagram leaves hidden comments out of its list, so the ones hidden here are remembered.
ALTER TABLE "comment_records" ADD COLUMN "hidden" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "author_name" DROP NOT NULL;
CREATE INDEX "comment_records_organization_id_platform_post_id_idx" ON "comment_records"("organization_id", "platform", "post_id");
