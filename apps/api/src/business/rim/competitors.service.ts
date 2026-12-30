import { Injectable } from "@nestjs/common";
import type { competitors, Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { type ActionContext, refuse } from "../actions/registry";
import { isoDay, settingsOf } from "../support";
import { COMPETITION, RIM, SIZES } from "./config";
import { RimGovernance } from "./governance.service";
import { RimLearning } from "./learning.service";
import { RimMind } from "./mind.service";
import { RimSettings } from "./settings.service";

type Text = string | null | undefined;
export interface NewRival { name?: Text; url?: Text; domain?: Text; pricing_url?: Text; override_metadata?: { competition_type?: Text; size_match?: Text; region_match?: boolean | null; pricing_url?: Text } | null }
const LIVE = ["detected", "pending_approval", "executing"];
const COMING = ["predicted", "pending_approval"];
const suggestion = z.object({ name: z.string().trim().min(1), domain: z.string().trim().catch(""), competition_type: z.enum(COMPETITION).catch("direct"), relevance_score: z.coerce.number().catch(0).transform((n) => Math.max(0, Math.min(1, n))), size_match: z.enum(SIZES).catch("similar") });
const suggested = z.object({ candidates: z.array(z.unknown()).catch([]).transform((all) => all.flatMap((x) => { const read = suggestion.safeParse(x); return read.success ? [read.data] : []; })) });

const among = <T extends string>(all: readonly T[], value: Text): T | undefined => all.find((x) => x === value);
/** "https://www.Rival.com/about" and "rival.com" are the same place. */
export function domainOf(text: Text): string | null {
  const said = text?.trim().toLowerCase();
  if (!said) return null;
  try {
    const { hostname } = new URL(/^https?:\/\//.test(said) ? said : `https://${said}`);
    return hostname.includes(".") ? hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
}
const secure = (url: Text): string | null => {
  if (!url?.trim()) return null;
  if (!/^https:\/\/[^\s]+\.[^\s]+$/i.test(url.trim()) || url.length > 500) throw refuse("INVALID_PRICING_URL", "The address of the prices has to start with https://.");
  return url.trim();
};

/** The businesses that are watched. The same list the Google page of the website section compares with. */
@Injectable()
export class RimCompetitors {
  constructor(private readonly db: Db, private readonly mind: RimMind, private readonly settings: RimSettings, private readonly governance: RimGovernance, private readonly learning: RimLearning) {}

  async list(org: string, input: { include_inactive?: boolean | null; sort_by?: string | null; limit: number; offset: number }) {
    const where = { organization_id: org, ...(input.include_inactive ? {} : { is_active: true }) };
    const orderBy: Prisma.competitorsOrderByWithRelationInput[] = [input.sort_by === "name" ? { name: "asc" } : input.sort_by === "recent_activity" ? { updated_at: "desc" } : { relevance_score: { sort: "desc", nulls: "last" } }, { id: "asc" }];
    const [total_count, rows] = await Promise.all([this.db.competitors.count({ where }), this.db.competitors.findMany({ where, orderBy, take: input.limit, skip: input.offset })]);
    const of = { competitor_id: { in: rows.map((r) => r.id) } };
    const [crises, prices, strikes] = await Promise.all([
      this.db.rim_competitor_events.groupBy({ by: ["competitor_id"], where: { ...of, status: { in: LIVE } }, _count: { _all: true } }), this.db.rim_competitor_prices.groupBy({ by: ["competitor_id"], where: { ...of, status: "pending_approval" }, _count: { _all: true } }),
      this.db.rim_strike_predictions.findMany({ where: { ...of, status: { in: COMING }, predicted_date: { gte: new Date() } }, orderBy: { predicted_date: "desc" }, select: { competitor_id: true, predicted_date: true } }),
    ]);
    const next = new Map(strikes.map((s) => [s.competitor_id, isoDay(s.predicted_date)]));
    const times = (all: { competitor_id: string | null; _count: { _all: number } }[], id: string): number => all.find((x) => x.competitor_id === id)?._count._all ?? 0;
    const shown = rows.map((c) => ({
      id: c.id, name: c.name, domain: c.domain ?? domainOf(c.website), pricing_url: c.pricing_url, competition_type: c.competition_type, relevance_score: c.relevance_score, size_match: c.size_match, auto_discovered: c.auto_discovered, confirmed: c.confirmed, is_active: c.is_active,
      monitoring_state: { last_review_scan: c.last_review_scan, last_pricing_scan: c.last_pricing_scan, active_crises_count: times(crises, c.id), pending_price_events: times(prices, c.id), upcoming_predicted_strike: next.get(c.id) ?? null },
    }));
    return { status: "ok", competitors: shown, total_count };
  }

  /** One that is here already is confirmed, watched again, or given its price page. */
  async add(org: string, input: NewRival) {
    const domain = domainOf(input.url) ?? domainOf(input.domain);
    const label = domain?.split(".")[0] ?? "";
    const name = cut(input.name?.trim() || label.charAt(0).toUpperCase() + label.slice(1), 200);
    if (!name) throw refuse("MISSING_NAME_OR_URL", "Write the name of the competitor or the address of their website.");
    const meta = input.override_metadata;
    const pricing_url = secure(input.pricing_url ?? meta?.pricing_url);
    const same = (await this.db.competitors.findMany({ where: { organization_id: org } })).find((c) => c.name.toLowerCase() === name.toLowerCase() || (domain !== null && (c.domain ?? domainOf(c.website)) === domain));
    if (same) {
      const competitor_status = !same.is_active ? "reactivated" : !same.confirmed ? "confirmed" : pricing_url && pricing_url !== same.pricing_url ? "updated" : "duplicate";
      if (competitor_status !== "duplicate") await this.db.competitors.update({ where: { id: same.id }, data: { is_active: true, confirmed: true, ...(pricing_url ? { pricing_url } : {}), ...(domain && !same.domain ? { domain } : {}) } });
      return { status: "ok", id: same.id, name: same.name, tracked_competitor_id: same.id, competitor_status };
    }
    const { manual_competitors: most } = await this.settings.features(org);
    if (most !== null && (await this.db.competitors.count({ where: { organization_id: org, is_manually_added: true } })) >= most) {
      throw refuse("MANUAL_LIMIT_REACHED", most ? "Your plan watches no more competitors than these. Remove one first." : "Your plan does not include watching competitors.", { limit: most });
    }
    const row = await this.db.competitors.create({
      data: {
        organization_id: org, name, domain, website: domain && `https://${domain}`, pricing_url, competition_type: among(COMPETITION, meta?.competition_type) ?? "direct", size_match: among(SIZES, meta?.size_match) ?? "similar", region_match: meta?.region_match ?? true,
        relevance_score: 0.7, is_manually_added: true,
      },
    });
    return { status: "ok", id: row.id, name: row.name, tracked_competitor_id: row.id, competitor_status: "added", competitor: { name: row.name, domain: row.domain, competition_type: row.competition_type } };
  }

  async remove(ctx: ActionContext, input: { competitor_id?: Text; mode?: Text; discard_reason?: Text }) {
    const org = ctx.organizationId;
    const row: competitors | null = input.competitor_id ? await this.db.competitors.findFirst({ where: { id: input.competitor_id, organization_id: org } }) : null;
    if (!row) throw refuse("COMPETITOR_NOT_FOUND", "This competitor is not here.");
    const about = { status: "ok", id: row.id, name: row.name, tracked_competitor_id: row.id };
    if (input.mode !== "permanent_discard") {
      await this.db.competitors.update({ where: { id: row.id }, data: { is_active: false } });
      return { ...about, mode_applied: "soft_deactivate", history_retained: true };
    }
    const reason = input.discard_reason?.trim() ?? "";
    if (reason.length < 5) throw refuse("INVALID_INPUT", "Say in a few words why, so that it is not suggested again.", { field: "discard_reason" });
    await this.db.rim_discarded_competitors.create({ data: { organization_id: org, name: row.name, domain: row.domain ?? domainOf(row.website), discard_reason: cut(reason, 500), discarded_by: ctx.me?.user.id } });
    if (row.auto_discovered) await this.learning.record(org, "competitor_auto_discovery", row.id, "tenant_rejected", { tags: [row.size_match, row.competition_type] });
    // What was seen of them goes too; a request that still waits finds nothing to carry out.
    const of = { where: { competitor_id: row.id, organization_id: org } };
    await this.db.$transaction([this.db.rim_competitor_events.deleteMany(of), this.db.rim_competitor_prices.deleteMany(of), this.db.rim_strike_predictions.deleteMany(of), this.db.competitors.delete({ where: { id: row.id } })]);
    return { ...about, mode_applied: "permanent_discard", history_retained: false, discarded_at: new Date().toISOString() };
  }

  /** The AI names who it knows of. Nobody checked them, and that is what is said about them until a person does. */
  async discover(ctx: ActionContext) {
    const org = ctx.organizationId;
    const { auto_competitors: cap } = await this.settings.features(org);
    if (cap !== null && cap <= 0) throw refuse("DISCOVERY_NOT_IN_PLAN", "This is not part of your plan. Upgrade to use it.");
    return this.governance.alone(org, "competitor_auto_discovery", async () => {
      const [all, discarded, own, settings] = await Promise.all([
        this.db.competitors.findMany({ where: { organization_id: org } }), this.db.rim_discarded_competitors.findMany({ where: { organization_id: org } }),
        this.db.organizations.findUniqueOrThrow({ where: { id: org }, select: { name: true, brand_name: true, industry: true, region: true, city: true, description: true, website: true } }), settingsOf(this.db, org),
      ]);
      const room = cap === null ? Infinity : cap - all.filter((c) => c.auto_discovered).length;
      const nothing = { status: "ok", candidates_found: 0, newly_added: 0, unverified: true, added: [] as object[] };
      if (room <= 0) return { ...nothing, reason: "limit_reached", ai_failure: false };
      const about = settings.about ?? own.description;
      if (!own.industry && !about) throw refuse("INSUFFICIENT_DATA", "Say first what your business does, in the settings of the workspace.");
      await this.mind.limit(ctx);
      const { answer, error } = await this.mind.json(ctx, "competitor_discovery",
        `Name real businesses that likely compete with this one, only those you know of. A person will check them. Leave the domain empty when you are not sure of it. Respond ONLY as JSON: {"candidates":[{"name":"","domain":"","competition_type":"${COMPETITION.join("|")}","relevance_score":0.0,"size_match":"${SIZES.join("|")}"}]} with relevance_score from 0 to 1.`,
        { business: own.brand_name ?? own.name, industry: own.industry, place: own.city ?? own.region ?? settings.country, about: about && cut(about, 1000) }, suggested, { temperature: 0.3, maxTokens: 1500 });
      if (!answer) return { ...nothing, ai_failure: true, ai_error: error };
      const skip = new Set([own.name, own.brand_name, domainOf(own.website), ...all.flatMap((c) => [c.name, c.domain ?? domainOf(c.website)]), ...discarded.flatMap((d) => [d.name, d.domain])].flatMap((x) => (x ? [x.toLowerCase()] : [])));
      const added: object[] = [];
      for (const c of answer.candidates.sort((a, b) => b.relevance_score - a.relevance_score)) {
        if (added.length >= room) break;
        const domain = domainOf(c.domain);
        if (c.relevance_score < RIM.discovery.relevance || skip.has(c.name.toLowerCase()) || (domain && skip.has(domain))) continue;
        const row = await this.db.competitors.create({ data: { organization_id: org, name: cut(c.name, 200), domain, website: domain && `https://${domain}`, competition_type: c.competition_type, relevance_score: c.relevance_score, size_match: c.size_match, auto_discovered: true, confirmed: false } });
        skip.add(c.name.toLowerCase());
        if (domain) skip.add(domain);
        added.push({ competitor_id: row.id, name: row.name, relevance_score: row.relevance_score, requires_tenant_review: true });
      }
      await this.db.rim_config.update({ where: { organization_id: org }, data: { last_discovery_at: new Date() } });
      return { ...nothing, candidates_found: answer.candidates.length, newly_added: added.length, added, ai_failure: false, note: "Nobody checked these. Confirm the ones that are right." };
    });
  }
}
