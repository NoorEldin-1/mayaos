import { Body, Controller, Get, HttpCode, Post, Put } from "@nestjs/common";
import type { organizations, users } from "@prisma/client";
import { z } from "zod";
import { MinRole, Org, User } from "../auth/context";
import { Db } from "../common/db";
import { parse, pick } from "../common/http";
import { effectivePrefs } from "./prefs";

const flags = <T extends string>(...keys: T[]) => z.object(Object.fromEntries(keys.map((k) => [k, z.boolean().optional()]))).optional();

@Controller("api/settings")
export class SettingsController {
  constructor(private readonly db: Db) {}

  @Get()
  index(@Org() org: organizations) {
    return { organization: pick(org, ["id", "name", "shortlink", "subscription_tier", "subscription_expires_at"]) };
  }

  @MinRole("ADMIN")
  @Post()
  @HttpCode(200)
  async update(@Body() body: unknown, @Org() org: organizations) {
    const data = parse(z.object({ name: z.string().max(100).optional(), shortlink: z.enum(["NO", "ALL", "MIXED"]).optional() }), body);
    const saved = await this.db.organizations.update({ where: { id: org.id }, data });
    return pick(saved, ["id", "name", "shortlink", "subscription_tier"]);
  }

  @Get("notifications")
  prefs(@User() user: users) {
    return { notification_prefs: effectivePrefs(user) };
  }

  @Put("notifications")
  async updatePrefs(@Body() body: unknown, @User() user: users) {
    const schema = z.object({
      notification_prefs: z.object({
        email: flags("post_published", "post_failed", "weekly_digest"),
        push: flags("post_published", "post_failed"),
      }),
    });
    const { notification_prefs } = parse(schema, body);
    const saved = await this.db.users.update({ where: { id: user.id }, data: { notification_prefs: notification_prefs as object } });
    return { notification_prefs: effectivePrefs(saved) };
  }
}
