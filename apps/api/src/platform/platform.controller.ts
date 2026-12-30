import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { Prisma, type users } from "@prisma/client";
import { z } from "zod";
import { AiService } from "../ai/ai.service";
import { QuotaService } from "../ai/quota.service";
import { PlatformAdmin, User } from "../auth/context";
import { isPlan, loadPlans, PLAN_KEY, type PlanDetails } from "../billing/plans";
import { MODULE_KEYS, moduleOfFunction, MODULES } from "../business/modules";
import { DAY, isoDay, parseDay, round2 } from "../business/support";
import { monthStart } from "../business/usage.service";
import { Db } from "../common/db";
import { ApiError, cut, found, invalid, literal, pageOf, paginated, parse, pick } from "../common/http";
import { NON_ORGANIC } from "../integrations/integrations.service";
import { Licenses, SECTION_KEYS } from "../licensing/licenses.service";
import { METER_KEYS } from "../licensing/meters.service";
import { FEATURES, PLATFORM_RESOURCES, PlatformResource } from "./platform-records";
import { PlatformService } from "./platform.service";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const limit = z.coerce.number().int().min(-1).max(1e6);
const amount = z.coerce.number().min(0).max(1e6).transform(round2);
const model = z.string().max(100).nullable();
const dollars = z.coerce.number().min(0).max(1e6).nullable();
const perMinute = z.coerce.number().int().min(0).max(100_000).nullable();
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The rooms of the platform admin. Every change here is written to the audit log. */
@PlatformAdmin()
@Controller("api/admin")
export class PlatformController {
  constructor(private readonly db: Db, private readonly platform: PlatformService, private readonly ai: AiService, private readonly licenses: Licenses, private readonly quota: QuotaService) {}

  /* ── Customers ──────────────────────────────────────────────────────── */

  @Get("tenants")
  async tenants(@Query() query: Record<string, unknown>) {
    const [q, tier, state] = ["q", "tier", "state"].map((k) => text(query[k]));
    const match = { contains: literal(cut(q.trim(), 100)), mode: "insensitive" as const };
    const where: Prisma.organizationsWhereInput = {
      ...(q ? { OR: [{ name: match }, { id: q }, { members: { some: { user: { email: match } } } }] } : {}),
      ...(tier ? { subscription_tier: tier } : {}), ...(state === "suspended" ? { suspended_at: { not: null } } : state === "active" ? { suspended_at: null } : {}),
    };
    const page = pageOf(query.page);
    const [rows, total] = await Promise.all([
      this.db.organizations.findMany({ where, orderBy: { created_at: "desc" }, skip: (page - 1) * 25, take: 25, include: { members: { where: { user: { deleted_at: null } }, orderBy: { created_at: "asc" }, include: { user: { select: { name: true, email: true } } } } } }),
      this.db.organizations.count({ where }),
    ]);
    const ids = rows.map((r) => r.id);
    const [channels, posts, usage] = await Promise.all([
      this.db.integrations.groupBy({ by: ["organization_id"], where: { organization_id: { in: ids }, disabled: false }, _count: { _all: true } }),
      this.db.posts.groupBy({ by: ["organization_id"], where: { organization_id: { in: ids }, created_at: { gte: monthStart() } }, _count: { _all: true }, _max: { created_at: true } }),
      this.db.ai_usage.groupBy({ by: ["organization_id"], where: { organization_id: { in: ids }, created_at: { gte: monthStart() } }, _count: { _all: true }, _sum: { cost: true } }),
    ]);
    const data = rows.map(({ members, ...org }) => ({
      ...pick(org, ["id", "name", "subscription_tier", "subscription_expires_at", "suspended_at", "created_at"]),
      owner: (members.find((m) => m.role === "SUPERADMIN") ?? members[0])?.user ?? null, members: members.length,
      channels: channels.find((c) => c.organization_id === org.id)?._count._all ?? 0, posts: posts.find((p) => p.organization_id === org.id)?._count._all ?? 0,
      ai_calls: usage.find((u) => u.organization_id === org.id)?._count._all ?? 0, ai_cost: Number(usage.find((u) => u.organization_id === org.id)?._sum.cost ?? 0),
    }));
    return paginated(data, page, 25, total);
  }

