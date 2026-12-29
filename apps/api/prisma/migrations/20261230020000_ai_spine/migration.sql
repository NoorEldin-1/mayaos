-- What every AI call was for, who answered it, and what was asked for when another model answered.
ALTER TABLE "ai_usage" ALTER COLUMN "organization_id" DROP NOT NULL;
ALTER TABLE "ai_usage"
    ADD COLUMN "function_name" TEXT,
    ADD COLUMN "skill" TEXT,
    ADD COLUMN "provider" TEXT,
    ADD COLUMN "source" TEXT NOT NULL DEFAULT 'api',
    ADD COLUMN "requested_model" TEXT;
CREATE INDEX "ai_usage_created_at_idx" ON "ai_usage"("created_at");
CREATE INDEX "ai_usage_user_id_created_at_idx" ON "ai_usage"("user_id", "created_at");

-- Limits of one workspace, one person, one section and one plan. Empty means none.
ALTER TABLE "organizations"
    ADD COLUMN "ai_enabled" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "ai_daily_cap" DECIMAL(10,2),
    ADD COLUMN "ai_bonus" DECIMAL(10,2),
    ADD COLUMN "ai_rate_limit" INTEGER;
ALTER TABLE "users" ADD COLUMN "ai_monthly_cap" DECIMAL(10,2);
ALTER TABLE "workspace_modules" ADD COLUMN "settings" JSONB;
ALTER TABLE "billing_plans" ADD COLUMN "limits" JSONB;

ALTER TABLE "ai_models"
    ADD COLUMN "provider" TEXT,
    ADD COLUMN "cost_multiplier" DECIMAL(8,3) NOT NULL DEFAULT 1,
    ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "sort" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "ai_providers" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "monthly_budget" DECIMAL(12,2),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_providers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_providers_key_key" ON "ai_providers"("key");

CREATE TABLE "ai_feature_routes" (
    "id" TEXT NOT NULL,
    "module_key" TEXT NOT NULL,
    "default_model" TEXT,
    "fallback_model" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_feature_routes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_feature_routes_module_key_key" ON "ai_feature_routes"("module_key");

INSERT INTO "ai_providers" ("id", "key", "label", "updated_at") VALUES
    ('openai', 'openai', 'OpenAI', CURRENT_TIMESTAMP),
    ('gemini', 'gemini', 'Gemini', CURRENT_TIMESTAMP),
    ('claude', 'claude', 'Claude', CURRENT_TIMESTAMP),
    ('cloudflare', 'cloudflare', 'Cloudflare', CURRENT_TIMESTAMP);
