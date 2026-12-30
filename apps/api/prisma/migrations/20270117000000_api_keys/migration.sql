-- A key opens one workspace, and can have its own limit.
ALTER TABLE "personal_access_tokens" ADD COLUMN "organization_id" TEXT, ADD COLUMN "rate_limit" INTEGER;

CREATE INDEX "personal_access_tokens_organization_id_idx" ON "personal_access_tokens"("organization_id");
