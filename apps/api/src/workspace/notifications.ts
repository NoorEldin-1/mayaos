import { Body, Controller, Get, HttpCode, Injectable, Logger, Param, Post, Query, Req } from "@nestjs/common";
import type { Prisma, users } from "@prisma/client";
import type { Request } from "express";
import { z } from "zod";
import { Ability, User } from "../auth/context";
import { Db } from "../common/db";
import { found, parse } from "../common/http";
import { effectivePrefs, SWITCH_OF } from "./prefs";

/** What the marketing section tells about. */
const MARKETING: Prisma.notificationsWhereInput = { OR: ["post_", "image_", "content_", "strategy_", "campaign_", "engagement_", "email_sent", "report_ready"].map((kind) => ({ type: { startsWith: kind } })) };
/** One kind of news inside that section. */
const KINDS: Record<string, string[]> = { comments: ["engagement_comment"], reactions: ["engagement_reaction"], mentions: ["engagement_mention"], published: ["post_published", "campaign_published", "email_sent"] };
/** A notification belongs to its workspace; what is about the account itself shows everywhere. */
const seen = (user: users, req: Request): Prisma.notificationsWhereInput => ({ user_id: user.id, OR: [{ organization_id: null }, ...(req.ctx.organization ? [{ organization_id: req.ctx.organization.id }] : [])] });

@Injectable()
export class NotificationService {
  private readonly log = new Logger("notifications");

  constructor(private readonly db: Db) {}

  async notify(user: Pick<users, "id" | "email">, organizationId: string | null, type: string, content: string, url?: string, data: Prisma.InputJsonObject = {}) {
    const key = SWITCH_OF[type];
    if (key) {
      const person = await this.db.users.findUnique({ where: { id: user.id }, select: { notification_prefs: true } });
      if (!person || !effectivePrefs(person).account[key]) return null;
    }
    const row = await this.db.notifications.create({ data: { user_id: user.id, organization_id: organizationId, type, content, url, data } });
    if (type === "post_failed") await this.slack(user.email, content);
    return row;
  }

  private async slack(email: string, content: string): Promise<void> {
    const token = process.env.SLACK_BOT_USER_OAUTH_TOKEN;
    const channel = process.env.SLACK_BOT_USER_DEFAULT_CHANNEL;
    if (!token || !channel) return;
    try {
      await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ channel, text: `⚠️ Kha Marketing publish failure for ${email}: ${content}` }),
        signal: AbortSignal.timeout(5000),
      });
    } catch (e) {
      this.log.warn(`Slack notification failed: ${(e as Error).message}`);
    }
  }
}

@Controller("api")
export class NotificationController {
  constructor(private readonly db: Db) {}

  @Ability("notifications:read")
  @Get(["notifications", "v1/notifications"])
  async index(@User() user: users, @Req() req: Request, @Query("unread") unread?: string, @Query("limit") limit?: string, @Query("scope") scope?: string, @Query("kind") kind?: string) {
    const take = Math.min(Math.max(Number.parseInt(limit ?? "20", 10) || 0, 1), 100);
    const mine = { ...seen(user, req), ...(scope === "marketing" ? { AND: [MARKETING] } : {}) };
    const types = typeof kind === "string" && Object.hasOwn(KINDS, kind) ? KINDS[kind] : null;
    const [items, unread_count, groups] = await Promise.all([
      this.db.notifications.findMany({
        where: { ...mine, ...(types ? { type: { in: types } } : {}), ...(["1", "true"].includes(unread ?? "") ? { read_at: null } : {}) },
        orderBy: { created_at: "desc" },
        take,
        select: { id: true, content: true, type: true, url: true, data: true, read_at: true, created_at: true },
      }),
      this.db.notifications.count({ where: { ...mine, read_at: null } }),
      scope === "marketing" ? this.db.notifications.groupBy({ by: ["type"], where: mine, _count: { _all: true } }) : [],
    ]);
    const count = (list: string[]) => groups.filter((g) => list.includes(g.type ?? "")).reduce((sum, g) => sum + g._count._all, 0);
    return { items, unread_count, ...(scope === "marketing" ? { kinds: Object.fromEntries(Object.entries(KINDS).map(([name, list]) => [name, count(list)])) } : {}) };
  }

  @Post("notifications/read-all")
  @HttpCode(200)
  async markAllRead(@Body() body: unknown, @User() user: users, @Req() req: Request) {
    const { scope } = parse(z.object({ scope: z.string().max(40).nullish() }), body);
    await this.db.notifications.updateMany({ where: { ...seen(user, req), read_at: null, ...(scope === "marketing" ? { AND: [MARKETING] } : {}) }, data: { read_at: new Date() } });
    return { ok: true };
  }

  @Post("notifications/:id/read")
  @HttpCode(200)
  async markRead(@Param("id") id: string, @User() user: users) {
    const row = found(await this.db.notifications.findFirst({ where: { id, user_id: user.id } }));
    if (!row.read_at) await this.db.notifications.update({ where: { id }, data: { read_at: new Date() } });
    return { ok: true };
  }
}
