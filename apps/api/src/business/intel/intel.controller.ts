import { Controller, Get } from "@nestjs/common";
import { ActionRegistry, refuse } from "../actions/registry";
import { type Actor, Me } from "../support";
import { CommandCenter } from "./command.service";
import { BusinessReporter } from "./reporter.service";

@Controller("api")
export class IntelController {
  constructor(private readonly center: CommandCenter, private readonly reporter: BusinessReporter, private readonly registry: ActionRegistry) {}

  @Get("command-center")
  commandCenter(@Me() me: Actor) {
    return this.center.page(me);
  }

  /** The numbers alone; the AI is not asked. */
  @Get("business-intel/dashboard")
  async dashboard(@Me() me: Actor) {
    if (!(await this.registry.enabled(me.org.id, "business-intel"))) throw refuse("module_disabled", "This section is not enabled for your workspace.", { module: "business-intel" });
    const who = { organizationId: me.org.id, me };
    const [snapshot, revenue_trend, top_customers] = await Promise.all([this.reporter.snapshot(who), this.reporter.revenueTrend(who, 30), this.reporter.topCustomers(who, 5)]);
    return { status: "ok", snapshot, revenue_trend, top_customers };
  }
}
