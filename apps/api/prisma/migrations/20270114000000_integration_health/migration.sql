-- How a connection is doing, which list of Zoho a person is in, and what Meta asked us to delete.
ALTER TABLE "integrations" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'connected',
ADD COLUMN "error_code" TEXT,
ADD COLUMN "last_error" TEXT,
ADD COLUMN "checked_at" TIMESTAMP(3);

ALTER TABLE "crm_contacts" ADD COLUMN "zoho_module" TEXT;

CREATE TABLE "meta_deletion_requests" (
    "id" TEXT NOT NULL,
    "meta_user_id" TEXT NOT NULL,
    "confirmation_code" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" JSONB,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meta_deletion_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "meta_deletion_requests_confirmation_code_key" ON "meta_deletion_requests"("confirmation_code");
