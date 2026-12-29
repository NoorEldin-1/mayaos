ALTER TABLE "subscriptions" ADD COLUMN "amount_cents" INTEGER;

ALTER TABLE "announcements" ADD COLUMN "title_ar" TEXT;

ALTER TABLE "announcements" ADD COLUMN "description_ar" TEXT;

ALTER TABLE "announcements" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "announcements" ADD COLUMN "ends_on" DATE;

ALTER TABLE "posts" ADD COLUMN "campaign_id" TEXT;

ALTER TABLE "ad_campaigns" ADD COLUMN "campaign_id" TEXT;

ALTER TABLE "crm_contacts" ADD COLUMN "campaign_id" TEXT;

ALTER TABLE "conversations" ADD COLUMN "ai_paused" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "conversations" ADD COLUMN "ai_quiet_until" TIMESTAMP(3);

ALTER TABLE "conversations" ADD COLUMN "ai_handover" TEXT;

ALTER TABLE "conversations" ADD COLUMN "ai_draft" TEXT;

ALTER TABLE "conversations" ADD COLUMN "insights" JSONB;

ALTER TABLE "messages" ADD COLUMN "by_ai" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "business_settings" ADD COLUMN "report_every" TEXT;

ALTER TABLE "business_settings" ADD COLUMN "report_period" TEXT;

ALTER TABLE "organizations" ADD COLUMN "suspended_at" TIMESTAMP(3);

ALTER TABLE "organizations" ADD COLUMN "suspended_reason" TEXT;

ALTER TABLE "organizations" ADD COLUMN "admin_note" TEXT;

ALTER TABLE "organizations" ADD COLUMN "ai_cap" DECIMAL(10,2);

CREATE TABLE "marketing_campaigns" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "goal" TEXT NOT NULL DEFAULT 'awareness',
    "status" TEXT NOT NULL DEFAULT 'planned',
    "starts_on" DATE,
    "ends_on" DATE,
    "budget" DECIMAL(14,2),
    "target" DECIMAL(14,2),
    "code" TEXT NOT NULL,
    "landing_url" TEXT,
    "visits" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketing_campaigns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "email_campaigns" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "campaign_id" TEXT,
    "user_id" TEXT,
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "preview" TEXT,
    "body" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "audience" JSONB,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "scheduled_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_campaigns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "email_sends" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "email_id" TEXT NOT NULL,
    "contact_id" TEXT,
    "name" TEXT,
    "email" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "sent_at" TIMESTAMP(3),
    "clicked_at" TIMESTAMP(3),
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "opted_out_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_sends_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "email_optouts" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_optouts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "marketing_reports" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "from_day" DATE NOT NULL,
    "to_day" DATE NOT NULL,
    "data" JSONB NOT NULL,
    "summary" TEXT,
    "slug" TEXT,
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketing_reports_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inbox_agents" (
    "organization_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'off',
    "channels" JSONB,
    "hours" TEXT NOT NULL DEFAULT 'always',
    "tone" TEXT,
    "instructions" TEXT,
    "handoff_message" TEXT,
    "max_replies" INTEGER NOT NULL DEFAULT 8,
    "open_ticket" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inbox_agents_pkey" PRIMARY KEY ("organization_id")
);

