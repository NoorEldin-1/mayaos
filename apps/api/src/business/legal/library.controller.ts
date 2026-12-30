import { Body, Controller, Get, HttpCode, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { users } from "@prisma/client";
import { z } from "zod";
import { AiSpine } from "../../ai/spine.service";
import { PlatformAdmin, User } from "../../auth/context";
import { clean, invalid, parse } from "../../common/http";
import { PlatformService } from "../../platform/platform.service";
import { ActionRegistry } from "../actions/registry";
import { type Actor, Me } from "../support";
import { INGEST } from "./config";
import { ROOM_ACTIONS, sourceRow } from "./legal.actions";
import { about, LegalLibrary } from "./library.service";
import { LegalSettings } from "./settings.service";

/** The room of the platform admin where the laws come in. */
@PlatformAdmin()
@Controller("api/admin/legal")
export class LegalLibraryController {
  constructor(private readonly registry: ActionRegistry, private readonly library: LegalLibrary, private readonly settings: LegalSettings, private readonly platform: PlatformService, private readonly ai: AiSpine) {}

  @Get()
  async index() {
    const [taxonomy, sources, questions, settings, ready] = await Promise.all([this.library.terms(), this.library.sources({}), this.library.questions("unresolved"), this.settings.stored(), this.ai.ready()]);
    return { taxonomy, sources: sources.map(sourceRow), questions: questions.map(({ askers, hash: _hash, ...q }) => ({ ...q, workspaces: askers.length })), settings, defaults: this.settings.defaults(), ai_ready: ready };
  }

  @Post("run")
  @HttpCode(200)
  async run(@Body() body: unknown, @Me() me: Actor) {
    const { action: name, input } = parse(z.object({ action: z.enum(ROOM_ACTIONS), input: z.record(z.string(), z.unknown()).nullish() }), body);
    const action = this.registry.get("Legal", name)!;
    const said = parse(action.input, input) as Record<string, unknown>;
    const result = (await action.run({ organizationId: me.org.id, me, via: "http" }, said)) as Record<string, unknown>;
    if (!action.reads) await this.platform.log(me.user, name, "legal_library", (result.source_id ?? said.source_id ?? result.id ?? null) as string | null, (result.title ?? result.code ?? said.code ?? null) as string | null, name === "import_processed" ? { articles: result.chunk_count } : said);
    return result;
  }

  @Post("sources")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: INGEST.maxFile, files: 1 } }))
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: Record<string, unknown>, @Me() me: Actor, @User() admin: users) {
    if (!file) throw invalid({ file: "The file field is required." });
    // A form sends lists as JSON.
    const lists = Object.fromEntries(["topic_codes", "industries"].filter((k) => typeof body[k] === "string").map((k) => [k, listOf(body[k] as string)]));
    const name = Buffer.from(file.originalname, "latin1").toString("utf8");
    const row = await this.library.upload(me, name, file.buffer, parse(about.extend({ title: z.string().min(1).max(255) }), clean({ ...body, ...lists })));
    await this.platform.log(admin, "created", "legal_library", row.id, row.title);
    return { status: "ok", ...sourceRow(row) };
  }
}

function listOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text.split(/[,،]/);
  }
}
