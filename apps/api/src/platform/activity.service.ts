import { Injectable } from "@nestjs/common";
import { cut } from "../common/http";
import { Db } from "../common/db";

export const FEED_TYPES = ["audit", "ai", "message", "blocked", "mail", "request", "error"] as const;
export interface FeedRow {
  id: string;
  type: (typeof FEED_TYPES)[number];
  at: Date;
  summary: string;
  by: string | null;
  workspace: string | null;
  status: string | null;
  detail: Record<string, unknown> | null;
}
type Raw = Omit<FeedRow, "by" | "workspace"> & { user_id?: string | null; by?: string | null; organization_id?: string | null };

const PER_SOURCE = 150;
const EVENTS = 300;
const MOST = 500;

/** Everything that happened on the platform in one list: what people did, what the AI was asked, what went out, and what broke. */
@Injectable()
export class PlatformActivity {
  constructor(private readonly db: Db) {}

  async feed() {
    const latest = { orderBy: { created_at: "desc" as const }, take: PER_SOURCE };
    const [platform, workspace, ai, sends, events] = await Promise.all([
      this.db.platform_log.findMany(latest), this.db.activity_log.findMany(latest), this.db.ai_usage.findMany(latest), this.db.send_log.findMany(latest), this.db.system_events.findMany({ ...latest, take: EVENTS }),
    ]);
    const rows: Raw[] = [
      ...platform.map((r) => ({ id: r.id, type: "audit" as const, at: r.created_at, summary: [r.entity, r.action, r.label].filter(Boolean).join(" · "), by: r.user_email, organization_id: ["tenants", "licenses"].includes(r.entity) ? r.entity_id : null, status: null, detail: r.details as Record<string, unknown> | null })),
      ...workspace.map((r) => ({ id: r.id, type: "audit" as const, at: r.created_at, summary: [r.entity, r.action, r.label].filter(Boolean).join(" · "), user_id: r.user_id, organization_id: r.organization_id, status: null, detail: null })),
      ...ai.map((r) => ({ id: r.id, type: "ai" as const, at: r.created_at, summary: [r.function_name ?? r.feature, r.skill, r.model].filter(Boolean).join(" · "), user_id: r.user_id, organization_id: r.organization_id, status: null, detail: { tokens: r.input_tokens + r.output_tokens, images: r.images, cost: r.cost === null ? null : Number(r.cost) } })),
      ...sends.map((r) => ({ id: r.id, type: r.status === "blocked" ? ("blocked" as const) : ("message" as const), at: r.created_at, summary: `${r.channel} → ${r.recipient}`, organization_id: r.organization_id, status: r.status, detail: r.reason || r.error_code || r.detail ? { reason: r.reason, code: r.error_code, detail: r.detail } : null })),
      ...events.map((r) => ({
        id: r.id, type: r.type === "mail_sent" ? ("mail" as const) : (r.type as "request" | "error"), at: r.created_at, summary: r.summary, user_id: r.user_id, organization_id: r.organization_id, status: r.status === null ? null : String(r.status),
        detail: { ...(r.duration_ms === null ? {} : { ms: r.duration_ms }), ...(r.ip ? { ip: r.ip } : {}), ...(r.type === "error" && r.path ? { request: `${r.method} ${r.path}` } : {}), ...(r.meta as object | null) },
      })),
    ];
    const shown = await this.named(rows.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, MOST));
    const count = (type: string) => shown.filter((r) => r.type === type).length;
    return { rows: shown, stats: { total: shown.length, ...Object.fromEntries(FEED_TYPES.map((t) => [t, count(t)])) } };
  }

  /** What the agent did in every workspace, step by step. */
  async agent() {
    const actions = await this.db.agent_actions.findMany({ where: { status: { in: ["executed", "partial", "failed"] } }, orderBy: { created_at: "desc" }, take: 200 });
    type Step = { tool: string; label: string; status: string; about?: string | null; text?: string | null; detail?: string };
    const rows = actions.flatMap((a) => ((a.results ?? []) as unknown as Step[]).map((s, i) => ({
      id: `${a.id}:${i}`, type: "agent", at: a.created_at, summary: cut(s.detail ?? s.about ?? s.text ?? "", 300), user_id: a.user_id, organization_id: a.organization_id, status: s.status, detail: { tool: s.tool, label: s.label, risk: a.risk } as Record<string, unknown>,
    })));
    const shown = await this.named(rows);
    const count = (status: string) => shown.filter((r) => r.status === status).length;
    return { rows: shown, stats: { total: shown.length, executed: count("executed"), failed: count("failed"), refused: count("refused") } };
  }

  /** The last things that happened to one workspace, by its own people and by the platform. */
  async of(organizationId: string) {
    const latest = { orderBy: { created_at: "desc" as const }, take: 50 };
    const [platform, own] = await Promise.all([this.db.platform_log.findMany({ where: { entity_id: organizationId }, ...latest }), this.db.activity_log.findMany({ where: { organization_id: organizationId }, ...latest })]);
    const rows = [
      ...platform.map((r) => ({ id: r.id, at: r.created_at, action: r.action, entity: r.entity, label: r.label, by: r.user_email, platform: true })),
      ...own.map((r) => ({ id: r.id, at: r.created_at, action: r.action, entity: r.entity, label: r.label, user_id: r.user_id, platform: false })),
    ];
    return this.named(rows.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 50));
  }

  private async named<T extends { user_id?: string | null; by?: string | null; organization_id?: string | null }>(rows: T[]) {
    const ids = (key: "user_id" | "organization_id") => [...new Set(rows.map((r) => r[key]).filter((v): v is string => Boolean(v)))];
    const [people, places] = await Promise.all([
      this.db.users.findMany({ where: { id: { in: ids("user_id") }, deleted_at: undefined }, select: { id: true, email: true } }), this.db.organizations.findMany({ where: { id: { in: ids("organization_id") }, deleted_at: undefined }, select: { id: true, name: true } }),
    ]);
    const [emailOf, nameOf] = [new Map(people.map((p) => [p.id, p.email])), new Map(places.map((p) => [p.id, p.name]))];
    return rows.map((r) => ({ ...r, by: r.by ?? (r.user_id ? (emailOf.get(r.user_id) ?? null) : null), workspace: r.organization_id ? (nameOf.get(r.organization_id) ?? null) : null }));
  }
}