  @Get("tenants/:id")
  async tenant(@Param("id") id: string) {
    const org = await this.org(id);
    const own = { organization_id: id };
    const [members, channels, posts, contacts, usage, payments, last, spent, site] = await Promise.all([
      this.db.user_organizations.findMany({ where: own, orderBy: { created_at: "asc" }, take: 100, include: { user: { select: { id: true, name: true, email: true, deleted_at: true, ai_monthly_cap: true } } } }),
      this.db.integrations.findMany({ where: { ...own }, orderBy: { created_at: "asc" }, take: 100, select: { id: true, name: true, identifier: true, disabled: true } }),
      this.db.posts.count({ where: own }), this.db.crm_contacts.count({ where: own }),
      this.db.$queryRaw<{ month: string; calls: number; cost: number }[]>`SELECT to_char(created_at, 'YYYY-MM') AS month, COUNT(*)::int AS calls, COALESCE(SUM(cost), 0)::float8 AS cost FROM ai_usage WHERE organization_id = ${id} GROUP BY 1 ORDER BY 1 DESC LIMIT 6`,
      this.db.subscriptions.findMany({ where: own, orderBy: { created_at: "desc" }, take: 20, select: { id: true, identifier: true, type: true, period: true, status: true, created_at: true, next_cycle: true } }),
      this.db.activity_log.findFirst({ where: own, orderBy: { created_at: "desc" }, select: { created_at: true } }),
      this.db.ai_usage.groupBy({ by: ["user_id"], where: { ...own, created_at: { gte: monthStart() } }, _sum: { cost: true } }),
      this.db.workspace_modules.findUnique({ where: { organization_id_module: { organization_id: id, module: "website" } }, select: { settings: true } }),
    ]);
    return {
      ...pick(org, ["id", "name", "website", "subscription_tier", "subscription_expires_at", "suspended_at", "suspended_reason", "admin_note", "ai_cap", "ai_enabled", "ai_daily_cap", "ai_bonus", "ai_rate_limit", "created_at"]),
      members: members.map((m) => ({ ...m.user, role: m.role, disabled: m.disabled || Boolean(m.user.deleted_at), ai_spent: Number(spent.find((s) => s.user_id === m.user_id)?._sum.cost ?? 0) })), channels, posts, contacts, usage, payments, website_access: site?.settings ?? {}, last_activity: last?.created_at ?? null,
      public_channels: channels.filter((c) => !NON_ORGANIC.includes(c.identifier)).length,
    };
  }

  @Patch("tenants/:id")
  async change(@Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const data = parse(
      z.object({
        subscription_tier: z.string().max(30), subscription_expires_at: z.string().refine((v) => parseDay(v), "The date is not valid.").transform((v) => parseDay(v)!).nullable(),
        ai_cap: dollars, ai_enabled: z.boolean(), ai_daily_cap: dollars, ai_bonus: dollars, ai_rate_limit: perMinute, admin_note: z.string().max(3000).nullable(), suspended: z.boolean(), suspended_reason: z.string().max(500).nullable(),
      }).partial(),
      body,
    );
    const old = await this.org(id);
    if (data.subscription_tier && data.subscription_tier !== "FREE" && !Object.hasOwn(await loadPlans(this.db), data.subscription_tier)) throw invalid({ subscription_tier: "Choose a plan from the list." });
    const { suspended, suspended_reason, ...rest } = data;
    const stop = suspended === undefined ? {} : suspended ? { suspended_at: old.suspended_at ?? new Date(), suspended_reason: suspended_reason ?? null } : { suspended_at: null, suspended_reason: null };
    const values = { ...rest, ...(rest.subscription_tier === "FREE" ? { subscription_expires_at: null, trial_ends_at: null } : {}), ...stop };
    await this.db.organizations.update({ where: { id }, data: values });
    await this.licenses.sync(id, { by: admin });
    const action = suspended === undefined ? "updated" : suspended ? "suspended" : "resumed";
    await this.platform.log(admin, action, "tenants", id, old.name, { before: pick(old, Object.keys(values) as (keyof typeof old)[]), after: values });
    return this.tenant(id);
  }

