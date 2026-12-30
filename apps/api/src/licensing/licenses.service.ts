import { Injectable } from "@nestjs/common";
import { type licenses, type organizations, Prisma, type users } from "@prisma/client";
import { MODULES } from "../business/modules";
import { Db } from "../common/db";
import { ApiError, found } from "../common/http";
import { LICENSING, onTrial, tierOf } from "./config";

export const STATUSES = ["active", "trialing", "grace", "suspended", "revoked", "expired"] as const;
export type LicenseStatus = (typeof STATUSES)[number];
/** Everything a plan can include. The website builder is a section without an entry in the list of AI budgets. */
export const SECTION_NAMES: Record<string, string> = { ...Object.fromEntries(MODULES.map(([key, name]) => [key, name])), website: "Website" };
export const SECTION_KEYS = Object.keys(SECTION_NAMES) as [string, ...string[]];

export type Dated = Pick<organizations, "id" | "subscription_tier" | "subscription_expires_at" | "trial_ends_at" | "suspended_at">;
export type Verdict = "allowed" | "switched_off" | "overflow_read_only" | "not_in_plan";
export type Blocked = "subscription_required" | "license_suspended" | "license_revoked" | "license_expired";
type Admin = Pick<users, "id" | "email"> | null;

const DAY = 86_400_000;
const after = (days: number, from = new Date()): Date => new Date(from.getTime() + days * DAY);
const json = (value: unknown) => (value === null || value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue));
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The last day of the workspace: of what was paid, or of the trial. Null never ends. */
export const endOf = (org: Dated): Date | null => (org.subscription_tier !== "FREE" ? org.subscription_expires_at : LICENSING.enforced() ? org.trial_ends_at : null);

/** How a workspace stands today. Nothing has to run for a day to pass. */
export function standing(org: Dated, license: Pick<licenses, "status" | "grace_until"> | null, now = new Date()): { status: LicenseStatus; grace_until: Date | null } {
  const plain = (status: LicenseStatus) => ({ status, grace_until: null });
  if (org.suspended_at || license?.status === "suspended") return plain("suspended");
  if (license?.status === "revoked" || license?.status === "expired") return plain(license.status);
  const inGrace = (until: Date) => (until > now ? { status: "grace" as const, grace_until: until } : plain("expired"));
  if (license?.status === "grace" && license.grace_until) return inGrace(license.grace_until);
  const end = endOf(org);
  if (org.subscription_tier !== "FREE") return end && end <= now ? inGrace(license?.grace_until ?? after(LICENSING.graceDays(), end)) : plain("active");
  if (end) return plain(end > now ? "trialing" : "expired");
  // A subscription that ended leaves the free plan behind, with the day it ended.
  return plain(org.subscription_expires_at && org.subscription_expires_at <= now ? "expired" : "active");
}

/** What a workspace has a right to. It only reads and writes the database, so everything can ask it. */
@Injectable()
export class Licenses {
  constructor(private readonly db: Db) {}

  /* ── Reading ────────────────────────────────────────────────────────── */

  row(organizationId: string): Promise<licenses | null> {
    return this.db.licenses.findUnique({ where: { organization_id: organizationId } });
  }

  /** Why nothing works in this workspace now, or null. */
  async blockReason(org: Dated, now = new Date()): Promise<Blocked | null> {
    if (!LICENSING.enforced()) return null;
    if (org.suspended_at) return "subscription_required";
    const license = await this.row(org.id);
    const { status } = standing(org, license, now);
    if (status === "suspended") return "license_suspended";
    if (status === "revoked") return "license_revoked";
    const marked = license?.status === "expired";
    const paid = org.subscription_tier !== "FREE";
    const subscription = marked ? null : await this.db.subscriptions.findFirst({ where: { organization_id: org.id, identifier: "stripe", status: { notIn: ["cancelled", "incomplete", "incomplete_expired"] } }, orderBy: { created_at: "desc" } });
    if (subscription?.past_due_since && after(LICENSING.graceDays(), subscription.past_due_since) <= now) return "subscription_required";
    if (status !== "expired") return null;
    // Stripe says they pay: a day we missed does not lock them out.
    if (subscription && ["active", "trialing"].includes(subscription.status)) return null;
    return marked || paid ? "license_expired" : "subscription_required";
  }

