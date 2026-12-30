import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import type { integrations, Prisma, users } from "@prisma/client";
import type { Request, Response } from "express";
import { z } from "zod";
import { PlatformAdmin, User } from "../auth/context";
import { loadPlans } from "../billing/plans";
import { round2 } from "../business/support";
import { monthStart } from "../business/usage.service";
import { Db } from "../common/db";
import { cut, found, invalid, literal, pageOf, paginated, parse, pick } from "../common/http";
import { ConnectService } from "../integrations/connect.service";
import { env } from "../integrations/meta/graph";
import { NEEDS } from "../integrations/needs";
import { Registry } from "../integrations/registry";
import { Licenses, SECTION_KEYS, SECTION_NAMES } from "../licensing/licenses.service";
import { isMessaging } from "../messaging/messaging";
import { PlatformActivity } from "./activity.service";
import { type Customer, Customers } from "./customers.service";
import { Impersonation } from "./impersonation.service";
import { PlatformService } from "./platform.service";
import { StatusService } from "./status.service";

const text = (value: unknown): string => (typeof value === "string" ? value : "");
/** Their answers are signed with the secret of the app; without it nothing they send is accepted. */
const SIGNED = ["whatsapp", "messenger", "instagram_dm"];

/** The rooms of the platform admin that look over all workspaces at once. */
@PlatformAdmin()
@Controller("api/admin")
export class PlatformRoomsController {
  constructor(
    private readonly db: Db, private readonly platform: PlatformService, private readonly customers: Customers, private readonly activity: PlatformActivity, private readonly status: StatusService, private readonly impersonation: Impersonation,
    private readonly licenses: Licenses, private readonly connect: ConnectService, private readonly registry: Registry,
  ) {}

  @Get("overview")
  async overview() {
    const [all, spent, users, health, recent] = await Promise.all([
      this.customers.all(), this.db.ai_usage.aggregate({ _sum: { cost: true } }), this.db.users.count(), this.status.report(), this.db.platform_log.findMany({ orderBy: { created_at: "desc" }, take: 8 }),
    ]);
    const mrr = round2(all.reduce((sum, c) => sum + c.money.mrr, 0));
    // A free workspace is no customer who should have paid, so only a limit that ran out counts there.
    const worrying = all.filter((c) => (c.money.mrr > 0 && c.money.margin < 0) || c.money.percent === 100);
    return {
      stats: {
        workspaces: all.length, new_this_month: all.filter((c) => c.created_at && c.created_at >= monthStart()).length, mrr, arr: round2(mrr * 12), active: all.filter((c) => c.money.mrr > 0).length, trialing: all.filter((c) => c.status === "trialing").length,
        ai_cost: Number(spent._sum.cost ?? 0), users,
      },
      alerts: worrying.sort((a, b) => a.money.margin - b.money.margin).slice(0, 12).map((c) => ({ id: c.id, name: c.name, kind: c.money.mrr > 0 && c.money.margin < 0 ? "unprofitable" : "exhausted", ...pick(c.money, ["mrr", "cost", "margin", "percent"]) })),
      newest: all.slice(0, 6).map(brief), recent: recent.map((r) => pick(r, ["id", "action", "entity", "label", "user_email", "created_at"])),
      problems: [...health.parts.filter((p) => !p.ok).map((p) => p.part as string), ...("background" in health && health.background === false ? ["background"] : [])],
    };
  }

  /** The same list for the accounts and for the money. */
  @Get("customers")
  async list(@Query() query: Record<string, unknown>) {
    const [q, status] = [cut(text(query.q).trim(), 100).toLowerCase(), text(query.status)];
    const all = await this.customers.all();
    const shown = all.filter((c) => (!status || c.status === status) && (!q || c.id === q || `${c.name} ${c.owner?.email ?? ""}`.toLowerCase().includes(q)));
    const page = pageOf(query.page);
    const total = (pickOne: (c: Customer) => number) => round2(all.reduce((sum, c) => sum + pickOne(c), 0));
    return { ...paginated(shown.slice((page - 1) * 25, page * 25).map(brief), page, 25, shown.length), stats: { mrr: total((c) => c.money.mrr), cost: total((c) => c.money.cost), margin: total((c) => c.money.margin), at_risk: all.filter((c) => c.money.health !== "ok").length } };
  }

  /** Which section is open in which workspace. */
  @Get("sections")
  async sections(@Query() query: Record<string, unknown>) {
    const q = cut(text(query.q).trim(), 100);
    const where: Prisma.organizationsWhereInput = q ? { OR: [{ name: { contains: literal(q), mode: "insensitive" } }, { id: q }] } : {};
    const page = pageOf(query.page);
    const [rows, total] = await Promise.all([this.db.organizations.findMany({ where, orderBy: { created_at: "desc" }, skip: (page - 1) * 25, take: 25, select: { id: true, name: true, subscription_tier: true } }), this.db.organizations.count({ where })]);
    const data = await Promise.all(rows.map(async (r) => ({ ...r, sections: await this.licenses.verdicts(r.id) })));
    return { ...paginated(data, page, 25, total), sections: SECTION_KEYS.map((key) => ({ key, name: SECTION_NAMES[key] })) };
  }