  /** What one person may spend on AI in a month. Empty takes the limit away. */
  @Put("tenants/:id/members/:user/budget")
  async budget(@Param("id") id: string, @Param("user") userId: string, @Body() body: unknown, @User() admin: users) {
    const { ai_monthly_cap } = parse(z.object({ ai_monthly_cap: dollars }), body);
    const org = await this.org(id);
    if (!(await this.db.user_organizations.count({ where: { organization_id: id, user_id: userId } }))) throw new ApiError(403, "This person is not a member of the workspace.");
    const person = await this.db.users.update({ where: { id: userId }, data: { ai_monthly_cap }, select: { email: true } });
    await this.platform.log(admin, "updated", "tenants", id, org.name, { person: person.email, ai_monthly_cap });
    return this.tenant(id);
  }

  /** Which parts of the website section one workspace has, and what its builder may spend in a month. Empty means: what the platform says. */
  @Put("tenants/:id/website")
  async website(@Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const part = z.boolean().nullable();
    const own = parse(z.object({ builder: part, hosting: part, analytics: part, monthly_usd_cap: dollars }).partial(), body);
    const org = await this.org(id);
    const at = { organization_id_module: { organization_id: id, module: "website" } };
    const old = (await this.db.workspace_modules.findUnique({ where: at }))?.settings as Row | null;
    const settings = { ...(old ?? {}), ...own };
    await this.db.workspace_modules.upsert({ where: at, create: { organization_id: id, module: "website", settings }, update: { settings } });
    await this.platform.log(admin, "updated", "tenants", id, org.name, { website: own });
    return this.tenant(id);
  }

  private async org(id: string) {
    return found(await this.db.organizations.findFirst({ where: { id } }));
  }

  /* ── Plans ──────────────────────────────────────────────────────────── */

  @Get("plans")
  async plans() {
    const [plans, groups, settings] = await Promise.all([loadPlans(this.db), this.db.organizations.groupBy({ by: ["subscription_tier"], _count: { _all: true } }), this.db.billing_plans.findMany()]);
    const count = (key: string) => groups.find((g) => g.subscription_tier === key)?._count._all ?? 0;
    const free = settings.find((s) => s.key === "FREE");
    return { free: count("FREE"), free_plan: { modules: free?.modules ?? null, limits: free?.limits ?? null }, plans: Object.keys(plans).map((key) => ({ key, ...plans[key], own: !isPlan(key), changed: settings.some((s) => s.key === key), customers: count(key) })) };
  }

  /** A plan beside the four of the program. It starts hidden, so nobody buys it half made. */
  @Post("plans")
  async addPlan(@Body() body: unknown, @User() admin: users) {
    const { key, name, amount_monthly, amount_yearly } = parse(z.object({
      key: z.string().trim().transform((k) => k.toUpperCase()).refine((k) => PLAN_KEY.test(k), "Use 2 to 30 letters, digits and _, starting with a letter."), name: z.string().min(1).max(60),
      amount_monthly: amount.refine((n) => n > 0, "Write the amount."), amount_yearly: amount.refine((n) => n > 0, "Write the amount."),
    }), body);
    if (key === "FREE" || Object.hasOwn(await loadPlans(this.db), key)) throw invalid({ key: "This name is taken." });
    await this.db.billing_plans.create({ data: { key, name, amount_monthly, amount_yearly, channels: 5, posts_per_month: 400, team_members: 0, ai_images: 100, visible: false } });
    await this.platform.log(admin, "created", "plans", key, name, { amount_monthly, amount_yearly });
    return this.plans();
  }

