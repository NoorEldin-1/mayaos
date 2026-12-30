import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { organizations } from "@prisma/client";
import { z } from "zod";
import { MinRole, Org } from "../auth/context";
import { parse } from "../common/http";
import { Connectors } from "./connectors.service";

/** The keys go in here and never come out. Switching off and removing work as for every other card. */
@MinRole("ADMIN")
@Controller("api/connectors")
export class ConnectorsController {
  constructor(private readonly connectors: Connectors) {}

  @Get()
  list(@Org() org: organizations) {
    return this.connectors.list(org.id);
  }

  @Post(":app")
  @HttpCode(200)
  connect(@Param("app") app: string, @Org() org: organizations, @Body() body: unknown) {
    return this.connectors.connect(org.id, app, parse(z.record(z.string(), z.unknown()).nullish(), body) ?? {});
  }
}
