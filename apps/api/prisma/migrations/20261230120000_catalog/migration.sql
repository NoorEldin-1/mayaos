-- Catalog: products of every kind, services, variations, fields of the workspace, categories, tags, add-ons, places and stock.
ALTER TABLE "business_settings" ADD COLUMN "catalog" JSONB;
ALTER TABLE "products"
  ADD COLUMN "category_id" TEXT,
  ADD COLUMN "tax_rate" DECIMAL(6,3),
  ADD COLUMN "image_url" TEXT,
  ADD COLUMN "barcode" TEXT,
  ADD COLUMN "uom" TEXT NOT NULL DEFAULT 'unit',
  ADD COLUMN "dtype" TEXT,
  ADD COLUMN "limit_mode" TEXT,
  ADD COLUMN "limit_qty" INTEGER,
  ADD COLUMN "delivery" TEXT,
  ADD COLUMN "delivery_value" TEXT,
  ADD COLUMN "access_mode" TEXT,
  ADD COLUMN "access_period" TEXT,
  ADD COLUMN "auto_renew" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sold" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "has_variants" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "variant_axes" JSONB,
  ADD COLUMN "service_type" TEXT,
  ADD COLUMN "service_cat" TEXT,
  ADD COLUMN "employee_id" TEXT,
  ADD COLUMN "duration_min" INTEGER,
  ADD COLUMN "max_attendees" INTEGER,
  ADD COLUMN "platform" TEXT,
  ADD COLUMN "task_type" TEXT,
  ADD COLUMN "service_location" TEXT,
  ADD COLUMN "available_time" TEXT,
  ADD COLUMN "client_location_required" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "created_by" TEXT,
  ADD COLUMN "deleted_at" TIMESTAMP(3);

ALTER TABLE "warehouses"
  ADD COLUMN "code" TEXT,
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN "manager_id" TEXT,
  ADD COLUMN "contact" TEXT,
  ADD COLUMN "capacity" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "metadata" JSONB;

ALTER TABLE "stock_moves"
  ADD COLUMN "variant_id" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "type" TEXT,
  ADD COLUMN "balance_after" INTEGER,
  ADD COLUMN "bin_id" TEXT,
  ADD COLUMN "from_warehouse_id" TEXT,
  ADD COLUMN "from_bin_id" TEXT,
  ADD COLUMN "counterpart" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "user_name" TEXT,
  ADD COLUMN "reference_type" TEXT,
  ADD COLUMN "reference_id" TEXT;
ALTER TABLE "stock_moves" ADD COLUMN "seq" SERIAL NOT NULL;

