import { Injectable } from "@nestjs/common";
import type { hr_employees } from "@prisma/client";
import { hash } from "bcryptjs";
import { randomString } from "../../common/crypto";
import { Db } from "../../common/db";
import { found } from "../../common/http";
import { ACCESS_ROLES, type AccessRole, OPEN_TASK } from "../../shared/people";
import { SeatsService } from "../../workspace/seats.service";
import { refuse } from "../actions/registry";
import { Events } from "../events";
import type { Actor } from "../support";
import { refuseToLock, takeLogin } from "./team";

/** Letters that are not mistaken for each other, one of every kind the password rule asks for. */
const newPassword = (): string => `${randomString(11, "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789")}${randomString(1, "ABCDEFGHJKLMNPQRSTUVWXYZ")}${randomString(1, "abcdefghijkmnpqrstuvwxyz")}${randomString(1, "23456789")}-${randomString(1, "23456789")}`;

/** The login of an employee: given with a role, and taken away without touching their file. */
@Injectable()
export class EmployeeAccess {
  constructor(private readonly db: Db, private readonly seats: SeatsService, private readonly events: Events) {}

  /** Somebody who already has an account keeps their own password. Only a new one gets a first password, and it is shown once. */
  async grant(me: Actor, id: string, job: string, wanted?: string | null) {
    if (!Object.hasOwn(ACCESS_ROLES, job)) throw refuse("INVALID_ROLE", "Choose agent, manager or admin.");
    const role = ACCESS_ROLES[job as AccessRole];
    const org = me.org.id;
    const first = wanted || newPassword();
    // Slow on purpose, so it is done before anybody waits for the lock.
    const password = await hash(first, 12);
    const { employee, user, created } = await this.db.$transaction(async (tx) => {
      await this.seats.lock(tx, org);
      await tx.$queryRaw`SELECT id FROM hr_employees WHERE id = ${id} FOR UPDATE`;
      const employee = found(await tx.hr_employees.findFirst({ where: { id, organization_id: org } }));
      const linked = employee.user_id ? await tx.users.findFirst({ where: { id: employee.user_id } }) : null;
      const email = (linked?.email ?? employee.email ?? "").trim().toLowerCase();
      if (!email) throw refuse("EMPLOYEE_HAS_NO_EMAIL", "Write the email of this person first.");
      let user = linked ?? (await tx.users.findFirst({ where: { email: { equals: email, mode: "insensitive" }, deleted_at: undefined }, orderBy: [{ deleted_at: { sort: "asc", nulls: "first" } }, { created_at: "asc" }] }));
      if (user?.deleted_at) throw refuse("EMAIL_TAKEN", "This email cannot be used.");
      if (user && !linked && (await tx.hr_employees.count({ where: { organization_id: org, user_id: user.id } }))) throw refuse("ACCOUNT_TAKEN", "This account already belongs to another employee.");

      const before = user && (await tx.user_organizations.findUnique({ where: { user_id_organization_id: { user_id: user.id, organization_id: org } }, include: { seat: true } }));
      if (before?.role === "SUPERADMIN" && linked) throw refuse("CANNOT_CHANGE_OWNER", "The workspace owner role cannot be changed here.");
      if (before && linked && linked.id === me.user.id) throw refuse("CANNOT_CHANGE_SELF", "You cannot change your own role.");
      // An invitation that waits for them holds a place that is now theirs.
      await tx.organization_invitations.deleteMany({ where: { organization_id: org, email: { equals: email, mode: "insensitive" }, accepted_at: null } });
      const seated = before && !before.disabled && (before.seat?.status ?? "active") === "active";
      if (!seated && !(await this.seats.canAdd(org, tx))) throw refuse("SEAT_LIMIT_REACHED", "Your plan seat limit is reached. Upgrade to add more members.");

      const created = !user;
      user ??= await tx.users.create({ data: { name: employee.name, email, password } });
      // Whoever is already the owner, or gives themselves a file, keeps the role they have.
      const keeps = before && (before.role === "SUPERADMIN" || user.id === me.user.id);
      const member = before
        ? await tx.user_organizations.update({ where: { id: before.id }, data: { disabled: false, ...(keeps ? {} : { role }) } })
        : await tx.user_organizations.create({ data: { user_id: user.id, organization_id: org, role } });
      await this.seats.assign(member, tx);
      const row = await tx.hr_employees.update({ where: { id }, data: { user_id: user.id } });
      await tx.work_tasks.updateMany({ where: { organization_id: org, employee_id: id, status: { in: OPEN_TASK } }, data: { assignee_id: user.id } });
      return { employee: row, user, created };
    });
    await this.events.record(org, me.user.id, "access_given", "employees", id, employee.name);
    return { status: "ok", employee_id: id, user_id: user.id, email: user.email, access_role: job, account_created: created, password: created ? first : null };
  }

  /** The person is out with their next click: every request looks the membership up. */
  async revoke(me: Actor, id: string) {
    const org = me.org.id;
    const employee = await this.db.$transaction(async (tx): Promise<hr_employees> => {
      await this.seats.lock(tx, org);
      const row = found(await tx.hr_employees.findFirst({ where: { id, organization_id: org } }));
      await refuseToLock(tx, row, me);
      await takeLogin(tx, row);
      return row;
    });
    if (employee.user_id) await this.events.record(org, me.user.id, "access_taken", "employees", id, employee.name);
    return { status: "ok", employee_id: id };
  }
}
