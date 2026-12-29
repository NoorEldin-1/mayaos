ALTER TABLE "crm_contacts" ADD COLUMN "follow_up_on" DATE;

ALTER TABLE "crm_contacts" ADD COLUMN "merged_conversations" JSONB;

ALTER TABLE "crm_deals" ADD COLUMN "lost_reason" TEXT;

CREATE TABLE "sales_quotes" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "contact_id" TEXT,
    "deal_id" TEXT,
    "customer_name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "tax_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "valid_until" DATE NOT NULL,
    "notes" TEXT,
    "slug" TEXT,
    "viewed_at" TIMESTAMP(3),
    "decided_at" TIMESTAMP(3),
    "decided_by" TEXT,
    "decline_reason" TEXT,
    "invoice_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_quotes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sales_quotes_organization_id_created_at_idx" ON "sales_quotes"("organization_id", "created_at");

CREATE UNIQUE INDEX "sales_quotes_organization_id_number_key" ON "sales_quotes"("organization_id", "number");

CREATE UNIQUE INDEX "sales_quotes_slug_key" ON "sales_quotes"("slug");

ALTER TABLE "finance_invoices" ADD COLUMN "paid_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "finance_invoices" ADD COLUMN "slug" TEXT;

ALTER TABLE "finance_invoices" ADD COLUMN "recurring_id" TEXT;

CREATE UNIQUE INDEX "finance_invoices_slug_key" ON "finance_invoices"("slug");

CREATE TABLE "finance_payments" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "paid_on" DATE NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'cash',
    "note" TEXT,
    "bank_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "finance_payments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "finance_payments_organization_id_created_at_idx" ON "finance_payments"("organization_id", "created_at");

CREATE INDEX "finance_payments_invoice_id_idx" ON "finance_payments"("invoice_id");

CREATE TABLE "finance_recurring" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'invoice',
    "title" TEXT NOT NULL,
    "contact_id" TEXT,
    "customer_name" TEXT,
    "items" JSONB,
    "tax_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "category" TEXT,
    "vendor" TEXT,
    "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "every" TEXT NOT NULL DEFAULT 'month',
    "anchor_day" INTEGER NOT NULL DEFAULT 1,
    "next_on" DATE NOT NULL,
    "ends_on" DATE,
    "send" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_on" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "finance_recurring_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "finance_recurring_organization_id_created_at_idx" ON "finance_recurring"("organization_id", "created_at");

CREATE TABLE "finance_budgets" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "alerted_month" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "finance_budgets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "finance_budgets_organization_id_created_at_idx" ON "finance_budgets"("organization_id", "created_at");

CREATE UNIQUE INDEX "finance_budgets_organization_id_category_key" ON "finance_budgets"("organization_id", "category");

CREATE TABLE "suppliers" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact_person" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "suppliers_organization_id_created_at_idx" ON "suppliers"("organization_id", "created_at");

ALTER TABLE "products" ADD COLUMN "supplier_id" TEXT;

CREATE TABLE "purchase_orders" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "supplier_id" TEXT,
    "warehouse_id" TEXT,
    "items" JSONB NOT NULL,
    "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "expected_on" DATE,
    "notes" TEXT,
    "receipts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "purchase_orders_organization_id_created_at_idx" ON "purchase_orders"("organization_id", "created_at");

CREATE UNIQUE INDEX "purchase_orders_organization_id_number_key" ON "purchase_orders"("organization_id", "number");

-- Income is counted from payments from now on; invoices paid before today get theirs.
INSERT INTO "finance_payments" ("id", "organization_id", "invoice_id", "amount", "currency", "paid_on", "method", "bank_id", "updated_at")
SELECT gen_random_uuid()::text, i."organization_id", i."id", i."total", i."currency", COALESCE(i."paid_on", i."issued_on"), CASE WHEN b."id" IS NULL THEN 'other' ELSE 'bank' END, b."id", CURRENT_TIMESTAMP
FROM "finance_invoices" i
LEFT JOIN LATERAL (SELECT "id" FROM "bank_transactions" WHERE "invoice_id" = i."id" LIMIT 1) b ON true
WHERE i."status" = 'paid';

UPDATE "finance_invoices" SET "paid_amount" = "total" WHERE "status" = 'paid';