CREATE TABLE "product_variants" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "sku" TEXT NOT NULL,
  "barcode" TEXT,
  "price" DECIMAL(14,2),
  "cost" DECIMAL(14,2),
  "image_url" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "position" INTEGER NOT NULL DEFAULT 0,
  "axis_signature" TEXT NOT NULL,
  "deleted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "product_variant_axis_values" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "variant_id" TEXT NOT NULL,
  "field_id" TEXT NOT NULL,
  "option_value" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_variant_axis_values_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "variant_id" TEXT NOT NULL DEFAULT '',
  "warehouse_id" TEXT,
  "bin_id" TEXT,
  "quantity" INTEGER NOT NULL DEFAULT 0,
  "reserved_quantity" INTEGER NOT NULL DEFAULT 0,
  "reorder_point" INTEGER NOT NULL DEFAULT 0,
  "reorder_quantity" INTEGER NOT NULL DEFAULT 50,
  "status" TEXT NOT NULL DEFAULT 'in_stock',
  "batch_number" TEXT,
  "serial_number" TEXT,
  "expiry_date" DATE,
  "velocity_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "days_of_stock" DOUBLE PRECISION,
  "ai_reorder_suggestion" JSONB,
  "metadata" JSONB,
  "last_movement_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "inventory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "catalog_skus" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "sku" TEXT NOT NULL,
  "sku_key" TEXT NOT NULL,
  "owner_type" TEXT NOT NULL,
  "owner_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_skus_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "catalog_fields" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "field_key" TEXT NOT NULL,
  "tier" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "label" JSONB,
  "help_text" JSONB,
  "is_required" BOOLEAN NOT NULL DEFAULT false,
  "default_value" JSONB,
  "options" JSONB,
  "validation" JSONB,
  "option_source" TEXT,
  "group_name" TEXT NOT NULL DEFAULT 'custom',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "visible" BOOLEAN NOT NULL DEFAULT true,
  "show_in_table" BOOLEAN NOT NULL DEFAULT false,
  "is_filterable" BOOLEAN NOT NULL DEFAULT false,
  "is_searchable" BOOLEAN NOT NULL DEFAULT false,
  "read_only" BOOLEAN NOT NULL DEFAULT false,
  "show_when" JSONB,
  "is_variant_axis" BOOLEAN NOT NULL DEFAULT false,
  "ai_enrichable" BOOLEAN NOT NULL DEFAULT false,
  "knowledge_indexed" BOOLEAN NOT NULL DEFAULT false,
  "deleted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "catalog_fields_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "catalog_field_values" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "field_id" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "field_key" TEXT NOT NULL,
  "value_text" TEXT,
  "value_number" DECIMAL(20,6),
  "value_json" JSONB,
  "is_null" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "catalog_field_values_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "catalog_categories" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "parent_id" TEXT,
  "name" JSONB NOT NULL,
  "depth" INTEGER NOT NULL DEFAULT 1,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "deleted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "catalog_categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "catalog_tags" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "name_key" TEXT NOT NULL,
  "deleted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "catalog_tags_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "catalog_taggables" (
  "tag_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_taggables_pkey" PRIMARY KEY ("tag_id", "product_id")
);

CREATE TABLE "catalog_additions" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "name_key" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'goods',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "description" TEXT,
  "default_price" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "scales_with_parent" BOOLEAN NOT NULL DEFAULT true,
  "creates_job" BOOLEAN NOT NULL DEFAULT false,
  "capture" TEXT NOT NULL DEFAULT 'none',
  "capture_label" JSONB,
  "capture_optional" BOOLEAN NOT NULL DEFAULT false,
  "capture_max" INTEGER NOT NULL DEFAULT 120,
  "max_qty" INTEGER,
  "link_type" TEXT,
  "link_id" TEXT,
  "source" TEXT,
  "created_by" TEXT,
  "deleted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "catalog_additions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "catalog_product_additions" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "addition_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "price" DECIMAL(14,2),
  "required" BOOLEAN NOT NULL DEFAULT false,
  "max_qty" INTEGER,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_product_additions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "catalog_import_mappings" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "entity" TEXT NOT NULL,
  "header_key" TEXT NOT NULL,
  "header" TEXT NOT NULL,
  "field_key" TEXT,
  "confirmations" INTEGER NOT NULL DEFAULT 1,
  "last_confirmed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_import_mappings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "warehouse_zones" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "warehouse_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'storage',
  "capacity" INTEGER NOT NULL DEFAULT 0,
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "warehouse_zones_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "warehouse_bins" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "zone_id" TEXT NOT NULL,
  "warehouse_id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "capacity" INTEGER NOT NULL DEFAULT 100,
  "current_count" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'available',
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "warehouse_bins_pkey" PRIMARY KEY ("id")
);

-- What was only "a product" is a thing that can be put on a shelf.
UPDATE "products" SET "kind" = 'physical' WHERE "kind" = 'product';
UPDATE "products" SET "service_type" = 'onsite', "service_cat" = 'offline' WHERE "kind" = 'service';
ALTER TABLE "products" ALTER COLUMN "kind" SET DEFAULT 'physical';

