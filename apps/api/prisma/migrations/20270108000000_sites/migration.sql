-- Whole sites, built with the AI or from a template. "live" is what visitors see: later changes wait until the site is published again.
CREATE TABLE "sites" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "user_id" TEXT,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'ar',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "source" TEXT NOT NULL DEFAULT 'ai',
    "template_key" TEXT,
    "structure" JSONB NOT NULL,
    "brand" JSONB,
    "last_prompt" TEXT,
    "live" JSONB,
    "published_url" TEXT,
    "published_at" TIMESTAMP(3),
    "images_state" TEXT,
    "images_left" INTEGER NOT NULL DEFAULT 0,
    "images_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sites_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sites_slug_key" ON "sites"("slug");
CREATE INDEX "sites_organization_id_updated_at_idx" ON "sites"("organization_id", "updated_at");

-- The site after every change, for "undo". The number gives the order, because two changes can share a moment.
CREATE TABLE "site_versions" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "organization_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "user_id" TEXT,
    "source" TEXT NOT NULL,
    "label" TEXT,
    "name" TEXT NOT NULL,
    "structure" JSONB NOT NULL,
    "brand" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_versions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "site_versions_site_id_number_idx" ON "site_versions"("site_id", "number");

CREATE TABLE "site_messages" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "organization_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "site_messages_site_id_number_idx" ON "site_messages"("site_id", "number");

-- A site that was made out of a page of the older kind. The address of that page leads to it.
ALTER TABLE "sites" ADD COLUMN "page_id" TEXT;
CREATE UNIQUE INDEX "sites_page_id_key" ON "sites"("page_id");

CREATE TABLE "site_domains" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "site_id" TEXT,
    "domain" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'verifying',
    "token" TEXT NOT NULL,
    "method" TEXT,
    "dns_records" JSONB,
    "ssl_status" TEXT,
    "verified_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_domains_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "site_domains_organization_id_domain_key" ON "site_domains"("organization_id", "domain");
CREATE INDEX "site_domains_domain_idx" ON "site_domains"("domain");
CREATE INDEX "site_domains_site_id_idx" ON "site_domains"("site_id");

-- Who came is only a code that changes every day.
CREATE TABLE "site_visits" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "site_id" TEXT,
    "domain_id" TEXT,
    "path" TEXT NOT NULL,
    "referrer" TEXT,
    "visitor" TEXT NOT NULL,
    "event" TEXT NOT NULL DEFAULT 'pageview',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_visits_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "site_visits_organization_id_created_at_idx" ON "site_visits"("organization_id", "created_at");
