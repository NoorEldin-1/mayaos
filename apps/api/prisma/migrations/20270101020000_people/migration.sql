ALTER TABLE "hr_employees" ADD COLUMN "employee_role" TEXT NOT NULL DEFAULT 'agent';
ALTER TABLE "hr_employees" ADD COLUMN "external_id" TEXT;
CREATE UNIQUE INDEX "hr_employees_organization_id_external_id_key" ON "hr_employees"("organization_id", "external_id");

ALTER TABLE "hr_leaves" ADD COLUMN "days" DECIMAL(6,1);
ALTER TABLE "hr_leaves" ADD COLUMN "decided_at" TIMESTAMP(3);
ALTER TABLE "hr_leaves" ADD COLUMN "decision_note" TEXT;
-- Half a day can be left out of the pay as well. Every whole number stays what it was.
ALTER TABLE "hr_payslips" ALTER COLUMN "unpaid_days" TYPE DECIMAL(5,1);

ALTER TABLE "work_tasks" ADD COLUMN "employee_id" TEXT;
CREATE INDEX "work_tasks_employee_id_idx" ON "work_tasks"("employee_id");

CREATE TABLE "company_referrals" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "company" TEXT NOT NULL,
  "contact" TEXT,
  "type" TEXT NOT NULL DEFAULT 'customer',
  "status" TEXT NOT NULL DEFAULT 'new',
  "referred_by" TEXT,
  "reward" INTEGER NOT NULL DEFAULT 0,
  "note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "company_referrals_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "company_referrals_organization_id_created_at_idx" ON "company_referrals"("organization_id", "created_at");
