-- Discounts, plans, credit notes, tax by region, collections and what waits for a decision. Nothing is removed.
ALTER TABLE "finance_invoices"
  ADD COLUMN "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "discount_type" TEXT,
  ADD COLUMN "discount_value" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "tax_inclusive" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "region" TEXT,
  ADD COLUMN "payment_terms" TEXT,
  ADD COLUMN "sent_at" TIMESTAMP(3),
  ADD COLUMN "send_failed_at" TIMESTAMP(3),
  ADD COLUMN "overdue_at" TIMESTAMP(3),
  ADD COLUMN "overpaid" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "credited" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "finance_payments"
  ADD COLUMN "reference" TEXT;

ALTER TABLE "finance_recurring"
  ADD COLUMN "region" TEXT,
  ADD COLUMN "last_error" TEXT;

ALTER TABLE "finance_expenses"
  ADD COLUMN "payment_method" TEXT,
  ADD COLUMN "attachment_url" TEXT,
  ADD COLUMN "recurring" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "business_settings"
  ADD COLUMN "company_address" TEXT,
  ADD COLUMN "finance_auto_remind" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "finance_auto_send" BOOLEAN NOT NULL DEFAULT false;

-- What was already told as late stays told, and is not announced again.
UPDATE "finance_invoices" SET "overdue_at" = "reminded_at" WHERE "reminded_at" IS NOT NULL AND "status" IN ('sent', 'paid');
UPDATE "finance_invoices" SET "sent_at" = "updated_at" WHERE "status" IN ('sent', 'paid');

CREATE TABLE "finance_credit_notes" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "invoice_id" TEXT NOT NULL,
  "contact_id" TEXT,
  "order_id" TEXT,
  "number" INTEGER NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "currency" TEXT NOT NULL,
  "reason" TEXT,
  "refund_method" TEXT NOT NULL DEFAULT 'none',
  "notes" TEXT,
  "issued_on" DATE NOT NULL,
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "finance_credit_notes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "finance_credit_notes_organization_id_number_key" ON "finance_credit_notes"("organization_id", "number");
CREATE INDEX "finance_credit_notes_invoice_id_idx" ON "finance_credit_notes"("invoice_id");
CREATE INDEX "finance_credit_notes_organization_id_issued_on_idx" ON "finance_credit_notes"("organization_id", "issued_on");

CREATE TABLE "finance_plans" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "invoice_id" TEXT NOT NULL,
  "total" DECIMAL(14,2) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "finance_plans_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "finance_plans_invoice_id_status_idx" ON "finance_plans"("invoice_id", "status");
CREATE INDEX "finance_plans_organization_id_idx" ON "finance_plans"("organization_id");

CREATE TABLE "finance_installments" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "plan_id" TEXT NOT NULL,
  "invoice_id" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "due_on" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "payment_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "finance_installments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "finance_installments_plan_id_position_key" ON "finance_installments"("plan_id", "position");
CREATE INDEX "finance_installments_payment_id_idx" ON "finance_installments"("payment_id");
CREATE INDEX "finance_installments_organization_id_idx" ON "finance_installments"("organization_id");

CREATE TABLE "finance_tax_rates" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "region" TEXT NOT NULL,
  "rate" DECIMAL(6,3) NOT NULL DEFAULT 0,
  "label" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "finance_tax_rates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "finance_tax_rates_organization_id_region_key" ON "finance_tax_rates"("organization_id", "region");

CREATE TABLE "finance_reconcile_log" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "reference" TEXT,
  "gateway" TEXT NOT NULL DEFAULT 'other',
  "matched" BOOLEAN NOT NULL DEFAULT false,
  "invoice_id" TEXT,
  "payment_id" TEXT,
  "confidence" DECIMAL(5,4) NOT NULL DEFAULT 0,
  "outcome" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "finance_reconcile_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "finance_reconcile_log_organization_id_created_at_idx" ON "finance_reconcile_log"("organization_id", "created_at");

