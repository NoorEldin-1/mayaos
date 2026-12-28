import { Body, Controller, Delete, Get, HttpStatus, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { organizations, Prisma } from "@prisma/client";
import type { Response } from "express";
import { z } from "zod";
import { Ability, Org } from "../auth/context";
import { cuid } from "../common/crypto";
import { Db } from "../common/db";
import { found, invalid, pageOf, paginated, parse } from "../common/http";
import { publicIntegration } from "../integrations/integrations.service";
import { Publisher } from "./publisher.service";

const include = { integration: true, tags: { include: { tag: true } } } satisfies Prisma.postsInclude;
type Row = Prisma.postsGetPayload<{ include: typeof include }>;

const date = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "The published at field must be a valid date.").transform((v) => new Date(v));
const image = z.array(z.looseObject({ id: z.string().nullish(), url: z.string().max(2048).nullish(), path: z.string().max(1024).nullish() }));
const tiktok = z.looseObject({
  privacy_level: z.enum(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"]).nullish(),
  disable_comment: z.boolean().nullish(),
  disable_duet: z.boolean().nullish(),
  disable_stitch: z.boolean().nullish(),
  brand_organic_toggle: z.boolean().nullish(),
  brand_content_toggle: z.boolean().nullish(),
});
const fields = {
  content: z.string().nullish(),
  published_at: date.nullish(),
  state: z.enum(["DRAFT", "QUEUE"]).nullish(),
  tags: z.array(z.string()).nullish(),
  image: image.nullish(),
};

@Controller("api")
export class PostsController {
  constructor(private readonly db: Db, private readonly publisher: Publisher) {}

  @Ability("posts:read")
  @Get(["posts", "v1/posts"])
  async index(@Org() org: organizations, @Query("from") from?: string, @Query("to") to?: string, @Query("page") pageParam?: string) {
    if (from && to) {
      const range = parse(z.object({ gte: date, lte: date }), { gte: from, lte: to });
      const rows = await this.db.posts.findMany({ where: { organization_id: org.id, published_at: range }, include, orderBy: { published_at: "asc" } });
      return rows.map(shape);
    }
    const page = pageOf(pageParam);
    const where = { organization_id: org.id };
    const [rows, total] = await Promise.all([
      this.db.posts.findMany({ where, include, orderBy: { published_at: { sort: "desc", nulls: "last" } }, skip: (page - 1) * 20, take: 20 }),
      this.db.posts.count({ where }),
    ]);
    return paginated(rows.map(shape), page, 20, total);
  }

  @Ability("posts:write")
  @Post(["posts", "v1/posts"])
  async store(@Body() body: unknown, @Org() org: organizations, @Res({ passthrough: true }) res: Response) {
    const schema = z.object({ ...fields, integration_id: z.string().nullish(), settings: z.looseObject({ tiktok: tiktok.nullish() }).nullish() });
    const data = parse(schema, body);
    if (data.integration_id) {
      const own = await this.db.integrations.count({ where: { id: data.integration_id, organization_id: org.id } });
      if (own === 0) throw invalid({ integration_id: "The selected integration id is invalid." });
    }
    const queued = data.state === "QUEUE";
    const publishAt = data.published_at ?? new Date();
    const tags = await this.ownTags(org.id, data.tags ?? []);
    const { id } = await this.db.posts.create({
      data: {
        id: cuid(),
        organization_id: org.id,
        content: data.content,
        integration_id: data.integration_id,
        image: json(data.image),
        settings: json(data.settings),
        ...(queued ? { state: "QUEUE", published_at: publishAt } : {}),
        tags: { create: tags.map((tag_id) => ({ tag_id })) },
      },
    });
    if (queued && publishAt <= new Date()) {
      try {
        await this.publisher.publish(id);
      } catch (e) {
        res.status(HttpStatus.UNPROCESSABLE_ENTITY);
        const post = await this.own(org.id, id);
        return { message: post.error ?? (e as Error).message, post: shape(post) };
      }
    }
    return shape(await this.own(org.id, id));
  }

  @Ability("posts:read")
  @Get(["posts/:id", "v1/posts/:id"])
  async show(@Param("id") id: string, @Org() org: organizations) {
    return shape(await this.own(org.id, id));
  }

  @Ability("posts:write")
  @Put(["posts/:id", "v1/posts/:id"])
  async update(@Param("id") id: string, @Body() body: unknown, @Org() org: organizations) {
    await this.own(org.id, id);
    const { tags, image: images, state, ...rest } = parse(z.object(fields), body);
    const tagIds = tags === undefined ? undefined : await this.ownTags(org.id, tags ?? []);
    await this.db.posts.update({
      where: { id },
      data: {
        ...rest,
        state: state ?? undefined,
        ...(images === undefined ? {} : { image: json(images) }),
        ...(tagIds ? { tags: { deleteMany: {}, create: tagIds.map((tag_id) => ({ tag_id })) } } : {}),
      },
    });
    return shape(await this.own(org.id, id));
  }

  @Ability("posts:write")
  @Delete(["posts/:id", "v1/posts/:id"])
  async destroy(@Param("id") id: string, @Org() org: organizations) {
    await this.own(org.id, id);
    await this.db.posts.update({ where: { id }, data: { deleted_at: new Date() } });
    return { message: "Deleted." };
  }

  private async own(organizationId: string, id: string): Promise<Row> {
    return found(await this.db.posts.findFirst({ where: { id, organization_id: organizationId }, include }));
  }

  private async ownTags(organizationId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    return (await this.db.tags.findMany({ where: { id: { in: ids }, organization_id: organizationId }, select: { id: true } })).map((t) => t.id);
  }
}

const json = (value: object | null | undefined) => (value ? (value as Prisma.InputJsonValue) : undefined);

function shape({ integration, tags, ...post }: Row) {
  return { ...post, integration: integration && !integration.deleted_at ? publicIntegration(integration) : null, tags: tags.map((t) => t.tag).filter((t) => !t.deleted_at) };
}
