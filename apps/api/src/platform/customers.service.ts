import { Injectable } from "@nestjs/common";
import type { licenses, organizations, users } from "@prisma/client";
import { hash } from "bcryptjs";
import type { PlanLimits } from "../ai/quota.service";
import { loadPlans } from "../billing/plans";
import { round2 } from "../business/support";
import { monthStart } from "../business/usage.service";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { invalid } from "../common/http";
import { tierOf, trialStart } from "../licensing/config";
import { Licenses, standing } from "../licensing/licenses.service";
import { appUrl } from "../mail/mail.service";
import { PlatformService } from "./platform.service";

/** What a workspace pays and what it costs, this month. */
export interface CustomerMoney {
  mrr: number;
  cost: number;
  billed: number;
  allowance: number | null;
  /** Of the allowance, at most 100. Null means there is no limit. */
  percent: number | null;
  /** Billed use above the allowance. */
  overage: number;
  /** At the pace of the month so far. */
  projected: number | null;
  will_exceed: boolean;
  margin: number;
  health: "ok" | "warn" | "loss";
}
export type Customer = organizations & { status: string; seats: { used: number; paused: number; limit: number | null }; owner: { id: string; name: string; email: string } | null; money: CustomerMoney };

/** All workspaces with their money, read in a handful of questions however many there are. */
@Injectable()
export class Customers {
  constructor(private readonly db: Db, private readonly platform: PlatformService, private readonly licenses: Licenses) {}

  async all(now = new Date()): Promise<Customer[]> {
    const [orgs, rows, plans, written, spent, members, paused, settings] = await Promise.all([
      this.db.organizations.findMany({ orderBy: { created_at: "desc" } }), this.db.licenses.findMany(), loadPlans(this.db), this.db.billing_plans.findMany({ select: { key: true, limits: true } }),
      this.db.ai_usage.groupBy({ by: ["organization_id"], where: { organization_id: { not: null }, created_at: { gte: monthStart(now) } }, _sum: { cost: true } }),
      this.db.user_organizations.findMany({ where: { user: { deleted_at: null } }, orderBy: { created_at: "asc" }, select: { organization_id: true, role: true, disabled: true, user: { select: { id: true, name: true, email: true, isSuperAdmin: true } } } }),
      this.db.workspace_seats.groupBy({ by: ["organization_id"], where: { status: "paused" }, _count: { _all: true } }), this.platform.settings(),
    ]);
    const licenseOf = new Map<string, licenses>(rows.map((r) => [r.organization_id, r]));
    const spentOf = new Map(spent.map((s) => [s.organization_id, Number(s._sum.cost ?? 0)]));
    const limitsOf = new Map(written.map((p) => [p.key, p.limits as PlanLimits | null]));
    const team = new Map<string, typeof members>();
    for (const m of members) team.set(m.organization_id, [...(team.get(m.organization_id) ?? []), m]);
    const markup = settings.ai_markup > 0 ? settings.ai_markup : 1;
    const today = now.getUTCDate();
    const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    return orgs.map((org) => {
      const [license, people, plan] = [licenseOf.get(org.id) ?? null, team.get(org.id) ?? [], tierOf(org)];
      const { status } = standing(org, license, now);
      const waiting = paused.find((p) => p.organization_id === org.id)?._count._all ?? 0;
      const limits = { ...limitsOf.get(plan), ...(license?.limits_override as PlanLimits | null) };
      const base = org.ai_cap !== null ? Number(org.ai_cap) : (limits.ai_monthly_usd ?? null);
      // A workspace of the platform's own people has no limit.
      const allowance = base === null || people.some((m) => m.user.isSuperAdmin) ? null : base + Number(org.ai_bonus ?? 0);
      const cost = spentOf.get(org.id) ?? 0;
      const paying = org.subscription_tier !== "FREE" && ["active", "grace"].includes(status);
      const mrr = paying && Object.hasOwn(plans, org.subscription_tier) ? plans[org.subscription_tier].amount_monthly : 0;
      const projected = allowance ? Math.round(((cost / today) * days / allowance) * 100) : null;
      const owner = (people.find((m) => m.role === "SUPERADMIN") ?? people[0])?.user;
      return {
        ...org, status, seats: { used: people.filter((m) => !m.disabled).length - waiting, paused: waiting, limit: org.seat_limit }, owner: owner ? { id: owner.id, name: owner.name, email: owner.email } : null,
        money: {
          mrr, cost, billed: round2(cost * markup), allowance, percent: allowance === null ? null : allowance <= 0 ? 100 : Math.min(100, Math.round((cost / allowance) * 100)),
          overage: allowance === null ? 0 : round2(Math.max(0, cost - allowance) * markup), projected, will_exceed: projected !== null && projected >= 100, margin: round2(mrr - cost),
          health: cost > mrr && cost > 0 ? "loss" : mrr > 0 && cost >= 0.6 * mrr ? "warn" : "ok",
        },
      };
    });
  }

  /** A workspace made by hand for a customer. They set their own password with the link, which lives for an hour; nobody here ever knows one. */
  async create({ name, email, person, plan, all }: { name: string; email: string; person: string | null; plan: string | null; all: boolean }, admin: Pick<users, "id" | "email">): Promise<{ org: organizations; link: string }> {
    const taken = invalid({ owner_email: "This email already has an account." });
    if (await this.db.users.count({ where: { email: { equals: email, mode: "insensitive" }, deleted_at: undefined } })) throw taken;
    const words = email.split("@")[0].split(/[._+-]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    const [password, token] = [await hash(randomString(40), 12), randomString(64)];
    const values = { token: await hash(token, 12), created_at: new Date() };
    const org = await this.db.$transaction(async (tx) => {
      const user = await tx.users.create({ data: { name: person || words || email, email, password, email_verified_at: new Date() } });
      const made = await tx.organizations.create({ data: { name, ...(plan && plan !== "FREE" ? { subscription_tier: plan, subscription_expires_at: trialStart().trial_ends_at } : {}), ...trialStart(), members: { create: { user_id: user.id, role: "SUPERADMIN" } } } });
      if (all) await tx.workspace_onboarding.create({ data: { organization_id: made.id, completed: true, completed_at: new Date() } });
      await tx.password_reset_tokens.upsert({ where: { email }, create: { email, ...values }, update: values });
      return made;
    });
    await this.licenses.sync(org.id, { by: admin });
    return { org, link: appUrl(`/reset-password/${token}?email=${encodeURIComponent(email)}`) };
  }
}