-- One code belongs to one product. The oldest keeps it; the others get a number after it, and a product without a code gets one.
WITH "same" AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "organization_id", LOWER(TRIM("sku")) ORDER BY "created_at", "id") AS "n" FROM "products" WHERE TRIM(COALESCE("sku", '')) <> ''
)
UPDATE "products" p SET "sku" = TRIM(p."sku") || '-' || SUBSTR(MD5(p."id"), 1, 6) FROM "same" s WHERE s."id" = p."id" AND s."n" > 1;
WITH "blank" AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "organization_id" ORDER BY "created_at", "id") AS "n",
    (SELECT COALESCE(MAX(SUBSTR(UPPER(o."sku"), 5)::BIGINT), 0) FROM "products" o WHERE o."organization_id" = p."organization_id" AND UPPER(o."sku") ~ '^GEN-[0-9]{1,15}$') AS "top"
  FROM "products" p WHERE p."kind" <> 'service' AND TRIM(COALESCE(p."sku", '')) = ''
)
UPDATE "products" p SET "sku" = 'GEN-' || LPAD((b."top" + b."n")::TEXT, GREATEST(4, LENGTH((b."top" + b."n")::TEXT)), '0') FROM "blank" b WHERE b."id" = p."id";
INSERT INTO "catalog_skus" ("id", "organization_id", "sku", "sku_key", "owner_type", "owner_id")
SELECT gen_random_uuid()::TEXT, "organization_id", TRIM("sku"), LOWER(TRIM("sku")), 'product', "id" FROM "products" WHERE TRIM(COALESCE("sku", '')) <> '';

-- Every warehouse gets a code, a zone and a place, or nothing could be put in it.
WITH "n" AS (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "organization_id" ORDER BY "created_at", "id") AS "n" FROM "warehouses")
UPDATE "warehouses" w SET "code" = 'WH' || n."n" FROM "n" WHERE n."id" = w."id";
INSERT INTO "warehouse_zones" ("id", "organization_id", "warehouse_id", "name", "updated_at") SELECT gen_random_uuid()::TEXT, "organization_id", "id", 'General storage', CURRENT_TIMESTAMP FROM "warehouses";
INSERT INTO "warehouse_bins" ("id", "organization_id", "zone_id", "warehouse_id", "code", "capacity", "updated_at")
SELECT gen_random_uuid()::TEXT, z."organization_id", z."id", w."id", w."code" || '-A1', 0, CURRENT_TIMESTAMP FROM "warehouse_zones" z JOIN "warehouses" w ON w."id" = z."warehouse_id";

UPDATE "stock_moves" SET "type" = CASE "reason" WHEN 'purchase' THEN 'inbound' WHEN 'sale' THEN 'outbound' WHEN 'return' THEN 'return' WHEN 'transfer' THEN 'transfer' ELSE 'adjustment' END;
WITH "b" AS (SELECT "id", SUM("quantity") OVER (PARTITION BY "product_id" ORDER BY "seq") AS "sum" FROM "stock_moves")
UPDATE "stock_moves" m SET "balance_after" = b."sum" FROM "b" WHERE b."id" = m."id";
INSERT INTO "inventory" ("id", "organization_id", "product_id", "quantity", "reorder_point", "warehouse_id", "last_movement_at", "updated_at")
SELECT gen_random_uuid()::TEXT, p."organization_id", p."id", COALESCE((SELECT SUM(m."quantity") FROM "stock_moves" m WHERE m."product_id" = p."id"), 0), COALESCE(p."low_stock_at", 0),
  (SELECT m."warehouse_id" FROM "stock_moves" m JOIN "warehouses" w ON w."id" = m."warehouse_id" WHERE m."product_id" = p."id" GROUP BY m."warehouse_id" ORDER BY SUM(m."quantity") DESC, m."warehouse_id" LIMIT 1),
  (SELECT MAX(m."created_at") FROM "stock_moves" m WHERE m."product_id" = p."id"), CURRENT_TIMESTAMP
