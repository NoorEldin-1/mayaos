import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { type Prisma, type users } from "@prisma/client";
import { z } from "zod";
import { QuotaService } from "../ai/quota.service";
import { PlatformAdmin, User } from "../auth/context";
import { loadPlans } from "../billing/plans";
import { stripe, stripeRead } from "../billing/stripe";
import { MODULE_KEYS } from "../business/modules";
import { parseDay } from "../business/support";
import { Db } from "../common/db";
import { ApiError, cut, invalid, literal, pageOf, paginated, parse, pick } from "../common/http";
import { env } from "../integrations/meta/graph";
import { PlatformService } from "../platform/platform.service";
import { SeatsService } from "../workspace/seats.service";
import { LICENSING, tierOf } from "./config";
import { KEY_STATUSES, LicenseKeys } from "./keys.service";
import { endOf, Licenses, SECTION_KEYS, SECTION_NAMES, standing, STATUSES } from "./licenses.service";
import { METER_KEYS, SectionMeters } from "./meters.service";
import { LicenseSweeps } from "./sweeps.service";

const DAY = 86_400_000;
const day = z.string().refine((v) => parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!);
const sections = z.array(z.enum(SECTION_KEYS)).max(SECTION_KEYS.length).transform((list) => [...new Set(list)]);
const money = z.coerce.number().min(0).max(1e6);
const limits = z.object({
  ai_monthly_usd: money.nullable(), ai_daily_usd: money.nullable(), ai_rate_limit_per_min: z.coerce.number().int().min(0).max(100_000).nullable(),
  feature_quotas: z.partialRecord(z.enum(MODULE_KEYS), money).nullable(), feature_counts: z.partialRecord(z.enum(METER_KEYS), z.coerce.number().int().min(0).max(1e9)).nullable(), overage_prices: z.partialRecord(z.enum(METER_KEYS), money).nullable(),
}).partial();
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The licenses of all workspaces, and the keys sold outside the program. */
@PlatformAdmin()
@Controller("api/admin")
export class LicensingAdminController {
  constructor(
    private readonly db: Db, private readonly platform: PlatformService, private readonly licenses: Licenses, private readonly keys: LicenseKeys, private readonly seats: SeatsService, private readonly quota: QuotaService, private readonly meters: SectionMeters, private readonly sweeps: LicenseSweeps,
  ) {}

  @Get("licenses")
  async list(@Query() query: Record<string, unknown>) {
    const q = cut(text(query.q).trim(), 100);
    const [orgs, rows] = await Promise.all([
      this.db.organizations.findMany({ where: q ? { OR: [{ name: { contains: literal(q), mode: "insensitive" } }, { id: q }] } : {}, orderBy: { created_at: "desc" }, select: { id: true, name: true, subscription_tier: true, subscription_expires_at: true, trial_ends_at: true, suspended_at: true, seat_limit: true } }),
      this.db.licenses.findMany(),
    ]);
    const now = new Date();
    const known = new Map(rows.map((r) => [r.organization_id, r]));
    const all = orgs.map((org) => {
      const row = known.get(org.id) ?? null;
      const end = endOf(org);
      return {
        id: org.id, name: org.name, plan: tierOf(org), source: row?.source ?? "subscription", ...standing(org, row, now), valid_until: end, days_left: end && Math.ceil((end.getTime() - now.getTime()) / DAY),
        seat_limit: org.seat_limit, overridden: Boolean(row?.modules_override || row?.limits_override || org.seat_limit !== null), overflow_until: row?.overflow_until && row.overflow_until > now ? row.overflow_until : null,
      };
    });
    const inactive = ["suspended", "revoked", "expired"];
    const tests: Record<string, (l: (typeof all)[number]) => boolean> = {
      active: (l) => ["active", "trialing"].includes(l.status), expiring: (l) => ["active", "trialing"].includes(l.status) && l.days_left !== null && l.days_left <= 30, grace: (l) => l.status === "grace", inactive: (l) => inactive.includes(l.status),
    };
    const filter = text(query.filter);
    const shown = Object.hasOwn(tests, filter) ? all.filter(tests[filter]) : all;
    const page = pageOf(query.page);
    return {
      ...paginated(shown.slice((page - 1) * 25, page * 25), page, 25, shown.length), stats: { total: all.length, ...Object.fromEntries(Object.entries(tests).map(([k, test]) => [k, all.filter(test).length])) },
      enforced: LICENSING.enforced(), plans_decide: LICENSING.plansDecide(), keys: LICENSING.keys(),
    };
  }