CREATE TABLE "billing_plans" (
    "key" TEXT NOT NULL,
    "amount_monthly" DECIMAL(10,2) NOT NULL,
    "amount_yearly" DECIMAL(10,2) NOT NULL,
    "channels" INTEGER NOT NULL,
    "posts_per_month" INTEGER NOT NULL,
    "team_members" INTEGER NOT NULL,
    "ai_images" INTEGER NOT NULL,
    "webhooks" BOOLEAN NOT NULL DEFAULT false,
    "analytics" BOOLEAN NOT NULL DEFAULT false,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "stripe_monthly" TEXT,
    "stripe_yearly" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_plans_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "ai_models" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'text',
    "input_price" DECIMAL(12,4),
    "output_price" DECIMAL(12,4),
    "image_price" DECIMAL(12,4),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "tested_at" TIMESTAMP(3),
    "test_result" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_models_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "platform_settings" (
    "id" TEXT NOT NULL,
    "values" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "platform_prompts" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'starter',
    "feature" TEXT NOT NULL DEFAULT 'all',
    "language" TEXT,
    "body" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_prompts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "legal_sources" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "country" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'all',
    "body" TEXT NOT NULL,
    "source_url" TEXT,
    "reviewed_on" DATE,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "legal_sources_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "platform_log" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "user_email" TEXT,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" TEXT,
    "label" TEXT,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_log_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "status_days" (
    "id" TEXT NOT NULL,
    "part" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "checks" INTEGER NOT NULL DEFAULT 0,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "status_days_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "status_incidents" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "title_ar" TEXT,
    "body" TEXT NOT NULL,
    "body_ar" TEXT,
    "state" TEXT NOT NULL DEFAULT 'investigating',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "status_incidents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "customer_stories" (
    "id" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "sector" TEXT,
    "sector_ar" TEXT,
    "quote" TEXT NOT NULL,
    "quote_ar" TEXT,
    "person" TEXT,
    "role" TEXT,
    "role_ar" TEXT,
    "website" TEXT,
    "consent" BOOLEAN NOT NULL DEFAULT false,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_stories_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "posts_campaign_id_idx" ON "posts"("campaign_id");

CREATE INDEX "marketing_campaigns_organization_id_created_at_idx" ON "marketing_campaigns"("organization_id", "created_at");

CREATE UNIQUE INDEX "marketing_campaigns_code_key" ON "marketing_campaigns"("code");

CREATE INDEX "email_campaigns_organization_id_created_at_idx" ON "email_campaigns"("organization_id", "created_at");

CREATE INDEX "email_campaigns_status_scheduled_at_idx" ON "email_campaigns"("status", "scheduled_at");

CREATE INDEX "email_sends_organization_id_created_at_idx" ON "email_sends"("organization_id", "created_at");

CREATE UNIQUE INDEX "email_sends_token_key" ON "email_sends"("token");

CREATE UNIQUE INDEX "email_sends_email_id_email_key" ON "email_sends"("email_id", "email");

CREATE INDEX "email_sends_email_id_status_idx" ON "email_sends"("email_id", "status");

CREATE INDEX "email_optouts_organization_id_created_at_idx" ON "email_optouts"("organization_id", "created_at");

CREATE UNIQUE INDEX "email_optouts_organization_id_email_key" ON "email_optouts"("organization_id", "email");

CREATE INDEX "marketing_reports_organization_id_created_at_idx" ON "marketing_reports"("organization_id", "created_at");

CREATE UNIQUE INDEX "marketing_reports_slug_key" ON "marketing_reports"("slug");

CREATE UNIQUE INDEX "ai_models_name_key" ON "ai_models"("name");

CREATE INDEX "platform_log_created_at_idx" ON "platform_log"("created_at");

CREATE UNIQUE INDEX "status_days_part_day_key" ON "status_days"("part", "day");

CREATE INDEX "status_incidents_started_at_idx" ON "status_incidents"("started_at");

-- The models whose prices are known, so costs keep being counted.
INSERT INTO "ai_models" ("id", "name", "kind", "input_price", "output_price", "updated_at") VALUES
    ('gpt-4o-mini', 'gpt-4o-mini', 'text', 0.15, 0.6, CURRENT_TIMESTAMP),
    ('gpt-4o', 'gpt-4o', 'text', 2.5, 10, CURRENT_TIMESTAMP),
    ('gpt-4.1-nano', 'gpt-4.1-nano', 'text', 0.1, 0.4, CURRENT_TIMESTAMP),
    ('gpt-4.1-mini', 'gpt-4.1-mini', 'text', 0.4, 1.6, CURRENT_TIMESTAMP),
    ('gpt-4.1', 'gpt-4.1', 'text', 2, 8, CURRENT_TIMESTAMP),
    ('gpt-5-nano', 'gpt-5-nano', 'text', 0.05, 0.4, CURRENT_TIMESTAMP),
    ('gpt-5-mini', 'gpt-5-mini', 'text', 0.25, 2, CURRENT_TIMESTAMP),
    ('gpt-5', 'gpt-5', 'text', 1.25, 10, CURRENT_TIMESTAMP);

-- A first set of ready prompts; the platform admin changes them on the admin page.
INSERT INTO "platform_prompts" ("id", "title", "kind", "feature", "language", "body", "updated_at") VALUES
    ('starter-content-en-1', 'Behind the scenes', 'starter', 'content', 'en', 'A look behind the scenes of how we prepare [product or service], with one detail customers never see', CURRENT_TIMESTAMP),
    ('starter-content-en-2', 'Common question', 'starter', 'content', 'en', 'Answer the question customers ask us most: [question]. Keep it practical', CURRENT_TIMESTAMP),
    ('starter-content-en-3', 'Common mistake', 'starter', 'content', 'en', 'One common mistake people make with [topic] and how to avoid it', CURRENT_TIMESTAMP),
    ('starter-content-ar-1', 'خلف الكواليس', 'starter', 'content', 'ar', 'نظرة خلف الكواليس على طريقة تجهيز [المنتج أو الخدمة]، مع تفصيلة واحدة لا يراها العملاء عادة', CURRENT_TIMESTAMP),
    ('starter-content-ar-2', 'سؤال متكرر', 'starter', 'content', 'ar', 'إجابة عملية عن أكثر سؤال يصلنا من العملاء: [السؤال]', CURRENT_TIMESTAMP),
    ('starter-content-ar-3', 'خطأ شائع', 'starter', 'content', 'ar', 'خطأ شائع يقع فيه الناس مع [الموضوع] وكيف يمكن تجنبه', CURRENT_TIMESTAMP);