  @Put("plans/:key")
  async savePlan(@Param("key") key: string, @Body() body: unknown, @User() admin: users) {
    const plans = await loadPlans(this.db);
    const free = key === "FREE";
    if (!free && !Object.hasOwn(plans, key)) throw new ApiError(404, "Not found.");
    const price = z.string().max(100).regex(/^price_\w+$/, "A Stripe price id starts with price_.").nullable();
    const data = parse(
      z.object({
        amount_monthly: amount.refine((n) => n > 0, "Write the amount."), amount_yearly: amount.refine((n) => n > 0, "Write the amount."), channels: limit, posts_per_month: limit, team_members: limit, ai_images: limit,
        webhooks: z.boolean(), analytics: z.boolean(), visible: z.boolean(), stripe_monthly: price, stripe_yearly: price,
        ai_monthly_usd: dollars, ai_daily_usd: dollars, ai_rate_limit_per_min: perMinute, feature_quotas: z.partialRecord(z.enum(MODULE_KEYS), z.coerce.number().min(0).max(1e6)),
        name: z.string().min(1).max(60), modules: z.array(z.enum(SECTION_KEYS)).max(SECTION_KEYS.length).nullable(),
        feature_counts: z.partialRecord(z.enum(METER_KEYS), z.coerce.number().int().min(0).max(1e9).nullable()), overage_prices: z.partialRecord(z.enum(METER_KEYS), z.coerce.number().min(0).max(1e6).nullable()),
      }).partial(),
      body,
    );
    const { ai_monthly_usd, ai_daily_usd, ai_rate_limit_per_min, feature_quotas, feature_counts, overage_prices, ...given } = data;
    // The free plan has no price and is not sold: only what it includes can be written.
    const columns: Partial<typeof given> = free ? (given.modules === undefined ? {} : { modules: given.modules }) : isPlan(key) ? { ...given, name: undefined } : given;
    const old = free ? await this.freePlan() : plans[key];
    const { limits, modules, name, ...details } = { ...old, ...columns };
    // A budget of 0 for a section means no budget. What is not written here stays as it was.
    const quotas = feature_quotas && Object.fromEntries(Object.entries(feature_quotas).filter(([, n]) => Number(n) > 0));
    const counted = (list?: Record<string, number | null | undefined>) => list && Object.fromEntries(Object.entries(list).filter(([, n]) => n !== null && n !== undefined));
    const written = Object.fromEntries(Object.entries({ ai_monthly_usd, ai_daily_usd, ai_rate_limit_per_min, feature_quotas: quotas, feature_counts: counted(feature_counts), overage_prices: counted(overage_prices) }).filter(([, v]) => v !== undefined));
    const next = { ...details, name: name ?? null, modules: modules ?? Prisma.DbNull, limits: { ...limits, ...written } as Prisma.InputJsonObject };
    await this.db.billing_plans.upsert({ where: { key }, create: { key, ...next }, update: next });
    await this.platform.log(admin, "updated", "plans", key, key, { before: { ...pick(old, Object.keys(columns) as (keyof typeof old)[]), ...(Object.keys(written).length ? { limits } : {}) }, after: data });
    return this.plans();
  }

  private async freePlan(): Promise<PlanDetails> {
    const row = await this.db.billing_plans.findUnique({ where: { key: "FREE" } });
    return {
      amount_monthly: 0, amount_yearly: 0, channels: -1, posts_per_month: -1, team_members: -1, ai_images: -1, webhooks: true, analytics: true, visible: false, stripe_monthly: null, stripe_yearly: null, name: null,
      limits: (row?.limits ?? null) as PlanDetails["limits"], modules: (row?.modules ?? null) as string[] | null,
    };
  }

  /* ── AI use ─────────────────────────────────────────────────────────── */

