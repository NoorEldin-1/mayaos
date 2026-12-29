import { Controller, Get } from "@nestjs/common";
import { Db } from "../common/db";
import { localMinutes } from "./appointments.service";
import { Actor, addDays, Me, settingsOf } from "./support";

/** What the last thirty days of calls say. */
@Controller("api/calls")
export class CallsController {
  constructor(private readonly db: Db) {}

  @Get("insights")
  async insights(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [rows, { timezone }, booked] = await Promise.all([
      this.db.calls.findMany({ where: { ...own, status: "ended", created_at: { gte: addDays(new Date(), -30) } }, orderBy: { created_at: "desc" }, take: 5000, select: { id: true, created_at: true, ended_at: true, outcome: true, score: true, missing: true } }),
      settingsOf(this.db, me.org.id),
      this.db.appointments.count({ where: { ...own, status: "booked", starts_at: { gte: new Date() } } }),
    ]);
    const hours = Array.from({ length: 24 }, () => 0);
    for (const r of rows) hours[Math.floor(localMinutes(r.created_at, timezone) / 60)]++;
    const scored = rows.filter((r) => r.score !== null);
    const talked = rows.filter((r) => r.ended_at && !["missed", "callback"].includes(r.outcome ?? ""));
    const outcomes = new Map<string, number>();
    for (const r of rows) outcomes.set(r.outcome ?? "answered", (outcomes.get(r.outcome ?? "answered") ?? 0) + 1);
    return {
      total: rows.length, booked, hours,
      score: scored.length ? Math.round(scored.reduce((s, r) => s + r.score!, 0) / scored.length) : null,
      seconds: talked.length ? Math.round(talked.reduce((s, r) => s + (r.ended_at!.getTime() - r.created_at.getTime()), 0) / talked.length / 1000) : null,
      outcomes: [...outcomes].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
      missing: rows.filter((r) => r.missing).slice(0, 15).map((r) => ({ id: r.id, question: r.missing, created_at: r.created_at })),
    };
  }
}
