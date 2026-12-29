ALTER TABLE "crm_deals"
  ADD COLUMN "origin" TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN "probability" DECIMAL(4,3),
  ADD COLUMN "needs" TEXT,
  ADD COLUMN "budget" DECIMAL(14,2),
  ADD COLUMN "payment_status" TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN "ai_notes" JSONB,
  ADD COLUMN "events" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "source_lead_id" TEXT;

UPDATE "crm_deals" SET
  "probability" = CASE "stage" WHEN 'new' THEN 0.15 WHEN 'qualified' THEN 0.4 WHEN 'proposal' THEN 0.6 WHEN 'negotiation' THEN 0.7 WHEN 'won' THEN 1 ELSE 0 END,
  "payment_status" = CASE "stage" WHEN 'won' THEN 'pending' ELSE 'open' END;

ALTER TABLE "orders" ADD COLUMN "deal_id" TEXT;
ALTER TABLE "finance_invoices" ADD COLUMN "deal_id" TEXT, ADD COLUMN "source_proposal_id" TEXT;

CREATE TABLE "crm_lead_scores" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "contact_id" TEXT NOT NULL,
  "score" INTEGER NOT NULL,
  "classification" TEXT NOT NULL,
  "reasoning" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crm_lead_scores_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crm_outreach" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "contact_id" TEXT NOT NULL,
  "user_id" TEXT,
  "channel" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "subject" TEXT,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crm_outreach_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "crm_deal_scores" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "deal_id" TEXT NOT NULL,
  "win_probability" DECIMAL(4,3) NOT NULL,
  "confidence" DECIMAL(4,3),
  "risk_factors" JSONB NOT NULL DEFAULT '[]',
  "score_breakdown" JSONB NOT NULL DEFAULT '[]',
  "reasoning" TEXT,
  "model" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crm_deal_scores_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sales_proposals" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "contact_id" TEXT,
  "deal_id" TEXT,
  "customer_name" TEXT,
  "title" TEXT NOT NULL,
  "proposal_text" TEXT NOT NULL,
  "price_suggestion" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "line_items" JSONB NOT NULL DEFAULT '[]',
  "requires_approval" BOOLEAN NOT NULL DEFAULT false,
  "grounding" JSONB,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "recipient" TEXT,
  "sent_at" TIMESTAMP(3),
  "invoice_id" TEXT,
  "quote_id" TEXT,
  "user_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sales_proposals_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sales_sends" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "client_message_id" TEXT NOT NULL,
  "contact_id" TEXT,
  "sent_via" TEXT,
  "send_error" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sales_sends_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "crm_deals_organization_id_source_lead_id_idx" ON "crm_deals"("organization_id", "source_lead_id");
CREATE INDEX "orders_deal_id_idx" ON "orders"("deal_id");
CREATE INDEX "finance_invoices_deal_id_idx" ON "finance_invoices"("deal_id");
CREATE INDEX "crm_lead_scores_organization_id_contact_id_idx" ON "crm_lead_scores"("organization_id", "contact_id");
CREATE INDEX "crm_outreach_organization_id_contact_id_idx" ON "crm_outreach"("organization_id", "contact_id");
CREATE INDEX "crm_deal_scores_organization_id_deal_id_idx" ON "crm_deal_scores"("organization_id", "deal_id");
CREATE INDEX "sales_proposals_organization_id_deal_id_idx" ON "sales_proposals"("organization_id", "deal_id");
CREATE INDEX "sales_proposals_organization_id_contact_id_idx" ON "sales_proposals"("organization_id", "contact_id");
CREATE UNIQUE INDEX "sales_sends_organization_id_client_message_id_key" ON "sales_sends"("organization_id", "client_message_id");
