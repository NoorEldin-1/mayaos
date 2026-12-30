-- Orders get a real pipeline, lines of their own and their own payments. Nothing is removed: "items" and "number" stay as they were.
ALTER TABLE "orders" ALTER COLUMN "number" DROP NOT NULL, ALTER COLUMN "items" SET DEFAULT '[]', ALTER COLUMN "status" SET DEFAULT 'new',
  ADD COLUMN "order_number" TEXT,
  ADD COLUMN "customer_name" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "customer_email" TEXT,
  ADD COLUMN "customer_phone" TEXT,
  ADD COLUMN "customer_address" TEXT,
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'physical',
  ADD COLUMN "payment_status" TEXT NOT NULL DEFAULT 'unpaid',
  ADD COLUMN "payment_method" TEXT,
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "tax" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "amount_paid" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "tax_rate" DECIMAL(6,3),
  ADD COLUMN "parcel_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN "placed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "delivered_at" TIMESTAMP(3),
  ADD COLUMN "completed_at" TIMESTAMP(3),
  ADD COLUMN "cancelled_at" TIMESTAMP(3),
  ADD COLUMN "cancel_reason" TEXT,
  ADD COLUMN "created_by" TEXT;

ALTER TABLE "finance_invoices" ALTER COLUMN "tax_rate" SET DATA TYPE DECIMAL(6,3), ADD COLUMN "order_id" TEXT, ADD COLUMN "reference_number" TEXT;
CREATE INDEX "finance_invoices_order_id_idx" ON "finance_invoices"("order_id");
ALTER TABLE "finance_payments" ALTER COLUMN "invoice_id" DROP NOT NULL, ADD COLUMN "order_id" TEXT;
CREATE INDEX "finance_payments_order_id_idx" ON "finance_payments"("order_id");

CREATE TABLE "order_lines" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "parent_line_id" TEXT,
  "item_type" TEXT NOT NULL,
  "product_id" TEXT,
  "variant_id" TEXT,
  "addition_id" TEXT,
  "sku" TEXT,
  "name" TEXT NOT NULL,
  "capture_text" TEXT,
  "addition_scales" BOOLEAN NOT NULL DEFAULT false,
  "line_kind" TEXT NOT NULL,
  "unit_price" DECIMAL(14,2) NOT NULL,
  "unit_cost" DECIMAL(14,2),
  "tax_rate" DECIMAL(6,3) NOT NULL DEFAULT 0,
  "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "qty" INTEGER NOT NULL,
  "net" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "tax" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "gross" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "qty_reserved" INTEGER NOT NULL DEFAULT 0,
  "qty_shipped" INTEGER NOT NULL DEFAULT 0,
  "warehouse_id" TEXT,
  "bin_id" TEXT,
  "job_status" TEXT,
  "assigned_to" TEXT,
  "scheduled_at" TIMESTAMP(3),
  "duration_min" INTEGER,
  "started_at" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "order_lines_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "order_lines_order_id_sort_order_idx" ON "order_lines"("order_id", "sort_order");
CREATE INDEX "order_lines_organization_id_product_id_idx" ON "order_lines"("organization_id", "product_id");
CREATE INDEX "order_lines_organization_id_variant_id_idx" ON "order_lines"("organization_id", "variant_id");
CREATE INDEX "order_lines_organization_id_addition_id_idx" ON "order_lines"("organization_id", "addition_id");
CREATE INDEX "order_lines_organization_id_line_kind_job_status_scheduled__idx" ON "order_lines"("organization_id", "line_kind", "job_status", "scheduled_at");

