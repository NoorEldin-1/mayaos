ALTER TABLE "organizations" ADD COLUMN "seat_limit" INTEGER;

-- One seat for each member and each open invitation. A paused seat frees its place and keeps the person.
CREATE TABLE "workspace_seats" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "member_id" TEXT,
    "invitation_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "paused_reason" TEXT,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paused_at" TIMESTAMP(3),
    "released_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_seats_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workspace_seats_member_id_key" ON "workspace_seats"("member_id");

CREATE UNIQUE INDEX "workspace_seats_invitation_id_key" ON "workspace_seats"("invitation_id");

CREATE INDEX "workspace_seats_organization_id_status_idx" ON "workspace_seats"("organization_id", "status");

ALTER TABLE "workspace_seats" ADD CONSTRAINT "workspace_seats_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "user_organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "workspace_seats" ADD CONSTRAINT "workspace_seats_invitation_id_fkey" FOREIGN KEY ("invitation_id") REFERENCES "organization_invitations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
