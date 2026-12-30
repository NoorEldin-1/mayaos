import { Injectable, Logger } from "@nestjs/common";
import type { Prisma, reputation_sources } from "@prisma/client";
import { Db } from "../../common/db";
import { ApiError, cut } from "../../common/http";
import { Channels } from "../../marketing/content/channels.service";
import { platformOf } from "../../marketing/content/platforms";
import { type Comment, PageDesk } from "../../marketing/engagement/page.service";
import { refuse } from "../actions/registry";

/** What it is called elsewhere. */
const SAME: Record<string, string> = { google_reviews: "google", gbp: "google", twitter: "x", appstore: "app_store" };
/** Where comments can be read from. */
const READABLE = ["facebook", "instagram"];
const MOST = 50;
const POSTS = 10;
const CARDS = 5;

export interface SourceInput { platform: string; name: string; config?: Record<string, unknown> | null; keywords?: string[] | null; is_active?: boolean | null }
export type SyncState = "synced" | "failed" | "needs_connection" | "by_hand";
interface Synced { source_id: string; platform: string; name: string; state: SyncState; new: number; error?: string }
type Found = Prisma.reputation_itemsCreateManyInput & { external_id: string; replied: boolean };

/** The places people write about the business, and reading those that let us. */
@Injectable()
export class ReputationSources {
  private readonly log = new Logger("reputation");

  constructor(private readonly db: Db, private readonly desk: PageDesk, private readonly channels: Channels) {}

  async list(org: string) {
    const [rows, counts, here] = await Promise.all([
      this.db.reputation_sources.findMany({ where: { organization_id: org }, orderBy: { created_at: "desc" } }),
      this.db.reputation_items.groupBy({ by: ["source_id"], where: { organization_id: org, source_id: { not: null } }, _count: { _all: true } }), this.channels.list(org),
    ]);
    return rows.map((s) => ({
      source_id: s.id, platform: s.platform, name: s.name, keywords: s.keywords, is_active: s.is_active, last_synced_at: s.last_synced_at, error_count: s.error_count, last_error: s.last_error,
      mentions: counts.find((c) => c.source_id === s.id)?._count._all ?? 0, reading: reading(s.platform, here),
    }));
  }

  async add(org: string, input: SourceInput): Promise<{ id: string; name: string; existing: boolean }> {
    const name = cut(input.name.trim(), 200);
    const said = input.platform.trim().toLowerCase();
    if (!name || !said) throw refuse("MISSING_FIELDS", "Say which platform it is, and give it a name.");
    const platform = Object.hasOwn(SAME, said) ? SAME[said] : said;
    const old = await this.db.reputation_sources.findFirst({ where: { organization_id: org, platform, name: { equals: name, mode: "insensitive" } } });
    if (old) return { id: old.id, name, existing: true };
    if ((await this.db.reputation_sources.count({ where: { organization_id: org } })) >= MOST) throw refuse("TOO_MANY_SOURCES", "You can follow 50 places at most. Remove one first.");
    const keywords = [...new Set((input.keywords ?? []).map((k) => k.trim()).filter(Boolean))];
    const row = await this.db.reputation_sources.create({ data: { organization_id: org, platform, name, config: (input.config ?? undefined) as Prisma.InputJsonObject | undefined, keywords, is_active: input.is_active ?? true } });
    return { id: row.id, name, existing: false };
  }

  /** What was read from it stays. */
  async remove(org: string, id: string): Promise<reputation_sources> {
    const row = await this.db.reputation_sources.findFirst({ where: { id, organization_id: org } });
    if (!row) throw refuse("SOURCE_NOT_FOUND", "This source is not here.");
    await this.db.$transaction([this.db.reputation_items.updateMany({ where: { organization_id: org, source_id: id }, data: { source_id: null } }), this.db.reputation_sources.delete({ where: { id } })]);
    return row;
  }

  /** One place that does not answer never stops the others. */
  async sync(org: string): Promise<Synced[]> {
    const rows = await this.db.reputation_sources.findMany({ where: { organization_id: org, is_active: true }, orderBy: { created_at: "asc" } });
    const here = await this.channels.list(org);
    const done: Synced[] = [];
    for (const s of rows) {
      const told = { source_id: s.id, platform: s.platform, name: s.name, new: 0 };
      const state = reading(s.platform, here);
      if (state !== "synced") {
        done.push({ ...told, state });
        continue;
      }
      try {
        const count = await this.keep(org, s, await this.comments(org, s));
        await this.db.reputation_sources.updateMany({ where: { id: s.id }, data: { last_synced_at: new Date(), error_count: 0, last_error: null } });
        done.push({ ...told, state, new: count });
      } catch (e) {
        const error = e instanceof ApiError ? e.message : "This place did not answer. Try again later.";
        if (!(e instanceof ApiError)) this.log.warn(`source ${s.id}: ${(e as Error).message}`);
        await this.db.reputation_sources.updateMany({ where: { id: s.id }, data: { error_count: { increment: 1 }, last_error: cut(error, 500) } });
        done.push({ ...told, state: "failed", error });
      }
    }
    return done;
  }

  /** What others wrote under the latest posts of the connected accounts. */
  private async comments(org: string, source: reputation_sources): Promise<Found[]> {
    const cards = (await this.channels.cards(org)).filter((c) => platformOf(c.identifier) === source.platform).slice(0, CARDS);
    const all: Found[] = [];
    for (const card of cards) {
      const feed = await this.desk.feed(org, source.platform, card.id);
      if (!feed.page) throw refuse("MISSING_EXTERNAL_CREDS", "Choose the page of this account in Integrations first.");
      for (const post of feed.posts.filter((p) => p.commentCount > 0).slice(0, POSTS)) {
        const { comments } = await this.desk.comments(org, source.platform, post.id, card.id);
        for (const top of comments) for (const c of [top, ...top.replies]) if (!c.fromPage && worth(c.text, source.keywords)) all.push(item(org, source, c, answered(c, top), post.permalink));
      }
    }
    return all;
  }

  private async keep(org: string, source: reputation_sources, rows: Found[]): Promise<number> {
    if (!rows.length) return 0;
    const { count } = await this.db.reputation_items.createMany({ data: rows, skipDuplicates: true });
    // Answered on the page since the last time.
    const answered = rows.filter((r) => r.replied).map((r) => r.external_id);
    if (answered.length) await this.db.reputation_items.updateMany({ where: { organization_id: org, source: source.platform, external_id: { in: answered }, replied: false }, data: { replied: true } });
    return count;
  }
}

const reading = (platform: string, here: string[]): SyncState => (READABLE.includes(platform) ? (here.includes(platform) ? "synced" : "needs_connection") : platform === "google" ? "needs_connection" : "by_hand");
/** A heart says nothing that could be read. */
function worth(text: string, keywords: string[]): boolean {
  if ((text.match(/\p{L}/gu)?.length ?? 0) < 3) return false;
  const low = text.toLowerCase();
  return !keywords.length || keywords.some((k) => low.includes(k.toLowerCase()));
}
const answered = (c: Comment, top: Comment): boolean => top.replies.some((r) => r.fromPage && String(r.createdAt ?? "") >= String(c.createdAt ?? ""));
function item(organization_id: string, source: reputation_sources, c: Comment, replied: boolean, url: string | null): Found {
  const at = new Date(c.createdAt ?? "");
  return { organization_id, source: source.platform, source_id: source.id, external_id: c.id, author: c.author && cut(c.author, 255), content: cut(c.text, 5000), posted_at: Number.isNaN(at.getTime()) ? new Date() : at, replied, url };
}
