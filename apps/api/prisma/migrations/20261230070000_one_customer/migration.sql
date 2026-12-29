-- One record for a person: somebody we talk to, then somebody who pays.
ALTER TABLE "crm_contacts"
  ADD COLUMN "email_normalized" TEXT,
  ADD COLUMN "phone_normalized" TEXT,
  ADD COLUMN "phone_tail" TEXT,
  ADD COLUMN "lifecycle" TEXT NOT NULL DEFAULT 'prospect',
  ADD COLUMN "became_customer_at" TIMESTAMP(3),
  ADD COLUMN "total_spend" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "credit_limit" DECIMAL(14,2),
  ADD COLUMN "credit_balance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "preferred_channel" TEXT,
  ADD COLUMN "timezone" TEXT,
  ADD COLUMN "customer_tier" TEXT,
  ADD COLUMN "interaction_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "last_interaction" TIMESTAMP(3),
  ADD COLUMN "avg_days_to_pay" DECIMAL(8,2),
  ADD COLUMN "collections_risk_score" INTEGER,
  ADD COLUMN "zoho_id" TEXT,
  ADD COLUMN "zoho_synced_at" TIMESTAMP(3),
  ADD COLUMN "lead_number" INTEGER,
  ADD COLUMN "lead_status" TEXT DEFAULT 'new',
  ADD COLUMN "industry" TEXT,
  ADD COLUMN "score" INTEGER,
  ADD COLUMN "classification" TEXT,
  ADD COLUMN "last_score" INTEGER,
  ADD COLUMN "last_classification" TEXT,
  ADD COLUMN "last_reasoning" TEXT,
  ADD COLUMN "last_scored_at" TIMESTAMP(3);

-- Every digit and nothing else. People type the keyboard they have, so Arabic and Persian digits count.
CREATE FUNCTION contact_digits(raw TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT NULLIF(regexp_replace(translate(raw, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[^0-9]', '', 'g'), '')
$$;

-- Those already here. updated_at stays as it is: nobody touched them.
UPDATE "crm_contacts" SET
  "email_normalized" = NULLIF(lower(btrim("email", E' \t\r\n')), ''),
  "phone_normalized" = contact_digits("phone"),
  "phone_tail" = CASE WHEN length(contact_digits("phone")) >= 8 THEN right(contact_digits("phone"), 9) END,
  "lifecycle" = CASE WHEN "status" = 'customer' THEN 'customer' ELSE 'prospect' END,
  "lead_status" = CASE "status" WHEN 'customer' THEN NULL WHEN 'inactive' THEN 'lost' ELSE 'new' END;

-- Whoever paid an invoice in full is a customer since the first of them.
UPDATE "crm_contacts" c SET
  "became_customer_at" = p.first_paid,
  "lifecycle" = 'customer',
  "status" = CASE WHEN c."status" = 'lead' THEN 'customer' ELSE c."status" END,
  "lead_status" = CASE WHEN c."lead_status" = 'new' THEN 'converted' ELSE c."lead_status" END
FROM (
  SELECT "organization_id", "contact_id", min(COALESCE("paid_on"::timestamp, "updated_at")) AS first_paid
  FROM "finance_invoices" WHERE "status" = 'paid' AND "contact_id" IS NOT NULL GROUP BY 1, 2
) p
WHERE p."contact_id" = c."id" AND p."organization_id" = c."organization_id";

UPDATE "crm_contacts" c SET "total_spend" = p.paid
FROM (
  SELECT i."organization_id", i."contact_id", sum(f."amount") AS paid
  FROM "finance_payments" f
  JOIN "finance_invoices" i ON i."id" = f."invoice_id"
  LEFT JOIN "business_settings" s ON s."organization_id" = i."organization_id"
  WHERE i."contact_id" IS NOT NULL AND i."currency" = COALESCE(s."currency", 'USD') GROUP BY 1, 2
) p
WHERE p."contact_id" = c."id" AND p."organization_id" = c."organization_id";

UPDATE "crm_contacts" c SET "lead_number" = n.number
FROM (SELECT "id", row_number() OVER (PARTITION BY "organization_id" ORDER BY "created_at", "id") AS number FROM "crm_contacts" WHERE "lead_status" IS NOT NULL) n
WHERE n."id" = c."id";

CREATE INDEX "crm_contacts_organization_id_email_normalized_idx" ON "crm_contacts"("organization_id", "email_normalized");
CREATE INDEX "crm_contacts_organization_id_phone_tail_idx" ON "crm_contacts"("organization_id", "phone_tail");
CREATE INDEX "crm_contacts_organization_id_lifecycle_name_idx" ON "crm_contacts"("organization_id", "lifecycle", "name");
CREATE INDEX "crm_contacts_organization_id_zoho_id_idx" ON "crm_contacts"("organization_id", "zoho_id");
CREATE UNIQUE INDEX "crm_contacts_organization_id_lead_number_key" ON "crm_contacts"("organization_id", "lead_number");

-- Contacts are written from many places, some of them in bulk. Here none of them can forget these rules.
CREATE FUNCTION crm_contacts_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."email_normalized" := NULLIF(lower(btrim(NEW."email", E' \t\r\n')), '');
  NEW."phone_normalized" := contact_digits(NEW."phone");
  NEW."phone_tail" := CASE WHEN length(NEW."phone_normalized") >= 8 THEN right(NEW."phone_normalized", 9) END;

  -- "status" and "lifecycle" say the same thing about being a customer.
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'customer' OR NEW."lifecycle" = 'customer' THEN
      NEW."lifecycle" := 'customer';
      IF NEW."status" = 'lead' THEN NEW."status" := 'customer'; END IF;
      IF NEW."lead_status" = 'new' THEN NEW."lead_status" := NULL; END IF;
      NEW."became_customer_at" := COALESCE(NEW."became_customer_at", CURRENT_TIMESTAMP);
    END IF;
  ELSIF NEW."lifecycle" IS DISTINCT FROM OLD."lifecycle" THEN
    IF NEW."lifecycle" = 'customer' THEN
      NEW."status" := 'customer';
      NEW."became_customer_at" := COALESCE(NEW."became_customer_at", CURRENT_TIMESTAMP);
    ELSIF NEW."status" = 'customer' THEN
      NEW."status" := 'lead';
    END IF;
  ELSIF NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NEW."status" = 'customer' THEN
      NEW."lifecycle" := 'customer';
      NEW."became_customer_at" := COALESCE(NEW."became_customer_at", CURRENT_TIMESTAMP);
    ELSIF NEW."status" = 'lead' THEN
      -- The date it once became true stays.
      NEW."lifecycle" := 'prospect';
    END IF;
  END IF;

  IF NEW."lead_status" IS NOT NULL AND NEW."lead_number" IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('crm_leads:' || NEW."organization_id"));
    SELECT COALESCE(max("lead_number"), 0) + 1 INTO NEW."lead_number" FROM "crm_contacts" WHERE "organization_id" = NEW."organization_id";
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER crm_contacts_rules BEFORE INSERT OR UPDATE OF "email", "phone", "status", "lifecycle", "lead_status" ON "crm_contacts"
FOR EACH ROW EXECUTE FUNCTION crm_contacts_rules();
