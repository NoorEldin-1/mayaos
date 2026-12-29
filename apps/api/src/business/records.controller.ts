import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { invalid, parse } from "../common/http";
import { RecordsService } from "./records.service";
import { Actor, Me, settingsOf } from "./support";

const hours = z.coerce.number().int().min(1).max(720);
const settings = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code, for example USD."),
  tax_rate: z.coerce.number().min(0).max(100),
  country: z.string().max(100).nullable(),
  timezone: z.string().refine((tz) => {
    try {
      return Boolean(new Intl.DateTimeFormat("en", { timeZone: tz }));
    } catch {
      return false;
    }
  }, "Unknown time zone."),
  about: z.string().max(5000).nullable(),
  help_enabled: z.boolean(),
  call_enabled: z.boolean(),
  call_greeting: z.string().max(500).nullable(),
  call_instructions: z.string().max(3000).nullable(),
  call_transfer: z.string().max(100).nullable(),
  sla_hours: z.object({ urgent: hours, high: hours, normal: hours, low: hours }),
  ai_monthly_limit: z.coerce.number().int().min(0).max(1e6).nullable(),
}).partial();

@Controller("api")
export class RecordsController {
  constructor(private readonly records: RecordsService, private readonly db: Db) {}

  @Get("business-settings")
  settings(@Me() me: Actor) {
    return settingsOf(this.db, me.org.id);
  }

  @MinRole("ADMIN")
  @Put("business-settings")
  async saveSettings(@Body() body: unknown, @Me() me: Actor) {
    const data = parse(settings, body);
    const old = await settingsOf(this.db, me.org.id);
    // The public address is random, so nobody finds a workspace by guessing its name.
    const slug = old.slug ?? (data.help_enabled || data.call_enabled ? randomString(10, "abcdefghijkmnpqrstuvwxyz23456789") : undefined);
    if (data.currency && data.currency !== old.currency && (await this.db.finance_invoices.count({ where: { organization_id: me.org.id, status: "sent" } }))) {
      throw invalid({ currency: "Some sent invoices are still unpaid in the old currency. Close them first." });
    }
    return this.db.business_settings.update({ where: { organization_id: me.org.id }, data: { ...data, slug } });
  }

  @Get("records/:resource")
  list(@Param("resource") name: string, @Query() query: Record<string, unknown>, @Me() me: Actor) {
    return this.records.list(name, me, query);
  }

  @Get("records/:resource/:id")
  show(@Param("resource") name: string, @Param("id") id: string, @Me() me: Actor) {
    return this.records.get(name, id, me);
  }

  @Post("records/:resource")
  create(@Param("resource") name: string, @Body() body: unknown, @Me() me: Actor) {
    return this.records.create(name, body, me);
  }

  @Patch("records/:resource/:id")
  update(@Param("resource") name: string, @Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    return this.records.update(name, id, body, me);
  }

  @Delete("records/:resource/:id")
  async destroy(@Param("resource") name: string, @Param("id") id: string, @Me() me: Actor) {
    await this.records.remove(name, id, me);
    return { message: "Deleted." };
  }
}
