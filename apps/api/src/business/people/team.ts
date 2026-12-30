import type { hr_employees, Prisma } from "@prisma/client";
import type { Db } from "../../common/db";
import { found } from "../../common/http";
import { ON_THE_TEAM, OPEN_TASK } from "../../shared/people";
import { refuse } from "../actions/registry";
import type { Actor } from "../support";

type Tx = Prisma.TransactionClient;
type Reader = Pick<Tx, "work_tasks" | "hr_employees" | "user_organizations">;
type Who = Pick<hr_employees, "id" | "user_id" | "organization_id">;

/** A task belongs to the file of a person. Older ones only know the login. */
export const tasksOf = (e: Who): Prisma.work_tasksWhereInput => ({ organization_id: e.organization_id, OR: [{ employee_id: e.id }, ...(e.user_id ? [{ employee_id: null, assignee_id: e.user_id }] : [])] });
export const openTasksOf = (e: Who): Prisma.work_tasksWhereInput => ({ ...tasksOf(e), status: { in: OPEN_TASK } });

export const employeeOf = async (db: Pick<Db, "hr_employees"> | Tx, org: string, id: string | null | undefined): Promise<hr_employees | null> =>
  id ? db.hr_employees.findFirst({ where: { id, organization_id: org } }) : null;

/** What stands in the way of taking somebody's file away. The login goes with it, so the rules of the login count too. */
export async function refuseToLeave(db: Reader, row: hr_employees, me: Actor | null): Promise<void> {
  const task_count = await db.work_tasks.count({ where: openTasksOf(row) });
  if (task_count) {
    const others = await db.hr_employees.findMany({ where: { organization_id: row.organization_id, id: { not: row.id }, status: { in: ON_THE_TEAM } }, orderBy: { name: "asc" }, select: { id: true, name: true } });
    throw refuse("has_open_tasks", "This person still has open tasks. Give them to somebody else first.", { status: "blocked", employee_id: row.id, task_count, reassign_options: others.map((e) => ({ employee_id: e.id, name: e.name })) });
  }
  await refuseToLock(db, row, me);
}

/** Nobody takes the workspace away from its owner, or from themselves by mistake. */
export async function refuseToLock(db: Pick<Reader, "user_organizations">, row: Who, me: Actor | null): Promise<void> {
  if (!row.user_id) return;
  const member = await db.user_organizations.findUnique({ where: { user_id_organization_id: { user_id: row.user_id, organization_id: row.organization_id } } });
  if (member?.role === "SUPERADMIN") throw refuse("CANNOT_REVOKE_OWNER", "The login of the workspace owner cannot be taken away.");
  if (member && row.user_id === me?.user.id) throw refuse("CANNOT_REVOKE_SELF", "You cannot take your own login away.");
}

/** The account itself stays: it may belong to other workspaces. What was theirs to do stays with their file. */
export async function takeLogin(tx: Tx, row: Who): Promise<void> {
  if (!row.user_id) return;
  await tx.work_tasks.updateMany({ where: openTasksOf(row), data: { employee_id: row.id, assignee_id: null } });
  await tx.user_organizations.deleteMany({ where: { user_id: row.user_id, organization_id: row.organization_id } });
  await tx.hr_employees.update({ where: { id: row.id }, data: { user_id: null } });
}

/** Both sides of an assignment: the file, and the login when there is one. */
export async function assignment(tx: Tx, org: string, to: { employee_id?: string | null; assignee_id?: string | null }): Promise<{ employee_id: string | null; assignee_id: string | null }> {
  if (to.employee_id) {
    const e = found(await employeeOf(tx, org, to.employee_id));
    return { employee_id: e.id, assignee_id: e.user_id };
  }
  if (!to.assignee_id) return { employee_id: null, assignee_id: null };
  const e = await tx.hr_employees.findFirst({ where: { organization_id: org, user_id: to.assignee_id }, select: { id: true } });
  return { employee_id: e?.id ?? null, assignee_id: to.assignee_id };
}
