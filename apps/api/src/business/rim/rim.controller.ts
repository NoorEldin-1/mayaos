import { Body, Controller, Get, HttpCode, Param, Patch, Put } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../../auth/context";
import { Db } from "../../common/db";
import { parse } from "../../common/http";
import { refuse } from "../actions/registry";
import { Events } from "../events";
import { type Actor, Me } from "../support";
import { GAP_STATUSES } from "./config";
import { RimDashboard } from "./dashboard.service";
import { RimLearning } from "./learning.service";
import { overLimit, RimSettings } from "./settings.service";

/** The screen of the module. What it does goes through the actions. */
@Controller("api/reputation/guard")
@MinRole("MANAGER")
export class RimController {
  constructor(private readonly db: Db, private readonly dashboard: RimDashboard, private readonly settings: RimSettings, private readonly learning: RimLearning, private readonly events: Events) {}

  @Get()
  show(@Me() me: Actor) {
    return this.dashboard.screen(me.org.id);
  }

  /** The hourly rounds read tickets with the AI, so an admin decides about them. */
  @Put()
  @HttpCode(200)
  @MinRole("ADMIN")
  async background(@Body() body: unknown, @Me() me: Actor) {
    const { enabled } = parse(z.object({ enabled: z.boolean() }), body);
    if (enabled && !(await this.settings.features(me.org.id)).shield) throw overLimit("shield_not_in_plan");
    await this.settings.config(me.org.id);
    await this.db.rim_config.update({ where: { organization_id: me.org.id }, data: { enabled } });
    await this.events.record(me.org.id, me.user.id, enabled ? "rim_on" : "rim_off", "reputation");
    return { enabled };
  }

  @Patch("gaps/:id")
  async gap(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { status } = parse(z.object({ status: z.enum(GAP_STATUSES) }), body);
    const row = await this.db.rim_feature_gaps.findFirst({ where: { id, organization_id: me.org.id } });
    if (!row) throw refuse("NOT_FOUND", "This is not here.");
    const updated = await this.db.rim_feature_gaps.update({ where: { id }, data: { status } });
    // What people make of a finding is how the next ones are weighed.
    if (status === "built" || status === "dismissed") await this.learning.record(me.org.id, "analyze_feature_gap", id, status === "built" ? "success" : "tenant_rejected", { tags: [row.category] });
    return updated;
  }
}
