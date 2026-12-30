import { Controller, Get, Param, Query } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../../auth/context";
import { parse } from "../../common/http";
import { Actor, Me } from "../support";
import { CASE_STATUSES } from "./cases";
import { CollectionsService } from "./collections.service";

@MinRole("MANAGER")
@Controller("api/collections")
export class CollectionsController {
  constructor(private readonly work: CollectionsService) {}

  @Get("cases")
  list(@Query() query: unknown, @Me() me: Actor) {
    return this.work.list(me.org.id, parse(z.object({ status: z.enum(["all", ...CASE_STATUSES]).nullish().catch(null), assigned_to: z.string().max(100).nullish(), search: z.string().max(200).nullish() }), query));
  }

  @Get("cases/:id")
  one(@Param("id") id: string, @Me() me: Actor) {
    return this.work.detail(me.org.id, id);
  }
}
