import { Injectable, Logger } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import { levelOf, QuotaService } from "../ai/quota.service";
import { loadPlans } from "../billing/plans";
import { isoDay, monthOf } from "../business/support";
import { monthStart } from "../business/usage.service";
import { Db } from "../common/db";
import { eachOf } from "../common/each";
import { Cache } from "../common/redis";
import { MailService } from "../mail/mail.service";
import { PlatformService } from "../platform/platform.service";
import { NotificationService } from "../workspace/notifications";
import type { AccountSwitch } from "../workspace/prefs";
import { LICENSING, REMINDER_DAYS } from "./config";
import { endOf, Licenses, standing } from "./licenses.service";
import { adminsOf } from "./people";

const DAY = 86_400_000;
interface Notice {
  type: string;
  bell: string;
  subject: string;
  heading: string;
  lines: string[];
  button: [string, string];
}
export interface Due {
  organization_id: string;
  name: string;
  what: "reminder" | "grace" | "expired";
  days: number | null;
  until: string | null;
}

const usageNotice = (level: number): Notice => level >= 100
  ? {
      type: "ai_usage_100", bell: "This month's AI is used up. It comes back at the start of next month.", subject: "you've used all of this month's AI", heading: "You've reached 100% of this month's AI usage",
      lines: ["AI features will resume at the start of next month.", "Need more now? Upgrade your plan for a bigger monthly allowance."], button: ["See usage", "/usage"],
    }
  : {
      type: `ai_usage_${level}`, bell: `You've used ${level}% of this month's AI.`, subject: `you've used ${level}% of this month's AI`, heading: `Heads up — you're at ${level}% of this month's AI usage`,
      lines: ["When you reach 100%, AI features pause until next month renews."], button: ["See usage", "/usage"],
    };
const PROJECTED: Notice = {
  type: "ai_usage_projected", bell: "At this pace the AI of this month runs out before it renews.", subject: "on track to run out of AI early", heading: "You're using AI faster than usual",
  lines: ["At your current pace you're on track to reach this month's AI limit before it renews.", "Upgrade your plan for more monthly AI, or ease off to stay within it."], button: ["See usage", "/usage"],
};

/** What has to be said when a day passes. Access itself never waits for these. */
@Injectable()
export class LicenseSweeps {
  private readonly log = new Logger("licenses");

  constructor(
    private readonly db: Db, private readonly cache: Cache, private readonly licenses: Licenses, private readonly quota: QuotaService, private readonly platform: PlatformService, private readonly mail: MailService, private readonly notifications: NotificationService,
  ) {}

  /** Reminds before the end, says when the days of grace begin, and writes down who ran out. A dry run only answers what it would do. */
  async daily(dryRun = false, now = new Date()): Promise<Due[]> {
    if (!LICENSING.enforced()) return [];
    const due: Due[] = [];
    const orgs = await this.db.organizations.findMany({ where: { suspended_at: null, OR: [{ subscription_expires_at: { not: null } }, { trial_ends_at: { not: null } }] }, orderBy: { created_at: "asc" } });
    await eachOf(orgs, this.log, (o) => o.id, async (org) => {
      const row = await this.licenses.row(org.id);
      const { status, grace_until } = standing(org, row, now);
      const end = endOf(org);
      const say = (what: Due["what"], days: number | null, until: Date | null) => due.push({ organization_id: org.id, name: org.name, what, days, until: until && isoDay(until) });
      if (["active", "trialing"].includes(status) && end && end > now) {
        const left = Math.ceil((end.getTime() - now.getTime()) / DAY);
        const marker = [...REMINDER_DAYS].reverse().find((d) => left <= d);
        if (marker && !(await this.said(org.id, marker, end))) {
          say("reminder", left, end);
          if (!dryRun) await this.remind(org, marker, left, end);
        }
      }
      if (status === "grace" && grace_until && !(await this.said(org.id, "grace", end ?? grace_until))) {
        say("grace", null, grace_until);
        if (!dryRun) await this.graceBegan(org, end ?? grace_until, grace_until);
      }
      if (status === "expired" && row?.state !== "expired") say("expired", null, end);
      if (!dryRun && row?.state !== status) await this.licenses.sync(org.id);
    });
    return due;
  }

  /** Once for each reminder of each end date, so a renewal starts them again. */
  private async said(organizationId: string, marker: number | "grace", end: Date): Promise<boolean> {
    return (await this.db.license_events.count({ where: { organization_id: organizationId, event: "reminder_sent", AND: [{ meta: { path: ["marker"], equals: marker } }, { meta: { path: ["end"], equals: isoDay(end) } }] } })) > 0;
  }
  private async mark(org: organizations, marker: number | "grace", end: Date): Promise<void> {
    await this.licenses.record(await this.licenses.ensure(org), "reminder_sent", { meta: { marker, end: isoDay(end) } });
  }