CREATE TABLE "collection_cases" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "contact_id" TEXT,
  "invoice_id" TEXT NOT NULL,
  "case_status" TEXT NOT NULL DEFAULT 'pending',
  "outstanding_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "days_overdue" INTEGER NOT NULL DEFAULT 0,
  "assigned_to" TEXT,
  "risk_score" INTEGER,
  "risk_level" TEXT,
  "risk_factors" JSONB,
  "ai_analysis" TEXT,
  "predicted_days_to_pay" INTEGER,
  "risk_scored_at" TIMESTAMP(3),
  "promise_on" DATE,
  "promise_amount" DECIMAL(14,2),
  "promise_status" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "collection_cases_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "collection_cases_invoice_id_key" ON "collection_cases"("invoice_id");
CREATE INDEX "collection_cases_organization_id_case_status_idx" ON "collection_cases"("organization_id", "case_status");
CREATE INDEX "collection_cases_contact_id_idx" ON "collection_cases"("contact_id");

CREATE TABLE "collection_logs" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "case_id" TEXT,
  "invoice_id" TEXT,
  "user_id" TEXT,
  "action" TEXT NOT NULL,
  "idempotency_key" TEXT,
  "tone" TEXT,
  "message_preview" TEXT,
  "selected_channel" TEXT,
  "risk_score" INTEGER,
  "risk_level" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "collection_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "collection_logs_case_id_action_idx" ON "collection_logs"("case_id", "action");
CREATE INDEX "collection_logs_invoice_id_action_created_at_idx" ON "collection_logs"("invoice_id", "action", "created_at");
CREATE INDEX "collection_logs_organization_id_created_at_idx" ON "collection_logs"("organization_id", "created_at");

CREATE TABLE "collection_promises" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "case_id" TEXT NOT NULL,
  "promise_on" DATE NOT NULL,
  "promise_amount" DECIMAL(14,2) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "notes" TEXT,
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "collection_promises_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "collection_promises_case_id_status_idx" ON "collection_promises"("case_id", "status");
CREATE INDEX "collection_promises_organization_id_idx" ON "collection_promises"("organization_id");

CREATE TABLE "collection_settlements" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "case_id" TEXT NOT NULL,
  "offer_amount" DECIMAL(14,2) NOT NULL,
  "discount_pct" DECIMAL(6,3) NOT NULL DEFAULT 0,
  "rationale" TEXT,
  "expires_at" TIMESTAMP(3),
  "requires_approval" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'active',
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "collection_settlements_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "collection_settlements_case_id_status_idx" ON "collection_settlements"("case_id", "status");
CREATE INDEX "collection_settlements_organization_id_idx" ON "collection_settlements"("organization_id");

CREATE TABLE "operations_intake" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "conversation_id" TEXT,
  "message_id" TEXT,
  "intake_status" TEXT NOT NULL DEFAULT 'pending_approval',
  "ai_suggested_actions" JSONB,
  "executed_actions" JSONB,
  "chunk_key" TEXT,
  "criticality_score" DECIMAL(5,4),
  "confidence_score" DECIMAL(5,4),
  "tag" TEXT,
  "tag_source" TEXT,
  "pending_reason" TEXT,
  "channel" TEXT,
  "source_type" TEXT,
  "correlation_id" TEXT,
  "subject" TEXT,
  "link" TEXT,
  "decided_by" TEXT,
  "decided_at" TIMESTAMP(3),
  "decision_note" TEXT,
  "retry_count" INTEGER NOT NULL DEFAULT 0,
  "dry_run" BOOLEAN NOT NULL DEFAULT false,
  "undo_window_expires_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "operations_intake_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "operations_intake_organization_id_chunk_key_key" ON "operations_intake"("organization_id", "chunk_key");
CREATE INDEX "operations_intake_organization_id_intake_status_created_at_idx" ON "operations_intake"("organization_id", "intake_status", "created_at");
CREATE INDEX "operations_intake_conversation_id_idx" ON "operations_intake"("conversation_id");
