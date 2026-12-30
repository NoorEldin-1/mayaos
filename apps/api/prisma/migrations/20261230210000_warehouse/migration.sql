-- Goods on their way in and out, purchases that wait for a yes, and the settings of the autopilot. Nothing is removed.
ALTER TABLE "purchase_orders"
  ADD COLUMN "urgency" TEXT NOT NULL DEFAULT 'medium',
  ADD COLUMN "created_by" TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN "reasoning" TEXT,
  ADD COLUMN "approved_by" TEXT,
  ADD COLUMN "approved_at" TIMESTAMP(3);
CREATE INDEX "purchase_orders_organization_id_status_idx" ON "purchase_orders"("organization_id", "status");

CREATE TABLE "shipments" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "type" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "warehouse_id" TEXT,
  "tracking_number" TEXT,
  "carrier" TEXT,
  "contact_id" TEXT,
  "expected_on" DATE,
  "arrived_on" DATE,
  "shipping_cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "shipments_organization_id_number_key" ON "shipments"("organization_id", "number");
CREATE INDEX "shipments_organization_id_status_idx" ON "shipments"("organization_id", "status");

CREATE TABLE "shipment_items" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "shipment_id" TEXT NOT NULL,
  "inventory_id" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "received_quantity" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "shipment_items_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "shipment_items_shipment_id_idx" ON "shipment_items"("shipment_id");

CREATE TABLE "warehouse_autopilot_settings" (
  "organization_id" TEXT NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'off',
  "auto_reorder_enabled" BOOLEAN NOT NULL DEFAULT true,
  "auto_create_purchase_order" BOOLEAN NOT NULL DEFAULT false,
  "auto_redistribute_enabled" BOOLEAN NOT NULL DEFAULT true,
  "redistribute_threshold" INTEGER NOT NULL DEFAULT 90,
  "expiry_alert_days" INTEGER NOT NULL DEFAULT 7,
  "auto_move_expiring" BOOLEAN NOT NULL DEFAULT true,
  "smart_bin_assignment" BOOLEAN NOT NULL DEFAULT true,
  "daily_briefing_enabled" BOOLEAN NOT NULL DEFAULT true,
  "briefing_time" TEXT NOT NULL DEFAULT '08:00',
  "briefing_channels" JSONB NOT NULL DEFAULT '[]',
  "min_confidence_to_execute" DOUBLE PRECISION NOT NULL DEFAULT 0.7,
  "max_actions_per_hour" INTEGER NOT NULL DEFAULT 50,
  "max_notifications_per_day" INTEGER NOT NULL DEFAULT 20,
  "last_run_at" TIMESTAMP(3),
  "last_run_results" JSONB,
  "last_health_score" INTEGER,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "warehouse_autopilot_settings_pkey" PRIMARY KEY ("organization_id")
);
