import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { invalid, parse } from "../common/http";
import { RecordsService } from "./records.service";
import { Actor, Me, settingsOf } from "./support";

const hours = z.coerce.number().int().min(1).max(720);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write the time as 09:00.");
const link = z.url("The link is not valid.").max(2048).startsWith("http", "The link is not valid.").nullish();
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
  language: z.enum(["ar", "en"]).nullable(),
  company_address: z.string().max(500).nullable(),
  // Both write to customers by themselves, so they are off until somebody switches them on.
  finance_auto_send: z.boolean(),
  finance_auto_remind: z.boolean(),
  help_enabled: z.boolean(),
  call_enabled: z.boolean(),
  call_greeting: z.string().max(500).nullable(),
  call_instructions: z.string().max(3000).nullable(),
  call_transfer: z.string().max(100).nullable(),
  call_hours: z.object(Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((d) => [d, z.tuple([time, time]).refine(([from, to]) => from < to, "Closing time must be after opening time.").nullish()]))).nullable(),
  booking_minutes: z.coerce.number().int().min(10).max(480).nullable(),
  review_enabled: z.boolean(),
  review_links: z.object({ google: link, facebook: link, tripadvisor: link, trustpilot: link }).partial(),
  business_info: z.object({ type: z.string().max(60), phone: z.string().max(50), street: z.string().max(255), city: z.string().max(100), postal_code: z.string().max(20), price_range: z.string().max(20), image: link, map: link, website: link }).partial(),
  sla_hours: z.object({ urgent: hours, high: hours, normal: hours, low: hours }),
  ai_monthly_limit: z.coerce.number().int().min(0).max(1e6).nullable(),
  ai_monthly_budget: z.coerce.number().min(0).max(1e6).nullable(),
  ai_person_limit: z.coerce.number().int().min(0).max(1e6).nullable(),
  digest_enabled: z.boolean(),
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
    const slug = old.slug ?? (data.help_enabled || data.call_enabled || data.review_enabled ? randomString(10, "abcdefghijkmnpqrstuvwxyz23456789") : undefined);
    if (data.currency && data.currency !== old.currency && (await this.db.finance_invoices.count({ where: { organization_id: me.org.id, status: "sent" } }))) {
      throw invalid({ currency: "Some sent invoices are still unpaid in the old currency. Close them first." });
    }
    return this.db.business_settings.update({ where: { organization_id: me.org.id }, data: { ...data, ...(data.call_hours === null ? { call_hours: Prisma.DbNull } : {}),
        // A new limit is a new thing to warn about.
        ...(data.ai_monthly_limit !== undefined || data.ai_monthly_budget !== undefined ? { ai_alerted: null } : {}), slug } as unknown as Prisma.business_settingsUpdateInput });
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
