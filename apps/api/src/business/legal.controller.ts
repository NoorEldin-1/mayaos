import { Body, Controller, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { parse } from "../common/http";
import { PAPER_KINDS } from "./legal/config";
import { LegalPapers } from "./legal/papers.service";
import { Actor, Me } from "./support";

const language = z.enum(["ar", "en"]).default("ar");

@MinRole("ADMIN")
@Controller("api/legal")
export class LegalController {
  constructor(private readonly papers: LegalPapers) {}

  @Post("draft")
  draft(@Body() body: unknown, @Me() me: Actor) {
    return this.papers.draft(me, parse(z.object({ kind: z.enum(PAPER_KINDS), title: z.string().min(1).max(255), party: z.string().max(255).nullish(), terms: z.string().min(1).max(5000), country: z.string().max(100).nullish(), language }), body));
  }

  @Post("documents/:id/review")
  @HttpCode(200)
  review(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    return this.papers.review(me, id, parse(z.object({ language }), body).language);
  }
}
