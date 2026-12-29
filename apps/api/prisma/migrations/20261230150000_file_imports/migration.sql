CREATE TABLE "bulk_import_runs" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "entity" TEXT NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'upsert',
  "user_id" TEXT,
  "inserted" INTEGER NOT NULL DEFAULT 0,
  "updated" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "columns" JSONB,
  "guessed_right" INTEGER,
  "result" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bulk_import_runs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "bulk_import_runs_organization_id_entity_idempotency_key_key" ON "bulk_import_runs"("organization_id", "entity", "idempotency_key");
CREATE INDEX "bulk_import_runs_organization_id_created_at_idx" ON "bulk_import_runs"("organization_id", "created_at");

-- The same rule as before. A row that stays where it is no longer counts its bin again, or a long file would count it thousands of times.
CREATE OR REPLACE FUNCTION bin_counted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."bin_id" IS NOT DISTINCT FROM NEW."bin_id" THEN RETURN NULL; END IF;
  UPDATE "warehouse_bins" b SET "current_count" = c."n", "updated_at" = CURRENT_TIMESTAMP,
    "status" = CASE WHEN b."status" NOT IN ('available', 'full') THEN b."status" WHEN b."capacity" > 0 AND c."n" >= b."capacity" THEN 'full' ELSE 'available' END
  FROM (SELECT x."id", (SELECT COUNT(*) FROM "inventory" i WHERE i."bin_id" = x."id") AS "n" FROM "warehouse_bins" x
    WHERE (TG_OP <> 'INSERT' AND x."id" = OLD."bin_id") OR (TG_OP <> 'DELETE' AND x."id" = NEW."bin_id")) c
  WHERE b."id" = c."id";
  RETURN NULL;
END $$;