  @Get("usage")
  async usage(@Query("month") asked?: string, @Query("scope") scope?: string) {
    const month = /^2[01]\d\d-(0[1-9]|1[0-2])$/.test(String(asked)) ? String(asked) : isoDay(new Date()).slice(0, 7);
    const from = new Date(`${month}-01T00:00:00.000Z`);
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const before = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - 1, 1));
    // The builder of websites has a budget of its own, so it can be looked at apart.
    const site = { function_name: { startsWith: "ai-website-" } };
    const only: Prisma.ai_usageWhereInput = scope === "website" ? site : scope === "engines" ? { OR: [{ function_name: null }, { NOT: site }] } : {};
    const sql = scope === "website" ? Prisma.sql`AND function_name LIKE 'ai-website-%'` : scope === "engines" ? Prisma.sql`AND (function_name IS NULL OR function_name NOT LIKE 'ai-website-%')` : Prisma.empty;
    const where: Prisma.ai_usageWhereInput = { created_at: { gte: from, lt: to }, ...only };
    const sums = { _count: { _all: true as const }, _sum: { cost: true as const, input_tokens: true as const, output_tokens: true as const, images: true as const } };
    const [total, previous, unpriced, orgs, features, models, days] = await Promise.all([
      this.db.ai_usage.aggregate({ where, ...sums }), this.db.ai_usage.aggregate({ where: { created_at: { gte: before, lt: from }, ...only }, ...sums }), this.db.ai_usage.groupBy({ by: ["model"], where: { ...where, cost: null }, _count: { _all: true } }),
      this.db.ai_usage.groupBy({ by: ["organization_id"], where: { ...where, organization_id: { not: null } }, ...sums }), this.db.ai_usage.groupBy({ by: ["feature"], where, ...sums }), this.db.ai_usage.groupBy({ by: ["model"], where, ...sums }),
      this.db.$queryRaw<{ day: string; calls: number; cost: number }[]>`SELECT to_char(created_at, 'YYYY-MM-DD') AS day, COUNT(*)::int AS calls, COALESCE(SUM(cost), 0)::float8 AS cost FROM ai_usage WHERE created_at >= ${from} AND created_at < ${to} ${sql} GROUP BY 1 ORDER BY 1`,
    ]);
    const shape = (r: { _count: { _all: number }; _sum: Record<string, unknown> }) => ({ calls: r._count._all, cost: Number(r._sum.cost ?? 0), tokens: Number(r._sum.input_tokens ?? 0) + Number(r._sum.output_tokens ?? 0), images: Number(r._sum.images ?? 0) });
    const byCost = (a: { cost: number; calls: number }, b: { cost: number; calls: number }) => b.cost - a.cost || b.calls - a.calls;
    const top = orgs.map((o) => ({ id: o.organization_id!, ...shape(o) })).sort(byCost).slice(0, 50);
    const names = await this.db.organizations.findMany({ where: { id: { in: top.map((t) => t.id) }, deleted_at: undefined }, select: { id: true, name: true, ai_cap: true, subscription_tier: true } });
    const length = Math.round((to.getTime() - from.getTime()) / DAY);
    return {
      month, total: shape(total), previous: shape(previous), unpriced: unpriced.map((u) => ({ model: u.model, calls: u._count._all })),
      tenants: top.map((t) => ({ ...t, name: names.find((n) => n.id === t.id)?.name ?? t.id, cap: names.find((n) => n.id === t.id)?.ai_cap ?? null })),
      features: features.map((f) => ({ name: f.feature, ...shape(f) })).sort(byCost), models: models.map((m) => ({ name: m.model, ...shape(m) })).sort(byCost),
      days: Array.from({ length }, (_, i) => isoDay(new Date(from.getTime() + i * DAY))).map((day) => days.find((d) => d.day === day) ?? { day, calls: 0, cost: 0 }),
      ...(await this.closer(where, only, shape(total).cost)),
    };
  }

  /** The same use by person, service and kind of work, the latest calls, and what customers pay for it. */
  private async closer(where: Prisma.ai_usageWhereInput, only: Prisma.ai_usageWhereInput, cost: number) {
    const sums = { _count: { _all: true as const }, _sum: { cost: true as const } };
    const [ever, people, providers, functions, recent, settings] = await Promise.all([
      this.db.ai_usage.aggregate({ where: only, ...sums }), this.db.ai_usage.groupBy({ by: ["user_id"], where: { ...where, user_id: { not: null } }, ...sums }), this.db.ai_usage.groupBy({ by: ["provider"], where, ...sums }), this.db.ai_usage.groupBy({ by: ["function_name"], where, ...sums }),
      this.db.ai_usage.findMany({ where, orderBy: { created_at: "desc" }, take: 20 }), this.platform.settings(),
    ]);
    const shape = (name: string, r: { _count: { _all: number }; _sum: { cost: unknown } }) => ({ name, calls: r._count._all, cost: Number(r._sum.cost ?? 0) });
    const most = (list: ReturnType<typeof shape>[], n: number) => list.sort((a, b) => b.cost - a.cost || b.calls - a.calls).slice(0, n);
    const users = await this.db.users.findMany({ where: { id: { in: [...people, ...recent].map((r) => r.user_id).filter((v): v is string => v !== null) }, deleted_at: undefined }, select: { id: true, email: true } });
    const places = await this.db.organizations.findMany({ where: { id: { in: recent.map((r) => r.organization_id).filter((v): v is string => v !== null) }, deleted_at: undefined }, select: { id: true, name: true } });
    const emailOf = (id: string | null) => users.find((u) => u.id === id)?.email ?? null;
    return {
      billed: await this.quota.billedValue(cost), markup: settings.ai_markup > 0 ? settings.ai_markup : 1, all_time: shape("all", ever),
      users: most(people.map((p) => shape(emailOf(p.user_id) ?? "—", p)), 15), providers: most(providers.map((p) => shape(p.provider ?? "—", p)), 20), functions: most(functions.map((f) => shape(f.function_name ?? "—", f)), 20),
      recent: recent.map((r) => ({ ...pick(r, ["id", "created_at", "model", "provider", "function_name", "skill"]), feature: r.feature, tokens: r.input_tokens + r.output_tokens, images: r.images, cost: r.cost === null ? null : Number(r.cost), user: emailOf(r.user_id), workspace: places.find((p) => p.id === r.organization_id)?.name ?? null })),
    };
  }

  /* ── Models and settings ────────────────────────────────────────────── */

  @Get("settings")
  async settings() {
    const [settings, models] = await Promise.all([this.platform.settings(), this.db.ai_models.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { name: true, kind: true } })]);
    return {
      settings, models, features: FEATURES.filter((f) => f !== "all"),
      server: { text_model: process.env.OPENAI_MODEL || "gpt-5.4-mini", reasoning_model: process.env.OPENAI_REASONING_MODEL || process.env.OPENAI_MODEL || "gpt-5.4-mini", image_model: process.env.OPENAI_IMAGE_MODEL || "gpt-image-2", ai_key: this.ai.isEnabled(), mail: Boolean(process.env.SMTP_HOST), publishing: process.env.PUBLISH_SCHEDULED === "true" },
    };
  }

  @Put("settings")
  async saveSettings(@Body() body: unknown, @User() admin: users) {
    const data = parse(
      z.object({
        registration_open: z.boolean(), maintenance: z.boolean(), maintenance_message: z.string().max(500).nullable(), support_email: z.email("The email field must be a valid email address.").max(255).nullable(),
        send_enabled: z.boolean(), ai_enabled: z.boolean(), agent_enabled: z.boolean(), website_builder: z.boolean(), website_hosting: z.boolean(), website_analytics: z.boolean(), website_monthly_usd: dollars, text_model: model, reasoning_model: model, image_model: model, feature_models: z.partialRecord(z.enum(FEATURES), z.string().max(100)),
        ai_emergency_stop: z.boolean(), ai_global_daily_usd: dollars, ai_rate_limit_per_min: perMinute, module_caps: z.partialRecord(z.enum(MODULE_KEYS), z.coerce.number().min(0).max(1e6)),
        ai_auto_switch: z.boolean(), ai_auto_switch_at: z.coerce.number().int().min(1).max(100), ai_economy_text_model: model, ai_economy_image_model: model, ai_markup: z.coerce.number().min(0).max(100), ops_alerts_enabled: z.boolean(), ops_alert_email: z.email("The email field must be a valid email address.").max(255).nullable(),
      }).partial(),
      body,
    );
    const models = await this.db.ai_models.findMany({ where: { active: true } });
    const known = (name: string | null | undefined, kind: string) => !name || models.some((m) => m.name === name && m.kind === kind);
    for (const field of ["text_model", "reasoning_model", "ai_economy_text_model"] as const) if (!known(data[field], "text")) throw invalid({ [field]: "Choose an active model from the registry." });
    for (const field of ["image_model", "ai_economy_image_model"] as const) if (!known(data[field], "image")) throw invalid({ [field]: "Choose an active model from the registry." });
    if (Object.values(data.feature_models ?? {}).some((m) => !known(m, "text"))) throw invalid({ feature_models: "Choose an active model from the registry." });
    const old = await this.platform.settings();
    await this.platform.save(data as Partial<typeof old>);
    await this.platform.log(admin, "updated", "settings", null, null, { before: pick(old, Object.keys(data) as (keyof typeof old)[]), after: data });
    return this.settings();
  }

  @Get("ai-routing")
  async routing() {
    const [providers, routes] = await Promise.all([this.db.ai_providers.findMany({ orderBy: [{ priority: "asc" }, { label: "asc" }] }), this.db.ai_feature_routes.findMany({ orderBy: { module_key: "asc" } })]);
    const month = { created_at: { gte: monthStart() } };
    const [spent, functions, orgs, off, settings] = await Promise.all([
      this.db.ai_usage.groupBy({ by: ["provider"], where: month, _sum: { cost: true } }), this.db.ai_usage.groupBy({ by: ["function_name"], where: month, _count: { _all: true }, _sum: { cost: true } }), this.db.organizations.count(),
      this.db.workspace_modules.groupBy({ by: ["module"], where: { enabled: false, organization_id: { in: (await this.db.organizations.findMany({ select: { id: true } })).map((o) => o.id) } }, _count: { _all: true } }), this.platform.settings(),
    ]);
    // Models that run at Cloudflare are paid on the same bill.
    const paid = (key: string) => spent.filter((s) => s.provider === key || (key === "cloudflare" && s.provider === "cloudflare_run")).reduce((sum, s) => sum + Number(s._sum.cost ?? 0), 0);
    const used = (mine: (fn: string | null) => boolean) => functions.filter((f) => mine(f.function_name)).reduce((sum, f) => ({ spent: sum.spent + Number(f._sum.cost ?? 0), requests: sum.requests + f._count._all }), { spent: 0, requests: 0 });
    return {
      providers: providers.map((p) => ({ ...p, spent: paid(p.key) })), routes,
      modules: MODULES.map(([key, name]) => ({ key, name, enabled: orgs - (off.find((o) => o.module === key)?._count._all ?? 0), ...used((fn) => moduleOfFunction(fn) === key), cap: settings.module_caps[key] ?? null })),
      website: { ...used((fn) => Boolean(fn?.startsWith("ai-website-"))), cap: settings.website_monthly_usd }, workspaces: orgs,
    };
  }

  @Patch("ai-providers/:id")
  async provider(@Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const data = parse(z.object({ enabled: z.boolean(), priority: z.coerce.number().int().min(0).max(1000), monthly_budget: dollars }).partial(), body);
    const old = found(await this.db.ai_providers.findUnique({ where: { id } }));
    await this.db.ai_providers.update({ where: { id }, data });
    await this.platform.changed();
    await this.platform.log(admin, "updated", "ai_providers", id, old.label, { before: pick(old, Object.keys(data) as (keyof typeof old)[]), after: data });
    return this.routing();
  }

  /** The models of one section. Both empty gives the section back to the models of the platform. */
  @Put("ai-routes/:module")
  async route(@Param("module") module: string, @Body() body: unknown, @User() admin: users) {
    const module_key = parse(z.object({ module: z.enum(MODULE_KEYS) }), { module }).module;
    const data = parse(z.object({ default_model: model, fallback_model: model }).partial(), body);
    const names = Object.values(data).filter((n): n is string => Boolean(n));
    if ((await this.db.ai_models.count({ where: { name: { in: names }, active: true, kind: "text" } })) < new Set(names).size) throw invalid({ default_model: "Choose an active model from the registry." });
    const row = await this.db.ai_feature_routes.upsert({ where: { module_key }, create: { module_key, ...data }, update: data });
    if (!row.default_model && !row.fallback_model) await this.db.ai_feature_routes.delete({ where: { module_key } });
    await this.platform.changed();
    await this.platform.log(admin, "updated", "ai_routes", module_key, module_key, data);
    return this.routing();
  }

  /** One tiny request, so a wrong name is found here and not by a customer. */
  @Post("models/:id/test")
  @HttpCode(200)
  async test(@Param("id") id: string, @User() admin: users) {
    const row = found(await this.db.ai_models.findUnique({ where: { id } }));
    if (row.kind !== "text") throw new ApiError(422, "Only text models can be tested here: an image costs money.");
    const started = Date.now();
    const result = await this.ai.probe(row.name).then(() => "ok", (e: Error) => cut(e.message, 500));
    await this.db.ai_models.update({ where: { id }, data: { tested_at: new Date(), test_result: result } });
    await this.platform.log(admin, "tested", "models", id, row.name, { result });
    return { ok: result === "ok", result, ms: Date.now() - started };
  }

  /* ── Audit log ──────────────────────────────────────────────────────── */

  @Get("log")
  async log(@Query() query: Record<string, unknown>) {
    const [q, entity] = [cut(text(query.q).trim(), 100), text(query.entity)];
    const match = { contains: literal(q), mode: "insensitive" as const };
    const where: Prisma.platform_logWhereInput = { ...(q ? { OR: [{ user_email: match }, { label: match }, { action: match }] } : {}), ...(entity ? { entity } : {}) };
    const page = pageOf(query.page);
    const [rows, total] = await Promise.all([this.db.platform_log.findMany({ where, orderBy: { created_at: "desc" }, skip: (page - 1) * 50, take: 50 }), this.db.platform_log.count({ where })]);
    return paginated(rows, page, 50, total);
  }

  /* ── Lists ──────────────────────────────────────────────────────────── */

  @Get("records/:name")
  async list(@Param("name") name: string, @Query() query: Record<string, unknown>) {
    const r = this.resource(name);
    const where: Row = {};
    for (const f of r.filters ?? []) if (text(query[f])) where[f] = text(query[f]);
    const q = cut(text(query.q).trim(), 100);
    if (q) where.OR = r.search.map((f) => ({ [f]: { contains: literal(q), mode: "insensitive" } }));
    const size = query.all ? 500 : 50;
    const page = pageOf(query.page);
    const [rows, total] = await Promise.all([this.table(r).findMany({ where, orderBy: r.order ?? [{ created_at: "desc" }], skip: (page - 1) * size, take: size }), this.table(r).count({ where })]);
    return paginated(rows as Row[], page, size, total);
  }

  @Post("records/:name")
  async create(@Param("name") name: string, @Body() body: unknown, @User() admin: users) {
    const r = this.resource(name);
    const data = await this.prepare(name, parse(r.schema, body) as Row, null);
    const row = await this.table(r).create({ data });
    await this.onlyDefault(name, row);
    await this.done(admin, "created", name, r, row);
    return row;
  }

  @Patch("records/:name/:id")
  async update(@Param("name") name: string, @Param("id") id: string, @Body() body: unknown, @User() admin: users) {
    const r = this.resource(name);
    const old = found(await this.table(r).findUnique({ where: { id } })) as Row;
    const data = await this.prepare(name, parse(r.schema.partial(), body) as Row, old);
    const row = await this.table(r).update({ where: { id }, data });
    if (data.is_default) await this.onlyDefault(name, row);
    await this.done(admin, "updated", name, r, row, { fields: Object.keys(data) });
    return row;
  }

  @Delete("records/:name/:id")
  async remove(@Param("name") name: string, @Param("id") id: string, @User() admin: users) {
    const r = this.resource(name);
    const row = found(await this.table(r).findUnique({ where: { id } })) as Row;
    if (name === "models") await this.unused(row.name);
    await this.table(r).delete({ where: { id } });
    await this.done(admin, "deleted", name, r, row);
    return { message: "Deleted." };
  }

  private async prepare(name: string, data: Row, old: Row | null): Promise<Row> {
    if (name === "models") {
      if (data.name && data.name !== old?.name && (await this.db.ai_models.count({ where: { name: data.name } }))) throw invalid({ name: "This model is already in the list." });
      if (old && (data.active === false || (data.name && data.name !== old.name) || (data.kind && data.kind !== old.kind))) await this.unused(old.name);
      if (data.name && data.name !== old?.name) return { ...data, tested_at: null, test_result: null };
    }
    if (name === "incidents" && data.state && data.state !== old?.state) return { ...data, resolved_at: data.state === "resolved" ? new Date() : null };
    if (name === "stories" && ({ ...old, ...data } as Row).published && !({ ...old, ...data } as Row).consent) throw invalid({ published: "Publish a story only after the customer agreed in writing." });
    return data;
  }

  private async onlyDefault(name: string, row: Row): Promise<void> {
    if (name === "models" && row.is_default) await this.db.ai_models.updateMany({ where: { kind: row.kind, id: { not: row.id } }, data: { is_default: false } });
  }

  private async unused(name: string): Promise<void> {
    const s = await this.platform.settings();
    const routed = await this.db.ai_feature_routes.count({ where: { OR: [{ default_model: name }, { fallback_model: name }] } });
    if (routed || [s.text_model, s.reasoning_model, s.image_model, s.ai_economy_text_model, s.ai_economy_image_model, ...Object.values(s.feature_models)].includes(name)) throw new ApiError(422, "This model is in use. Choose another one in its place first.");
  }

  private resource(name: string): PlatformResource {
    return found(Object.hasOwn(PLATFORM_RESOURCES, name) ? PLATFORM_RESOURCES[name] : null);
  }

  private table(r: PlatformResource) {
    return this.db[r.model] as unknown as Record<"findMany" | "findUnique" | "count" | "create" | "update" | "delete", (args: object) => Promise<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  private async done(admin: users, action: string, name: string, r: PlatformResource, row: Row, details?: object): Promise<void> {
    await this.platform.changed();
    await this.platform.log(admin, action, name, row.id, String(row[r.label] ?? ""), details);
  }
}
