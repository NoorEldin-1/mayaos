-- Which sections a workspace switched on or off. No row means the section is open.
CREATE TABLE "workspace_modules" (
    "organization_id" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_modules_pkey" PRIMARY KEY ("organization_id", "module")
);
