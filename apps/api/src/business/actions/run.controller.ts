import { Body, Controller, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { parse } from "../../common/http";
import { type Actor, Me } from "../support";
import { ActionRegistry, refuse } from "./registry";

const plain = (name: string): string => name.toLowerCase().replace(/[^a-z]/g, "");
/** Sections whose address is not the name of their engine. */
const ADDRESS: Record<string, string> = { support: "supportengine", legaladvisor: "legal", smartautomations: "automations", reputationintelligence: "reputation" };

@Controller("api/app")
export class RunController {
  constructor(private readonly registry: ActionRegistry) {}

  @Post(":engine/run")
  @HttpCode(200)
  async run(@Param("engine") address: string, @Body() body: unknown, @Me() me: Actor) {
    const { action, input } = parse(z.object({ action: z.string().max(80), input: z.record(z.string(), z.unknown()).nullish() }), body);
    const wanted = ADDRESS[plain(address)] ?? plain(address);
    const engine = this.registry.keys().map((k) => k.split(":")[0]).find((e) => plain(e) === wanted);
    if (!engine) throw refuse("UNKNOWN_ACTION", "Unknown action.");
    return this.registry.run({ organizationId: me.org.id, me, via: "http" }, engine, action, input ?? {});
  }
}
