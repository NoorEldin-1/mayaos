CREATE TABLE "time_projects" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact_id" TEXT,
    "budget_hours" DECIMAL(10,2),
    "rate" DECIMAL(14,2),
    "status" TEXT NOT NULL DEFAULT 'active',
    "notes" TEXT,
    "alerted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "time_projects_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "time_projects_organization_id_created_at_idx" ON "time_projects"("organization_id", "created_at");

ALTER TABLE "time_entries" ADD COLUMN "project_id" TEXT;

ALTER TABLE "time_entries" ADD COLUMN "invoice_id" TEXT;

ALTER TABLE "work_tasks" ADD COLUMN "project_id" TEXT;

ALTER TABLE "work_tasks" ADD COLUMN "checklist" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "work_tasks" ADD COLUMN "repeat" TEXT;

ALTER TABLE "work_tasks" ADD COLUMN "repeated" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "work_comments" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_comments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "work_comments_organization_id_created_at_idx" ON "work_comments"("organization_id", "created_at");

CREATE INDEX "work_comments_task_id_idx" ON "work_comments"("task_id");

CREATE TABLE "hr_attendance" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "in_at" TIMESTAMP(3) NOT NULL,
    "out_at" TIMESTAMP(3),
    "late_minutes" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hr_attendance_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hr_attendance_organization_id_created_at_idx" ON "hr_attendance"("organization_id", "created_at");

CREATE UNIQUE INDEX "hr_attendance_employee_id_day_key" ON "hr_attendance"("employee_id", "day");

CREATE TABLE "hr_payslips" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "base" DECIMAL(14,2) NOT NULL,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "unpaid_days" INTEGER NOT NULL DEFAULT 0,
    "unpaid" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "net" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hr_payslips_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hr_payslips_organization_id_created_at_idx" ON "hr_payslips"("organization_id", "created_at");

CREATE UNIQUE INDEX "hr_payslips_employee_id_month_key" ON "hr_payslips"("employee_id", "month");

CREATE TABLE "hr_papers" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "number" TEXT,
    "url" TEXT,
    "expires_on" DATE,
    "reminded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hr_papers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hr_papers_organization_id_created_at_idx" ON "hr_papers"("organization_id", "created_at");

CREATE TABLE "hr_appraisals" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "scores" JSONB NOT NULL DEFAULT '{}',
    "good" TEXT,
    "improve" TEXT,
    "goals" TEXT,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hr_appraisals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hr_appraisals_organization_id_created_at_idx" ON "hr_appraisals"("organization_id", "created_at");

ALTER TABLE "hr_employees" ADD COLUMN "onboarding" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "hr_jobs" ADD COLUMN "published" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "hr_jobs" ADD COLUMN "slug" TEXT;

CREATE UNIQUE INDEX "hr_jobs_slug_key" ON "hr_jobs"("slug");

ALTER TABLE "hr_candidates" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'manual';

ALTER TABLE "hr_candidates" ADD COLUMN "link" TEXT;

CREATE TABLE "support_macros" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_macros_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "support_macros_organization_id_created_at_idx" ON "support_macros"("organization_id", "created_at");

ALTER TABLE "support_tickets" ADD COLUMN "tags" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "support_tickets" ADD COLUMN "merged_into" TEXT;

ALTER TABLE "support_tickets" ADD COLUMN "rate_slug" TEXT;

ALTER TABLE "support_tickets" ADD COLUMN "rating" INTEGER;

ALTER TABLE "support_tickets" ADD COLUMN "rating_note" TEXT;

ALTER TABLE "support_tickets" ADD COLUMN "rated_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "support_tickets_rate_slug_key" ON "support_tickets"("rate_slug");

CREATE TABLE "support_searches" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_searches_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "support_searches_organization_id_created_at_idx" ON "support_searches"("organization_id", "created_at");

CREATE UNIQUE INDEX "support_searches_organization_id_query_key" ON "support_searches"("organization_id", "query");

CREATE TABLE "legal_versions" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "legal_versions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "legal_versions_organization_id_created_at_idx" ON "legal_versions"("organization_id", "created_at");

CREATE UNIQUE INDEX "legal_versions_document_id_number_key" ON "legal_versions"("document_id", "number");

CREATE TABLE "legal_templates" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'contract',
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "legal_templates_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "legal_templates_organization_id_created_at_idx" ON "legal_templates"("organization_id", "created_at");

CREATE TABLE "legal_obligations" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "due_on" DATE NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "reminded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "legal_obligations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "legal_obligations_organization_id_created_at_idx" ON "legal_obligations"("organization_id", "created_at");

CREATE INDEX "legal_obligations_document_id_idx" ON "legal_obligations"("document_id");

ALTER TABLE "legal_documents" ADD COLUMN "slug" TEXT;

ALTER TABLE "legal_documents" ADD COLUMN "sent_at" TIMESTAMP(3);

ALTER TABLE "legal_documents" ADD COLUMN "viewed_at" TIMESTAMP(3);

ALTER TABLE "legal_documents" ADD COLUMN "signed_at" TIMESTAMP(3);

ALTER TABLE "legal_documents" ADD COLUMN "signed_by" TEXT;

ALTER TABLE "legal_documents" ADD COLUMN "signed_hash" TEXT;

ALTER TABLE "legal_documents" ADD COLUMN "renews_id" TEXT;

CREATE UNIQUE INDEX "legal_documents_slug_key" ON "legal_documents"("slug");

ALTER TABLE "business_settings" ADD COLUMN "sla_hours" JSONB;

ALTER TABLE "business_settings" ADD COLUMN "onboarding" JSONB;
