import { Body, Controller, Delete, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { hr_employees } from "@prisma/client";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { MinRole } from "../auth/context";
import { strongPassword } from "../auth/password";
import { Db } from "../common/db";
import { ApiError, found, parse, pick } from "../common/http";
import { Cache } from "../common/redis";
import { accessFor, LEAVE_KINDS } from "../shared/people";
import { Events } from "./events";
import { monthRange, PeopleService } from "./hr-more.service";
import { EmployeeAccess } from "./people/access.service";
import { daysOf, LeaveService, usedDays } from "./people/leaves.service";
import { TeamReporter } from "./people/reporter.service";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, FACTS, hasRole, LANGUAGE, MAX_MONEY, Me, parseDay, round2, settingsOf, today } from "./support";

const language = z.enum(["ar", "en"]).default("ar");
const dayText = z.string().refine((v) => parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!);
const leave = z.object({ kind: z.enum(LEAVE_KINDS), from_date: dayText, to_date: dayText, days: z.coerce.number().min(0.5).max(366).multipleOf(0.5).nullish(), reason: z.string().max(1000).nullish() });
const access = { access_role: z.string().max(20).nullish(), password: strongPassword.nullish() };

@Controller("api/hr")
export class HrController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly events: Events, private readonly ai: AiService, private readonly cache: Cache, private readonly people: PeopleService, private readonly leaves: LeaveService, private readonly reporter: TeamReporter, private readonly access: EmployeeAccess) {}

  /** What every person may see: their own file, without anyone else's. */
  @Get("me")
  async mine(@Me() me: Actor) {
    const employee = await this.db.hr_employees.findFirst({ where: { organization_id: me.org.id, user_id: me.user.id } });
    if (!employee) return { employee: null, leaves: [], used: 0 };
    const own = { organization_id: me.org.id, employee_id: employee.id };
    const [leaves, attendance, payslips, appraisals] = await Promise.all([
      this.db.hr_leaves.findMany({ where: own, orderBy: { from_date: "desc" }, take: 50 }),
      this.db.hr_attendance.findMany({ where: own, orderBy: { in_at: "desc" }, take: 14 }),
      this.db.hr_payslips.findMany({ where: { ...own, status: "paid" }, orderBy: { month: "desc" }, take: 24 }),
      this.db.hr_appraisals.findMany({ where: { ...own, shared: true }, orderBy: { created_at: "desc" }, take: 20 }),
    ]);
    return { employee: pick(employee, ["id", "name", "job_title", "department", "start_date", "leave_days", "onboarding"]), leaves: leaves.map((l) => ({ ...l, days: daysOf(l) })), used: usedDays(leaves, today().getUTCFullYear()), attendance, payslips, appraisals };
  }

  @Post("me/leaves")
  async request(@Body() body: unknown, @Me() me: Actor) {
    const employee = found(await this.leaves.mine(me.org.id, me.user.id), "Your account is not linked to an employee yet. Ask an admin to link it.");
    const { row, balance_warning } = await this.leaves.ask(me.org.id, employee, parse(leave, body), { status: "pending", userId: null });
    await this.leaves.announce(employee, row);
    return { ...row, balance_warning };
  }

  @MinRole("MANAGER")
  @Get("leaves")
  async everyLeave(@Me() me: Actor) {
    const [rows, employees, balances] = await Promise.all([
      this.db.hr_leaves.findMany({ where: { organization_id: me.org.id }, orderBy: [{ from_date: "desc" }], take: 500 }),
      this.db.hr_employees.findMany({ where: { organization_id: me.org.id }, select: { id: true, name: true } }),
      this.leaves.balances(me.org.id),
    ]);
    return {
      leaves: rows.map((l) => ({ ...l, days: daysOf(l), employee_name: employees.find((e) => e.id === l.employee_id)?.name ?? null })),
      balances: balances.map((b) => ({ id: b.employee_id, name: b.name, total: b.entitlement, used: b.annual_used })),
    };
  }

  /** Whoever runs the team enters a leave for someone: it is approved at once. */
  @MinRole("MANAGER")
  @Post("leaves")
  async add(@Body() body: unknown, @Me() me: Actor) {
    const { employee_id } = parse(z.object({ employee_id: z.string() }), body);
    const employee = (await this.records.own(resource("employees"), employee_id, me)) as hr_employees;
    const { row, balance_warning } = await this.leaves.ask(me.org.id, employee, parse(leave, body), { status: "approved", userId: me.user.id });
    return { ...row, balance_warning };
  }

  @MinRole("MANAGER")
  @Post("leaves/:id/decide")
  @HttpCode(200)
  async decide(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { status, note } = parse(z.object({ status: z.enum(["approved", "rejected"]), note: z.string().max(1000).nullish() }), body);
    await this.leaves.decide(me.org.id, me.user.id, id, status, note);
    return { status };
  }

  /** The numbers of the team, and what stands beside each name. */
  @MinRole("MANAGER")
  @Get("overview")
  overview(@Me() me: Actor) {
    return this.reporter.overview(me.org.id);
  }

  /** A new person, with a login when one is asked for. The file stays even when the login could not be given. */
  @MinRole("MANAGER")
  @Post("employees")
  async addEmployee(@Body() body: unknown, @Me() me: Actor) {
    const { grant_access, access_role, password } = parse(z.object({ grant_access: z.boolean().nullish(), ...access }), body);
    if (grant_access && !hasRole(me.role, "ADMIN")) throw new ApiError(403, "Insufficient permissions.");
    const employee = await this.records.create("employees", body, me);
    if (!grant_access) return { employee, access: null };
    const given = await this.access.grant(me, employee.id as string, access_role ?? accessFor(employee.employee_role as string), password).catch((e: unknown) => {
      if (!(e instanceof ApiError)) throw e;
      return { status: "error", ...(e.getResponse() as object) };
    });
    return { employee, access: given };
  }

  @MinRole("ADMIN")
  @Post("employees/:id/access")
  @HttpCode(200)
  grant(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { access_role, password } = parse(z.object(access), body);
    return this.access.grant(me, id, access_role ?? "agent", password);
  }

  @MinRole("ADMIN")
  @Delete("employees/:id/access")
  revoke(@Param("id") id: string, @Me() me: Actor) {
    return this.access.revoke(me, id);
  }

  /** Puts the month's salaries in the expenses, once. */
  @MinRole("ADMIN")
  @Post("payroll")
  @HttpCode(200)
  async payroll(@Body() body: unknown, @Me() me: Actor) {
    const { month } = parse(z.object({ month: z.string().regex(/^2[01]\d{2}-(0[1-9]|1[0-2])$/, "Choose a month.") }), body);
    const { to } = monthRange(month);
    const result = await this.db.$transaction(async (tx) => {
      if (await tx.finance_expenses.count({ where: { organization_id: me.org.id, reference: `payroll:${month}` } })) throw new ApiError(422, "The salaries of this month are already in the expenses.");
      const slips = await this.people.prepare(tx, me.org.id, month);
      if (!slips.length) throw new ApiError(422, "No active employee has a salary for this month.");
      const amount = round2(slips.reduce((s, p) => s + Number(p.net), 0));
      if (amount > MAX_MONEY) throw new ApiError(422, "The total is too large.");
      const { count } = await tx.finance_expenses.createMany({ data: [{ organization_id: me.org.id, spent_on: to, category: "Salaries", amount, notes: `${slips.length} employees`, reference: `payroll:${month}` }], skipDuplicates: true });
      if (!count) throw new ApiError(422, "The salaries of this month are already in the expenses.");
      await tx.hr_payslips.updateMany({ where: { organization_id: me.org.id, month }, data: { status: "paid" } });
      return { amount, employees: slips.length };
    });
    await this.events.record(me.org.id, me.user.id, "payroll_posted", "expenses", null, month);
    return { ...result, currency: (await settingsOf(this.db, me.org.id)).currency };
  }

  @MinRole("ADMIN")
  @Post("jobs/write")
  @HttpCode(200)
  async write(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ title: z.string().min(1).max(255), department: z.string().max(255).nullish(), notes: z.string().max(3000).nullish(), language }), body);
    await limitAi(this.cache, me.user.id);
    const description = await this.ai.text(
      `Write a job description: a short introduction, responsibilities, requirements. Leave out salary and benefits unless given. Use wording that fits any gender, age or background. ${FACTS} Write in ${LANGUAGE[data.language]}.`,
      JSON.stringify({ company: me.org.name, title: data.title, department: data.department, notes: data.notes }),
    );
    return { description };
  }

  /** Reads the CV against the job. It advises; it never moves or rejects anyone. */
  @MinRole("ADMIN")
  @Post("candidates/:id/screen")
  @HttpCode(200)
  async screen(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ language }), body);
    const candidate = await this.records.own(resource("candidates"), id, me);
    if (!candidate.resume) throw new ApiError(422, "Paste the CV text first.");
    const job = found(await this.db.hr_jobs.findFirst({ where: { id: candidate.job_id, organization_id: me.org.id } }));
    await limitAi(this.cache, me.user.id);
    // The name and contact details stay out: they say nothing about the fit.
    const answer = await this.ai.json(
      `You help a recruiter compare a CV with a job. Judge only skills and experience that the job asks for. Ignore name, gender, age, nationality, religion, marital status and photos. ${FACTS} Write in ${LANGUAGE[data.language]}. Respond ONLY as JSON: {"score":0-100,"summary":"","strengths":[""],"gaps":[""],"questions":["interview question"]}`,
      JSON.stringify({ job: { title: job.title, description: job.description }, cv: candidate.resume }),
    );
    const list = z.array(z.string()).catch([]);
    const assessment = { summary: String(answer.summary ?? ""), strengths: list.parse(answer.strengths), gaps: list.parse(answer.gaps), questions: list.parse(answer.questions) };
    const score = Math.min(100, Math.max(0, Math.round(Number(answer.score) || 0)));
    await this.db.hr_candidates.update({ where: { id }, data: { score, assessment } });
    return { score, assessment };
  }

  @MinRole("ADMIN")
  @Post("candidates/:id/hire")
  @HttpCode(200)
  async hire(@Param("id") id: string, @Me() me: Actor) {
    const candidate = await this.records.own(resource("candidates"), id, me);
    if (candidate.employee_id) throw new ApiError(422, "This person is already an employee.");
    const job = await this.db.hr_jobs.findFirst({ where: { id: candidate.job_id, organization_id: me.org.id } });
    const employee = await this.records.create("employees", { name: candidate.name, email: candidate.email, phone: candidate.phone, job_title: job?.title, department: job?.department, start_date: new Date().toISOString() }, me);
    const { count } = await this.db.hr_candidates.updateMany({ where: { id, employee_id: null }, data: { stage: "hired", employee_id: employee.id } });
    if (!count) {
      // Hired twice at the same moment: keep the first.
      await this.records.remove("employees", employee.id, me);
      throw new ApiError(422, "This person is already an employee.");
    }
    return { employee_id: employee.id as string };
  }
}
