import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { knowledge_documents, knowledge_files, organizations } from "@prisma/client";
import { z } from "zod";
import { AiSpine } from "../../ai/spine.service";
import { Org } from "../../auth/context";
import { Db } from "../../common/db";
import { found, invalid, parse, pick } from "../../common/http";
import { KnowledgeService, MAX_FILE } from "./knowledge.service";

const document = z.object({ title: z.string().min(1).max(200), category: z.string().max(120).nullish(), type: z.enum(["article", "guide", "policy", "faq"]).optional(), body: z.string().max(200_000).nullish() });
const shown = (d: knowledge_documents) => pick(d, ["id", "title", "category", "type", "views", "status", "error", "updated_at"]);
const shownFile = (f: knowledge_files) => ({ ...pick(f, ["id", "title", "original_name", "kind", "status", "error", "size", "updated_at"]), chunks: f.chunks_count });

/** Everybody on the team writes here; the guard keeps out the ones whose role may only look. */
@Controller("api/knowledge")
export class KnowledgeController {
  constructor(private readonly db: Db, private readonly knowledge: KnowledgeService, private readonly ai: AiSpine) {}

  @Get()
  async index(@Org() org: organizations) {
    const own = { where: { organization_id: org.id }, orderBy: { created_at: "desc" as const }, take: 500 };
    const [documents, files, ready] = await Promise.all([this.db.knowledge_documents.findMany(own), this.db.knowledge_files.findMany(own), this.ai.ready()]);
    return { documents: documents.map(shown), files: files.map(shownFile), ai_ready: ready };
  }

  @Get("documents/:id")
  async show(@Param("id") id: string, @Org() org: organizations) {
    const row = await this.document(id, org);
    return { ...shown(row), body: row.body };
  }

  @Post("documents")
  async create(@Body() body: unknown, @Org() org: organizations) {
    const row = await this.db.knowledge_documents.create({ data: { ...parse(document, body), organization_id: org.id } });
    await this.knowledge.later("document", row.id);
    return shown(row);
  }

  @Patch("documents/:id")
  async update(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations) {
    const data = parse(document, body);
    await this.document(id, org);
    const row = await this.db.knowledge_documents.update({ where: { id }, data: { ...data, status: "pending", error: null } });
    await this.knowledge.later("document", id);
    return shown(row);
  }

  @Delete("documents/:id")
  async remove(@Param("id") id: string, @Org() org: organizations) {
    await this.knowledge.remove("document", await this.document(id, org));
    return { message: "Deleted." };
  }

  @Post("files")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_FILE, files: 1 } }))
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown, @Org() org: organizations) {
    if (!file) throw invalid({ file: "The file field is required." });
    const { title } = parse(z.object({ title: z.string().max(200).nullish() }), body);
    // Multer reads the header as latin1; browsers send UTF-8 names.
    return shownFile(await this.knowledge.store(org.id, Buffer.from(file.originalname, "latin1").toString("utf8"), file.buffer, title));
  }

  @Delete("files/:id")
  async removeFile(@Param("id") id: string, @Org() org: organizations) {
    await this.knowledge.remove("file", await this.file(id, org));
    return { message: "Deleted." };
  }

  @Post(":kind/:id/retry")
  @HttpCode(200)
  async retry(@Param("kind") kind: string, @Param("id") id: string, @Org() org: organizations) {
    const type = found(kind === "files" ? ("file" as const) : kind === "documents" ? ("document" as const) : null);
    await (type === "file" ? this.file(id, org) : this.document(id, org));
    await this.knowledge.retry(type, id);
    return { status: "pending" };
  }

  private async document(id: string, org: organizations): Promise<knowledge_documents> {
    return found(await this.db.knowledge_documents.findFirst({ where: { id, organization_id: org.id } }));
  }
  private async file(id: string, org: organizations): Promise<knowledge_files> {
    return found(await this.db.knowledge_files.findFirst({ where: { id, organization_id: org.id } }));
  }
}
