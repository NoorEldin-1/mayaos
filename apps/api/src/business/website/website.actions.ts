import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { ActionRegistry, defineAction, refuse } from "../actions/registry";
import { SiteAccess } from "./access.service";
import { SiteBuilder, TIER_KEYS } from "./builder.service";
import { SitePublisher } from "./publish.service";

/** The builder for the agent and for automations. */
@Injectable()
export class WebsiteActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly sites: SiteBuilder, private readonly publisher: SitePublisher, private readonly access: SiteAccess) {}

  onModuleInit(): void {
    const team = { engine: "Website", module: "website", via: ["http", "agent"], logged: true } as const;
    this.registry.register([
      defineAction({
        ...team, name: "build", role: "MANAGER", risk: "safe",
        input: z.object({ prompt: z.string().min(3).max(6000), template: z.string().max(60).nullish(), tier: z.enum(TIER_KEYS).nullish(), language: z.enum(["ar", "en"]).nullish() }),
        run: async (ctx, input) => {
          if (!ctx.me) throw refuse("permission_denied", "Insufficient permissions.");
          await this.access.open(ctx.organizationId, "builder");
          const site = await this.sites.build(ctx.me, { ...input, language: input.language ?? (/\p{Script=Arabic}/u.test(input.prompt) ? "ar" : "en") });
          // The agent needs to know which site, not all of its pages.
          return { status: "ok", site: site.id, id: site.id, name: site.name, url: `/website?site=${site.id}#build`, pages: site.structure.pages.map((p) => p.title) };
        },
      }),
      defineAction({
        ...team, name: "publish", role: "ADMIN", risk: "risky",
        input: z.object({ site: z.string().min(1).max(60), address: z.string().max(60).nullish(), domain: z.string().max(255).nullish() }),
        run: async (ctx, { site: id, ...where }) => {
          if (!ctx.me) throw refuse("permission_denied", "Insufficient permissions.");
          await this.access.open(ctx.organizationId, "hosting");
          const site = await this.publisher.publish(ctx.me, id, where);
          return { status: "ok", site: site.id, name: site.name, url: site.published_url };
        },
      }),
    ]);
  }
}
