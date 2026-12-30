import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common";
import type { hr_employees } from "@prisma/client";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { ApiError, found, parse } from "../common/http";
import { ON_THE_TEAM } from "../shared/people";
import { Events } from "./events";
import { payLine, PeopleService, thisMonth } from "./hr-more.service";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, Me, moment } from "./support";

const month = z.string().regex(/^2[01]\d{2}-(0[1-9]|1[0-2])$/, "Choose a month.");

/** Attendance, payslips and the first days of new people. */
@Controller("api/hr")
export class PeopleController {
  constructor(private readonly db: Db, private readonly people: PeopleService, private readonly records: RecordsService, private readonly events: Events) {}

  @Post("me/check-in")
  @HttpCode(200)
  async checkIn(@Me() me: Actor) {
    await this.people.checkIn(await this.mine(me));
    return { ok: true };
  }

  @Post("me/check-out")
  @HttpCode(200)
  async checkOut(@Me() me: Actor) {
    await this.people.checkOut(await this.mine(me));
    return { ok: true };
  }

  @MinRole("ADMIN")
  @Get("attendance")
  attendance(@Me() me: Actor, @Query("month") value?: string) {
    return this.people.month(me.org.id, month.catch(thisMonth()).parse(value));
  }

  @MinRole("ADMIN")
  @Post("attendance")
  async enter(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ employee_id: z.string().max(64), in_at: moment, out_at: moment.nullish() }), body);
    return this.people.enter((await this.records.own(resource("employees"), data.employee_id, me)) as hr_employees, data.in_at, data.out_at);
  }

  @MinRole("ADMIN")
  @Delete("attendance/:id")
  async forget(@Param("id") id: string, @Me() me: Actor) {
    const { count } = await this.db.hr_attendance.deleteMany({ where: { id, organization_id: me.org.id } });
    if (!count) throw new ApiError(404, "Not found.");
    return { message: "Deleted." };
  }

  @MinRole("ADMIN")
  @Get("payslips")
  async payslips(@Me() me: Actor, @Query("month") value?: string) {
    const own = { organization_id: me.org.id, month: month.catch(thisMonth()).parse(value) };
    const [slips, employees] = await Promise.all([this.db.hr_payslips.findMany({ where: own }), this.db.hr_employees.findMany({ where: { organization_id: me.org.id }, select: { id: true, name: true, job_title: true } })]);
    const rows = slips.map((s) => ({ ...s, employee_name: employees.find((e) => e.id === s.employee_id)?.name ?? "—", job_title: employees.find((e) => e.id === s.employee_id)?.job_title ?? null }));
    return { month: own.month, payslips: rows.sort((a, b) => a.employee_name.localeCompare(b.employee_name)) };
  }

  @MinRole("ADMIN")
  @Post("payslips/prepare")
  @HttpCode(200)
  async prepare(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ month }), body);
    const slips = await this.db.$transaction((tx) => this.people.prepare(tx, me.org.id, data.month));
    if (!slips.length) throw new ApiError(422, "No active employee has a salary for this month.");
    return { payslips: slips.length };
  }

  @MinRole("ADMIN")
  @Patch("payslips/:id")
  change(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    return this.people.change(me.org.id, id, parse(z.object({ lines: z.array(payLine).max(30) }), body).lines);
  }

  /** The steps of the first days. They can become the list every new person starts with. */
  @MinRole("ADMIN")
  @Post("onboarding/standard")
  @HttpCode(200)
  async standard(@Body() body: unknown, @Me() me: Actor) {
    const { steps } = parse(z.object({ steps: z.array(z.string().min(1).max(255)).max(50) }), body);
    await this.db.business_settings.upsert({ where: { organization_id: me.org.id }, create: { organization_id: me.org.id, onboarding: steps }, update: { onboarding: steps } });
    await this.events.record(me.org.id, me.user.id, "updated", "employees", null, "onboarding");
    return { steps: steps.length };
  }

  private async mine(me: Actor): Promise<hr_employees> {
    return found(await this.db.hr_employees.findFirst({ where: { organization_id: me.org.id, user_id: me.user.id, status: { in: ON_THE_TEAM } } }), "Your account is not linked to an employee yet. Ask an admin to link it.");
  }
}