CREATE TABLE "order_events" (
  "id" TEXT NOT NULL,
  "seq" SERIAL NOT NULL,
  "organization_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "entry_type" TEXT NOT NULL,
  "from_status" TEXT,
  "to_status" TEXT,
  "via" TEXT NOT NULL,
  "user_id" TEXT,
  "user_name" TEXT NOT NULL,
  "role" TEXT,
  "note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "order_events_order_id_seq_idx" ON "order_events"("order_id", "seq");
CREATE INDEX "order_events_organization_id_entry_type_created_at_idx" ON "order_events"("organization_id", "entry_type", "created_at");

CREATE TABLE "order_assignments" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "stage" TEXT NOT NULL,
  "user_id" TEXT,
  "user_name" TEXT NOT NULL,
  "claimed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "released_at" TIMESTAMP(3),
  "live" INTEGER DEFAULT 1,
  CONSTRAINT "order_assignments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "order_assignments_order_id_stage_live_key" ON "order_assignments"("order_id", "stage", "live");
CREATE INDEX "order_assignments_organization_id_user_id_live_idx" ON "order_assignments"("organization_id", "user_id", "live");

CREATE TABLE "order_parcels" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "parcel_no" INTEGER NOT NULL,
  "token" TEXT NOT NULL,
  "packed_at" TIMESTAMP(3),
  "packed_by" TEXT,
  "shipped_at" TIMESTAMP(3),
  "shipped_by" TEXT,
  "voided_at" TIMESTAMP(3),
  "live" INTEGER DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "order_parcels_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "order_parcels_order_id_parcel_no_live_key" ON "order_parcels"("order_id", "parcel_no", "live");
CREATE UNIQUE INDEX "order_parcels_organization_id_token_key" ON "order_parcels"("organization_id", "token");

CREATE TABLE "order_stage_grants" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "stage" TEXT NOT NULL,
  "granted_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "order_stage_grants_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "order_stage_grants_organization_id_user_id_stage_key" ON "order_stage_grants"("organization_id", "user_id", "stage");

CREATE TABLE "order_sequences" (
  "organization_id" TEXT NOT NULL,
  "period" TEXT NOT NULL,
  "next_value" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "order_sequences_pkey" PRIMARY KEY ("organization_id", "period")
);

-- The lines of the old orders become rows. A piece that already left keeps saying so, and one that waits is held.
INSERT INTO "order_lines" ("id", "organization_id", "order_id", "sort_order", "item_type", "product_id", "variant_id", "sku", "name", "line_kind", "unit_price", "unit_cost", "qty", "net", "gross", "qty_reserved", "qty_shipped", "warehouse_id", "job_status", "completed_at", "created_at", "updated_at")
SELECT gen_random_uuid()::text, o."organization_id", o."id", i."at" - 1,
  CASE WHEN NULLIF(i."line"->>'variant_id', '') IS NOT NULL THEN 'variant' WHEN p."kind" = 'service' THEN 'service' ELSE 'product' END,
  i."line"->>'product_id', NULLIF(i."line"->>'variant_id', ''), COALESCE(v."sku", p."sku"), COALESCE(i."line"->>'name', p."name", '-'), COALESCE(p."kind", 'physical'),
  COALESCE((i."line"->>'price')::numeric, 0), COALESCE(v."cost", p."cost"), COALESCE((i."line"->>'quantity')::int, 1),
  ROUND(COALESCE((i."line"->>'price')::numeric, 0) * COALESCE((i."line"->>'quantity')::int, 1), 2), ROUND(COALESCE((i."line"->>'price')::numeric, 0) * COALESCE((i."line"->>'quantity')::int, 1), 2),
  CASE WHEN o."status" = 'draft' AND COALESCE(p."kind", 'physical') = 'physical' THEN COALESCE((i."line"->>'quantity')::int, 1) ELSE 0 END,
  CASE WHEN o."status" IN ('confirmed', 'fulfilled') AND COALESCE(p."kind", 'physical') = 'physical' THEN COALESCE((i."line"->>'quantity')::int, 1) ELSE 0 END,
  o."warehouse_id",
  CASE WHEN p."kind" = 'service' THEN CASE o."status" WHEN 'draft' THEN 'requested' WHEN 'confirmed' THEN 'in_progress' WHEN 'fulfilled' THEN 'completed' ELSE 'cancelled' END END,
  CASE WHEN p."kind" = 'service' AND o."status" = 'fulfilled' THEN o."updated_at" END,
  o."created_at", o."updated_at"
FROM "orders" o
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o."items") = 'array' THEN o."items" ELSE '[]'::jsonb END) WITH ORDINALITY AS i("line", "at")
LEFT JOIN "products" p ON p."id" = i."line"->>'product_id'
LEFT JOIN "product_variants" v ON v."id" = i."line"->>'variant_id';

