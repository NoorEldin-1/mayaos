-- What the platform did: requests that changed something or failed, emails, and errors. Kept for a month.
CREATE TABLE "system_events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "correlation_id" TEXT,
    "summary" TEXT NOT NULL,
    "method" TEXT,
    "path" TEXT,
    "status" INTEGER,
    "duration_ms" INTEGER,
    "user_id" TEXT,
    "organization_id" TEXT,
    "ip" TEXT,
    "meta" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "system_events_created_at_idx" ON "system_events"("created_at");
CREATE INDEX "system_events_type_created_at_idx" ON "system_events"("type", "created_at");
