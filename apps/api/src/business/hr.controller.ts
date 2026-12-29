import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { hr_employees, hr_leaves, Prisma } from "@prisma/client";
import { z } from "zod";
import { limitAi } from "../ai/ai.controller";
import { AiService } from "../ai/ai.service";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse, pick } from "../common/http";
import { Cache } from "../common/redis";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, DAY, FACTS, LANGUAGE, MAX_MONEY, Me, parseDay, round2 } from "./support";

const language = z.enum(["ar", "en"]).default("ar");
const dayText = z.string().refine((v) => parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!);
const leave = z.object({ kind: z.enum(["annual", "sick", "unpaid", "other"]), from_date: dayText, to_date: dayText, reason: z.string().max(1000).nullish() });

@Controller("api/hr")
export class HrController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly events: Events, private readonly ai: AiService, private readonly cache: Cache) {}

  /** What every person may see: their own file, without anyone else's. */
  @Get("me")
  async mine(@Me() me: Actor) {
    const employee = await this.db.hr_employees.findFirst({ where: { organization_id: me.org.id, user_id: me.user.id } });
    if (!employee) return { employee: null, leaves: [], used: 0 };
    const leaves = await this.db.hr_leaves.findMany({ where: { organization_id: me.org.id, employee_id: employee.id }, orderBy: { from_date: "desc" }, take: 50 });
    return { employee: pick(employee, ["id", "name", "job_title", "department", "start_date", "leave_days"]), leaves, used: usedDays(leaves) };
  }

  @Post("me/leaves")
  async request(@Body() body: unknown, @Me() me: Actor) {
    const employee = found(await this.db.hr_employees.findFirst({ where: { organization_id: me.org.id, user_id: me.user.id } }), "Your account is not linked to an employee yet. Ask an admin to link it.");
    const row = await this.addLeave(employee, parse(leave, body), me, "pending");
    await this.events.tellAdmins(me.org.id, "leave_requested", `${employee.name} asked for leave`, "/hr#leaves");
    return row;
  }

  @MinRole("ADMIN")
  @Get("leaves")
  async leaves(@Me() me: Actor) {
    const [rows, employees] = await Promise.all([
      this.db.hr_leaves.findMany({ where: { organization_id: me.org.id }, orderBy: [{ from_date: "desc" }], take: 500 }),
      this.db.hr_employees.findMany({ where: { organization_id: me.org.id }, orderBy: { name: "asc" } }),
    ]);
    return {
      leaves: rows.map((l) => ({ ...l, days: daysOf(l), employee_name: employees.find((e) => e.id === l.employee_id)?.name ?? null })),
      balances: employees.filter((e) => e.status === "active").map((e) => ({ id: e.id, name: e.name, total: e.leave_days, used: usedDays(rows.filter((l) => l.employee_id === e.id)) })),
    };
  }

  /** An admin enters a leave for someone: it is approved at once. */
  @MinRole("ADMIN")
  @Post("leaves")
  async add(@Body() body: unknown, @Me() me: Actor) {
    const { employee_id } = parse(z.object({ employee_id: z.string() }), body);
    return this.addLeave((await this.records.own(resource("employees"), employee_id, me)) as hr_employees, parse(leave, body), me, "approved");
  }

  @MinRole("ADMIN")
  @Post("leaves/:id/decide")
  @HttpCode(200)
  async decide(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { status } = parse(z.object({ status: z.enum(["approved", "rejected"]) }), body);
    const row = found(await this.db.hr_leaves.findFirst({ where: { id, organization_id: me.org.id } }));
    const employee = found(await this.db.hr_employees.findFirst({ where: { id: row.employee_id, organization_id: me.org.id } }));
    if (status === "approved") await this.checkBalance(this.db, employee, row);
    const { count } = await this.db.hr_leaves.updateMany({ where: { id, status: "pending" }, data: { status, decided_by: me.user.id } });
    if (!count) throw new ApiError(422, "This request was already decided.");
    await this.events.record(me.org.id, me.user.id, `leave_${status}`, "leaves", id, employee.name);
    if (employee.user_id) await this.events.tell(me.org.id, employee.user_id, "leave_decided", `Your leave request was ${status}.`, "/hr");
    return { status };
  }

  /** Puts the month's salaries in the expenses, once. */
  @MinRole("ADMIN")
  @Post("payroll")
  @HttpCode(200)
  async payroll(@Body() body: unknown, @Me() me: Actor) {
    const { month } = parse(z.object({ month: z.string().regex(/^2[01]\d{2}-(0[1-9]|1[0-2])$/, "Choose a month.") }), body);
    const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0));
    const people = await this.db.hr_employees.findMany({ where: { organization_id: me.org.id, status: "active", salary: { gt: 0 }, OR: [{ start_date: null }, { start_date: { lte: end } }] }, select: { salary: true } });
    if (!people.length) throw new ApiError(422, "No active employee has a salary for this month.");
    const amount = round2(people.reduce((s, p) => s + Number(p.salary), 0));
    if (amount > MAX_MONEY) throw new ApiError(422, "The total is too large.");
    const { count } = await this.db.finance_expenses.createMany({ data: [{ organization_id: me.org.id, spent_on: end, category: "Salaries", amount, notes: `${people.length} employees`, reference: `payroll:${month}` }], skipDuplicates: true });
    if (!count) throw new ApiError(422, "The salaries of this month are already in the expenses.");
    await this.events.record(me.org.id, me.user.id, "payroll_posted", "expenses", null, month);
    return { amount, employees: people.length };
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

  private async addLeave(employee: hr_employees, data: z.infer<typeof leave>, me: Actor, status: string): Promise<hr_leaves> {
    if (data.to_date < data.from_date) throw invalid({ to_date: "The last day is before the first day." });
    if (daysOf(data) > 366) throw invalid({ to_date: "A leave cannot be longer than a year." });
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM hr_employees WHERE id = ${employee.id} FOR UPDATE`;
      const clash = await tx.hr_leaves.count({ where: { employee_id: employee.id, status: { not: "rejected" }, from_date: { lte: data.to_date }, to_date: { gte: data.from_date } } });
      if (clash) throw invalid({ from_date: "There is already a leave in these days." });
      await this.checkBalance(tx, employee, data);
      return tx.hr_leaves.create({ data: { ...data, organization_id: me.org.id, employee_id: employee.id, status, decided_by: status === "approved" ? me.user.id : null } });
    });
  }

  private async checkBalance(db: Prisma.TransactionClient, employee: hr_employees, wanted: { kind: string; from_date: Date; to_date: Date }): Promise<void> {
    if (wanted.kind !== "annual") return;
    const year = wanted.from_date.getUTCFullYear();
    const left = employee.leave_days - usedDays(await db.hr_leaves.findMany({ where: { employee_id: employee.id } }), year);
    if (daysOf(wanted) > left) throw new ApiError(422, `Only ${left} days of annual leave are left.`);
  }
}

const daysOf = (l: { from_date: Date; to_date: Date }): number => Math.round((l.to_date.getTime() - l.from_date.getTime()) / DAY) + 1;

/** Approved annual leave, counted in the year it starts in. */
const usedDays = (rows: hr_leaves[], year = new Date().getUTCFullYear()): number =>
  rows.filter((l) => l.kind === "annual" && l.status === "approved" && l.from_date.getUTCFullYear() === year).reduce((s, l) => s + daysOf(l), 0);