  /** For everything that works by itself: neither suspended nor out of time. */
  async working(organizationId: string): Promise<boolean> {
    const org = await this.db.organizations.findFirst({ where: { id: organizationId } });
    return Boolean(org && !org.suspended_at && !(await this.blockReason(org)));
  }

  /** Those of these workspaces that work now and have the section open. Background work asks before it reads anything heavy. */
  async opened(rows: { organization_id: string }[], section: string | null): Promise<string[]> {
    const open: string[] = [];
    for (const org of new Set(rows.map((r) => r.organization_id))) {
      if ((!section || (await this.verdict(org, section)) === "allowed") && (await this.working(org))) open.push(org);
    }
    return open;
  }

  /** The platform's own people are not stopped by a plan. */
  async unlimited(organizationId: string): Promise<boolean> {
    return (await this.db.user_organizations.count({ where: { organization_id: organizationId, user: { isSuperAdmin: true, deleted_at: null } } })) > 0;
  }

  /** Null means every section. */
  async planSections(plan: string): Promise<string[] | null> {
    const row = await this.db.billing_plans.findUnique({ where: { key: plan }, select: { modules: true } });
    return Array.isArray(row?.modules) ? (row.modules as string[]) : null;
  }

  /** Written for this workspace first, then its plan. */
  async sections(org: Pick<organizations, "id" | "subscription_tier" | "trial_ends_at">, license?: licenses | null): Promise<string[] | null> {
    const own = (license === undefined ? await this.row(org.id) : license)?.modules_override;
    return Array.isArray(own) ? (own as string[]) : this.planSections(tierOf(org));
  }

  async verdict(organizationId: string, section: string): Promise<Verdict> {
    return (await this.verdicts(organizationId, [section]))[section];
  }

  /** Both must agree: the plan includes the section, and the workspace has it switched on. */
  async verdicts(organizationId: string, sections: readonly string[] = SECTION_KEYS): Promise<Record<string, Verdict>> {
    const rows = await this.db.workspace_modules.findMany({ where: { organization_id: organizationId, module: { in: [...sections] }, enabled: false }, select: { module: true } });
    const off = new Set(rows.map((r) => r.module));
    let included: string[] | null = null;
    let readable = false;
    if (LICENSING.plansDecide() && !(await this.unlimited(organizationId))) {
      const org = await this.db.organizations.findFirst({ where: { id: organizationId }, select: { id: true, subscription_tier: true, trial_ends_at: true } });
      const license = await this.row(organizationId);
      if (org) included = await this.sections(org, license);
      readable = Boolean(license?.overflow_until && license.overflow_until > new Date());
    }
    return Object.fromEntries(sections.map((s) => [s, !included || included.includes(s) ? (off.has(s) ? "switched_off" : "allowed") : readable && !off.has(s) ? "overflow_read_only" : "not_in_plan"]));
  }

  /** The sections that are closed for writing. */
  async closed(organizationId: string): Promise<string[]> {
    return Object.entries(await this.verdicts(organizationId)).filter(([, v]) => v !== "allowed").map(([s]) => s);
  }

  /* ── Writing ────────────────────────────────────────────────────────── */

  async record(license: Pick<licenses, "id" | "organization_id">, event: string, { from, to, meta, by = null }: { from?: unknown; to?: unknown; meta?: unknown; by?: Admin } = {}): Promise<void> {
    await this.db.license_events.create({ data: { license_id: license.id, organization_id: license.organization_id, event, actor_id: by?.id, actor: by?.email ?? "system", from: json(from), to: json(to), meta: json(meta) } });
  }

