-- Time: calendars of Google and Outlook, reminders, plans and weekly reports. Only adds.
CREATE TABLE "calendar_connections" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "external_calendar_id" TEXT,
  "calendar_name" TEXT,
  "primary_email" TEXT,
  "timezone" TEXT,
  "access_token" TEXT,
  "refresh_token" TEXT,
  "access_token_expires_at" TIMESTAMP(3),
  "sync_token" TEXT,
  "delta_link" TEXT,
  "sync_status" TEXT NOT NULL DEFAULT 'ok',
  "last_synced_at" TIMESTAMP(3),
  "sync_duration_ms" INTEGER,
  "last_sync_error" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "connected_by" TEXT,
  "connected_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "calendar_connections_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "calendar_connections_organization_id_is_active_idx" ON "calendar_connections"("organization_id", "is_active");
CREATE TABLE "time_events" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "connection_id" TEXT,
  "external_id" TEXT,
  "provider" TEXT NOT NULL,
  "title" TEXT,
  "description" TEXT,
  "start_at" TIMESTAMP(3) NOT NULL,
  "end_at" TIMESTAMP(3) NOT NULL,
  "timezone" TEXT,
  "all_day" BOOLEAN NOT NULL DEFAULT false,
  "location" TEXT,
  "attendees" JSONB NOT NULL DEFAULT '[]',
  "busy" BOOLEAN NOT NULL DEFAULT true,
  "recurring_master_id" TEXT,
  "is_exception" BOOLEAN NOT NULL DEFAULT false,
  "original_start" TIMESTAMP(3),
  "recurrence_rule" TEXT,
  "recurrence_end" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'confirmed',
  "visibility" TEXT NOT NULL DEFAULT 'default',
  "event_type" TEXT NOT NULL DEFAULT 'other',
  "created_by_source" TEXT NOT NULL DEFAULT 'external_sync',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "time_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "time_events_organization_id_provider_external_id_key" ON "time_events"("organization_id", "provider", "external_id");
CREATE INDEX "time_events_organization_id_start_at_idx" ON "time_events"("organization_id", "start_at");
CREATE INDEX "time_events_recurring_master_id_idx" ON "time_events"("recurring_master_id");
CREATE TABLE "time_settings" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "working_hours" JSONB NOT NULL,
  "avoid_days" JSONB NOT NULL DEFAULT '[]',
  "default_provider" TEXT,
  "focus_windows" JSONB NOT NULL DEFAULT '[]',
  "min_deep_work_block_min" INTEGER NOT NULL DEFAULT 60,
  "max_deep_work_block_min" INTEGER NOT NULL DEFAULT 180,
  "preferred_break_length_min" INTEGER NOT NULL DEFAULT 15,
  "buffer_minutes_default" INTEGER NOT NULL DEFAULT 15,
  "reminder_channels_enabled" JSONB NOT NULL,
  "default_reminder_offsets_min" JSONB NOT NULL,
  "target_ratios" JSONB NOT NULL,
  "notify_attendees_on_change" BOOLEAN NOT NULL DEFAULT true,
  "owner_phone" TEXT,
  "ai_auto" BOOLEAN NOT NULL DEFAULT false,
  "last_report_generated_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "time_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "time_settings_organization_id_key" ON "time_settings"("organization_id");
CREATE TABLE "time_reminders" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "event_id" TEXT NOT NULL,
  "occurrence_at" TIMESTAMP(3) NOT NULL,
  "minutes_before" INTEGER NOT NULL,
  "channels" JSONB NOT NULL,
  "scheduled_for" TIMESTAMP(3) NOT NULL,
  "delivered" BOOLEAN NOT NULL DEFAULT false,
  "delivered_at" TIMESTAMP(3),
  "cancelled" BOOLEAN NOT NULL DEFAULT false,
  "cancelled_at" TIMESTAMP(3),
  "delivery_attempts" INTEGER NOT NULL DEFAULT 0,
  "all_channels_failed" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "time_reminders_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "time_reminders_event_id_occurrence_at_minutes_before_key" ON "time_reminders"("event_id", "occurrence_at", "minutes_before");
CREATE INDEX "time_reminders_delivered_cancelled_scheduled_for_idx" ON "time_reminders"("delivered", "cancelled", "scheduled_for");
CREATE INDEX "time_reminders_organization_id_idx" ON "time_reminders"("organization_id");
CREATE TABLE "time_reminder_deliveries" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "reminder_id" TEXT NOT NULL,
  "event_id" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "provider_message_id" TEXT,
  "error" TEXT,
  "sent_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "time_reminder_deliveries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "time_reminder_deliveries_reminder_id_channel_key" ON "time_reminder_deliveries"("reminder_id", "channel");
CREATE INDEX "time_reminder_deliveries_organization_id_idx" ON "time_reminder_deliveries"("organization_id");
CREATE TABLE "reschedule_proposals" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "run_id" TEXT NOT NULL,
  "week_start" DATE NOT NULL,
  "issue_type" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'medium',
  "affected_event_ids" JSONB NOT NULL DEFAULT '[]',
  "recommendation" JSONB,
  "reasoning" TEXT,
  "confidence" DECIMAL(4,3),
  "status" TEXT NOT NULL DEFAULT 'pending_approval',
  "expires_at" TIMESTAMP(3) NOT NULL,
  "applied_at" TIMESTAMP(3),
  "rejected_at" TIMESTAMP(3),
  "rejection_reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "reschedule_proposals_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reschedule_proposals_organization_id_week_start_idx" ON "reschedule_proposals"("organization_id", "week_start");
CREATE INDEX "reschedule_proposals_organization_id_status_idx" ON "reschedule_proposals"("organization_id", "status");
CREATE TABLE "time_block_proposals" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "provider" TEXT,
  "week_start" DATE NOT NULL,
  "week_end" DATE NOT NULL,
  "target_ratios" JSONB NOT NULL,
  "proposed_ratios" JSONB NOT NULL,
  "blocks" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending_approval',
  "applied_block_ids" JSONB NOT NULL DEFAULT '[]',
  "expires_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "time_block_proposals_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "time_block_proposals_organization_id_status_idx" ON "time_block_proposals"("organization_id", "status");
CREATE TABLE "time_reports" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "week_start" DATE NOT NULL,
  "week_end" DATE NOT NULL,
  "totals" JSONB NOT NULL,
  "ratios" JSONB NOT NULL,
  "patterns" JSONB NOT NULL,
  "qualitative_summary" TEXT,
  "recommendations" JSONB NOT NULL DEFAULT '[]',
  "channels_delivered" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "time_reports_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "time_reports_organization_id_week_start_key" ON "time_reports"("organization_id", "week_start");
ALTER TABLE "time_entries" ADD COLUMN "employee_id" TEXT;
ALTER TABLE "time_entries" ADD COLUMN "task_id" TEXT;
ALTER TABLE "time_entries" ADD COLUMN "category" TEXT;
