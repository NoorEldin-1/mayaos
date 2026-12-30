import { Controller, Get, Query } from "@nestjs/common";
import type { users } from "@prisma/client";
import { QuotaService } from "../ai/quota.service";
import { User } from "../auth/context";
import { moduleOfFunction } from "../business/modules";
import { type Actor, Me } from "../business/support";
import { monthStart } from "../business/usage.service";
import { Db } from "../common/db";
import { SeatsService } from "../workspace/seats.service";
import { METERS, SectionMeters } from "./meters.service";
import { UsageActions } from "./usage.actions";

/** What every member may see of the month: shares and counts, never dollars or tokens. */
@Controller("api/usage/mine")
export class MyUsageController {
  constructor(private readonly db: Db, private readonly quota: QuotaService, private readonly meters: SectionMeters, private readonly usage: UsageActions, private readonly seats: SeatsService) {}

  /** For the top bar, and with a section for the small sign beside its title. */
  @Get("gauge")
  async gauge(@Me() me: Actor, @Query("section") section?: string) {
    const [allowance, meter] = await Promise.all([this.quota.customerView(me.org), typeof section === "string" && Object.hasOwn(METERS, section) ? this.meters.view(me.org, section) : null]);
    return { ...allowance, meter };
  }

  @Get()
  async mine(@Me() me: Actor, @User() user: users) {
    const org = me.org;
    const now = new Date();
    const [allowance, { projected_percent, projected_exhaust_day, status }, functions, meters, chunks, calls, members, invitations, used, limit] = await Promise.all([
      this.quota.customerView(org), this.quota.forecast(org), this.usage.functions(org.id, monthStart()), this.meters.all(org), this.meters.chunks(org.id),
      this.db.ai_usage.groupBy({ by: ["user_id"], where: { organization_id: org.id, user_id: { not: null } }, _count: { _all: true } }),
      this.db.user_organizations.findMany({ where: { organization_id: org.id, disabled: false, user: { deleted_at: null } }, orderBy: { created_at: "asc" }, include: { user: { select: { id: true, name: true, email: true, last_login_at: true } } } }),
      this.db.organization_invitations.findMany({ where: { organization_id: org.id, accepted_at: null, expires_at: { gt: now } }, orderBy: { created_at: "desc" }, select: { id: true, email: true, role: true, created_at: true } }),
      this.seats.used(org.id), this.seats.limit(org.id),
    ]);
    const tokens = functions.reduce((sum, f) => sum + f.tokens, 0);
    const engines = await Promise.all(functions.map(async (f) => {
      const module = moduleOfFunction(f.function_name);
      const own = module ? await this.quota.moduleView(module, org) : { percent_used: null, status: "ok" as const };
      return { function_name: f.function_name, section: module, label: f.label, pct: tokens ? Math.round((f.tokens / tokens) * 100) : 0, budgeted: own.percent_used !== null, ...own };
    }));
    const requests = calls.reduce((sum, c) => sum + c._count._all, 0);
    const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    return {
      allowance, forecast: { projected_percent, projected_exhaust_day, status }, engines,
      meters: [...meters, { module: "operations-hub-chunks", used: chunks, limit: null, unit: "chunks", unlimited: true, percent_used: null, status: "ok", overage_units: 0, overage_per: 1 }],
      seats: {
        used, limit, invitations,
        members: members.map(({ user: u, role }) => {
          const mine = calls.find((c) => c.user_id === u.id)?._count._all ?? 0;
          return { id: u.id, name: u.name, email: u.email, role, last_active: u.last_login_at, is_you: u.id === user.id, ai_requests: mine, ai_share: requests ? Math.round((mine / requests) * 100) : 0 };
        }),
      },
      cycle: { from: monthStart(now), day: now.getUTCDate(), days, resets: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)) },
    };
  }
}
