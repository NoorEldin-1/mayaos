import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { Db } from "../common/db";
import { found, invalid, parse } from "../common/http";
import { appUrl } from "../mail/mail.service";
import { settingsOfCard } from "../messaging/drivers/driver";
import { localMinutes } from "./appointments.service";
import { CallAnalysis } from "./calls/analysis.service";
import { CallActions, configRow } from "./calls/call.actions";
import { PhoneCalls } from "./calls/phone.service";
import { numberOf } from "./calls/voice";
import { Actor, addDays, Me, settingsOf } from "./support";

const number = z.object({ phone_number: z.string().max(40).optional(), label: z.string().max(100).nullish(), agent_config_id: z.string().max(64).nullish(), is_active: z.boolean().optional() });

/** What the last thirty days of calls say. */
@Controller("api/calls")
export class CallsController {
  constructor(private readonly db: Db, private readonly phone: PhoneCalls, private readonly analysis: CallAnalysis, private readonly actions: CallActions) {}

  @Get("dashboard")
  dashboard(@Me() me: Actor) {
    return this.actions.dashboard(me.org.id);
  }

  /** The telephone side of the setup. The token itself is never shown. */
  @Get("phone")
  async setup(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [card, numbers, configs] = await Promise.all([this.phone.card(me.org.id), this.db.voice_numbers.findMany({ where: own, orderBy: { created_at: "asc" } }), this.db.voice_agent_configs.findMany({ where: own, orderBy: { created_at: "desc" }, take: 100 })]);
    return { connected: Boolean(card?.access_token), account: card && `…${card.provider_identifier.slice(-4)}`, from: (settingsOfCard(card).from as string | undefined) ?? null, numbers, configs: configs.map(configRow), voice_url: appUrl("/api/voice/inbound"), status_url: appUrl("/api/voice/status") };
  }

  @MinRole("ADMIN")
  @Post("numbers")
  async addNumber(@Me() me: Actor, @Body() body: unknown) {
    const data = parse(number, body);
    const phone_number = numberOf(data.phone_number ?? "");
    if (!phone_number) throw invalid({ phone_number: "Write the whole number with its country code, like +20 100 111 2222." });
    const own = { organization_id: me.org.id, phone_number };
    if (await this.db.voice_numbers.count({ where: own })) throw invalid({ phone_number: "This number was added already." });
    return this.db.voice_numbers.create({ data: { ...own, label: data.label || null, agent_config_id: await this.persona(me.org.id, data.agent_config_id), is_active: data.is_active ?? true } });
  }

  @MinRole("ADMIN")
  @Patch("numbers/:id")
  async changeNumber(@Me() me: Actor, @Param("id") id: string, @Body() body: unknown) {
    const { label, agent_config_id, is_active } = parse(number, body);
    const row = found(await this.db.voice_numbers.findFirst({ where: { id, organization_id: me.org.id } }));
    return this.db.voice_numbers.update({ where: { id: row.id }, data: { ...(label !== undefined ? { label: label || null } : {}), ...(agent_config_id !== undefined ? { agent_config_id: await this.persona(me.org.id, agent_config_id) } : {}), is_active } });
  }

  @MinRole("ADMIN")
  @Delete("numbers/:id")
  @HttpCode(204)
  async removeNumber(@Me() me: Actor, @Param("id") id: string): Promise<void> {
    found((await this.db.voice_numbers.deleteMany({ where: { id, organization_id: me.org.id } })).count || null);
  }

  /** Changes the settings of the number at Twilio, so only when somebody asks. */
  @MinRole("ADMIN")
  @Post("numbers/:id/link")
  @HttpCode(200)
  link(@Me() me: Actor, @Param("id") id: string) {
    return this.phone.link(me.org.id, id);
  }

  @Get(":id/recording")
  async recording(@Me() me: Actor, @Param("id") id: string, @Res() res: Response): Promise<void> {
    const call = found(await this.db.calls.findFirst({ where: { id, organization_id: me.org.id } }));
    const sound = found(call.recording_url && (await this.analysis.recording(me.org.id, call.recording_url)));
    res.set({ "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" }).send(sound);
  }

  private async persona(organization_id: string, id: string | null | undefined): Promise<string | null> {
    if (!id) return null;
    if (!(await this.db.voice_agent_configs.count({ where: { id, organization_id } }))) throw invalid({ agent_config_id: "This assistant was not found." });
    return id;
  }

  @Get("insights")
  async insights(@Me() me: Actor) {
    const own = { organization_id: me.org.id };
    const [rows, { timezone }, booked] = await Promise.all([
      this.db.calls.findMany({ where: { ...own, status: "ended", created_at: { gte: addDays(new Date(), -30) } }, orderBy: { created_at: "desc" }, take: 5000, select: { id: true, created_at: true, started_at: true, ended_at: true, duration_seconds: true, outcome: true, score: true, missing: true } }),
      settingsOf(this.db, me.org.id),
      this.db.appointments.count({ where: { ...own, status: "booked", starts_at: { gte: new Date() } } }),
    ]);
    const hours = Array.from({ length: 24 }, () => 0);
    for (const r of rows) hours[Math.floor(localMinutes(r.started_at, timezone) / 60)]++;
    const scored = rows.filter((r) => r.score !== null);
    const talked = rows.filter((r) => r.ended_at && !["missed", "callback"].includes(r.outcome ?? ""));
    const outcomes = new Map<string, number>();
    for (const r of rows) outcomes.set(r.outcome ?? "answered", (outcomes.get(r.outcome ?? "answered") ?? 0) + 1);
    return {
      total: rows.length, booked, hours,
      score: scored.length ? Math.round(scored.reduce((s, r) => s + r.score!, 0) / scored.length) : null,
      seconds: talked.length ? Math.round(talked.reduce((s, r) => s + (r.duration_seconds ?? (r.ended_at!.getTime() - r.created_at.getTime()) / 1000), 0) / talked.length) : null,
      outcomes: [...outcomes].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
      missing: rows.filter((r) => r.missing).slice(0, 15).map((r) => ({ id: r.id, question: r.missing, created_at: r.created_at })),
    };
  }
}
