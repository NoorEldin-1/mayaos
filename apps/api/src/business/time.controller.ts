import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse } from "../common/http";
import { Cache } from "../common/redis";
import { Actor, addDays, DAY, hasRole, Me, parseDay } from "./support";

const about = { description: z.string().max(500).nullish(), project: z.string().max(255).nullish(), billable: z.boolean().optional() };
const moment = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "The time is not valid.").transform((v) => new Date(v));

@Controller("api/time")
export class TimeController {
  constructor(private readonly db: Db, private readonly cache: Cache) {}

  @Get("current")
  async current(@Me() me: Actor) {
    return { entry: await this.running(me) };
  }

  /** Starting a new timer stops the one that runs. */
  @Post("start")
  async start(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object(about), body);
    const entry = await this.cache.withLock(`timer:${me.org.id}:${me.user.id}`, 10, async () => {
      await this.stopRunning(me);
      return this.db.time_entries.create({ data: { ...data, organization_id: me.org.id, user_id: me.user.id, started_at: new Date() } });
    });
    if (!entry) throw new ApiError(409, "The timer is already starting.");
    return { entry };
  }

  @Post("stop")
  @HttpCode(200)
  async stop(@Me() me: Actor) {
    await this.stopRunning(me);
    return { entry: null };
  }

  /** People see their own hours; admins see everyone's. */
  @Get("entries")
  async entries(@Me() me: Actor, @Query("from") from?: string, @Query("to") to?: string) {
    const end = addDays(parseDay(to) ?? new Date(), 1);
    const start = parseDay(from) ?? addDays(end, -8);
    const rows = await this.db.time_entries.findMany({
      where: { organization_id: me.org.id, started_at: { gte: start, lt: end }, ...(hasRole(me.role, "ADMIN") ? {} : { user_id: me.user.id }) },
      orderBy: { started_at: "desc" }, take: 1000,
    });
    const names = new Map((await this.db.users.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.user_id))] }, deleted_at: undefined }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const sum = (key: (r: (typeof rows)[number]) => string) => {
      const totals = new Map<string, number>();
      for (const r of rows) if (r.ended_at) totals.set(key(r), (totals.get(key(r)) ?? 0) + minutes(r.started_at, r.ended_at));
      return [...totals].map(([name, value]) => ({ name, minutes: value })).sort((a, b) => b.minutes - a.minutes);
    };
    return {
      entries: rows.map((r) => ({ ...r, user_name: names.get(r.user_id) ?? null, minutes: r.ended_at ? minutes(r.started_at, r.ended_at) : null })),
      by_person: sum((r) => names.get(r.user_id) ?? "-"),
      by_project: sum((r) => r.project ?? "-"),
      billable_minutes: rows.filter((r) => r.billable && r.ended_at).reduce((s, r) => s + minutes(r.started_at, r.ended_at!), 0),
    };
  }

  @Post("entries")
  async add(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(z.object({ ...about, started_at: moment, ended_at: moment }), body);
    if (data.ended_at <= data.started_at) throw invalid({ ended_at: "The end must be after the start." });
    if (data.ended_at.getTime() - data.started_at.getTime() > DAY) throw invalid({ ended_at: "One entry cannot be longer than 24 hours." });
    return this.db.time_entries.create({ data: { ...data, organization_id: me.org.id, user_id: me.user.id } });
  }

  @Delete("entries/:id")
  async remove(@Param("id") id: string, @Me() me: Actor) {
    const { count } = await this.db.time_entries.deleteMany({ where: { id, organization_id: me.org.id, ...(hasRole(me.role, "ADMIN") ? {} : { user_id: me.user.id }) } });
    if (!count) throw new ApiError(404, "Not found.");
    return { message: "Deleted." };
  }

  /** Everyone may see who works when, but only the names. */
  @Get("shifts")
  async shifts(@Me() me: Actor, @Query("from") from?: string) {
    const start = found(parseDay(from), "Choose a week.");
    const end = addDays(start, 7);
    const own = { organization_id: me.org.id };
    const [shifts, employees, leaves] = await Promise.all([
      // A day more on each side: the week starts at another hour in other time zones.
      this.db.time_shifts.findMany({ where: { ...own, starts_at: { lt: addDays(end, 1) }, ends_at: { gt: addDays(start, -1) } }, orderBy: { starts_at: "asc" } }),
      this.db.hr_employees.findMany({ where: { ...own, status: "active" }, select: { id: true, name: true, job_title: true }, orderBy: { name: "asc" } }),
      this.db.hr_leaves.findMany({ where: { ...own, status: "approved", from_date: { lt: end }, to_date: { gte: start } }, select: { employee_id: true, from_date: true, to_date: true } }),
    ]);
    return { shifts, employees, leaves };
  }

  private running(me: Actor) {
    return this.db.time_entries.findFirst({ where: { organization_id: me.org.id, user_id: me.user.id, ended_at: null }, orderBy: { started_at: "desc" } });
  }

  private async stopRunning(me: Actor): Promise<void> {
    await this.db.time_entries.updateMany({ where: { organization_id: me.org.id, user_id: me.user.id, ended_at: null }, data: { ended_at: new Date() } });
  }
}

const minutes = (from: Date, to: Date): number => Math.max(1, Math.round((to.getTime() - from.getTime()) / 60_000));