FROM "products" p WHERE p."kind" = 'physical';
UPDATE "inventory" i SET "bin_id" = b."id" FROM "warehouse_bins" b WHERE b."warehouse_id" = i."warehouse_id";
UPDATE "inventory" i SET "status" = CASE WHEN NOT p."active" THEN 'discontinued' WHEN i."quantity" <= 0 THEN 'out_of_stock' WHEN i."quantity" <= i."reorder_point" THEN 'low_stock' ELSE 'in_stock' END FROM "products" p WHERE p."id" = i."product_id";
UPDATE "warehouse_bins" b SET "current_count" = (SELECT COUNT(*) FROM "inventory" i WHERE i."bin_id" = b."id");

-- The state follows the number. Taken out of sale and quarantine are said by a person and stay.
CREATE FUNCTION inventory_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status NOT IN ('discontinued', 'quarantine') THEN
    NEW.status := CASE WHEN NEW.quantity <= 0 THEN 'out_of_stock' WHEN NEW.quantity <= NEW.reorder_point THEN 'low_stock' ELSE 'in_stock' END;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inventory_state BEFORE INSERT OR UPDATE ON "inventory" FOR EACH ROW EXECUTE FUNCTION inventory_state();

-- How many products lie in a place follows the products themselves.
CREATE FUNCTION bin_counted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "warehouse_bins" b SET "current_count" = c."n", "updated_at" = CURRENT_TIMESTAMP,
    "status" = CASE WHEN b."status" NOT IN ('available', 'full') THEN b."status" WHEN b."capacity" > 0 AND c."n" >= b."capacity" THEN 'full' ELSE 'available' END
  FROM (SELECT x."id", (SELECT COUNT(*) FROM "inventory" i WHERE i."bin_id" = x."id") AS "n" FROM "warehouse_bins" x
    WHERE (TG_OP <> 'INSERT' AND x."id" = OLD."bin_id") OR (TG_OP <> 'DELETE' AND x."id" = NEW."bin_id")) c
  WHERE b."id" = c."id";
  RETURN NULL;
END $$;
CREATE TRIGGER bin_counted AFTER INSERT OR DELETE OR UPDATE OF "bin_id" ON "inventory" FOR EACH ROW EXECUTE FUNCTION bin_counted();

