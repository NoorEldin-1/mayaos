import { Body, Controller, Delete, Get, Param, Post, Query, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { media, organizations } from "@prisma/client";
import { z } from "zod";
import { Ability, Org } from "../auth/context";
import { Db } from "../common/db";
import { found, invalid, pageOf, paginated, parse, pick } from "../common/http";
import { MAX_BYTES, MediaService } from "./media.service";

@Controller("api")
export class MediaController {
  constructor(private readonly db: Db, private readonly files: MediaService) {}

  @Ability("media:read")
  @Get(["media", "v1/media"])
  async index(@Org() org: organizations, @Query("page") pageParam?: string) {
    const page = pageOf(pageParam);
    const where = { organization_id: org.id };
    const [rows, total] = await Promise.all([
      this.db.media.findMany({ where, orderBy: { created_at: "desc" }, skip: (page - 1) * 40, take: 40 }),
      this.db.media.count({ where }),
    ]);
    return paginated(rows.map((m) => this.shape(m)), page, 40, total);
  }

  @Ability("media:write")
  @Post(["media/upload", "v1/media/upload"])
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_BYTES, files: 1 } }))
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @Org() org: organizations) {
    if (!file) throw invalid({ file: "The file field is required." });
    // Multer reads the header as latin1; browsers send UTF-8 names (Arabic file names).
    const name = Buffer.from(file.originalname, "latin1").toString("utf8");
    return this.shape(await this.files.store(org.id, name, file.buffer));
  }

  @Ability("media:write")
  @Post(["media/upload-url", "v1/media/upload-url"])
  async uploadFromUrl(@Body() body: unknown, @Org() org: organizations) {
    const { url } = parse(z.object({ url: z.string({ error: "The url field is required." }).max(2048) }), body);
    return this.shape(await this.files.storeFromUrl(org.id, url));
  }

  @Delete("media/:id")
  async destroy(@Param("id") id: string, @Org() org: organizations) {
    await this.files.remove(found(await this.db.media.findFirst({ where: { id, organization_id: org.id } })));
    return { message: "Deleted." };
  }

  private shape(item: media) {
    return { ...pick(item, ["id", "name", "ext", "size", "created_at"]), url: this.files.url(item) };
  }
}
