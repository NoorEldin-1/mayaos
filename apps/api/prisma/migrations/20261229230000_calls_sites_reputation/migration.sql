ALTER TABLE "business_settings" ADD COLUMN "call_hours" JSONB;

ALTER TABLE "business_settings" ADD COLUMN "booking_minutes" INTEGER;

ALTER TABLE "business_settings" ADD COLUMN "review_enabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "business_settings" ADD COLUMN "review_links" JSONB;

ALTER TABLE "business_settings" ADD COLUMN "business_info" JSONB;

ALTER TABLE "work_tasks" ADD COLUMN "source" TEXT;

ALTER TABLE "calls" ADD COLUMN "score" INTEGER;

ALTER TABLE "calls" ADD COLUMN "missing" TEXT;

ALTER TABLE "site_pages" ADD COLUMN "leads" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "appointments" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "topic" TEXT,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'booked',
    "notes" TEXT,
    "contact_id" TEXT,
    "reminded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "appointments_organization_id_created_at_idx" ON "appointments"("organization_id", "created_at");

CREATE INDEX "appointments_organization_id_starts_at_idx" ON "appointments"("organization_id", "starts_at");

CREATE TABLE "site_page_days" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "page_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "leads" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "site_page_days_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "site_page_days_organization_id_created_at_idx" ON "site_page_days"("organization_id", "created_at");

CREATE UNIQUE INDEX "site_page_days_page_id_day_key" ON "site_page_days"("page_id", "day");

CREATE TABLE "site_monitors" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "score" INTEGER,
    "history" JSONB NOT NULL DEFAULT '[]',
    "down_since" TIMESTAMP(3),
    "problem" TEXT,
    "checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "site_monitors_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "site_monitors_organization_id_created_at_idx" ON "site_monitors"("organization_id", "created_at");

CREATE UNIQUE INDEX "site_monitors_organization_id_url_key" ON "site_monitors"("organization_id", "url");

CREATE TABLE "competitors" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "website" TEXT,
    "rating" DECIMAL(2,1),
    "reviews" INTEGER,
    "site_score" INTEGER,
    "local_score" INTEGER,
    "checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "competitors_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "competitors_organization_id_created_at_idx" ON "competitors"("organization_id", "created_at");
