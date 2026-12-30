import { Body, Controller, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import type { users, workspace_prompts } from "@prisma/client";
import { z } from "zod";
import { PlatformAdmin, User } from "../auth/context";
import { PromptLibrary } from "../business/onboarding/library.service";
import { DATA_FIELDS, TEXT_FIELDS, WorkspacePrompts } from "../business/onboarding/prompts.service";
import { Db } from "../common/db";
import { ApiError, found, invalid, parse, pick } from "../common/http";
import { PlatformService } from "./platform.service";

const FIELDS = [...TEXT_FIELDS, ...DATA_FIELDS] as const;
const HEAD = ["version", "is_active", "generated_by", "generated_at"] as const;
const lines = (most: number) => z.string().max(most).nullable();
const LONGEST: Record<string, number> = { brand_tagline: 400, image_base_style: 120, image_negative_prompt: 2000 };
const words = z.array(z.string().max(200), { error: "Write a list in JSON." }).max(60).nullable();
const entries = z.union([z.array(z.json()).max(60), z.record(z.string().max(200), z.json()).refine((r) => Object.keys(r).length <= 60, "At most 60 entries.")], { error: "This is not valid JSON, or it is longer than 60 entries." }).nullable();
const edit = z.object({
  ...(Object.fromEntries(TEXT_FIELDS.map((f) => [f, lines(LONGEST[f] ?? 8000)])) as Record<(typeof TEXT_FIELDS)[number], ReturnType<typeof lines>>),
  ...(Object.fromEntries(DATA_FIELDS.map((f) => [f, entries])) as Record<(typeof DATA_FIELDS)[number], typeof entries>),
  agent_instructions: z.record(z.string().max(60), z.string().max(8000)).nullable(), safe_language_allowed: words, safe_language_forbidden: words, forbidden_topics: words,
}).partial();
const full = (value: unknown): boolean => (value && typeof value === "object" ? Object.keys(value).length > 0 : Boolean(String(value ?? "").trim()));
const shape = (row: workspace_prompts) => pick(row, FIELDS);

/** The AI instructions of every workspace: how complete they are, what changed between versions, and mending them by hand. */
@PlatformAdmin()
@Controller("api/admin/libraries")
export class LibrariesController {
  constructor(private readonly db: Db, private readonly platform: PlatformService, private readonly prompts: WorkspacePrompts, private readonly library: PromptLibrary) {}

  @Get()
  async index() {
    const [orgs, active, counts] = await Promise.all([
      this.db.organizations.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }), this.db.workspace_prompts.findMany({ where: { is_active: true } }), this.db.workspace_prompts.groupBy({ by: ["organization_id"], _count: { _all: true } }),
    ]);
    const rows = orgs.map((org) => {
      const own = active.find((p) => p.organization_id === org.id);
      return {
        ...org, has_library: Boolean(own), version: own?.version ?? null, generated_by: own?.generated_by ?? null, generated_at: own?.generated_at ?? null, versions: counts.find((c) => c.organization_id === org.id)?._count._all ?? 0, brand_tagline: own?.brand_tagline ?? null,
        fields_filled: own ? FIELDS.filter((f) => full(own[f])).length : 0, fields_total: FIELDS.length, marketing_ready: Boolean(own && full(own.system_marketing) && full(own.content_pillars) && full(own.visual_styles)),
      };
    });
    return { rows, stats: { total: rows.length, with_library: rows.filter((r) => r.has_library).length, marketing_ready: rows.filter((r) => r.marketing_ready).length } };
  }

  @Get(":org")
  async show(@Param("org") id: string) {
    const org = await this.org(id);
    const [versions, active, runs, onboarding] = await Promise.all([
      this.db.workspace_prompts.findMany({ where: { organization_id: id }, orderBy: { version: "desc" }, take: 20 }), this.db.workspace_prompts.findFirst({ where: { organization_id: id, is_active: true } }),
      this.db.generation_jobs.findMany({ where: { organization_id: id, type: "prompt_library" }, orderBy: { created_at: "desc" }, take: 50 }), this.db.workspace_onboarding.findUnique({ where: { organization_id: id }, select: { scene1: true } }),
    ]);
    return {
      ...org, can_generate: full(onboarding?.scene1), active: active && { ...pick(active, HEAD), ...shape(active) }, versions: versions.map((v) => ({ ...pick(v, HEAD), shape: shape(v) })),
      runs: runs.map((r) => ({ ...pick(r, ["id", "status", "generated_by", "duration_ms", "error_message", "started_at", "completed_at"]), version: (r.result as { version?: number } | null)?.version ?? null })),
    };
  }

  /** Written again from the answers of the workspace. It counts against their AI. */
  @Post(":org/regenerate")
  @HttpCode(200)
  async regenerate(@Param("org") id: string, @User() admin: users) {
    const org = await this.org(id);
    const job = await this.library.start(id, "admin");
    await this.platform.log(admin, "regenerated", "prompt_library", id, org.name, { job: job.id });
    return this.show(id);
  }

  /** An older version comes back as a new one, so nothing is lost on the way. */
  @Post(":org/restore")
  @HttpCode(200)
  async restore(@Param("org") id: string, @Body() body: unknown, @User() admin: users) {
    const { version } = parse(z.object({ version: z.coerce.number().int().min(1) }), body);
    const org = await this.org(id);
    const old = await this.db.workspace_prompts.findFirst({ where: { organization_id: id, version } });
    if (!old) throw new ApiError(422, "That version does not exist.", { errors: { version: ["That version does not exist."] } });
    const row = await this.prompts.write(id, () => shape(old), "admin_restore");
    await this.platform.log(admin, "restored", "prompt_library", id, org.name, { from: version, version: row.version });
    return this.show(id);
  }

  /** What is left out stays as it is. */
  @Patch(":org")
  async change(@Param("org") id: string, @Body() body: unknown, @User() admin: users) {
    const data = parse(edit, body);
    const org = await this.org(id);
    const row = await this.prompts.write(id, (current) => {
      for (const field of DATA_FIELDS) {
        const [old, next] = [current?.[field], data[field]];
        // The sections read a list as a list: another shape would break them.
        if (old && next && Array.isArray(old) !== Array.isArray(next)) throw invalid({ [field]: Array.isArray(old) ? "This has to be a list." : "This has to be a set of names and values." });
      }
      const next = { ...(current ? shape(current) : {}), ...data };
      if (!full(next.brand_voice_block) && !full(next.system_marketing)) throw new ApiError(422, "The persona would be empty — keep a brand voice or a marketing prompt.");
      return next;
    }, "admin_edit");
    await this.platform.log(admin, "updated", "prompt_library", id, org.name, { version: row.version, fields: Object.keys(data) });
    return this.show(id);
  }

  private async org(id: string) {
    return found(await this.db.organizations.findFirst({ where: { id }, select: { id: true, name: true } }));
  }
}