  @Post("tenants")
  async create(@Body() body: unknown, @User() admin: users) {
    const data = parse(z.object({
      name: z.string({ error: "Write the name." }).trim().min(1, "Write the name.").max(160), owner_email: z.string({ error: "The email field must be a valid email address." }).trim().toLowerCase().max(255).pipe(z.email("The email field must be a valid email address.")),
      owner_name: z.string().trim().max(160).nullish(), plan: z.string().max(30).nullish(), all_sections: z.boolean().nullish(),
    }), body);
    if (data.plan && data.plan !== "FREE" && !Object.hasOwn(await loadPlans(this.db), data.plan)) throw invalid({ plan: "Choose a plan from the list." });
    const { org, link } = await this.customers.create({ name: data.name, email: data.owner_email, person: data.owner_name ?? null, plan: data.plan ?? null, all: Boolean(data.all_sections) }, admin);
    await this.platform.log(admin, "created", "tenants", org.id, org.name, { owner: data.owner_email, plan: org.subscription_tier });
    return { id: org.id, name: org.name, link };
  }

  @Post("tenants/:id/impersonate")
  @HttpCode(200)
  async enter(@Param("id") id: string, @User() admin: users, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return { message: await this.impersonation.startIn(admin, id, req, res) };
  }

  @Get("tenants/:id/money")
  async money(@Param("id") id: string) {
    const customer = found((await this.customers.all()).find((c) => c.id === id));
    const month = { organization_id: id, created_at: { gte: monthStart() } };
    const [website, calls] = await Promise.all([this.db.ai_usage.aggregate({ where: { ...month, function_name: { startsWith: "ai-website-" } }, _sum: { cost: true } }), this.db.ai_usage.groupBy({ by: ["user_id"], where: month, _count: { _all: true } })]);
    return { ...customer.money, status: customer.status, website_spent: Number(website._sum.cost ?? 0), requests: Object.fromEntries(calls.filter((c) => c.user_id).map((c) => [c.user_id, c._count._all])) };
  }

  @Get("tenants/:id/activity")
  async history(@Param("id") id: string) {
    found(await this.db.organizations.findFirst({ where: { id }, select: { id: true } }));
    return { rows: await this.activity.of(id) };
  }

  @Get("activity")
  feed() {
    return this.activity.feed();
  }

  @Get("agent-activity")
  agent() {
    return this.activity.agent();
  }

  /* ── Connections ────────────────────────────────────────────────────── */

  @Get("connections")
  async connections(@Query() query: Record<string, unknown>) {
    const [q, provider] = [cut(text(query.q).trim(), 100), text(query.provider)];
    const match = { contains: literal(q), mode: "insensitive" as const };
    const where: Prisma.integrationsWhereInput = { organization: { deleted_at: null }, ...(q ? { OR: [{ name: match }, { username: match }, { organization: { name: match } }] } : {}), ...(provider ? { identifier: provider } : {}) };
    const page = pageOf(query.page);
    const [rows, total, kinds] = await Promise.all([
      this.db.integrations.findMany({ where, orderBy: { created_at: "desc" }, skip: (page - 1) * 25, take: 25, include: { organization: { select: { id: true, name: true } } } }), this.db.integrations.count({ where }), this.db.integrations.groupBy({ by: ["identifier"], _count: { _all: true } }),
    ]);
    return { ...paginated(rows.map((r) => ({ ...pick(r, ["id", "name", "username", "identifier", "token_expiration", "last_error", "created_at", "organization"]), ...this.ready(r) })), page, 25, total), providers: kinds.map((k) => ({ key: k.identifier, count: k._count._all })) };
  }

  /** Signs an account out of a workspace, as its own admin could. */
  @Post("connections/:id/revoke")
  @HttpCode(200)
  async revoke(@Param("id") id: string, @User() admin: users) {
    const row = found(await this.db.integrations.findFirst({ where: { id }, include: { organization: { select: { name: true } } } }));
    const { organization, ...card } = row;
    await this.connect.remove(card);
    await this.platform.log(admin, "revoked", "connections", id, row.name, { provider: row.identifier, workspace: organization.name });
    return { message: "Disconnected." };
  }

  /** Whether customers can be answered through it and can reach us. Nobody outside is asked. Null: it carries no messages. */
  private ready(row: integrations): { state: "connected" | "expired" | "off"; send: boolean | null; receive: boolean | null; why: string | null } {
    const state = row.disabled ? "off" : row.status === "expired" || !(row.access_token || row.refresh_token) ? "expired" : "connected";
    const provider = this.registry.has(row.identifier) ? this.registry.get(row.identifier) : null;
    if (!provider || !isMessaging(provider)) return { state, send: null, receive: null, why: null };
    const send = state === "connected";
    const signed = !SIGNED.includes(row.identifier) || Boolean(env(...NEEDS[row.identifier][1]));
    return { state, send, receive: send && signed && Boolean(row.provider_identifier), why: !send ? state : !signed ? "app_secret" : !row.provider_identifier ? "no_account" : null };
  }
}

const brief = (c: Customer) => ({ ...pick(c, ["id", "name", "subscription_tier", "status", "suspended_at", "created_at", "owner", "seats"]), ...c.money });
