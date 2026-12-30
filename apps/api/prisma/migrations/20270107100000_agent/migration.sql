-- What the agent did or waits to do. The steps are kept here, so a "yes" on the screen can never carry other ones.
CREATE TABLE "agent_actions" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "thread_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'action',
    "steps" JSONB NOT NULL,
    "risk" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "results" JSONB,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_actions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "agent_actions_thread_id_created_at_idx" ON "agent_actions"("thread_id", "created_at");
CREATE INDEX "agent_actions_organization_id_created_at_idx" ON "agent_actions"("organization_id", "created_at");

ALTER TABLE "agent_memos" ADD COLUMN "mem_key" TEXT,
ADD COLUMN "source" TEXT NOT NULL DEFAULT 'user',
ADD COLUMN "last_used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
