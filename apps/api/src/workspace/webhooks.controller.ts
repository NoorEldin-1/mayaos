import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { z } from "zod";
import { MinRole, Org } from "../auth/context";
import { Db } from "../common/db";
import { found, parse } from "../common/http";
import { assertSafeUrl, safeFetch } from "../common/ssrf";

const name = z.string({ error: "The name field is required." }).max(100);
const url = z.string({ error: "The url field is required." }).max(2048);

@MinRole("ADMIN")
@Controller("api/webhooks")
export class WebhooksController {
  constructor(private readonly db: Db) {}

  @Get()
  index(@Org() org: organizations) {
    return this.db.webhooks.findMany({ where: { organization_id: org.id } });
  }

  @Post()
  async store(@Body() body: unknown, @Org() org: organizations) {
    const data = parse(z.object({ name, url, integration_id: z.string().nullish() }), body);
    await assertSafeUrl(data.url);
    if (data.integration_id) found(await this.db.integrations.findFirst({ where: { id: data.integration_id, organization_id: org.id } }));
    return this.db.webhooks.create({
      data: {
        name: data.name,
        url: data.url,
        organization_id: org.id,
        ...(data.integration_id ? { integrations: { create: { integration_id: data.integration_id } } } : {}),
      },
    });
  }

  @Post("test")
  @HttpCode(200)
  async test(@Body() body: unknown, @Org() org: organizations) {
    const { webhook_id } = parse(z.object({ webhook_id: z.string({ error: "The webhook id field is required." }) }), body);
    const webhook = await this.own(webhook_id, org.id);
    const res = await safeFetch(
      webhook.url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: "webhook.test", message: "Test from Kha Marketing" }),
      },
      1024 * 1024,
    );
    return { status: res.status, ok: res.status >= 200 && res.status < 300 };
  }

  @Put(":id")
  async update(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations) {
    await this.own(id, org.id);
    const data = parse(z.object({ name: name.optional(), url: url.optional() }), body);
    if (data.url) await assertSafeUrl(data.url);
    return this.db.webhooks.update({ where: { id }, data });
  }

  @Delete(":id")
  async destroy(@Param("id") id: string, @Org() org: organizations) {
    await this.own(id, org.id);
    await this.db.webhooks.update({ where: { id }, data: { deleted_at: new Date() } });
    return { message: "Deleted." };
  }

  private async own(id: string, organizationId: string) {
    return found(await this.db.webhooks.findFirst({ where: { id, organization_id: organizationId } }));
  }
}