  history(organizationId: string, take = 50) {
    return this.db.license_events.findMany({ where: { organization_id: organizationId }, orderBy: { occurred_at: "desc" }, take });
  }

  async org(organizationId: string): Promise<organizations> {
    return found(await this.db.organizations.findFirst({ where: { id: organizationId } }));
  }

  /** Every workspace has one license, made the first time somebody asks. */
  async ensure(org: Dated): Promise<licenses> {
    const existing = await this.row(org.id);
    if (existing) return existing;
    const { status: state } = standing(org, null);
    const plan = tierOf(org);
    const { count } = await this.db.licenses.createMany({ data: [{ organization_id: org.id, plan, state }], skipDuplicates: true });
    const made = await this.db.licenses.findUniqueOrThrow({ where: { organization_id: org.id } });
    if (count) await this.record(made, "issued", { to: { plan, status: state } });
    return made;
  }

  /** After anything changed the plan or the dates of a workspace. A payment takes away every mark but a suspension. */
  async sync(organizationId: string, { paid = false, by = null }: { paid?: boolean; by?: Admin } = {}): Promise<licenses> {
    const org = await this.org(organizationId);
    let license = await this.ensure(org);
    if (paid) license = await this.db.licenses.update({ where: { id: license.id }, data: { source: "subscription", grace_until: null, ...(license.status === "suspended" ? {} : { status: "active" }) } });
    const [plan, { status: state }] = [tierOf(org), standing(org, license)];
    const before = { plan: license.plan, state: license.state };
    if (before.plan === plan && before.state === state) return license;
    license = await this.db.licenses.update({ where: { id: license.id }, data: { plan, state } });
    if (before.state !== state) await this.record(license, ({ grace: "grace_started", expired: "expired" } as Record<string, string>)[state] ?? "status_changed", { from: { status: before.state }, to: { status: state }, by });
    if (before.plan === plan) return license;
    await this.record(license, "plan_changed", { from: { plan: before.plan }, to: { plan }, by });
    return this.followPlan(license, before.plan, org.id);
  }

  /** What a smaller plan loses is not switched off: it stays readable for a while, and comes back whole with a bigger plan. */
  private async followPlan(license: licenses, before: string, organizationId: string): Promise<licenses> {
    if (Array.isArray(license.modules_override)) return license;
    const [had, has, rows] = await Promise.all([this.planSections(before), this.planSections(license.plan), this.db.workspace_modules.findMany({ where: { organization_id: organizationId, enabled: false }, select: { module: true } })]);
    const off = new Set(rows.map((r) => r.module));
    const lost = has === null ? [] : SECTION_KEYS.filter((s) => !off.has(s) && !has.includes(s) && (had === null || had.includes(s)));
    if (lost.length) return this.openOverflow(license, lost);
    const stillLocked = has !== null && SECTION_KEYS.some((s) => !off.has(s) && !has.includes(s));
    return license.overflow_until && !stillLocked ? this.db.licenses.update({ where: { id: license.id }, data: { overflow_until: null } }) : license;
  }

  private async openOverflow(license: licenses, modules: string[]): Promise<licenses> {
    const days = LICENSING.overflowDays();
    if (!days) return license;
    const next = await this.db.licenses.update({ where: { id: license.id }, data: { overflow_until: after(days) } });
    await this.record(next, "overflow_opened", { to: { modules, overflow_until: next.overflow_until } });
    return next;
  }

