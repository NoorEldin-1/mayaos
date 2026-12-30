-- Meetings: recorded here, written down, planned, or brought by Zoom and Google. Only adds.
CREATE TABLE "meetings" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'manual',
  "external_id" TEXT NOT NULL,
  "title" TEXT,
  "host" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "started_at" TIMESTAMP(3),
  "ended_at" TIMESTAMP(3),
  "timezone" TEXT,
  "recording_url" TEXT,
  "audio_path" TEXT,
  "transcript" TEXT,
  "summary" TEXT,
  "intake_result" JSONB,
  "outputs" JSONB NOT NULL DEFAULT '{}',
  "last_error" TEXT,
  "created_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "meetings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "meetings_organization_id_external_id_key" ON "meetings"("organization_id", "external_id");
CREATE INDEX "meetings_organization_id_started_at_idx" ON "meetings"("organization_id", "started_at");
CREATE INDEX "meetings_status_updated_at_idx" ON "meetings"("status", "updated_at");
ALTER TABLE "work_tasks" ADD COLUMN "meeting_id" TEXT;
CREATE INDEX "work_tasks_meeting_id_idx" ON "work_tasks"("meeting_id");