-- Whoever writes a move changes the stock with it, so the two can never tell different stories.
CREATE FUNCTION stock_moved() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE "place" TEXT;
BEGIN
  NEW."type" := COALESCE(NEW."type", CASE NEW."reason" WHEN 'purchase' THEN 'inbound' WHEN 'sale' THEN 'outbound' WHEN 'return' THEN 'return' WHEN 'transfer' THEN 'transfer' ELSE 'adjustment' END);
  "place" := COALESCE(NEW."bin_id", (SELECT b."id" FROM "warehouse_bins" b WHERE b."warehouse_id" = NEW."warehouse_id" ORDER BY b."created_at", b."id" LIMIT 1));
  INSERT INTO "inventory" ("id", "organization_id", "product_id", "variant_id", "warehouse_id", "bin_id", "quantity", "last_movement_at", "updated_at")
  VALUES (gen_random_uuid()::TEXT, NEW."organization_id", NEW."product_id", NEW."variant_id", NEW."warehouse_id", "place", NEW."quantity", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  ON CONFLICT ("product_id", "variant_id") DO UPDATE SET "quantity" = "inventory"."quantity" + NEW."quantity",
    "bin_id" = CASE WHEN "inventory"."warehouse_id" IS NULL THEN "place" ELSE "inventory"."bin_id" END,
    "warehouse_id" = COALESCE("inventory"."warehouse_id", NEW."warehouse_id"), "last_movement_at" = CURRENT_TIMESTAMP, "updated_at" = CURRENT_TIMESTAMP
  RETURNING "quantity" INTO NEW."balance_after";
  IF NEW."quantity" < 0 AND NOT NEW."counterpart" AND NEW."balance_after" < 0 THEN RAISE EXCEPTION 'stock below zero' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_moved BEFORE INSERT ON "stock_moves" FOR EACH ROW EXECUTE FUNCTION stock_moved();

CREATE UNIQUE INDEX "product_variants_product_id_axis_signature_key" ON "product_variants"("product_id", "axis_signature");
CREATE INDEX "product_variants_organization_id_product_id_position_idx" ON "product_variants"("organization_id", "product_id", "position");
CREATE UNIQUE INDEX "product_variant_axis_values_variant_id_field_id_key" ON "product_variant_axis_values"("variant_id", "field_id");
CREATE INDEX "product_variant_axis_values_field_id_option_value_idx" ON "product_variant_axis_values"("field_id", "option_value");
CREATE UNIQUE INDEX "inventory_product_id_variant_id_key" ON "inventory"("product_id", "variant_id");
CREATE INDEX "inventory_organization_id_status_idx" ON "inventory"("organization_id", "status");
CREATE INDEX "inventory_organization_id_warehouse_id_bin_id_idx" ON "inventory"("organization_id", "warehouse_id", "bin_id");
CREATE INDEX "inventory_bin_id_idx" ON "inventory"("bin_id");
CREATE UNIQUE INDEX "catalog_skus_organization_id_sku_key_key" ON "catalog_skus"("organization_id", "sku_key");
CREATE INDEX "catalog_skus_owner_type_owner_id_idx" ON "catalog_skus"("owner_type", "owner_id");
CREATE UNIQUE INDEX "catalog_fields_organization_id_entity_type_field_key_key" ON "catalog_fields"("organization_id", "entity_type", "field_key");
CREATE UNIQUE INDEX "catalog_field_values_field_id_entity_id_key" ON "catalog_field_values"("field_id", "entity_id");
CREATE INDEX "catalog_field_values_organization_id_entity_type_entity_id_idx" ON "catalog_field_values"("organization_id", "entity_type", "entity_id");
CREATE INDEX "catalog_categories_organization_id_parent_id_sort_order_idx" ON "catalog_categories"("organization_id", "parent_id", "sort_order");
CREATE INDEX "catalog_tags_organization_id_name_key_idx" ON "catalog_tags"("organization_id", "name_key");
CREATE INDEX "catalog_taggables_product_id_idx" ON "catalog_taggables"("product_id");
CREATE INDEX "catalog_additions_organization_id_name_key_idx" ON "catalog_additions"("organization_id", "name_key");
CREATE INDEX "catalog_additions_link_type_link_id_idx" ON "catalog_additions"("link_type", "link_id");
CREATE UNIQUE INDEX "catalog_product_additions_addition_id_product_id_key" ON "catalog_product_additions"("addition_id", "product_id");
CREATE INDEX "catalog_product_additions_product_id_idx" ON "catalog_product_additions"("product_id");
CREATE UNIQUE INDEX "catalog_import_mappings_organization_id_entity_header_key_key" ON "catalog_import_mappings"("organization_id", "entity", "header_key");
CREATE INDEX "warehouse_zones_organization_id_warehouse_id_idx" ON "warehouse_zones"("organization_id", "warehouse_id");
CREATE UNIQUE INDEX "warehouse_bins_organization_id_code_key" ON "warehouse_bins"("organization_id", "code");
CREATE INDEX "warehouse_bins_warehouse_id_idx" ON "warehouse_bins"("warehouse_id");
CREATE INDEX "warehouse_bins_zone_id_idx" ON "warehouse_bins"("zone_id");
CREATE INDEX "products_organization_id_kind_deleted_at_idx" ON "products"("organization_id", "kind", "deleted_at");
CREATE INDEX "products_organization_id_category_id_idx" ON "products"("organization_id", "category_id");
CREATE UNIQUE INDEX "warehouses_organization_id_code_key" ON "warehouses"("organization_id", "code");
CREATE INDEX "stock_moves_product_id_variant_id_seq_idx" ON "stock_moves"("product_id", "variant_id", "seq");
