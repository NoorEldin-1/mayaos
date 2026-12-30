-- Licenses, their history and their keys; sections of a plan; the first failed payment.
ALTER TABLE "subscriptions" ADD COLUMN "past_due_since" TIMESTAMP(3);

ALTER TABLE "billing_plans" ADD COLUMN "name" TEXT,
ADD COLUMN "modules" JSONB;

CREATE TABLE "licenses" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'subscription',
    "status" TEXT NOT NULL DEFAULT 'active',
    "plan" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "modules_override" JSONB,
    "limits_override" JSONB,
    "grace_until" TIMESTAMP(3),
    "overflow_until" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "licenses_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "licenses_organization_id_key" ON "licenses"("organization_id");

CREATE TABLE "license_events" (
    "id" TEXT NOT NULL,
    "license_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "actor_id" TEXT,
    "actor" TEXT NOT NULL DEFAULT 'system',
    "from" JSONB,
    "to" JSONB,
    "meta" JSONB,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "license_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "license_events_organization_id_occurred_at_idx" ON "license_events"("organization_id", "occurred_at");

CREATE TABLE "license_keys" (
    "id" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "key_prefix" TEXT NOT NULL,
    "plan" TEXT,
    "seats" INTEGER,
    "modules" JSONB,
    "status" TEXT NOT NULL DEFAULT 'issued',
    "max_activations" INTEGER NOT NULL DEFAULT 1,
    "activation_count" INTEGER NOT NULL DEFAULT 0,
    "valid_from" TIMESTAMP(3),
    "valid_until" TIMESTAMP(3),
    "issued_to_email" TEXT,
    "issued_by" TEXT,
    "reseller_ref" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "license_keys_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "license_keys_key_hash_key" ON "license_keys"("key_hash");
CREATE INDEX "license_keys_status_valid_until_idx" ON "license_keys"("status", "valid_until");

CREATE TABLE "license_key_activations" (
    "id" TEXT NOT NULL,
    "license_key_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "fingerprint" TEXT,
    "activated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deactivated_at" TIMESTAMP(3),
    "ip" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "license_key_activations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "license_key_activations_license_key_id_idx" ON "license_key_activations"("license_key_id");
CREATE INDEX "license_key_activations_organization_id_idx" ON "license_key_activations"("organization_id");
