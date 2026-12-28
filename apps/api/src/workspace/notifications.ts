import { Controller, Get, HttpCode, Injectable, Logger, Param, Post, Query } from "@nestjs/common";
import type { Prisma, users } from "@prisma/client";
import { Ability, User } from "../auth/context";
import { Db } from "../common/db";
import { found } from "../common/http";

@Injectable()
export class NotificationService {
  private readonly log = new Logger("notifications");

  constructor(private readonly db: Db) {}

  async notify(user: Pick<users, "id" | "email">, organizationId: string | null, type: string, content: string, url?: string, data: Prisma.InputJsonObject = {}) {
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
  async index(@User() user: users, @Query("unread") unread?: string, @Query("limit") limit?: string) {
    const take = Math.min(Math.max(Number.parseInt(limit ?? "20", 10) || 0, 1), 100);
    const [items, unread_count] = await Promise.all([
      this.db.notifications.findMany({
        where: { user_id: user.id, ...(["1", "true"].includes(unread ?? "") ? { read_at: null } : {}) },
        orderBy: { created_at: "desc" },
        take,
        select: { id: true, content: true, type: true, url: true, data: true, read_at: true, created_at: true },
      }),
      this.db.notifications.count({ where: { user_id: user.id, read_at: null } }),
    ]);
    return { items, unread_count };
  }

  @Post("notifications/read-all")
  @HttpCode(200)
  async markAllRead(@User() user: users) {
    await this.db.notifications.updateMany({ where: { user_id: user.id, read_at: null }, data: { read_at: new Date() } });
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
