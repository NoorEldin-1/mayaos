-- An order that a customer puts together in a conversation, until it is placed. Only adds.
CREATE TABLE "chat_order_drafts" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "conversation_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'collecting',
  "version" INTEGER NOT NULL DEFAULT 1,
  "lines" JSONB NOT NULL DEFAULT '[]',
  "customer" JSONB NOT NULL DEFAULT '{}',
  "currency" TEXT NOT NULL,
  "total" DECIMAL(14,2),
  "order_id" TEXT,
  "live" INTEGER,
  "summary_sent_at" TIMESTAMP(3),
  "expires_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "chat_order_drafts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "chat_order_drafts_conversation_id_live_key" ON "chat_order_drafts"("conversation_id", "live");
CREATE INDEX "chat_order_drafts_organization_id_created_at_idx" ON "chat_order_drafts"("organization_id", "created_at");
CREATE INDEX "chat_order_drafts_order_id_idx" ON "chat_order_drafts"("order_id");
