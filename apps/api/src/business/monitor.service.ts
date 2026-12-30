import { Injectable, Logger } from "@nestjs/common";
import type { site_monitors } from "@prisma/client";
import { Db } from "../common/db";
import { eachOf } from "../common/each";
import { Licenses } from "../licensing/licenses.service";
import { cut } from "../common/http";
import { Events } from "./events";
import { SiteService } from "./site.service";
import { addDays, isoDay } from "./support";

/** A fall smaller than this is noise: a slow answer alone costs a few points. */
const FALL = 10;

/** Opens the watched websites once a day and says when one is down or got worse. */
@Injectable()
export class MonitorService {
  constructor(private readonly db: Db, private readonly site: SiteService, private readonly events: Events, private readonly licenses: Licenses) {}

  async run(): Promise<void> {
    const before = addDays(new Date(), -1);
    const where = { OR: [{ checked_at: null }, { checked_at: { lt: before } }, { problem: { not: null } }] };
    const open = await this.licenses.opened(await this.db.site_monitors.findMany({ where, distinct: ["organization_id"], select: { organization_id: true } }), null);
    const rows = await this.db.site_monitors.findMany({ where: { ...where, organization_id: { in: open } }, take: 100 });
    await eachOf(rows, new Logger("site-monitor"), (r) => r.id, (row) => this.check(row));
  }

  async check(row: site_monitors): Promise<site_monitors> {
    const host = new URL(row.url).host;
    const result = await this.site.score(row.url).then((audit) => ({ audit, problem: null }), (e: Error) => ({ audit: null, problem: cut(e.message, 300) }));
    if (!result.audit) {
      // One slow minute is not a failure: the next hourly look decides, and only then is it told.
      const again = Boolean(row.problem);
      const saved = await this.db.site_monitors.update({ where: { id: row.id }, data: { checked_at: again ? new Date() : row.checked_at, problem: result.problem, down_since: row.down_since ?? (again ? new Date() : null) } });
      if (again && !row.down_since) {
        await this.events.tellAdmins(row.organization_id, "site_down", `${host} does not open: ${result.problem}`, "/website#watch");
        await this.events.emit(row.organization_id, "site.down", { monitor_id: row.id, name: host, title: row.url, text: result.problem });
      }
      return saved;
    }
    const { score } = result.audit;
    const day = isoDay(new Date());
    const history = [...(row.history as { day: string; score: number }[]).filter((h) => h.day !== day), { day, score }].slice(-60);
    const saved = await this.db.site_monitors.update({ where: { id: row.id }, data: { score, history, checked_at: new Date(), problem: null, down_since: null } });
    if (row.down_since) await this.events.tellAdmins(row.organization_id, "site_back", `${host} opens again`, "/website#watch");
    else if (row.score !== null && row.score - score >= FALL) await this.events.tellAdmins(row.organization_id, "site_worse", `${host} fell from ${row.score} to ${score}`, "/website#watch");
    return saved;
  }
}