UPDATE "inventory" n SET "reserved_quantity" = n."reserved_quantity" + h."held"
FROM (SELECT "product_id", COALESCE("variant_id", '') AS "variant_id", SUM("qty_reserved")::int AS "held" FROM "order_lines" WHERE "qty_reserved" > 0 GROUP BY 1, 2) h
WHERE n."product_id" = h."product_id" AND n."variant_id" = h."variant_id";

UPDATE "orders" o SET
  "order_number" = '#' || o."number", "subtotal" = o."total", "placed_at" = o."created_at",
  "currency" = COALESCE((SELECT s."currency" FROM "business_settings" s WHERE s."organization_id" = o."organization_id"), 'USD'),
  "customer_name" = COALESCE((SELECT c."name" FROM "crm_contacts" c WHERE c."id" = o."contact_id"), 'Walk-in customer'),
  "customer_email" = (SELECT c."email" FROM "crm_contacts" c WHERE c."id" = o."contact_id"),
  "customer_phone" = (SELECT c."phone" FROM "crm_contacts" c WHERE c."id" = o."contact_id"),
  "kind" = COALESCE((SELECT CASE WHEN bool_or(l."line_kind" = 'service') THEN CASE WHEN bool_or(l."line_kind" <> 'service') THEN 'mixed' ELSE 'service' END WHEN bool_or(l."line_kind" = 'physical') THEN 'physical' ELSE 'digital' END FROM "order_lines" l WHERE l."order_id" = o."id" HAVING COUNT(*) > 0), 'physical');

-- Work left open on an order that was already handed over is finished, or the new rules would hold the order back.
UPDATE "orders" SET
  "delivered_at" = CASE WHEN "status" = 'fulfilled' AND "kind" <> 'service' THEN "updated_at" END,
  "completed_at" = CASE WHEN "status" = 'fulfilled' AND "kind" = 'service' THEN "updated_at" END,
  "cancelled_at" = CASE WHEN "status" = 'cancelled' THEN "updated_at" END,
  "status" = CASE "status"
    WHEN 'draft' THEN CASE WHEN "kind" = 'service' THEN 'requested' ELSE 'new' END
    WHEN 'confirmed' THEN CASE WHEN "kind" = 'service' THEN 'in_progress' ELSE 'shipped' END
    WHEN 'fulfilled' THEN CASE WHEN "kind" = 'service' THEN 'completed' ELSE 'delivered' END
    ELSE "status" END;

UPDATE "finance_invoices" f SET "order_id" = o."id", "reference_number" = o."order_number" FROM "orders" o WHERE o."invoice_id" = f."id";
UPDATE "finance_payments" p SET "order_id" = f."order_id" FROM "finance_invoices" f WHERE f."id" = p."invoice_id" AND f."order_id" IS NOT NULL;
UPDATE "orders" o SET "payment_status" = CASE WHEN f."status" = 'paid' THEN 'paid' WHEN f."paid_amount" > 0 THEN 'partial' ELSE 'unpaid' END, "amount_paid" = CASE WHEN f."status" = 'paid' THEN o."total" ELSE LEAST(f."paid_amount", o."total") END
FROM "finance_invoices" f WHERE f."id" = o."invoice_id" AND f."status" <> 'void';

ALTER TABLE "orders" ALTER COLUMN "order_number" SET NOT NULL;
CREATE UNIQUE INDEX "orders_organization_id_order_number_key" ON "orders"("organization_id", "order_number");
CREATE INDEX "orders_organization_id_status_placed_at_idx" ON "orders"("organization_id", "status", "placed_at");
CREATE INDEX "orders_organization_id_contact_id_placed_at_idx" ON "orders"("organization_id", "contact_id", "placed_at");
