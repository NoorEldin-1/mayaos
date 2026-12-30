-- One inbox for every channel. Only adds.
ALTER TABLE "conversations"
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN "assigned_to" TEXT,
  ADD COLUMN "contact_username" TEXT,
  ADD COLUMN "contact_id_source" TEXT,
  ADD COLUMN "merged_into_id" TEXT,
  ADD COLUMN "deleted_at" TIMESTAMP(3);
CREATE INDEX "conversations_integration_id_contact_username_idx" ON "conversations"("integration_id", "contact_username");

ALTER TABLE "messages" ADD COLUMN "dedupe_key" TEXT, ADD COLUMN "deleted_at" TIMESTAMP(3);
CREATE UNIQUE INDEX "messages_dedupe_key_key" ON "messages"("dedupe_key");

ALTER TABLE "operations_intake" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "inbox_agents" ADD COLUMN "last_mode" TEXT;

CREATE TABLE "comment_records" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "comment_id" TEXT NOT NULL,
  "post_id" TEXT,
  "author_id" TEXT,
  "author_name" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "comment_records_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "comment_records_organization_id_platform_comment_id_key" ON "comment_records"("organization_id", "platform", "comment_id");