  private async remind(org: organizations, marker: number, days: number, end: Date): Promise<void> {
    await this.mark(org, marker, end);
    const left = `${days} day${days === 1 ? "" : "s"}`;
    await this.tell(org.id, {
      type: "license_renewal", bell: `Your plan renews in ${left}.`, subject: `your plan renews in ${left}`, heading: `Your plan renews in ${left}`,
      lines: [`Your current plan runs until ${isoDay(end)}.`, "No action is needed if you are renewing. To change or cancel your plan, open the billing page before then."], button: ["Open billing", "/billing"],
    }, "invoices");
  }

  /** Everybody who runs the workspace hears this one, whatever they switched off: the next step is a closed door. */
  private async graceBegan(org: organizations, end: Date, until: Date): Promise<void> {
    await this.mark(org, "grace", end);
    await this.tell(org.id, {
      type: "license_grace", bell: `Your plan has lapsed. Everything keeps working until ${isoDay(until)}.`, subject: "your plan needs renewing", heading: "Your plan has lapsed — but nothing is switched off yet",
      lines: [`Your workspace keeps working until ${isoDay(until)}.`, "Renew before then and nothing changes."], button: ["Renew now", "/billing"],
    });
  }

  private async tell(organizationId: string, { type, bell, subject, heading, lines, button }: Notice, about?: AccountSwitch): Promise<void> {
    for (const person of await adminsOf(this.db, organizationId, about)) {
      await this.notifications.notify(person, organizationId, type, bell, button[1]);
      // Until billing is switched on, nothing is mailed by itself.
      if (LICENSING.enforced() && this.mail.ready) this.mail.later(this.mail.notice(person.email, subject, heading, lines, button));
    }
  }

  /** Each level is said once a month, and only the highest one that was reached. */
  async usage(now = new Date()): Promise<number> {
    const since = { gte: monthStart(now) };
    const active = await this.db.ai_usage.groupBy({ by: ["organization_id"], where: { created_at: since, organization_id: { not: null } } });
    let sent = 0;
    await eachOf(active, this.log, (a) => `usage of ${a.organization_id}`, async ({ organization_id }) => {
      const org = await this.db.organizations.findFirst({ where: { id: organization_id!, suspended_at: null } });
      if (!org) return;
      const percent = await this.quota.rawPercent(org);
      if (percent === null) return;
      const level = levelOf(percent);
      const heard = (await this.db.notifications.findMany({ where: { organization_id: org.id, type: { startsWith: "ai_usage_" }, created_at: since }, distinct: ["type"], select: { type: true } })).map((n) => n.type);
      if (level !== null) {
        if (heard.some((t) => Number(t?.slice("ai_usage_".length)) >= level)) return;
        await this.tell(org.id, usageNotice(level), "ai_usage");
      } else {
        if (heard.length || ((await this.quota.forecast(org, now)).projected_percent ?? 0) < 100) return;
        await this.tell(org.id, PROJECTED, "ai_usage");
      }
      sent++;
    });
    return sent;
  }

  /** Customers whose AI costs more than they pay, told to the platform once a month each. */
  async unprofitable(now = new Date()): Promise<number> {
    const settings = await this.platform.settings();
    if (!settings.ops_alerts_enabled) return 0;
    const [plans, spent] = await Promise.all([loadPlans(this.db), this.db.ai_usage.groupBy({ by: ["organization_id"], where: { created_at: { gte: monthStart(now) }, organization_id: { not: null } }, _sum: { cost: true } })]);
    let owners: users[] | null = null;
    let told = 0;
    await eachOf(spent, this.log, (a) => `cost of ${a.organization_id}`, async ({ organization_id, _sum }) => {
      const cost = Number(_sum.cost ?? 0);
      const org = cost > 0 ? await this.db.organizations.findFirst({ where: { id: organization_id! } }) : null;
      // While the plans are not enforced, a free workspace is not a customer who should have paid.
      if (!org || (org.subscription_tier === "FREE" && !LICENSING.enforced())) return;
      const revenue = Object.hasOwn(plans, org.subscription_tier) ? plans[org.subscription_tier].amount_monthly : 0;
      if (cost <= revenue || !(await this.cache.add(`unprofitable:${org.id}:${monthOf(now)}`, 1, 40 * 86_400))) return;
      owners ??= await this.db.users.findMany({ where: { isSuperAdmin: true, deleted_at: null } });
      const usd = (n: number) => `${n.toFixed(2)} USD`;
      for (const owner of owners) await this.notifications.notify(owner, null, "ops_unprofitable", `${org.name} costs more AI than it pays: ${usd(cost)} against ${usd(revenue)}.`, "/admin");
      if (this.mail.ready) {
        for (const to of settings.ops_alert_email ? [settings.ops_alert_email] : owners.map((o) => o.email)) {
          this.mail.later(this.mail.notice(to, `customer over AI budget: ${org.name}`, "A customer costs more than they pay", [
            `Workspace: ${org.name}`, `Revenue (MRR): ${usd(revenue)}`, `Real AI cost this month: ${usd(cost)}`, `Margin: ${usd(revenue - cost)}`, "Lower their AI allowance, or move them to a bigger plan.",
          ], ["Open the admin page", "/admin"]));
        }
      }
      told++;
    });
    return told;
  }
}
