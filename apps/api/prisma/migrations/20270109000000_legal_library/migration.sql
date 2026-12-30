-- The legal library of the platform, and the adviser that answers from it.
CREATE TABLE "legal_taxonomy" (
    "kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "details" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "legal_taxonomy_pkey" PRIMARY KEY ("kind", "code")
);

CREATE TABLE "legal_advisor_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "legal_advisor_settings_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "legal_kb_sources" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT,
    "uploaded_by" TEXT,
    "title" TEXT NOT NULL,
    "original_name" TEXT,
    "path" TEXT,
    "file_hash" TEXT,
    "country" TEXT NOT NULL,
    "document_type" TEXT NOT NULL,
    "authority" TEXT,
    "scope" TEXT NOT NULL DEFAULT 'general',
    "industries" TEXT[],
    "topics" TEXT[],
    "language" TEXT NOT NULL DEFAULT 'ar',
    "effective_date" DATE,
    "source_url" TEXT,
    "notes" TEXT,
    "ai_summary" TEXT,
    "ai_toc" JSONB,
    "ai_tags" TEXT[],
    "ai_confidence" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "processed_at" TIMESTAMP(3),
    "chunk_count" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "usage_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "legal_kb_sources_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "legal_kb_sources_file_hash_key" ON "legal_kb_sources"("file_hash");
CREATE INDEX "legal_kb_sources_country_status_idx" ON "legal_kb_sources"("country", "status");

CREATE TABLE "legal_kb_chunks" (
    "id" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "article_number" TEXT,
    "title" TEXT,
    "original_text" TEXT NOT NULL,
    "ai_summary" TEXT,
    "subtopics" TEXT[],
    "keywords" TEXT[],
    "embedding" DOUBLE PRECISION[],
    "model" TEXT,
    "page_reference" INTEGER,
    "country" TEXT NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "effective_date" DATE,
    "topics" TEXT[],
    "scope" TEXT NOT NULL DEFAULT 'general',
    "industries" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_kb_chunks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "legal_kb_chunks_source_id_idx" ON "legal_kb_chunks"("source_id");
CREATE INDEX "legal_kb_chunks_country_active_model_idx" ON "legal_kb_chunks"("country", "active", "model");

CREATE TABLE "legal_conversations" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "user_id" TEXT,
    "title" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'ar',
    "message_count" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_conversations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "legal_conversations_organization_id_last_message_at_idx" ON "legal_conversations"("organization_id", "last_message_at");

CREATE TABLE "legal_messages" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "organization_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "citations" JSONB,
    "confidence" TEXT,
    "refused" BOOLEAN NOT NULL DEFAULT false,
    "refusal_reason" TEXT,
    "needs_lawyer" BOOLEAN NOT NULL DEFAULT false,
    "disclaimer" TEXT,
    "retrieved" TEXT[],
    "top_similarity" DOUBLE PRECISION,
    "response_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "legal_messages_conversation_id_number_idx" ON "legal_messages"("conversation_id", "number");
CREATE INDEX "legal_messages_organization_id_created_at_idx" ON "legal_messages"("organization_id", "created_at");

CREATE TABLE "legal_reviews" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "user_id" TEXT,
    "document_id" TEXT,
    "filename" TEXT,
    "page_count" INTEGER NOT NULL,
    "language" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "assessment" TEXT NOT NULL,
    "concerns" JSONB NOT NULL,
    "edits" JSONB NOT NULL,
    "citations" JSONB NOT NULL,
    "confidence" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_reviews_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "legal_reviews_organization_id_created_at_idx" ON "legal_reviews"("organization_id", "created_at");

CREATE TABLE "legal_questions" (
    "id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "country" TEXT,
    "industry" TEXT,
    "topics" TEXT[],
    "frequency" INTEGER NOT NULL DEFAULT 1,
    "askers" TEXT[],
    "top_similarity" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'unresolved',
    "source_id" TEXT,
    "resolved_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "legal_questions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "legal_questions_status_frequency_idx" ON "legal_questions"("status", "frequency");
CREATE INDEX "legal_questions_hash_idx" ON "legal_questions"("hash");
