import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { MinRole, Public } from "../../auth/context";
import { found, invalid, parse } from "../../common/http";
import { ActionRegistry, refuse } from "../actions/registry";
import { Events } from "../events";
import { type Actor, DAY, hasRole, isoDay, Me } from "../support";
import { CalendarDashboard } from "./dashboard.service";
import { readTime } from "./events.service";
import { type Block, TimePlanner } from "./planner.service";
import { type TimeSettings } from "./rules";
import { SETTINGS, TimeSettingsStore } from "./settings.service";
import { CalendarSync } from "./sync.service";

const RANGE_DAYS = 100;

@Controller("api/time")
export class CalendarController {
  constructor(private readonly registry: ActionRegistry, private readonly settings: TimeSettingsStore, private readonly sync: CalendarSync, private readonly planner: TimePlanner, private readonly dashboard: CalendarDashboard, private readonly events: Events) {}

  /** Tasks, meetings, deadlines and events between two days. */
  @Get("calendar")
  async items(@Me() me: Actor, @Query("from") from?: string, @Query("to") to?: string) {
    await this.open(me);
    const s = await this.settings.get(me.org.id);
    const [start, end] = [readTime(from, s.timezone), readTime(to, s.timezone)];
    if (!start || !end || end <= start || end.getTime() - start.getTime() > RANGE_DAYS * DAY) throw invalid({ from: "Choose a start and a later end." });
    return { timezone: s.timezone, ...(await this.dashboard.everything(me, start, end)) };
  }

  /** Google or Microsoft sends the browser back here, so the answer is always a page. */
  @Public()
  @Get("calendar/:provider/callback")
  async callback(@Param("provider") provider: string, @Query() query: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    const { user, organization, role } = req.ctx;
    if (!user || !organization) return res.redirect("/login");
    const text = (key: string): string | undefined => (typeof query[key] === "string" ? query[key] : undefined);
    const result = role && hasRole(role, "ADMIN") ? await this.sync.callback(provider, organization.id, user.id, { code: text("code"), state: text("state"), error: text("error") }) : "permission_denied";
    return res.redirect(`/time?calendar=${encodeURIComponent(result)}#planner`);
  }

  @MinRole("ADMIN")
  @Get("planner/settings")
  async show(@Me() me: Actor) {
    await this.open(me);
    return shown(await this.settings.get(me.org.id));
  }

  @MinRole("ADMIN")
  @Put("planner/settings")
  async save(@Body() body: unknown, @Me() me: Actor) {
    await this.open(me);
    const saved = await this.settings.save(me.org.id, parse(SETTINGS, body));
    await this.events.record(me.org.id, me.user.id, "updated", "time", null, "Calendar settings");
    return shown(saved);
  }

  @MinRole("ADMIN")
  @Delete("planner/connections/:id")
  async disconnect(@Param("id") id: string, @Me() me: Actor) {
    await this.open(me);
    const card = await this.sync.disconnect(me.org.id, id);
    await this.events.record(me.org.id, me.user.id, "disconnect_calendar", "time", card.id, card.primary_email ?? card.calendar_name);
    return { message: "Disconnected." };
  }

  @MinRole("ADMIN")
  @Get("planner/weeks/:id")
  async week(@Param("id") id: string, @Me() me: Actor) {
    await this.open(me);
    const row = found(await this.planner.plannedWeek(me.org.id, id));
    return { proposal_id: row.id, week_start: isoDay(row.week_start), status: row.status, expires_at: row.expires_at, target_ratios: row.target_ratios, proposed_ratios: row.proposed_ratios, blocks: row.blocks as unknown as Block[] };
  }

  @MinRole("ADMIN")
  @Post("planner/weeks/:id/dismiss")
  @HttpCode(200)
  async dismiss(@Param("id") id: string, @Me() me: Actor) {
    await this.open(me);
    if (!(await this.planner.dismissWeek(me.org.id, id))) throw refuse("EXPIRED_PROPOSAL", "This plan is not waiting any more.");
    return { message: "Dismissed." };
  }

  private async open(me: Actor): Promise<void> {
    if (!(await this.registry.enabled(me.org.id, "time"))) throw refuse("module_disabled", "This section is not enabled for your workspace.", { module: "time" });
  }
}

const shown = ({ id: _id, organization_id: _org, created_at: _made, updated_at: _changed, ...s }: TimeSettings) => s;
