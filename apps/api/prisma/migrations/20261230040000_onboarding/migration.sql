-- First setup of a workspace, and the library of AI instructions written from it. Nothing of this is needed for a workspace to work.
ALTER TABLE "organizations" ADD COLUMN "brand_name" TEXT, ADD COLUMN "industry" TEXT, ADD COLUMN "region" TEXT, ADD COLUMN "city" TEXT;

CREATE TABLE "workspace_onboarding" (
    "organization_id" TEXT NOT NULL,
    "scene1" JSONB,
    "scene2" JSONB,
    "scene3_questions" JSONB,
    "scene3_answers" JSONB,
    "axes_weights" JSONB,
    "scene3_bank_version" INTEGER,
    "answers" JSONB,
    "current_scene" INTEGER NOT NULL DEFAULT 1,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "completed_at" TIMESTAMP(3),
    "dismissed_at" TIMESTAMP(3),
    "generation_status" TEXT NOT NULL DEFAULT 'pending',
    "generation_error" TEXT,
    "prompt_version" INTEGER,
    "goals" JSONB,
    "kpis" JSONB,
    "growth_target" TEXT,
    "ideal_customer" TEXT,
    "budget_monthly" DECIMAL(12,2),
    "has_agency" BOOLEAN,
    "paid_channels" JSONB,
    "external_crm" TEXT,
    "priority_module" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_onboarding_pkey" PRIMARY KEY ("organization_id")
);

CREATE TABLE "workspace_prompts" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "generated_by" TEXT NOT NULL DEFAULT 'onboarding',
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brand_tagline" TEXT,
    "brand_voice_block" TEXT,
    "domain_context" TEXT,
    "system_marketing" TEXT,
    "system_support" TEXT,
    "system_sales" TEXT,
    "system_hr" TEXT,
    "system_finance" TEXT,
    "system_operations" TEXT,
    "image_base_style" TEXT,
    "image_negative_prompt" TEXT,
    "agent_instructions" JSONB,
    "languages" JSONB,
    "safe_language_allowed" JSONB,
    "safe_language_forbidden" JSONB,
    "forbidden_topics" JSONB,
    "content_pillars" JSONB,
    "narrative_arc" JSONB,
    "visual_styles" JSONB,
    "cta_library" JSONB,
    "image_templates" JSONB,
    "caption_templates" JSONB,
    "authoritative_sources" JSONB,
    "brand_hashtag_taxonomy" JSONB,
    "content_formats" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_prompts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "workspace_prompts_organization_id_version_key" ON "workspace_prompts"("organization_id", "version");
-- Only one version can be the one in use.
CREATE UNIQUE INDEX "workspace_prompts_active_key" ON "workspace_prompts"("organization_id") WHERE "is_active";

CREATE TABLE "generation_jobs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "generated_by" TEXT NOT NULL DEFAULT 'onboarding',
    "retry_pass" INTEGER NOT NULL DEFAULT 0,
    "result" JSONB,
    "error_message" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generation_jobs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "generation_jobs_organization_id_type_created_at_idx" ON "generation_jobs"("organization_id", "type", "created_at");

CREATE TABLE "generation_job_parts" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "job_id" TEXT NOT NULL,
    "part" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB,
    "error_message" TEXT,
    "error_code" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "generation_job_parts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "generation_job_parts_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "generation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "generation_job_parts_job_id_part_key" ON "generation_job_parts"("job_id", "part");