  /** What is not given stays as it was. Null gives a thing back to the plan. */
  async override(organizationId: string, given: { seats?: number | null; modules?: string[] | null; limits?: Record<string, unknown> | null; valid_until?: Date | null; notes?: string | null }, by: Admin): Promise<licenses> {
    const org = await this.org(organizationId);
    const license = await this.ensure(org);
    const old = { seats: org.seat_limit, modules: license.modules_override, limits: license.limits_override as Record<string, unknown> | null, valid_until: endOf(org), notes: license.notes };
    const limits = given.limits === undefined ? undefined : given.limits && Object.fromEntries(Object.entries({ ...old.limits, ...given.limits }).filter(([, v]) => v !== null));
    const next = { ...given, ...(limits !== undefined ? { limits: limits && Object.keys(limits).length ? limits : null } : {}) };
    const changed = (Object.keys(next) as (keyof typeof old)[]).filter((k) => next[k] !== undefined && !same(old[k], next[k]));
    if (!changed.length) return license;
    const stored = (value: unknown) => json(value) ?? Prisma.DbNull;
    if (changed.includes("seats")) await this.db.organizations.update({ where: { id: org.id }, data: { seat_limit: next.seats ?? null } });
    if (changed.includes("valid_until")) await this.moveEnd(org, next.valid_until ?? null);
    const row = await this.db.licenses.update({
      where: { id: license.id },
      data: {
        ...(changed.includes("modules") ? { modules_override: stored(next.modules) } : {}), ...(changed.includes("limits") ? { limits_override: stored(next.limits) } : {}), ...(changed.includes("notes") ? { notes: next.notes ?? null } : {}),
        ...(changed.includes("valid_until") ? { source: "manual", grace_until: null } : {}),
      },
    });
    const only = (from: object) => Object.fromEntries(changed.map((k) => [k, (from as Record<string, unknown>)[k] ?? null]));
    await this.record(row, "overridden", { from: only(old), to: only(next), by });
    return this.sync(org.id, { by });
  }

  /** The end of a workspace stands on the workspace itself, where the billing page and the payments read it. */
  private async moveEnd(org: organizations, end: Date | null): Promise<void> {
    await this.db.organizations.update({ where: { id: org.id }, data: org.subscription_tier === "FREE" ? { trial_ends_at: end, subscription_expires_at: null } : { subscription_expires_at: end } });
  }

  async setStatus(organizationId: string, status: LicenseStatus, by: Admin, reason: string | null = null): Promise<licenses> {
    const org = await this.org(organizationId);
    const license = await this.ensure(org);
    if (license.status === status && license.state === status) return license;
    if (status === "trialing") {
      if (org.subscription_tier !== "FREE") throw new ApiError(422, "Only a workspace on the free plan can be on trial.");
      if (!onTrial(org)) await this.moveEnd(org, after(LICENSING.trialDays()));
    }
    const mark = status === "trialing" ? "active" : status;
    await this.db.licenses.update({ where: { id: license.id }, data: { status: mark, grace_until: status === "grace" ? after(LICENSING.graceDays()) : null, state: status, ...(["active", "suspended"].includes(mark) ? {} : { source: "manual" }) } });
    const event = ({ suspended: "suspended", revoked: "revoked", expired: "expired", grace: "grace_started" } as Record<string, string>)[status] ?? (["suspended", "grace"].includes(license.state) && status === "active" ? "resumed" : "status_changed");
    await this.record(license, event, { from: { status: license.state }, to: { status }, meta: reason ? { reason } : undefined, by });
    return this.db.licenses.findUniqueOrThrow({ where: { id: license.id } });
  }

  /** Counted from the end that is there, or from today when it has passed. */
  async extend(organizationId: string, days: number, by: Admin): Promise<licenses> {
    const org = await this.org(organizationId);
    const license = await this.ensure(org);
    const [from, now] = [endOf(org), new Date()];
    const until = after(days, from && from > now ? from : now);
    await this.moveEnd(org, until);
    const row = await this.db.licenses.update({ where: { id: license.id }, data: { status: "active", grace_until: null, source: "manual" } });
    await this.record(row, "extended", { from: { valid_until: from }, to: { valid_until: until }, meta: { days }, by });
    return this.sync(org.id, { by });
  }
}
