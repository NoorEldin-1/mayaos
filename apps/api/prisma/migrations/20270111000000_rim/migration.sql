-- Rivals, offers for customers who may leave, and what was learned from them.
ALTER TABLE "competitors" ADD COLUMN "domain" TEXT,
ADD COLUMN "pricing_url" TEXT,
ADD COLUMN "competition_type" TEXT NOT NULL DEFAULT 'direct',
ADD COLUMN "relevance_score" DOUBLE PRECISION,
ADD COLUMN "size_match" TEXT NOT NULL DEFAULT 'similar',
ADD COLUMN "region_match" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "auto_discovered" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "confirmed" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "is_manually_added" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "last_pricing_scan" TIMESTAMP(3),
ADD COLUMN "last_review_scan" TIMESTAMP(3);

CREATE TABLE "rim_config" (
    "organization_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "overrides" JSONB,
    "activated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "offensive_paused_until" TIMESTAMP(3),
    "last_drift_at" TIMESTAMP(3),
    "last_gap_at" TIMESTAMP(3),
    "last_discovery_at" TIMESTAMP(3),
    "last_sweep_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_config_pkey" PRIMARY KEY ("organization_id")
);

CREATE TABLE "rim_discarded_competitors" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "domain" TEXT,
    "discard_reason" TEXT NOT NULL,
    "discarded_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_discarded_competitors_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "rim_discarded_competitors_organization_id_idx" ON "rim_discarded_competitors"("organization_id");

CREATE TABLE "rim_drift_snapshots" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "overall_drift" DOUBLE PRECISION NOT NULL,
    "delta" DOUBLE PRECISION,
    "gap_keywords" TEXT[],
    "suggested_actions" TEXT[],
    "promises_sample_count" INTEGER NOT NULL,
    "reality_sample_count" INTEGER NOT NULL,
    "alert_triggered" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_drift_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "rim_drift_snapshots_organization_id_created_at_idx" ON "rim_drift_snapshots"("organization_id", "created_at");

CREATE TABLE "rim_recovery_candidates" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "contact_id" TEXT,
    "ticket_id" TEXT,
    "sentiment_score" INTEGER NOT NULL,
    "churn_probability" DOUBLE PRECISION NOT NULL,
    "signals" TEXT[],
    "ltv" DECIMAL(14,2),
    "offer_type" TEXT NOT NULL,
    "offer_value" DECIMAL(12,2) NOT NULL,
    "offer_currency" TEXT NOT NULL DEFAULT 'USD',
    "message_body" TEXT NOT NULL,
    "message_language" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending_approval',
    "delivery" TEXT,
    "intake_id" TEXT,
    "became_advocate" BOOLEAN NOT NULL DEFAULT false,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "executed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_recovery_candidates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "rim_recovery_candidates_organization_id_status_idx" ON "rim_recovery_candidates"("organization_id", "status");
CREATE INDEX "rim_recovery_candidates_organization_id_contact_id_idx" ON "rim_recovery_candidates"("organization_id", "contact_id");
CREATE INDEX "rim_recovery_candidates_ticket_id_idx" ON "rim_recovery_candidates"("ticket_id");

CREATE TABLE "rim_competitor_events" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "competitor_id" TEXT,
    "type" TEXT NOT NULL,
    "severity" INTEGER NOT NULL,
    "intensity" DOUBLE PRECISION NOT NULL,
    "mention_count" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "recommended_action" TEXT,
    "ad_copy_variants" TEXT[],
    "targeting_keywords" TEXT[],
    "estimated_budget" JSONB,
    "confidence" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'detected',
    "intake_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "executed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_competitor_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "rim_competitor_events_organization_id_status_idx" ON "rim_competitor_events"("organization_id", "status");
CREATE INDEX "rim_competitor_events_competitor_id_created_at_idx" ON "rim_competitor_events"("competitor_id", "created_at");

CREATE TABLE "rim_feature_gaps" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'other',
    "priority_score" DOUBLE PRECISION NOT NULL,
    "market_desirability" DOUBLE PRECISION NOT NULL,
    "competitor_prevalence" DOUBLE PRECISION NOT NULL,
    "strategic_fit" DOUBLE PRECISION NOT NULL,
    "implementation_feasibility" DOUBLE PRECISION NOT NULL,
    "mentions_count" INTEGER NOT NULL DEFAULT 0,
    "competitors_with_feature" TEXT[],
    "suggested_action" TEXT NOT NULL,
    "reasoning" TEXT,
    "status" TEXT NOT NULL DEFAULT 'detected',
    "linked_task_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_feature_gaps_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "rim_feature_gaps_organization_id_name_key" ON "rim_feature_gaps"("organization_id", "name");

CREATE TABLE "rim_competitor_prices" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "competitor_id" TEXT,
    "snapshot" TEXT NOT NULL,
    "change_type" TEXT NOT NULL DEFAULT 'none',
    "severity" TEXT,
    "interpretation" TEXT,
    "recommended_action" TEXT,
    "message_body" TEXT,
    "urgency" TEXT,
    "status" TEXT NOT NULL DEFAULT 'baseline',
    "intake_id" TEXT,
    "executed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_competitor_prices_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "rim_competitor_prices_organization_id_status_idx" ON "rim_competitor_prices"("organization_id", "status");
CREATE INDEX "rim_competitor_prices_competitor_id_created_at_idx" ON "rim_competitor_prices"("competitor_id", "created_at");

CREATE TABLE "rim_strike_predictions" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "competitor_id" TEXT,
    "predicted_date" DATE NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "historical_pattern" JSONB,
    "strategy" JSONB,
    "status" TEXT NOT NULL DEFAULT 'predicted',
    "intake_id" TEXT,
    "executed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_strike_predictions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "rim_strike_predictions_competitor_id_predicted_date_key" ON "rim_strike_predictions"("competitor_id", "predicted_date");
CREATE INDEX "rim_strike_predictions_organization_id_status_idx" ON "rim_strike_predictions"("organization_id", "status");

CREATE TABLE "rim_ad_campaigns" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "source_skill" TEXT NOT NULL,
    "source_record_id" TEXT NOT NULL,
    "post_id" TEXT,
    "ad_copy" TEXT,
    "targeting_keywords" TEXT[],
    "budget_total" DECIMAL(12,2),
    "status" TEXT NOT NULL DEFAULT 'draft',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_ad_campaigns_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "rim_ad_campaigns_organization_id_created_at_idx" ON "rim_ad_campaigns"("organization_id", "created_at");

CREATE TABLE "rim_learning_metrics" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "skill_name" TEXT NOT NULL,
    "source_record_id" TEXT NOT NULL,
    "prediction_confidence" DOUBLE PRECISION,
    "actual_outcome" TEXT NOT NULL,
    "outcome_metrics" JSONB,
    "learning_tags" TEXT[],
    "confidence_delta" DOUBLE PRECISION,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rim_learning_metrics_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "rim_learning_metrics_organization_id_skill_name_created_at_idx" ON "rim_learning_metrics"("organization_id", "skill_name", "created_at");
