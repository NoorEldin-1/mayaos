import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { Events } from "../business/events";
import { Db } from "../common/db";
import { cut } from "../common/http";
import { Cache } from "../common/redis";
import type { Json } from "../integrations/meta/graph";
import { scrub } from "./failures";

const MONTH = 30 * 86_400;
type Platform = "facebook" | "instagram";
interface News {
  type: string;
  /** What it is about, so the same news is told once. */
  about: string;
  text: string;
}

/** What people do in public on a Page or an Instagram account, told to the admins of its workspace. */
@Injectable()
export class Engagement {
  constructor(private readonly db: Db, private readonly cache: Cache, private readonly events: Events) {}

  async capture(platform: Platform, accountId: string, changes: Json[]): Promise<void> {
    const news = changes.map((c) => newsOf(platform, String(c.field ?? ""), (c.value ?? {}) as Json, accountId)).filter((n) => n !== null);
    const names = platform === "facebook" ? changes.flatMap((c) => authorOf(c, accountId)) : [];
    if (!accountId || (!news.length && !names.length)) return;
    for (const organization_id of await this.owners(platform, accountId)) {
      // Facebook hides who wrote a comment when it is read later: this is the only moment the name is told.
      for (const { comment_id, ...row } of names) {
        await this.db.comment_records.upsert({ where: { organization_id_platform_comment_id: { organization_id, platform, comment_id } }, create: { organization_id, platform, comment_id, ...row }, update: row });
      }
      for (const n of news) await this.tell(organization_id, n, platform === "instagram" && n.type === "engagement_comment" ? "/inbox" : "/marketing");
    }
  }

  /** Meta has decided about a WhatsApp template. */
  async template(wabaId: string, value: Json): Promise<void> {
    if (!wabaId) return;
    const event = String(value.event ?? "").toUpperCase() || "UPDATED";
    const name = cut(String(value.message_template_name ?? "template"), 100);
    const reason = String(value.reason ?? "");
    const text = event === "REJECTED" && reason && reason !== "NONE" ? `The WhatsApp template “${name}” was rejected: ${cut(scrub(reason), 200)}` : `The WhatsApp template “${name}” is now ${cut(event.toLowerCase().replace(/_/g, " "), 40)}.`;
    const cards = await this.db.integrations.findMany({ where: { identifier: "whatsapp", disabled: false, additional_settings: { path: ["waba_id"], equals: wabaId } }, distinct: ["organization_id"], select: { organization_id: true } });
    for (const { organization_id } of cards) await this.tell(organization_id, { type: "whatsapp_template", about: `${value.message_template_id ?? name}:${event}`, text }, "/inbox", 3600);
  }

  private async owners(platform: Platform, accountId: string): Promise<string[]> {
    const same: Prisma.integrationsWhereInput[] = [{ provider_identifier: accountId }];
    const where: Prisma.integrationsWhereInput = platform === "facebook"
      ? { identifier: { in: ["facebook", "messenger"] }, OR: [...same, { additional_settings: { path: ["selected_page_id"], equals: accountId } }] }
      : { identifier: { in: ["instagram", "instagram_dm"] }, OR: [...same, { additional_settings: { path: ["alt_ids"], array_contains: [accountId] } }] };
    return (await this.db.integrations.findMany({ where: { ...where, disabled: false }, distinct: ["organization_id"], select: { organization_id: true } })).map((c) => c.organization_id);
  }

  private async tell(organizationId: string, { type, about, text }: News, url: string, seconds = MONTH): Promise<void> {
    if (await this.cache.add(`told:${organizationId}:${type}:${about}`, 1, seconds)) await this.events.tellAdmins(organizationId, type, text, url);
  }
}

const named = (value: Json): string => cut(String(value.from?.name ?? value.from?.username ?? "Someone"), 80);

/** Null for our own activity, for what was changed or removed, and for what nobody needs to know. */
function newsOf(platform: Platform, field: string, value: Json, accountId: string): News | null {
  const from = String(value.from?.id ?? "");
  if (from && from === accountId) return null;
  const said = cut(String(value.message ?? value.text ?? "").replace(/\s+/g, " ").trim(), 200);
  if (platform === "facebook" && field === "feed") {
    if ((value.verb ?? "add") !== "add") return null;
    const post = String(value.post_id ?? value.parent_id ?? "");
    if (value.item === "comment") return { type: "engagement_comment", about: String(value.comment_id ?? value.id ?? post), text: `New comment on Facebook from ${named(value)}${said ? `: ${said}` : "."}` };
    if (value.item === "reaction" || value.item === "like") return { type: "engagement_reaction", about: `${post}:${from}`, text: `${named(value)} reacted to your Facebook post.` };
    return null;
  }
  if (platform === "instagram" && field === "comments") return said ? { type: "engagement_comment", about: String(value.id ?? ""), text: `New comment on Instagram from ${named(value)}: ${said}` } : null;
  if (field === "mention" || field === "mentions") {
    return { type: "engagement_mention", about: String(value.media_id ?? value.comment_id ?? value.post_id ?? accountId), text: platform === "instagram" ? "Your Instagram account was mentioned." : "Your Facebook Page was mentioned." };
  }
  return null;
}

function authorOf(change: Json, accountId: string) {
  const value = (change.value ?? {}) as Json;
  const [author_id, author_name, comment_id] = [value.from?.id, value.from?.name, value.comment_id].map((v) => (v ? cut(String(v), 200) : ""));
  if (change.field !== "feed" || value.item !== "comment" || value.verb === "remove" || !author_name || !comment_id || author_id === accountId) return [];
  return [{ comment_id, post_id: value.post_id ? String(value.post_id) : null, author_id: author_id || null, author_name }];
}
