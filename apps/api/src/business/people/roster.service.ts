import { randomUUID } from "crypto";
import { Injectable } from "@nestjs/common";
import type { hr_employees, Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { found, storable } from "../../common/http";
import { EMPLOYEE_ROLES, EMPLOYEE_STATUSES, ROSTER_MAX } from "../../shared/people";
import { type ActionContext, refuse } from "../actions/registry";
import { Events } from "../events";
import { RESOURCES } from "../resources";
import { settingsOf } from "../support";
import { openTasksOf, refuseToLeave } from "./team";

type Tx = Prisma.TransactionClient;
type Reason = "not_an_object" | "name_required" | "invalid_email" | "duplicate_email_in_batch" | "invalid_role" | "invalid_status" | "duplicate_external_id_in_batch" | "too_long";
interface RowProblem { index: number; reason: Reason }
interface Person { name: string; employee_role?: string; department?: string; job_title?: string; email?: string; phone?: string; status?: string; external_id?: string }

const LIMITS = { name: 160, department: 120, job_title: 255, email: 255, phone: 40, external_id: 100 } as const;
const isEmail = (v: string): boolean => z.email().safeParse(v).success;
/** The word other systems use for somebody who left. */
export const statusWord = (v: string): string => (v === "inactive" ? "left" : v);
export const employeeStatus = z.string().max(20).transform(statusWord).pipe(z.enum(EMPLOYEE_STATUSES));

/** The people of the team, as the agent, the public API and a pasted list see them. Salaries never come through here. */
@Injectable()
export class RosterService {
  constructor(private readonly db: Db, private readonly events: Events) {}

  async list(org: string) {
    const rows = await this.db.hr_employees.findMany({ where: { organization_id: org }, orderBy: { name: "asc" }, take: 2000 });
    const employees = rows.map((e) => ({ employee_id: e.id, name: e.name, employee_role: e.employee_role, job_title: e.job_title, department: e.department, email: e.email, phone: e.phone, status: e.status, has_login: e.user_id !== null }));
    return { employees, count: employees.length };
  }

  async add(org: string, data: Omit<Prisma.hr_employeesUncheckedCreateInput, "organization_id">) {
    const row = await this.db.hr_employees.create({ data: { ...data, onboarding: await this.firstSteps(this.db, org), organization_id: org } });
    return { status: "created", employee_id: row.id, employee: named(row) };
  }

  async update(org: string, id: string | null | undefined, data: Prisma.hr_employeesUncheckedUpdateInput) {
    const row = found(id ? await this.db.hr_employees.findFirst({ where: { id, organization_id: org } }) : null);
    const next = await this.db.hr_employees.update({ where: { id: row.id }, data });
    return { status: "updated", employee_id: row.id, employee: named(next) };
  }

  /** Open work has to go to somebody first, in the same step. */
  async remove(ctx: ActionContext, id: string | null | undefined, reassignTo: string | null | undefined) {
    const org = ctx.organizationId;
    const { row, target, moved } = await this.db.$transaction(async (tx) => {
      const row = found(id ? await tx.hr_employees.findFirst({ where: { id, organization_id: org } }) : null);
      let target: hr_employees | null = null;
      let moved = 0;
      if (reassignTo) {
        target = found(await tx.hr_employees.findFirst({ where: { id: reassignTo, organization_id: org, NOT: { id: row.id } } }), "The person who takes the tasks was not found.");
        moved = (await tx.work_tasks.updateMany({ where: openTasksOf(row), data: { employee_id: target.id, assignee_id: target.user_id } })).count;
      }
      await refuseToLeave(tx, row, ctx.me);
      await RESOURCES.employees.retire!(tx, row);
      return { row, target, moved };
    });
    if (moved && target?.user_id && target.user_id !== ctx.me?.user.id) await this.events.tell(org, target.user_id, "task_assigned", `${moved} tasks of ${row.name} are now yours`, "/time#tasks");
    return { status: "deleted", employee: named(row), ...(target ? { reassigned_to: target.id, tasks_moved: moved } : {}) };
  }

  /**
   * A whole list at once. "atomic" takes all of it or nothing; "partial" takes the good rows and names the others.
   * The same key is answered once, and a row with a known external_id changes that person instead of adding them again.
   */
  async addMany(ctx: ActionContext, input: { employees?: unknown[] | null; mode?: string | null; idempotency_key?: string | null }) {
    const rows = input.employees ?? [];
    if (!rows.length) throw refuse("no_rows", "There are no people in this list.", { field: "employees" });
    if (rows.length > ROSTER_MAX) throw refuse("batch_too_large", `Up to ${ROSTER_MAX} people at a time.`, { max: ROSTER_MAX, given: rows.length });
    const mode = input.mode ?? "atomic";
    if (mode !== "atomic" && mode !== "partial") throw refuse("invalid_mode", "Choose atomic or partial.", { field: "mode" });
    const key = input.idempotency_key?.trim();
    if (!key) throw refuse("missing_idempotency_key", "Send a key, so that a list is not added twice.", { field: "idempotency_key" });
    const org = ctx.organizationId;
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`import:${org}`}))`;
      const before = await tx.bulk_import_runs.findUnique({ where: { organization_id_entity_idempotency_key: { organization_id: org, entity: "employees", idempotency_key: key } } });
      if (before) return { ...(before.result as object | null), status: "already_imported", run_id: before.id, inserted: before.inserted, updated: before.updated };
      const { people, errors } = readRoster(rows);
      if (mode === "atomic" && errors.length) throw refuse("batch_invalid", "Nothing was added. Correct these rows first.", { status: "batch_invalid", rows: errors, inserted: 0 });

      const known = new Map((await tx.hr_employees.findMany({ where: { organization_id: org, external_id: { in: people.flatMap((p) => p.external_id ?? []) } }, select: { id: true, external_id: true } })).map((e) => [e.external_id, e.id]));
      const onboarding = await this.firstSteps(tx, org);
      const fresh: Prisma.hr_employeesCreateManyInput[] = [];
      const employee_ids: string[] = [];
      for (const p of people) {
        const old = p.external_id && known.get(p.external_id);
        if (old) await tx.hr_employees.update({ where: { id: old }, data: p });
        else fresh.push({ ...p, id: randomUUID(), organization_id: org, onboarding });
        employee_ids.push(old || fresh[fresh.length - 1].id!);
      }
      await tx.hr_employees.createMany({ data: fresh });
      const result = { status: errors.length ? "partial" : "created", mode, inserted: fresh.length, updated: people.length - fresh.length, count: people.length, employee_ids, errors };
      const run = await tx.bulk_import_runs.create({ data: { organization_id: org, entity: "employees", idempotency_key: key, mode, user_id: ctx.me?.user.id, inserted: result.inserted, updated: result.updated, failed: errors.length, result: result as unknown as Prisma.InputJsonObject } });
      return { ...result, run_id: run.id };
    }, { timeout: 120_000, maxWait: 15_000 });
  }

  /** New people start with the workspace's own list of first steps. */
  private async firstSteps(db: Tx, org: string): Promise<Prisma.InputJsonArray> {
    return (((await settingsOf(db as unknown as Db, org)).onboarding as string[] | null) ?? []).map((title) => ({ title, done: false }));
  }
}

const named = (e: hr_employees) => ({ id: e.id, name: e.name });

function readRoster(rows: unknown[]): { people: Person[]; errors: RowProblem[] } {
  const people: Person[] = [];
  const errors: RowProblem[] = [];
  const emails = new Set<string>();
  const numbers = new Set<string>();
  rows.forEach((row, index) => {
    const no = (reason: Reason) => void errors.push({ index, reason });
    if (!row || typeof row !== "object" || Array.isArray(row)) return no("not_an_object");
    const said = (key: string): string => { const v = (row as Record<string, unknown>)[key]; return typeof v === "string" || typeof v === "number" ? storable(String(v).trim()) : ""; };
    const values = { name: said("name"), department: said("department"), job_title: said("job_title"), email: said("email"), phone: said("phone"), external_id: said("external_id") };
    if (!values.name) return no("name_required");
    if (values.email && !isEmail(values.email)) return no("invalid_email");
    if (values.email && emails.has(values.email.toLowerCase())) return no("duplicate_email_in_batch");
    const role = said("employee_role") || said("role");
    if (role && !(EMPLOYEE_ROLES as readonly string[]).includes(role)) return no("invalid_role");
    const status = statusWord(said("status"));
    if (status && !(EMPLOYEE_STATUSES as readonly string[]).includes(status)) return no("invalid_status");
    if (values.external_id && numbers.has(values.external_id)) return no("duplicate_external_id_in_batch");
    if (Object.entries(LIMITS).some(([k, max]) => values[k as keyof typeof LIMITS].length > max)) return no("too_long");
    if (values.email) emails.add(values.email.toLowerCase());
    if (values.external_id) numbers.add(values.external_id);
    // An empty cell says nothing, so it does not erase what is known.
    people.push(Object.fromEntries(Object.entries({ ...values, employee_role: role, status }).filter(([, v]) => v)) as unknown as Person);
  });
  return { people, errors };
}
