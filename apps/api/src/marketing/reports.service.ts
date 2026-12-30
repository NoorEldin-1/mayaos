import { Injectable, Logger } from "@nestjs/common";
import type { marketing_reports, Prisma } from "@prisma/client";
import { Events } from "../business/events";
import { addDays, isoDay, today } from "../business/support";
import { Db } from "../common/db";
import { eachOf } from "../common/each";
import { Licenses } from "../licensing/licenses.service";
import { MarketingNumbers } from "./numbers.service";

/** The last whole week (Monday to Sunday) or calendar month before this day. */
export function lastPeriod(every: string, now = today()): { from: Date; to: Date; name: string } {
  if (every === "month") {
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    return { from, to: addDays(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), -1), name: `month:${isoDay(from)}` };
  }
  const monday = addDays(now, -((now.getUTCDay() + 6) % 7));
  return { from: addDays(monday, -7), to: addDays(monday, -1), name: `week:${isoDay(addDays(monday, -7))}` };
}

/** Reports keep the numbers as they were, so a shared link never changes. */
@Injectable()
export class ReportsService {
  constructor(private readonly db: Db, private readonly numbers: MarketingNumbers, private readonly events: Events, private readonly licenses: Licenses) {}

  async create(organizationId: string, from: Date, to: Date, { title, userId = null, automatic = false }: { title?: string | null; userId?: string | null; automatic?: boolean } = {}): Promise<marketing_reports> {
    const [period, { ads }] = await Promise.all([this.numbers.period(organizationId, from, to), this.numbers.board(organizationId)]);
    const data = { ...period, ads };
    const row = await this.db.marketing_reports.create({
      data: { organization_id: organizationId, title: title || `${isoDay(from)} – ${isoDay(to)}`, from_day: from, to_day: to, data: JSON.parse(JSON.stringify(data)) as Prisma.InputJsonObject, user_id: userId, automatic },
    });
    await this.events.record(organizationId, userId, "created", "reports", row.id, row.title);
    return row;
  }

  /** Hourly: writes the report of the week or month that just ended, once. */
  async runScheduled(): Promise<void> {
    const rows = await this.db.business_settings.findMany({ where: { report_every: { not: null } }, take: 5000 });
    await eachOf(rows, new Logger("reports"), (r) => r.organization_id, async (s) => {
      const { from, to, name } = lastPeriod(s.report_every!);
      if (s.report_period === name || !(await this.licenses.opened([s], "marketing")).length) return;
      const { count } = await this.db.business_settings.updateMany({ where: { organization_id: s.organization_id, OR: [{ report_period: null }, { report_period: { not: name } }] }, data: { report_period: name } });
      if (!count) return;
      const report = await this.create(s.organization_id, from, to, { automatic: true });
      await this.events.tellAdmins(s.organization_id, "report_ready", `Your marketing report is ready: ${report.title}`, "/marketing#reports");
    });
  }
}