  /** What the nightly round would say today, without saying it. */
  @Get("licenses-due")
  async due() {
    return { due: await this.sweeps.daily(true) };
  }

  /** Who would lose which section when the plans begin to decide. */
  @Get("licenses-audit")
  async audit() {
    const [orgs, off, rows, plans] = await Promise.all([
      this.db.organizations.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, subscription_tier: true, trial_ends_at: true } }), this.db.workspace_modules.findMany({ where: { enabled: false }, select: { organization_id: true, module: true } }),
      this.db.licenses.findMany(), this.db.billing_plans.findMany({ select: { key: true, modules: true } }),
    ]);
    const closing = [];
    for (const org of orgs) {
      const own = rows.find((r) => r.organization_id === org.id)?.modules_override ?? plans.find((p) => p.key === tierOf(org))?.modules;
      if (!Array.isArray(own) || (await this.licenses.unlimited(org.id))) continue;
      const lost = SECTION_KEYS.filter((s) => !own.includes(s) && !off.some((o) => o.organization_id === org.id && o.module === s));
      if (lost.length) closing.push({ id: org.id, name: org.name, plan: tierOf(org), sections: lost });
    }
    return { closing };
  }

  @Get("licenses/:id")
  async one(@Param("id") id: string) {
    const org = await this.licenses.org(id);
    const row = await this.licenses.row(id);
    const [history, included, settings, plan, meters, used, seat_limit, running] = await Promise.all([
      this.licenses.history(id), this.licenses.sections(org, row), this.db.workspace_modules.findMany({ where: { organization_id: id } }), this.quota.planLimits(org), this.meters.all(org), this.seats.used(id), this.seats.limit(id),
      this.db.subscriptions.findFirst({ where: { organization_id: id, status: { in: ["active", "trialing", "past_due"] } }, orderBy: { created_at: "desc" }, select: { identifier: true, status: true, canceling: true, next_cycle: true, past_due_since: true } }),
    ]);
    const overage = Object.fromEntries(await Promise.all(METER_KEYS.map(async (m) => [m, await this.meters.overage(org, m)] as const)));
    const modules = await Promise.all(SECTION_KEYS.map(async (key) => {
      const own = settings.find((s) => s.module === key);
      const { monthly_usd_cap = null, count_cap = null } = (own?.settings ?? {}) as { monthly_usd_cap?: number | null; count_cap?: number | null };
      return { key, name: SECTION_NAMES[key], enabled: own?.enabled ?? true, included: !included || included.includes(key), monthly_usd_cap, count_cap, plan_usd: plan.feature_quotas?.[key] ?? null, spent: await this.quota.moduleSpent(key, id), meter: meters.find((m) => m.module === key) ?? null, overage: overage[key] ?? 0 };
    }));
    return {
      id, name: org.name, plan: tierOf(org), ...standing(org, row), source: row?.source ?? "subscription", valid_until: endOf(org), seats: { used, limit: seat_limit, own: org.seat_limit },
      modules_override: row?.modules_override ?? null, limits_override: row?.limits_override ?? null, overflow_until: row?.overflow_until ?? null, notes: row?.notes ?? null, ai_bonus: Number(org.ai_bonus ?? 0), subscription: running, modules, history,
    };
  }

  /** What is left out stays. Null gives it back to the plan. */
  @Patch("licenses/:id")
  async override(@Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const data = parse(z.object({ seats: z.coerce.number().int().min(0).max(100_000).nullable(), modules: sections.nullable(), limits: limits.nullable(), valid_until: day.nullable(), notes: z.string().max(2000).nullable() }).partial(), body);
    const org = await this.licenses.org(id);
    await this.licenses.override(id, data, admin);
    await this.platform.log(admin, "updated", "licenses", id, org.name, data);
    return this.one(id);
  }

  @Post("licenses/:id/status")
  @HttpCode(200)
  async status(@Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const { status, reason } = parse(z.object({ status: z.enum(STATUSES), reason: z.string().max(280).nullish() }), body);
    const org = await this.licenses.org(id);
    await this.licenses.setStatus(id, status, admin, reason ?? null);
    await this.platform.log(admin, "updated", "licenses", id, org.name, { status, reason });
    return this.one(id);
  }

  @Post("licenses/:id/extend")
  @HttpCode(200)
  async extend(@Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(3650) }), body);
    const org = await this.licenses.org(id);
    await this.licenses.extend(id, days, admin);
    await this.platform.log(admin, "extended", "licenses", id, org.name, { days });
    return this.one(id);
  }

  /** Switches one section of a workspace, or writes its budget for a month. A 0 takes the budget away. */
  @Put("licenses/:id/modules/:module")
  async module(@Param("id") id: string, @Param("module") key: string, @Body() body: unknown, @User() admin: users) {
    const { module } = parse(z.object({ module: z.enum(SECTION_KEYS) }), { module: key });
    const { enabled, ...caps } = parse(z.object({ enabled: z.boolean(), monthly_usd_cap: z.coerce.number().max(1e6).nullable(), count_cap: z.coerce.number().int().max(1e9).nullable() }).partial(), body);
    const org = await this.licenses.org(id);
    const at = { organization_id_module: { organization_id: id, module } };
    const old = (await this.db.workspace_modules.findUnique({ where: at }))?.settings as Prisma.JsonObject | null | undefined;
    const settings = Object.fromEntries(Object.entries({ ...old, ...caps }).filter(([k, v]) => !(k in caps) || Number(v ?? 0) > 0)) as Prisma.InputJsonObject;
    const data = { ...(enabled === undefined ? {} : { enabled }), ...(Object.keys(caps).length ? { settings } : {}) };
    await this.db.workspace_modules.upsert({ where: at, create: { organization_id: id, module, ...data }, update: data });
    await this.platform.log(admin, "updated", "licenses", id, org.name, { module, enabled, ...caps });
    return this.one(id);
  }

  /** More AI for the workspace, on top of its plan. */
  @Post("licenses/:id/bonus")
  @HttpCode(200)
  async bonus(@Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const { amount, replace } = parse(z.object({ amount: money, replace: z.boolean().nullish() }), body);
    const org = await this.licenses.org(id);
    const { ai_bonus } = await this.db.organizations.update({ where: { id }, data: { ai_bonus: replace || org.ai_bonus === null ? amount : { increment: amount } }, select: { ai_bonus: true } });
    await this.platform.log(admin, "updated", "licenses", id, org.name, { ai_bonus: Number(ai_bonus), added: replace ? undefined : amount });
    return this.one(id);
  }

  /** Ends the subscription of a customer: at the end of what they paid, or now. */
  @Post("licenses/:id/cancel")
  @HttpCode(200)
  async cancel(@Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const { immediately } = parse(z.object({ immediately: z.boolean().nullish() }), body);
    const org = await this.licenses.org(id);
    const running = await this.db.subscriptions.findFirst({ where: { organization_id: id, provider_id: { not: null }, status: { in: ["active", "trialing", "past_due"] } }, orderBy: { created_at: "desc" } });
    if (!running) throw new ApiError(422, "This workspace has no running subscription.", { reason_code: "no_active_subscription" });
    if (running.identifier === "stripe") {
      if (!env("STRIPE_SECRET")) throw new ApiError(503, "Stripe is not set up on this server.", { reason_code: "billing_not_configured" });
      const path = `subscriptions/${encodeURIComponent(running.provider_id!)}`;
      try {
        await (immediately ? stripeRead(path, {}, "DELETE") : stripe(path, { cancel_at_period_end: "true" }));
      } catch (e) {
        throw new ApiError(502, `The payment provider refused: ${(e as Error).message}`, { reason_code: "stripe_error" });
      }
    }
    await this.db.subscriptions.update({ where: { id: running.id }, data: immediately ? { status: "cancelled" } : { canceling: true } });
    if (immediately) {
      await this.db.organizations.update({ where: { id }, data: { subscription_tier: "FREE", subscription_expires_at: new Date() } });
      await this.licenses.sync(id, { by: admin });
    }
    await this.platform.log(admin, "cancelled", "licenses", id, org.name, { immediately: Boolean(immediately) });
    return this.one(id);
  }

  /* ── Keys ───────────────────────────────────────────────────────────── */

  @Get("license-keys")
  async allKeys(@Query() query: Record<string, unknown>) {
    const [q, status] = [cut(text(query.q).trim(), 100), text(query.status)];
    const match = { contains: literal(q), mode: "insensitive" as const };
    const where: Prisma.license_keysWhereInput = { ...(q ? { OR: [{ key_prefix: match }, { issued_to_email: match }, { reseller_ref: match }] } : {}), ...(status ? { status } : {}) };
    const page = pageOf(query.page);
    const [rows, total] = await Promise.all([this.db.license_keys.findMany({ where, orderBy: { created_at: "desc" }, skip: (page - 1) * 25, take: 25 }), this.db.license_keys.count({ where })]);
    const uses = await this.db.license_key_activations.findMany({ where: { license_key_id: { in: rows.map((r) => r.id) } }, orderBy: { activated_at: "desc" } });
    const names = await this.db.organizations.findMany({ where: { id: { in: uses.map((u) => u.organization_id) }, deleted_at: undefined }, select: { id: true, name: true } });
    const shape = ({ key_hash: _h, ...key }: (typeof rows)[number]) => ({ ...key, activations: uses.filter((u) => u.license_key_id === key.id).map((u) => ({ ...pick(u, ["id", "organization_id", "fingerprint", "activated_at", "deactivated_at"]), name: names.find((n) => n.id === u.organization_id)?.name ?? u.organization_id })) });
    return { ...paginated(rows.map(shape), page, 25, total), enabled: LICENSING.keys() };
  }

  /** The only answer that ever holds the keys themselves. */
  @Post("license-keys")
  async issue(@Body() body: unknown, @User() admin: users) {
    const { count, ...facts } = parse(z.object({
      count: z.coerce.number().int().min(1).max(500).nullish().transform((n) => n ?? 1), plan: z.string().max(30).nullish(), seats: z.coerce.number().int().min(0).max(100_000).nullish(), modules: sections.nullish(), max_activations: z.coerce.number().int().min(1).max(100_000).nullish().transform((n) => n ?? 1),
      valid_until: day.nullish(), issued_to_email: z.email("The email field must be a valid email address.").max(255).nullish(), reseller_ref: z.string().max(120).nullish(), notes: z.string().max(2000).nullish(),
    }), body);
    if (facts.plan && facts.plan !== "FREE" && !Object.hasOwn(await loadPlans(this.db), facts.plan)) throw invalid({ plan: "Choose a plan from the list." });
    if (facts.valid_until && facts.valid_until <= new Date()) throw invalid({ valid_until: "This day has passed." });
    const made = await this.keys.issue(count, facts, admin);
    await this.platform.log(admin, "created", "license_keys", null, made.map((m) => m.key.key_prefix).slice(0, 5).join(", "), { count, ...facts });
    return { keys: made.map((m) => ({ id: m.key.id, key: m.plaintext, key_prefix: m.key.key_prefix })) };
  }

  @Post("license-keys/:id/status")
  @HttpCode(200)
  async keyStatus(@Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const { status, reason } = parse(z.object({ status: z.enum(KEY_STATUSES), reason: z.string().max(280).nullish() }), body);
    const workspaces = await this.keys.setStatus(id, status, reason ? { reason } : {}, admin);
    await this.platform.log(admin, "updated", "license_keys", id, null, { status, reason, workspaces });
    return { workspaces };
  }

  @Post("license-key-activations/:id/release")
  @HttpCode(200)
  async release(@Param("id") id: string, @User() admin: users) {
    await this.keys.deactivate(id);
    await this.platform.log(admin, "released", "license_keys", id);
    return { ok: true };
  }
}
