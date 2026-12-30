import type { users } from "@prisma/client";
import type { Db } from "../common/db";
import { type AccountSwitch, effectivePrefs } from "../workspace/prefs";

/** Who runs a workspace, without those who switched this kind of news off. */
export async function adminsOf(db: Pick<Db, "user_organizations">, organizationId: string, about?: AccountSwitch): Promise<users[]> {
  const rows = await db.user_organizations.findMany({ where: { organization_id: organizationId, disabled: false, role: { in: ["ADMIN", "SUPERADMIN"] }, user: { deleted_at: null } }, orderBy: { created_at: "asc" }, include: { user: true } });
  return rows.map((r) => r.user).filter((u) => !about || effectivePrefs(u).account[about]);
}
