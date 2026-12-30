import { Injectable } from "@nestjs/common";
import type { calendar_connections, Prisma } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { invalid } from "../../common/http";
import { settingsOf } from "../support";
import { CHANNELS, DEFAULTS, PROVIDERS, type TimeSettings, WEEKDAYS } from "./rules";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write the time as 09:00.");
const share = z.coerce.number().int().min(0).max(100);
const block = z.coerce.number().int().min(15).max(480);
export const SETTINGS = z.object({
  working_hours: z.partialRecord(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]), z.object({ start: clock, end: clock })), avoid_days: z.array(z.enum(WEEKDAYS)).max(7),
  default_provider: z.enum(PROVIDERS).nullable(), min_deep_work_block_min: block, max_deep_work_block_min: block, preferred_break_length_min: z.coerce.number().int().min(5).max(120), buffer_minutes_default: z.coerce.number().int().min(0).max(120),
  reminder_channels_enabled: z.partialRecord(z.enum(CHANNELS), z.boolean()), default_reminder_offsets_min: z.array(z.coerce.number().int().min(1).max(10_080)).max(5),
  target_ratios: z.object({ deep_work_pct: share, admin_pct: share, meetings_pct: share, break_pct: share, personal_pct: share }), notify_attendees_on_change: z.boolean(),
  owner_phone: z.string().max(40).nullable(), ai_auto: z.boolean(),
}).partial();

/** How the owner works, with the usual values until somebody changes them. */
@Injectable()
export class TimeSettingsStore {
  constructor(private readonly db: Db) {}

  async get(organization_id: string): Promise<TimeSettings> {
    const { timezone, language } = await settingsOf(this.db, organization_id);
    let row = await this.db.time_settings.findUnique({ where: { organization_id } });
    if (!row) {
      await this.db.time_settings.createMany({ data: [{ organization_id, ...DEFAULTS }], skipDuplicates: true });
      row = await this.db.time_settings.findUniqueOrThrow({ where: { organization_id } });
    }
    return { ...(row as unknown as TimeSettings), timezone, language };
  }

  async save(organizationId: string, input: z.output<typeof SETTINGS>): Promise<TimeSettings> {
    const before = await this.get(organizationId);
    const next = { ...before, ...input };
    for (const [day, hours] of Object.entries(next.working_hours)) if (hours && hours.end <= hours.start) throw invalid({ [`working_hours.${day}`]: "The end must be after the start." });
    if (next.max_deep_work_block_min < next.min_deep_work_block_min) throw invalid({ max_deep_work_block_min: "The longest block is shorter than the shortest one." });
    if (next.reminder_channels_enabled.whatsapp && !next.owner_phone?.trim()) throw invalid({ owner_phone: "Write the WhatsApp number that gets the reminders." });
    if (input.target_ratios && Object.values(input.target_ratios).reduce((s, n) => s + n, 0) !== 100) throw invalid({ target_ratios: "The shares must add up to 100." });
    await this.db.time_settings.update({ where: { organization_id: organizationId }, data: input as Prisma.time_settingsUpdateInput });
    return this.get(organizationId);
  }

  connections(organization_id: string): Promise<calendar_connections[]> {
    return this.db.calendar_connections.findMany({ where: { organization_id, is_active: true }, orderBy: { connected_at: "asc" } });
  }

  /** The asked calendar, or the usual one, or whichever there is. */
  async connection(organizationId: string, provider?: string | null): Promise<calendar_connections | null> {
    const all = await this.connections(organizationId);
    if (provider) return all.find((c) => c.provider === provider) ?? null;
    if (!all.length) return null;
    const usual = (await this.get(organizationId)).default_provider;
    return all.find((c) => c.provider === usual) ?? all[0];
  }

  /** Who hears about the calendar by email: the person who connected it while they still run the place, or the owner. */
  async ownerEmail(organization_id: string): Promise<string | null> {
    const [card] = await this.connections(organization_id);
    const admins = await this.db.user_organizations.findMany({ where: { organization_id, disabled: false, role: { in: ["ADMIN", "SUPERADMIN"] }, user: { deleted_at: null } }, include: { user: { select: { id: true, email: true } } }, orderBy: { created_at: "asc" } });
    return (admins.find((a) => a.user.id === card?.connected_by) ?? admins.find((a) => a.role === "SUPERADMIN") ?? admins[0])?.user.email ?? null;
  }
}
