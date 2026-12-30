import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../../auth/context";
import { ApiError, parse } from "../../common/http";
import { Cache } from "../../common/redis";
import { type Actor, Me } from "../support";
import { SiteAccess } from "./access.service";
import { SiteDomains } from "./domains.service";
import { SitePublisher } from "./publish.service";

/** Publishing, domains and visitors. */
@Controller("api/website")
export class HostingController {
  constructor(private readonly publisher: SitePublisher, private readonly domains: SiteDomains, private readonly access: SiteAccess, private readonly cache: Cache) {}

  @MinRole("ADMIN")
  @Post("sites/:id/publish")
  @HttpCode(200)
  async publish(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    await this.access.open(me.org.id, "hosting");
    return this.publisher.publish(me, id, parse(z.object({ address: z.string().max(60).nullish(), domain: z.string().max(255).nullish() }), body));
  }

  @MinRole("ADMIN")
  @Post("sites/:id/unpublish")
  @HttpCode(200)
  async unpublish(@Param("id") id: string, @Me() me: Actor) {
    return this.publisher.unpublish(me, id);
  }

  @MinRole("ADMIN")
  @Post("pages/:id/convert")
  @HttpCode(200)
  async convert(@Param("id") id: string, @Me() me: Actor) {
    await this.access.open(me.org.id, "builder");
    return this.publisher.adopt(me, id);
  }

  @Get("domains")
  async list(@Me() me: Actor) {
    const { hosting, analytics } = await this.access.of(me.org.id);
    return { access: { hosting, analytics }, setup: this.domains.setup(), domains: hosting || analytics ? await this.domains.list(me.org.id) : [] };
  }

  /** A site that lives elsewhere is connected to count its visitors, and one of ours to give it its address. */
  @MinRole("ADMIN")
  @Post("domains")
  @HttpCode(200)
  async connect(@Body() body: unknown, @Me() me: Actor) {
    await this.either(me);
    return this.domains.connect(me, parse(z.object({ domain: z.string("Write a domain such as example.com.").min(3, "Write a domain such as example.com.").max(255) }), body).domain);
  }

  @MinRole("ADMIN")
  @Post("domains/:id/:what")
  @HttpCode(200)
  async act(@Param("id") id: string, @Param("what") what: string, @Me() me: Actor) {
    if (what === "verify") await this.either(me);
    else await this.access.open(me.org.id, "hosting");
    if (!["verify", "bind", "check", "restore"].includes(what)) throw new ApiError(404, "Not found.");
    // Each of these asks other servers.
    if ((await this.cache.hit(`site-domains:${me.org.id}`, 3600)) > 60) throw new ApiError(429, "Too many attempts. Please try again later.");
    return this.domains[what as "verify" | "bind" | "check" | "restore"](me, id);
  }

  @MinRole("ADMIN")
  @Delete("domains/:id")
  async remove(@Param("id") id: string, @Me() me: Actor) {
    return this.domains.remove(me, id);
  }

  @Get("analytics")
  async analytics(@Me() me: Actor, @Query("site") site?: string, @Query("domain") domain?: string) {
    await this.access.open(me.org.id, "analytics");
    return this.publisher.stats(me.org.id, { site, domain });
  }

  private async either(me: Actor): Promise<void> {
    const { hosting, analytics } = await this.access.of(me.org.id);
    if (!hosting && !analytics) throw new ApiError(404, "Not found.");
  }
}
