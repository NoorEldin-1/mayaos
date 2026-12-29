-- The second step at sign-in, the devices a person is signed in on, and when their email changed.
ALTER TABLE "users" ADD COLUMN "two_factor_secret" TEXT;
ALTER TABLE "users" ADD COLUMN "two_factor_recovery_codes" TEXT;
ALTER TABLE "users" ADD COLUMN "two_factor_confirmed_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "two_factor_last_step" INTEGER;
ALTER TABLE "users" ADD COLUMN "last_login_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "email_changed_at" TIMESTAMP(3);

ALTER TABLE "sessions" ADD COLUMN "ip" TEXT;
ALTER TABLE "sessions" ADD COLUMN "user_agent" TEXT;
ALTER TABLE "sessions" ADD COLUMN "last_active_at" TIMESTAMP(3);

-- The language most customers of a workspace speak.
ALTER TABLE "business_settings" ADD COLUMN "language" TEXT;
